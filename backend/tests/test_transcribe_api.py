import json
from pathlib import Path
from unittest.mock import patch

from app.whisper import WhisperError

FAKE_JSON = {
    "transcription": [
        {"timestamps": {"from": "00:00:00,000", "to": "00:00:02,500"}, "text": " Hello world."},
        {"timestamps": {"from": "00:00:02,500", "to": "00:00:04,000"}, "text": " Második mondat."},
    ]
}


def _fake_run(settings, manager, audio_path, language, model_id, use_gpu=None):
    out = Path(str(audio_path.with_suffix("")) + ".json")
    out.write_text(json.dumps(FAKE_JSON))
    return {
        "text": "Hello world. Második mondat.",
        "segments": [
            {"start": "00:00:00,000", "end": "00:00:02,500", "text": "Hello world."},
            {"start": "00:00:02,500", "end": "00:00:04,000", "text": "Második mondat."},
        ],
        "language": language,
        "model": model_id,
    }


def _install_fake_model(client, model_id="base"):
    manager = client.app.state.manager
    model = manager.model_path(model_id)
    model.parent.mkdir(parents=True, exist_ok=True)
    model.write_bytes(b"fake")
    return model


def test_health(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["languages"] == ["en", "hu", "ro"]
    assert body["whisper_cli"] is None


def test_languages(client):
    resp = client.get("/api/languages")
    assert resp.status_code == 200
    assert resp.json()["languages"] == ["en", "hu", "ro"]


def test_transcribe_success(client):
    _install_fake_model(client)
    with patch("app.whisper.run_transcription", side_effect=_fake_run) as mock_run, patch(
        "app.whisper.binary_available", return_value=True
    ):
        resp = client.post(
            "/api/transcribe",
            files={"file": ("meeting.wav", b"RIFFfake", "audio/wav")},
            data={"language": "hu", "model": "base"},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["language"] == "hu"
    assert body["model"] == "base"
    assert "Hello world" in body["text"]
    assert len(body["segments"]) == 2
    assert mock_run.called


def test_transcribe_bad_language(client):
    resp = client.post(
        "/api/transcribe",
        files={"file": ("meeting.wav", b"RIFF", "audio/wav")},
        data={"language": "de", "model": "base"},
    )
    assert resp.status_code == 400


def test_transcribe_bad_extension(client):
    resp = client.post(
        "/api/transcribe",
        files={"file": ("notes.txt", b"hello", "text/plain")},
        data={"language": "en", "model": "base"},
    )
    assert resp.status_code == 400


def test_transcribe_model_not_downloaded(client):
    with patch("app.whisper.binary_available", return_value=True):
        resp = client.post(
            "/api/transcribe",
            files={"file": ("meeting.wav", b"RIFF", "audio/wav")},
            data={"language": "en", "model": "base"},
        )
    assert resp.status_code == 400
    assert "not downloaded" in resp.json()["detail"]


def test_transcribe_binary_missing_503(client, settings):
    _install_fake_model(client)
    resp = client.post(
        "/api/transcribe",
        files={"file": ("meeting.wav", b"RIFF", "audio/wav")},
        data={"language": "ro", "model": "base"},
    )
    assert resp.status_code == 503
    assert "build_whisper.sh" in resp.json()["detail"]


def test_run_transcription_unsupported_language_raises(tmp_path):
    from app.config import Settings
    from app.model_manager import ModelManager
    from app.whisper import run_transcription

    s = Settings(models_dir=tmp_path / "m", whisper_bin=tmp_path / "bin")
    m = ModelManager(tmp_path / "m", "ggerganov/whisper.cpp")
    try:
        run_transcription(s, m, tmp_path / "a.wav", "de", "base")
        assert False, "expected WhisperError"
    except WhisperError:
        pass


def test_capture_page_served(client):
    resp = client.get("/capture")
    assert resp.status_code == 200
    assert "audio source" in resp.text.lower()
    assert 'value="microphone"' in resp.text
    assert 'value="device"' in resp.text


def test_capture_page_includes_file_import(client):
    resp = client.get("/capture")
    assert resp.status_code == 200
    assert 'value="file"' in resp.text
    assert 'type="file" id="file"' in resp.text


def test_capture_page_links_static_assets(client):
    resp = client.get("/capture")
    assert resp.status_code == 200
    assert 'href="/static/app.css"' in resp.text
    assert 'src="/static/app.js"' in resp.text


def test_static_assets_served(client):
    for name, ctype in (("app.css", "text/css"), ("app.js", "javascript")):
        resp = client.get("/static/" + name)
        assert resp.status_code == 200
        assert ctype in resp.headers["content-type"]


def test_frontend_handles_model_downloads(client):
    resp = client.get("/static/app.js")
    assert "downloads" in resp.text
    assert "cancel" in resp.text


def _save_meeting(client, name="meeting.webm"):
    resp = client.post("/api/meetings", files={"file": (name, b"RIFF-data", "audio/webm")})
    assert resp.status_code == 201
    return resp.json()


def test_save_and_list_meetings(client):
    saved = _save_meeting(client, "meeting.webm")
    assert saved["filename"].endswith("-meeting.webm")
    resp = client.get("/api/meetings")
    assert resp.status_code == 200
    assert [m["id"] for m in resp.json()["meetings"]] == [saved["id"]]
    assert resp.json()["meetings"][0]["size_bytes"] > 0


def test_save_meeting_rejects_bad_type(client):
    resp = client.post("/api/meetings", files={"file": ("notes.txt", b"x", "text/plain")})
    assert resp.status_code == 400


def test_meeting_audio_served(client):
    saved = _save_meeting(client)
    resp = client.get("/api/meetings/" + saved["id"] + "/audio")
    assert resp.status_code == 200
    assert resp.content == b"RIFF-data"


def test_meeting_audio_rejects_traversal(client):
    resp = client.get("/api/meetings/..%2F..%2Fetc%2Fpasswd/audio")
    assert resp.status_code == 404


def test_transcribe_meeting_on_demand(client, settings):
    saved = _save_meeting(client)
    _install_fake_model(client)
    with patch("app.whisper.run_transcription", side_effect=_fake_run) as mock_run, patch(
        "app.whisper.binary_available", return_value=True
    ):
        resp = client.post(
            "/api/meetings/" + saved["id"] + "/transcribe",
            data={"language": "ro", "model": "base"},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["id"] == saved["id"]
    assert body["language"] == "ro"
    assert "Hello world" in body["text"]
    assert mock_run.called
    assert (settings.recordings_dir / saved["id"]).with_suffix(".txt").is_file()


def test_transcribe_meeting_unknown_id_404(client):
    resp = client.post(
        "/api/meetings/nope.webm/transcribe",
        data={"language": "en", "model": "base"},
    )
    assert resp.status_code == 404


def test_delete_meeting(client, settings):
    saved = _save_meeting(client)
    resp = client.delete("/api/meetings/" + saved["id"])
    assert resp.status_code == 200
    assert (settings.recordings_dir / saved["id"]).exists() is False
    resp = client.get("/api/meetings")
    assert resp.json()["meetings"] == []


def test_capture_page_has_record_button_and_timer(client):
    resp = client.get("/capture")
    assert resp.status_code == 200
    assert 'id="start"' in resp.text
    assert 'id="timer"' in resp.text
    assert "Meetings" in resp.text


def test_meeting_metadata_rename_language_tags(client):
    saved = _save_meeting(client, "meeting.webm")
    resp = client.patch(
        "/api/meetings/" + saved["id"],
        json={"name": "Weekly sync", "language": "hu", "tags": ["Team", " weekly ", "Team", ""]},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["name"] == "Weekly sync"
    assert body["language"] == "hu"
    assert body["tags"] == ["Team", "weekly"]

    resp = client.get("/api/meetings")
    entry = [m for m in resp.json()["meetings"] if m["id"] == saved["id"]][0]
    assert entry["name"] == "Weekly sync"
    assert entry["tags"] == ["Team", "weekly"]

    detail = client.get("/api/meetings/" + saved["id"]).json()
    assert detail["name"] == "Weekly sync"
    assert detail["language"] == "hu"
    assert detail["transcript"] is None


def test_meeting_metadata_bad_language(client):
    saved = _save_meeting(client)
    resp = client.patch("/api/meetings/" + saved["id"], json={"language": "de"})
    assert resp.status_code == 400


def test_save_recording_with_tags_and_name(client):
    resp = client.post(
        "/api/meetings",
        files={"file": ("board.webm", b"RIFF-data", "audio/webm")},
        data={"name": "Board meeting", "tags": "board,  q1 ,board"},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["name"] == "Board meeting"
    assert body["tags"] == ["board", "q1"]


def test_meeting_transcript_persisted(client, settings):
    saved = _save_meeting(client)
    _install_fake_model(client)
    with patch("app.whisper.run_transcription", side_effect=_fake_run), patch(
        "app.whisper.binary_available", return_value=True
    ):
        resp = client.post(
            "/api/meetings/" + saved["id"] + "/transcribe",
            data={"language": "ro", "model": "base"},
        )
    assert resp.status_code == 200
    detail = client.get("/api/meetings/" + saved["id"]).json()
    assert detail["transcript"]["language"] == "ro"
    assert "Hello world" in detail["transcript"]["text"]


def test_delete_meeting_removes_metadata(client, settings):
    saved = _save_meeting(client)
    client.patch("/api/meetings/" + saved["id"], json={"tags": ["x"]})
    resp = client.delete("/api/meetings/" + saved["id"])
    assert resp.status_code == 200
    leftovers = [p.name for p in settings.recordings_dir.iterdir()]
    assert leftovers == []


def test_notes_config_without_key(client):
    resp = client.get("/api/notes/config")
    assert resp.status_code == 200
    assert resp.json() == {"api_key_set": False, "default_model": "openai/gpt-4o-mini"}


def test_notes_api_key_stored_safely(client, settings):
    resp = client.put(
        "/api/notes/config/api-key", json={"api_key": "sk-or-test-123"}
    )
    assert resp.status_code == 200
    assert resp.json() == {"api_key_set": True}
    key_file = settings.openrouter_key_file
    assert key_file.read_text().strip() == "sk-or-test-123"
    assert (key_file.stat().st_mode & 0o777) == 0o600
    resp = client.get("/api/notes/config")
    assert "sk-or-test-123" not in resp.text
    assert resp.json()["api_key_set"] is True
    resp = client.delete("/api/notes/config/api-key")
    assert resp.json() == {"api_key_set": False}
    assert not settings.openrouter_key_file.exists()


def test_notes_models_endpoint(client):
    with patch("app.routers.notes.list_models") as mock_models:
        mock_models.return_value = [
            {"id": "openai/gpt-4o-mini", "name": "GPT-4o mini"},
            {"id": "a/b", "name": "A B"},
        ]
        resp = client.get("/api/notes/models")
    assert resp.status_code == 200
    assert [m["id"] for m in resp.json()["models"]] == ["openai/gpt-4o-mini", "a/b"]
    assert resp.json()["default"] == "openai/gpt-4o-mini"


def test_generate_notes_success(client, settings):
    saved = _save_meeting(client)
    client.patch("/api/meetings/" + saved["id"], json={"language": "hu"})
    client.put("/api/notes/config/api-key", json={"api_key": "sk-or-test-123"})
    with patch("app.whisper.run_transcription", side_effect=_fake_run), patch(
        "app.whisper.binary_available", return_value=True
    ):
        client.post(
            "/api/meetings/" + saved["id"] + "/transcribe",
            data={"language": "hu", "model": "base"},
        )
    with patch("app.routers.meetings.generate_notes") as mock_gen:
        mock_gen.return_value = {"notes": "# Summary\nRendben.", "model": "x/y", "language": "hu"}
        resp = client.post(
            "/api/meetings/" + saved["id"] + "/notes",
            json={"model": "x/y"},
        )
    assert resp.status_code == 200
    assert resp.json()["notes"].startswith("# Summary")
    args = mock_gen.call_args.args
    assert args[3] == "hu"
    assert args[4] == "x/y"
    detail = client.get("/api/meetings/" + saved["id"]).json()
    assert detail["notes"]["notes"].startswith("# Summary")
    assert detail["notes_configured"] is True


def test_generate_notes_no_key_400(client):
    saved = _save_meeting(client)
    resp = client.post("/api/meetings/" + saved["id"] + "/notes", json={})
    assert resp.status_code == 400
    assert "API key" in resp.json()["detail"]


def test_generate_notes_no_transcript_400(client):
    saved = _save_meeting(client)
    client.put("/api/notes/config/api-key", json={"api_key": "sk-or-test-123"})
    resp = client.post("/api/meetings/" + saved["id"] + "/notes", json={})
    assert resp.status_code == 400
    assert "transcript" in resp.json()["detail"]


def test_generate_notes_unknown_meeting_404(client):
    resp = client.post("/api/meetings/nope.webm/notes", json={})
    assert resp.status_code == 404


def test_openrouter_error_propagates(client):
    from app.openrouter import OpenRouterError

    saved = _save_meeting(client)
    client.put("/api/notes/config/api-key", json={"api_key": "sk-or-test-123"})
    with patch("app.whisper.run_transcription", side_effect=_fake_run), patch(
        "app.whisper.binary_available", return_value=True
    ):
        client.post(
            "/api/meetings/" + saved["id"] + "/transcribe",
            data={"language": "en", "model": "base"},
        )
    with patch("app.routers.meetings.generate_notes") as mock_gen:
        mock_gen.side_effect = OpenRouterError("OpenRouter rejected the API key", status=401)
        resp = client.post("/api/meetings/" + saved["id"] + "/notes", json={})
    assert resp.status_code == 401


def test_frontend_includes_markdown_renderer(client):
    resp = client.get("/static/app.js")
    assert resp.status_code == 200
    assert "function renderMarkdown" in resp.text
    assert "function escapeHtml" in resp.text
    assert ".innerHTML = renderMarkdown" in resp.text


def test_desktop_main_is_self_contained(client):
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent.parent
    main_js = (root / "desktop" / "main.js").read_text(encoding="utf-8")
    assert "uvicorn" not in main_js
    assert "127.0.0.1" not in main_js
    assert "localhost" not in main_js
    assert "minutebud:request" in main_js
    assert "app://static/index.html" in main_js
    assert "requestSingleInstanceLock" in main_js
    api_js = (root / "desktop" / "lib" / "api.js").read_text(encoding="utf-8")
    for route in (
        "GET /api/meetings",
        "POST /api/meetings",
        "PATCH",
        "DELETE",
        "/transcribe",
        "/notes",
        "GET /api/models",
        "/download",
        "/cancel",
        "GET /api/notes/models",
        "PUT /api/notes/config/api-key",
    ):
        assert route in api_js, route


def test_desktop_settings_wiring(client):
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent.parent
    api_js = (root / "desktop" / "lib" / "api.js").read_text(encoding="utf8")
    assert "GET /api/app-settings" in api_js
    assert "PUT /api/app-settings" in api_js
    config_js = (root / "desktop" / "lib" / "config.js").read_text(encoding="utf8")
    assert "function setDataDir" in config_js
    assert "settings.json" in config_js
    preload_js = (root / "desktop" / "preload.js").read_text(encoding="utf8")
    assert "pickFolder" in preload_js
    main_js = (root / "desktop" / "main.js").read_text(encoding="utf8")
    assert "minutebud:pickFolder" in main_js
    app_js = (root / "backend" / "app" / "static" / "app.js").read_text(encoding="utf8")
    assert "GET /api/app-settings" in app_js
    assert "PUT /api/app-settings" in app_js
    index_html = (root / "backend" / "app" / "static" / "index.html").read_text(encoding="utf8")
    assert 'id="settings-data-dir"' in index_html
    assert 'id="settings-browse"' in index_html
