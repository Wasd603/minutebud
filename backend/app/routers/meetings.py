import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from ..config import Settings
from ..model_manager import ModelManager
from ..routers.models import get_manager, get_settings
from ..whisper import WhisperError, run_transcription_async

router = APIRouter(prefix="/api/meetings", tags=["meetings"])

ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".webm", ".mp4"}


def _slugify(name: str) -> str:
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", name).strip("-.")
    return slug or "recording"


def _safe_path(recordings_dir: Path, meeting_id: str) -> Path:
    candidate = recordings_dir / meeting_id
    if candidate.parent != recordings_dir or candidate.suffix.lower() not in ALLOWED_AUDIO_SUFFIXES:
        raise HTTPException(status_code=404, detail=f"unknown meeting {meeting_id!r}")
    return candidate


@router.get("")
def list_meetings(settings: Settings = Depends(get_settings)):
    meetings = []
    if settings.recordings_dir.is_dir():
        for path in sorted(settings.recordings_dir.iterdir(), key=lambda p: p.name, reverse=True):
            if path.is_file() and path.suffix.lower() in ALLOWED_AUDIO_SUFFIXES:
                meetings.append(
                    {
                        "id": path.name,
                        "filename": path.name,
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
    return {
        "id": path.name,
        "filename": path.name,
        "size_bytes": path.stat().st_size,
        "created_at": datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat(),
    }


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
    return {"deleted": meeting_id}
