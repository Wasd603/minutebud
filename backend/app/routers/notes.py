from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..config import Settings
from ..openrouter import (
    OpenRouterError,
    default_model,
    delete_api_key,
    get_api_key,
    list_models,
    store_api_key,
)
from ..routers.models import get_settings

router = APIRouter(prefix="/api/notes", tags=["notes"])


class ApiKeyUpdate(BaseModel):
    api_key: str = Field(min_length=1)


class CustomModelUpdate(BaseModel):
    model: str = Field(min_length=1)


@router.get("/config")
def get_config(settings: Settings = Depends(get_settings)):
    return {
        "api_key_set": bool(get_api_key(settings)),
        "default_model": default_model(settings),
    }


@router.put("/config/api-key")
def set_api_key(
    update: ApiKeyUpdate,
    settings: Settings = Depends(get_settings),
):
    if settings.openrouter_api_key:
        raise HTTPException(
            status_code=409,
            detail="an API key is already set via the MINUTEBUD_OPENROUTER_API_KEY environment variable",
        )
    store_api_key(settings, update.api_key)
    return {"api_key_set": True}


@router.delete("/config/api-key")
def remove_api_key(settings: Settings = Depends(get_settings)):
    if settings.openrouter_api_key:
        raise HTTPException(
            status_code=409,
            detail="the API key is set via the MINUTEBUD_OPENROUTER_API_KEY environment variable and cannot be removed here",
        )
    delete_api_key(settings)
    return {"api_key_set": False}


@router.get("/models")
def models(settings: Settings = Depends(get_settings)):
    try:
        return {"models": list_models(), "default": default_model(settings)}
    except OpenRouterError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc))
