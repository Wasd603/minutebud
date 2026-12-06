import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..config import Settings
from ..model_manager import ModelManager
from ..openrouter import (
    OpenRouterError,
    default_model,
    generate_notes,
    get_api_key,
    load_notes,
    save_notes,
)
from ..routers.models import get_manager, get_settings
from ..whisper import WhisperError, run_transcription_async

router = APIRouter(prefix="/api/meetings", tags=["meetings"])

ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".webm", ".mp4"}
MAX_TAGS = 12
MAX_TAG_LEN = 32


def _slugify(name: str) -> str:
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", name).strip("-.")
    return slug or "recording"


def _safe_path(recordings_dir: Path, meeting_id: str) -> Path:
    candidate = recordings_dir / meeting_id
    if candidate.parent != recordings_dir or candidate.suffix.lower() not in ALLOWED_AUDIO_SUFFIXES:
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    return candidate


def _meta_path(recordings_dir: Path, meeting_id: str) -> Path:
    return recordings_dir / (meeting_id[: -len(Path(meeting_id).suffix)] + ".meta.json")


def _load_meta(recordings_dir: Path, meeting_id: str) -> dict:
    meta_path = _meta_path(recordings_dir, meeting_id)
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"name": None, "language": None, "tags": []}
    return {
        "name": meta.get("name"),
        "language": meta.get("language"),
        "tags": list(meta.get("tags") or []),
    }


def _save_meta(recordings_dir: Path, meeting_id: str, meta: dict) -> None:
    _meta_path(recordings_dir, meeting_id).write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def _load_transcript(recordings_dir: Path, meeting_id: str) -> dict | None:
    path = recordings_dir / (meeting_id[: -len(Path(meeting_id).suffix)] + ".transcript.json")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _normalize_tags(tags: list[str]) -> list[str]:
    seen = set()
    out = []
    for tag in tags[:MAX_TAGS]:
        tag = tag.strip()[:MAX_TAG_LEN]
        if tag and tag not in seen:
            seen.add(tag)
            out.append(tag)
    return out


class MeetingUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    language: str | None = None
    tags: list[str] | None = None


class NotesRequest(BaseModel):
    model: str | None = None


@router.get("")
def list_meetings(settings: Settings = Depends(get_settings)):
    meetings = []
    if settings.recordings_dir.is_dir():
        for path in sorted(settings.recordings_dir.iterdir(), key=lambda p: p.name, reverse=True):
            if path.is_file() and path.suffix.lower() in ALLOWED_AUDIO_SUFFIXES:
                meta = _load_meta(settings.recordings_dir, path.name)
                meetings.append(
                    {
                        "id": path.name,
                        "filename": path.name,
                        "name": meta["name"] or path.name,
                        "language": meta["language"],
                        "tags": meta["tags"],
                        "size_bytes": path.stat().st_size,
                        "created_at": datetime.fromtimestamp(
                            path.stat().st_mtime, tz=timezone.utc
                        ).isoformat(),
                    }
                )
    return {"meetings": meetings}


@router.post("", status_code=201)
async def save_recording(
    file: UploadFile = File(...),
    name: str = Form(""),
    language: str = Form(""),
    tags: str = Form(""),
    settings: Settings = Depends(get_settings),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_AUDIO_SUFFIXES:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported file type {suffix!r}; allowed: {sorted(ALLOWED_AUDIO_SUFFIXES)}",
        )
    settings.recordings_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(tz=timezone.utc).strftime("%Y%m%d-%H%M%S")
    meeting_id = f"{stamp}-{_slugify(Path(file.filename or 'recording.webm').stem)[:64]}{suffix}"
    path = settings.recordings_dir / meeting_id
    try:
        path.write_bytes(await file.read())
    finally:
        await file.close()
    if language and language not in settings.supported_languages:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported language {language!r}; supported: {list(settings.supported_languages)}",
        )
    meta = {
        "name": name.strip() or None,
        "language": language or None,
        "tags": _normalize_tags([t for t in tags.split(",")]),
    }
    _save_meta(settings.recordings_dir, path.name, meta)
    return {
        "id": path.name,
        "filename": path.name,
        "name": meta["name"] or path.name,
        "language": meta["language"],
        "tags": meta["tags"],
        "size_bytes": path.stat().st_size,
        "created_at": datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat(),
    }


