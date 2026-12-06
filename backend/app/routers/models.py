from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request

from ..catalog import MODEL_CATALOG, get_model
from ..config import Settings
from ..model_manager import JobStatus, ModelManager

router = APIRouter(prefix="/api/models", tags=["models"])


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_manager(request: Request) -> ModelManager:
    return request.app.state.manager


@router.get("")
def list_models(manager: ModelManager = Depends(get_manager)):
    return {
        "models": [
            {
                "id": m.id,
                "filename": m.filename,
                "size_mb": m.size_mb,
                "languages": list(m.languages),
                "description": m.description,
                "installed": manager.is_installed(m.id),
            }
            for m in MODEL_CATALOG
        ]
    }


@router.get("/installed")
def list_installed(manager: ModelManager = Depends(get_manager)):
    return {"installed": manager.list_installed()}


@router.post("/{model_id}/download", status_code=202)
def download_model(
    model_id: str,
    background_tasks: BackgroundTasks,
    manager: ModelManager = Depends(get_manager),
):
    if get_model(model_id) is None:
        raise HTTPException(status_code=404, detail=f"unknown model {model_id!r}")
    job = manager.get_job(model_id)
    if job and job.status in (JobStatus.QUEUED, JobStatus.DOWNLOADING):
        return {"job": job.to_dict()}
    background_tasks.add_task(manager.download, model_id)
    queued = manager.get_job(model_id)
    return {"job": queued.to_dict() if queued else {"model_id": model_id, "status": "queued"}}


@router.get("/downloads")
def list_downloads(manager: ModelManager = Depends(get_manager)):
    return {"jobs": manager.list_jobs()}


@router.get("/downloads/{model_id}")
def download_status(model_id: str, manager: ModelManager = Depends(get_manager)):
    job = manager.get_job(model_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"no download job for {model_id!r}")
    return {"job": job.to_dict()}


@router.post("/downloads/{model_id}/cancel")
def cancel_download(model_id: str, manager: ModelManager = Depends(get_manager)):
    if not manager.cancel(model_id):
        raise HTTPException(status_code=409, detail=f"cannot cancel download of {model_id!r}")
    return {"job": manager.get_job(model_id).to_dict()}


@router.delete("/{model_id}")
def delete_model(model_id: str, manager: ModelManager = Depends(get_manager)):
    if get_model(model_id) is None:
        raise HTTPException(status_code=404, detail=f"unknown model {model_id!r}")
    try:
        removed = manager.delete(model_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    if not removed:
        raise HTTPException(status_code=404, detail=f"model {model_id!r} is not installed")
    return {"deleted": model_id}
