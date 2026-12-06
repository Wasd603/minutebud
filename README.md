# minutebud

Meeting transcript creator built on [whisper.cpp](https://github.com/ggml-org/whisper.cpp),
with speaker identification, GPU acceleration and custom models.
Target languages: **English, Hungarian, Romanian**.

## Backend

Python (FastAPI) service in `backend/` that wraps a locally built `whisper-cli`
binary and manages model downloads in-app from Hugging Face.

### Setup

```bash
pip install -r backend/requirements.txt

# build whisper.cpp (CPU by default; GPU via MINUTEBUD_WHISPER_BACKEND=cuda|vulkan|hip)
backend/scripts/build_whisper.sh

# run the API
uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Interactive API docs are available at `/docs`, and a built-in capture page
at `/capture` records audio in the browser with a selectable source
(**microphone** via `getUserMedia`, **device / tab audio** via
`getDisplayMedia` screen-share audio, or an **imported audio file**) and sends
it straight to `/api/transcribe`.

### Model management (in-app)

Models are downloaded from the `ggerganov/whisper.cpp` Hugging Face repo:

| Endpoint | Description |
| --- | --- |
| `GET /api/models` | Catalog of available models with languages and install status |
| `POST /api/models/{id}/download` | Start a background download (202) |
| `GET /api/models/downloads` | Progress of all downloads |
| `GET /api/models/downloads/{id}` | Progress of one download |
| `POST /api/models/downloads/{id}/cancel` | Cancel a running download |
| `DELETE /api/models/{id}` | Delete an installed model |

Multilingual models (no `.en` suffix) cover `en`/`hu`/`ro`; `.en` models are
English-only.

### Transcription

```bash
curl -X POST http://127.0.0.1:8000/api/transcribe \
  -F file=@meeting.wav \
  -F language=hu \
  -F model=base \
  -F use_gpu=true
```

### Configuration

All settings use the `MINUTEBUD_` env prefix, e.g. `MINUTEBUD_WHISPER_BACKEND=cuda`,
`MINUTEBUD_MODELS_DIR=/data/models`, `MINUTEBUD_USE_GPU=false`,
`MINUTEBUD_WHISPER_BIN=/opt/whisper.cpp/build/bin/whisper-cli`.

### Tests

```bash
cd backend && python -m pytest tests -q
```