@router.get("/{meeting_id}")
def get_meeting(
    meeting_id: str,
    settings: Settings = Depends(get_settings),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    meta = _load_meta(settings.recordings_dir, meeting_id)
    return {
        "id": meeting_id,
        "filename": path.name,
        "name": meta["name"] or path.name,
        "language": meta["language"],
        "tags": meta["tags"],
        "size_bytes": path.stat().st_size,
        "created_at": datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat(),
        "transcript": _load_transcript(settings.recordings_dir, meeting_id),
        "notes": load_notes(settings.recordings_dir, meeting_id),
        "notes_configured": bool(get_api_key(settings)),
        "notes_default_model": default_model(settings),
    }


@router.patch("/{meeting_id}")
def update_meeting(
    meeting_id: str,
    update: MeetingUpdate,
    settings: Settings = Depends(get_settings),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    meta = _load_meta(settings.recordings_dir, meeting_id)
    if update.name is not None:
        meta["name"] = update.name.strip() or None
    if update.language is not None:
        if update.language not in settings.supported_languages:
            raise HTTPException(
                status_code=400,
                detail=f"unsupported language {update.language!r}; supported: {list(settings.supported_languages)}",
            )
        meta["language"] = update.language
    if update.tags is not None:
        meta["tags"] = _normalize_tags(update.tags)
    _save_meta(settings.recordings_dir, meeting_id, meta)
    return {"id": meeting_id, **meta}


@router.post("/{meeting_id}/notes")
def generate_meeting_notes(
    meeting_id: str,
    request: NotesRequest,
    settings: Settings = Depends(get_settings),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    api_key = get_api_key(settings)
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail="no OpenRouter API key configured; set MINUTEBUD_OPENROUTER_API_KEY or save one via /api/notes/config",
        )
    transcript = _load_transcript(settings.recordings_dir, meeting_id)
    if not transcript or not (transcript.get("text") or "").strip():
        raise HTTPException(
            status_code=400,
            detail="no transcript available; transcribe the meeting first",
        )
    language = _load_meta(settings.recordings_dir, meeting_id)["language"] or "en"
    model = request.model or default_model(settings)
    try:
        notes = generate_notes(settings, api_key, transcript["text"], language, model)
    except OpenRouterError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))
    save_notes(settings.recordings_dir, meeting_id, notes)
    return {"id": meeting_id, **notes}


@router.get("/{meeting_id}/audio")
def meeting_audio(
    meeting_id: str,
    settings: Settings = Depends(get_settings),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    return FileResponse(path)


@router.post("/{meeting_id}/transcribe")
async def transcribe_meeting(
    meeting_id: str,
    language: str = Form(...),
    model: str = Form(...),
    use_gpu: bool | None = Form(None),
    settings: Settings = Depends(get_settings),
    manager: ModelManager = Depends(get_manager),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    if language not in settings.supported_languages:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported language {language!r}; supported: {list(settings.supported_languages)}",
        )
    try:
        result = await run_transcription_async(settings, manager, path, language, model, use_gpu)
    except WhisperError as exc:
        message = str(exc)
        status = 503 if "binary not found" in message else 400
        raise HTTPException(status_code=status, detail=message)
    try:
        path.with_suffix(".txt").write_text(result.get("text", ""), encoding="utf-8")
        path.with_suffix(".transcript.json").write_text(
            json.dumps(result, ensure_ascii=False), encoding="utf-8"
        )
    except OSError:
        pass
    return {"id": meeting_id, **result}


@router.delete("/{meeting_id}")
def delete_meeting(
    meeting_id: str,
    settings: Settings = Depends(get_settings),
):
    path = _safe_path(settings.recordings_dir, meeting_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    path.unlink()
    path.with_suffix(".txt").unlink(missing_ok=True)
    path.with_suffix(".meta.json").unlink(missing_ok=True)
    path.with_suffix(".transcript.json").unlink(missing_ok=True)
    path.with_suffix(".notes.json").unlink(missing_ok=True)
    return {"deleted": meeting_id}
