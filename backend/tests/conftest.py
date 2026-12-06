import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture()
def settings(tmp_path):
    return Settings(
        models_dir=tmp_path / "models",
        recordings_dir=tmp_path / "recordings",
        openrouter_key_file=tmp_path / ".openrouter_key",
        whisper_bin=tmp_path / "fake-whisper-cli",
        use_gpu=False,
    )


@pytest.fixture()
def client(settings):
    app = create_app(settings)
    with TestClient(app) as c:
        yield c
