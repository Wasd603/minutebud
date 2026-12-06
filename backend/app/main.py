from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import Settings, get_settings
from .model_manager import ModelManager
from .routers import meetings as meetings_router
from .routers import models as models_router
from .routers import notes as notes_router
from .routers import transcribe as transcribe_router

STATIC_DIR = Path(__file__).parent / "static"


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="minutebud backend", version="0.1.0")
    app.state.settings = settings
    app.state.manager = ModelManager(
        models_dir=settings.models_dir,
        hf_repo_id=settings.hf_repo_id,
        timeout_s=settings.download_timeout_s,
    )
    app.include_router(models_router.router)
    app.include_router(transcribe_router.router)
    app.include_router(meetings_router.router)
    app.include_router(notes_router.router)
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

    @app.get("/")
    def root():
        return {"name": "minutebud", "docs": "/docs", "capture": "/capture"}

    @app.get("/capture", include_in_schema=False)
    def capture():
        return FileResponse(STATIC_DIR / "index.html")

    return app


app = create_app()
