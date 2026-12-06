import asyncio
import logging
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path

import httpx

from .catalog import MODEL_CATALOG, ModelInfo, get_model

logger = logging.getLogger(__name__)


class JobStatus(str, Enum):
    QUEUED = "queued"
    DOWNLOADING = "downloading"
    DONE = "done"
    FAILED = "failed"
    CANCELLED = "cancelled"


@dataclass
class DownloadJob:
    model_id: str
    status: JobStatus = JobStatus.QUEUED
    total_bytes: int | None = None
    downloaded_bytes: int = 0
    error: str | None = None
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)

    def to_dict(self) -> dict:
        return {
            "model_id": self.model_id,
            "status": self.status.value,
            "total_bytes": self.total_bytes,
            "downloaded_bytes": self.downloaded_bytes,
            "progress": (
                round(self.downloaded_bytes / self.total_bytes, 4)
                if self.total_bytes
                else None
            ),
            "error": self.error,
        }


class ModelManager:
    def __init__(
        self,
        models_dir: Path,
        hf_repo_id: str,
        client: httpx.AsyncClient | None = None,
        timeout_s: float = 900.0,
    ):
        self.models_dir = Path(models_dir)
        self.hf_repo_id = hf_repo_id
        self.timeout_s = timeout_s
        self._client = client
        self._jobs: dict[str, DownloadJob] = {}

    def model_path(self, model_id: str) -> Path:
        model = get_model(model_id)
        if model is None:
            raise KeyError(model_id)
        return self.models_dir / model.filename

    def is_installed(self, model_id: str) -> bool:
        try:
            return self.model_path(model_id).is_file()
        except KeyError:
            return False

    def list_installed(self) -> list[str]:
        if not self.models_dir.is_dir():
            return []
        known = {m.filename for m in MODEL_CATALOG}
        return sorted(
            p.name for p in self.models_dir.glob("ggml-*.bin") if p.name in known
        )

    def get_job(self, model_id: str) -> DownloadJob | None:
        return self._jobs.get(model_id)

    def list_jobs(self) -> list[dict]:
        return [job.to_dict() for job in self._jobs.values()]

    def cancel(self, model_id: str) -> bool:
        job = self._jobs.get(model_id)
        if job is None or job.status not in (JobStatus.QUEUED, JobStatus.DOWNLOADING):
            return False
        job.cancel_event.set()
        return True

    def delete(self, model_id: str) -> bool:
        path = self.model_path(model_id)
        if not path.is_file():
            return False
        job = self._jobs.get(model_id)
        if job and job.status in (JobStatus.QUEUED, JobStatus.DOWNLOADING):
            raise RuntimeError("model is being downloaded")
        path.unlink()
        return True

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is not None:
            return self._client
        return httpx.AsyncClient(timeout=httpx.Timeout(self.timeout_s), follow_redirects=True)

    async def download(self, model_id: str) -> DownloadJob:
        model = get_model(model_id)
        if model is None:
            raise KeyError(model_id)
        existing = self._jobs.get(model_id)
        if existing and existing.status in (JobStatus.QUEUED, JobStatus.DOWNLOADING):
            return existing
        if self.is_installed(model_id):
            job = DownloadJob(model_id, JobStatus.DONE, None, 0)
            self._jobs[model_id] = job
            return job

        self.models_dir.mkdir(parents=True, exist_ok=True)
        job = DownloadJob(model_id)
        self._jobs[model_id] = job
        try:
            await self._download_model(model, job)
        except asyncio.CancelledError:
            job.status = JobStatus.CANCELLED
            self._cleanup_partial(model)
        except Exception as exc:
            if job.cancel_event.is_set():
                job.status = JobStatus.CANCELLED
                self._cleanup_partial(model)
            else:
                job.status = JobStatus.FAILED
                job.error = str(exc)
                logger.exception("download failed for %s", model_id)
                self._cleanup_partial(model)
        return job

    async def _download_model(self, model: ModelInfo, job: DownloadJob) -> None:
        url = model.download_url(self.hf_repo_id)
        final_path = self.models_dir / model.filename
        part_path = final_path.with_suffix(final_path.suffix + ".part")
        client = await self._get_client()
        job.status = JobStatus.DOWNLOADING
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            job.total_bytes = response.headers.get("content-length")
            job.total_bytes = int(job.total_bytes) if job.total_bytes else None
            with part_path.open("wb") as fh:
                async for chunk in response.aiter_bytes(chunk_size=1024 * 1024):
                    if job.cancel_event.is_set():
                        raise asyncio.CancelledError("download cancelled")
                    fh.write(chunk)
                    job.downloaded_bytes += len(chunk)
        part_path.rename(final_path)
        job.status = JobStatus.DONE

    def _cleanup_partial(self, model: ModelInfo) -> None:
        part_path = self.models_dir / (model.filename + ".part")
        if part_path.exists():
            part_path.unlink()
