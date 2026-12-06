import json
import os
import time
from pathlib import Path

import httpx

from .config import Settings

OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"
OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"
NOTES_TIMEOUT_S = 120.0
MODELS_CACHE_TTL_S = 3600.0

NOTES_PROMPT = """You are an expert meeting assistant. Write structured meeting notes from the transcript below.

The meeting language is {language}. Write the notes in the same language as the transcript.

Use this structure:
# Summary
2-4 sentence overview.
# Key points
Bullet list of the main topics and decisions.
# Discussion and conclusions
A markdown table with three columns: "Point", "Essential discussion", "Decision / conclusion".
One numbered row per discussed point, in the order they came up: "[n] <point/topic>" in the first column, the key arguments and considerations in the second, and the outcome reached in the third (write "No decision" if none was reached). Translate the column headers into the meeting language. If nothing was discussed, write "None identified."
# Action items
Bullet list with owner (if mentioned) and deadline (if mentioned). Write "None identified." if there are none.
# Open questions
Bullet list of unresolved questions. Write "None identified." if there are none.

Transcript:
{transcript}"""


class OpenRouterError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def key_file_path(settings: Settings) -> Path:
    return settings.openrouter_key_file


def get_api_key(settings: Settings) -> str:
    if settings.openrouter_api_key:
        return settings.openrouter_api_key
    try:
        return key_file_path(settings).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def store_api_key(settings: Settings, key: str) -> None:
    path = key_file_path(settings)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(key.strip() + "\n", encoding="utf-8")
    os.chmod(path, 0o600)


def delete_api_key(settings: Settings) -> bool:
    path = key_file_path(settings)
    if path.is_file():
        path.unlink()
        return True
    return False


_models_cache: dict | None = None
_models_cache_at: float = 0.0


def _parse_models(payload: dict) -> list[dict]:
    models = []
    for m in payload.get("data") or []:
        model = {
            "id": m.get("id"),
            "name": m.get("name") or m.get("id"),
        }
        if model["id"]:
            models.append(model)
    return sorted(models, key=lambda m: m["name"].lower())


def list_models(force_refresh: bool = False) -> list[dict]:
    global _models_cache, _models_cache_at
    now = time.monotonic()
    if not force_refresh and _models_cache is not None and now - _models_cache_at < MODELS_CACHE_TTL_S:
        return _models_cache
    try:
        resp = httpx.get(OPENROUTER_MODELS_URL, timeout=15.0)
        resp.raise_for_status()
        models = _parse_models(resp.json())
    except (httpx.HTTPError, ValueError):
        if _models_cache is not None:
            return _models_cache
        raise OpenRouterError("could not fetch the OpenRouter model list", status=502)
    _models_cache = models
    _models_cache_at = now
    return models


def default_model(settings: Settings) -> str:
    return settings.notes_model


def generate_notes(
    settings: Settings,
    api_key: str,
    transcript_text: str,
    language: str,
    model: str,
) -> dict:
    headers = {
        "Authorization": "Bearer " + api_key,
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": NOTES_PROMPT.format(language=language, transcript=transcript_text),
            }
        ],
    }
    try:
        resp = httpx.post(OPENROUTER_CHAT_URL, headers=headers, json=payload, timeout=NOTES_TIMEOUT_S)
    except httpx.HTTPError as exc:
        raise OpenRouterError(f"OpenRouter request failed: {exc}") from exc
    if resp.status_code in (401, 403):
        raise OpenRouterError("OpenRouter rejected the API key", status=401)
    if resp.status_code == 402:
        raise OpenRouterError("OpenRouter account has insufficient credits for this model", status=402)
    if resp.status_code != 200:
        raise OpenRouterError(f"OpenRouter returned HTTP {resp.status_code}")
    try:
        content = resp.json()["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise OpenRouterError("unexpected OpenRouter response format") from exc
    return {
        "notes": content.strip(),
        "model": model,
        "language": language,
    }


def load_notes(recordings_dir: Path, meeting_id: str) -> dict | None:
    path = recordings_dir / (Path(meeting_id).stem + ".notes.json")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save_notes(recordings_dir: Path, meeting_id: str, notes: dict) -> None:
    path = recordings_dir / (Path(meeting_id).stem + ".notes.json")
    path.write_text(json.dumps(notes, ensure_ascii=False, indent=2), encoding="utf-8")
