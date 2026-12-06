import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from ..model_manager import ModelManager
from ..routers.models import get_manager, get_settings
from ..whisper import WhisperError, binary_available, run_transcription_async
from ..config import Settings

router = APIRouter(prefix="/api", tags=["transcribe"])

ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".webm", ".mp4"}


@router.get("/health")
def health(settings: Settings = Depends(get_settings)):
    return {
        "status": "ok",
        "whisper_backend": settings.whisper_backend,
        "whisper_cli": str(settings.whisper_bin_path) if binary_available(settings) else None,
        "use_gpu": settings.use_gpu,
        "languages": list(settings.supported_languages),
    }


@router.get("/languages")
def languages(settings: Settings = Depends(get_settings)):
    return {"languages": list(settings.supported_languages), "default": settings.default_language}


@router.post("/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language: str = Form(...),
    model: str = Form(...),
    use_gpu: bool | None = Form(None),
    settings: Settings = Depends(get_settings),
    manager: ModelManager = Depends(get_manager),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_AUDIO_SUFFIXES:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported file type {suffix!r}; allowed: {sorted(ALLOWED_AUDIO_SUFFIXES)}",
        )
    if language not in settings.supported_languages:
        raise HTTPException(
            status_code=400,
            detail=f"unsupported language {language!r}; supported: {list(settings.supported_languages)}",
        )
    try:
        with tempfile.TemporaryDirectory(prefix="minutebud-") as tmp:
            audio_path = Path(tmp) / ("audio" + suffix)
            audio_path.write_bytes(await file.read())
            try:
                result = await run_transcription_async(
                    settings, manager, audio_path, language, model, use_gpu
                )
            except WhisperError as exc:
                message = str(exc)
                status = 503 if "binary not found" in message else 400
                raise HTTPException(status_code=status, detail=message)
            return result
    finally:
        await file.close()
