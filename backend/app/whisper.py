import asyncio
import json
import os
import subprocess
from pathlib import Path

from .config import Settings
from .model_manager import ModelManager


class WhisperError(Exception):
    pass


def binary_available(settings: Settings) -> bool:
    return settings.whisper_bin_path.is_file()


def build_command(
    settings: Settings,
    model_path: Path,
    audio_path: Path,
    language: str,
    out_base: Path,
) -> list[str]:
    cmd = [
        str(settings.whisper_bin_path),
        "-m", str(model_path),
        "-f", str(audio_path),
        "-l", language,
        "-t", str(settings.threads),
        "-oj",
        "-of", str(out_base),
        "-np",
    ]
    if not settings.use_gpu:
        cmd.append("-ng")
    return cmd


def _parse_output(out_base: Path) -> dict:
    out_json = Path(str(out_base) + ".json")
    if not out_json.is_file():
        raise WhisperError("whisper-cli did not produce a JSON output file")
    data = json.loads(out_json.read_text(encoding="utf-8"))
    segments = []
    raw = data.get("transcription") or []
    for seg in raw:
        ts = seg.get("timestamps", {})
        segments.append(
            {
                "start": ts.get("from", 0.0),
                "end": ts.get("to", 0.0),
                "text": seg.get("text", "").strip(),
            }
        )
    text = " ".join(s["text"] for s in segments).strip()
    return {"text": text, "segments": segments}


def run_transcription(
    settings: Settings,
    manager: ModelManager,
    audio_path: Path,
    language: str,
    model_id: str,
    use_gpu: bool | None = None,
) -> dict:
    if language not in settings.supported_languages:
        raise WhisperError(f"unsupported language {language!r}")
    if not binary_available(settings):
        raise WhisperError(
            f"whisper-cli binary not found at {settings.whisper_bin_path}; "
            "run backend/scripts/build_whisper.sh first"
        )
    if not manager.is_installed(model_id):
        raise WhisperError(f"model {model_id!r} is not downloaded yet")

    model_path = manager.model_path(model_id)
    out_base = audio_path.with_suffix("")
    original_use_gpu = settings.use_gpu
    if use_gpu is not None:
        settings.use_gpu = use_gpu
    try:
        cmd = build_command(settings, model_path, audio_path, language, out_base)
        env = os.environ.copy()
        bin_dir = settings.whisper_bin_path.parent
        env["LD_LIBRARY_PATH"] = f"{bin_dir}:{env.get('LD_LIBRARY_PATH', '')}"
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=settings.transcribe_timeout_s,
            env=env,
        )
    finally:
        settings.use_gpu = original_use_gpu
    if proc.returncode != 0:
        raise WhisperError(f"whisper-cli failed: {proc.stderr.strip()[:500]}")
    result = _parse_output(out_base)
    result["language"] = language
    result["model"] = model_id
    return result


async def run_transcription_async(
    settings: Settings,
    manager: ModelManager,
    audio_path: Path,
    language: str,
    model_id: str,
    use_gpu: bool | None = None,
) -> dict:
    return await asyncio.to_thread(
        run_transcription, settings, manager, audio_path, language, model_id, use_gpu
    )
