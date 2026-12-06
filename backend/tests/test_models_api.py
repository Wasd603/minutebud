import asyncio

import httpx
import pytest

from app.catalog import MODEL_CATALOG, get_model
from app.model_manager import JobStatus, ModelManager


def test_catalog_lists_models_with_languages(client):
    resp = client.get("/api/models")
    assert resp.status_code == 200
    models = resp.json()["models"]
    assert len(models) == len(MODEL_CATALOG)
    by_id = {m["id"]: m for m in models}
    assert set(by_id["base"]["languages"]) == {"en", "hu", "ro"}
    assert by_id["base.en"]["languages"] == ["en"]
    assert all(m["installed"] is False for m in models)


def test_unknown_model_download_404(client):
    resp = client.post("/api/models/nope/download")
    assert resp.status_code == 404


def test_download_status_unknown_404(client):
    assert client.get("/api/models/downloads/nope").status_code == 404


def test_delete_not_installed_404(client):
    assert client.delete("/api/models/base").status_code == 404


def test_download_endpoint_starts_job(client):
    resp = client.post("/api/models/tiny/download")
    assert resp.status_code == 202
    assert resp.json()["job"]["status"] in ("queued", "downloading")
    jobs = client.get("/api/models/downloads").json()["jobs"]
    assert any(j["model_id"] == "tiny" for j in jobs)


def _fake_payload(size=5 * 1024 * 1024, chunk=64 * 1024):
    data = b"x" * size

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"content-length": str(size)},
            content=data,
        )

    return handler


def test_manager_download_success(tmp_path):
    client = httpx.AsyncClient(transport=httpx.MockTransport(_fake_payload()))
    manager = ModelManager(tmp_path / "models", "ggerganov/whisper.cpp", client=client)
    job = asyncio.run(manager.download("tiny"))
    assert job.status == JobStatus.DONE
    assert job.total_bytes == 5 * 1024 * 1024
    assert job.downloaded_bytes == 5 * 1024 * 1024
    assert manager.is_installed("tiny")
    assert manager.list_installed() == ["ggml-tiny.bin"]


def test_manager_download_failure_cleans_partial(tmp_path):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, content=b"not found")

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    manager = ModelManager(tmp_path / "models", "ggerganov/whisper.cpp", client=client)
    job = asyncio.run(manager.download("base"))
    assert job.status == JobStatus.FAILED
    assert job.error
    assert not manager.is_installed("base")
    assert not list((tmp_path / "models").glob("*.part"))


def test_manager_cancel_mid_download(tmp_path):
    chunk = b"y" * (1024 * 1024)
    sent = {"n": 0}

    async def stream():
        for _ in range(100):
            sent["n"] += 1
            await asyncio.sleep(0.005)
            yield chunk

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-length": str(100 * len(chunk))}, content=stream())

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    manager = ModelManager(tmp_path / "models", "ggerganov/whisper.cpp", client=client)

    async def run():
        task = asyncio.create_task(manager.download("small"))
        await asyncio.sleep(0.05)
        assert manager.cancel("small")
        job = await task
        return job

    job = asyncio.run(run())
    assert job.status == JobStatus.CANCELLED
    assert sent["n"] < 100
    assert not manager.is_installed("small")


def test_manager_delete(tmp_path):
    client = httpx.AsyncClient(transport=httpx.MockTransport(_fake_payload(size=1024)))
    manager = ModelManager(tmp_path / "models", "ggerganov/whisper.cpp", client=client)
    asyncio.run(manager.download("tiny"))
    assert manager.delete("tiny") is True
    assert not manager.is_installed("tiny")
    assert manager.delete("tiny") is False


def test_get_model():
    assert get_model("large-v3").filename == "ggml-large-v3.bin"
    assert get_model("missing") is None


@pytest.mark.parametrize("model_id", [m.id for m in MODEL_CATALOG])
def test_catalog_urls(model_id):
    model = get_model(model_id)
    assert model.download_url("ggerganov/whisper.cpp").startswith(
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-"
    )
