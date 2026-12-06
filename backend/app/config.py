from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent

SUPPORTED_BACKENDS = ("cpu", "cuda", "vulkan", "metal", "hip")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MINUTEBUD_", env_file=".env", extra="ignore")

    whisper_cpp_repo: str = "https://github.com/ggml-org/whisper.cpp"
    whisper_backend: str = "cpu"
    whisper_bin: Path | None = None
    models_dir: Path = BACKEND_ROOT / "data" / "models"
    recordings_dir: Path = BACKEND_ROOT / "data" / "recordings"
    openrouter_api_key: str = ""
    openrouter_key_file: Path = BACKEND_ROOT / "data" / ".openrouter_key"
    notes_model: str = "openai/gpt-4o-mini"
    hf_repo_id: str = "ggerganov/whisper.cpp"
    supported_languages: tuple[str, ...] = ("en", "hu", "ro")
    default_language: str = "en"
    default_model: str = "base"
    use_gpu: bool = True
    threads: int = 4
    download_timeout_s: float = 900.0
    transcribe_timeout_s: float = 1800.0

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        if self.whisper_backend not in SUPPORTED_BACKENDS:
            raise ValueError(
                f"whisper_backend must be one of {SUPPORTED_BACKENDS}, got {self.whisper_backend!r}"
            )

    @property
    def whisper_bin_path(self) -> Path:
        if self.whisper_bin is not None:
            return self.whisper_bin
        return BACKEND_ROOT / "vendor" / "whisper.cpp" / "build" / "bin" / "whisper-cli"


@lru_cache
def get_settings() -> Settings:
    return Settings()
