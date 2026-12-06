# minutebud

Meeting transcript creator built on [whisper.cpp](https://github.com/ggml-org/whisper.cpp),
with speaker identification, GPU acceleration and custom models.
Target languages: **English, Hungarian, Romanian**.

## Desktop app (Electron)

`desktop/` is a fully self-contained desktop app — no localhost server,
no port, no Python at runtime. The Electron main process *is* the
backend (Node): it invokes the whisper-cli binary, downloads models
from Hugging Face with progress, manages meetings on disk and calls
OpenRouter, all in-process. The UI loads via a custom `app://` scheme
and talks to the main process over IPC (`preload.js`), so nothing ever
listens on `127.0.0.1` or any other address.

### Run from the repo

```bash
# one-time setup: build whisper.cpp (needed for transcription)
backend/scripts/build_whisper.sh
cd desktop && npm install

npm start
```

### Package installers (AppImage / Windows / macOS)

```bash
backend/scripts/build_whisper.sh   # bundles whisper-cli into the package
cd desktop && npm run dist
```

The AppImage (installable e.g. with Gear Lever) opens the GUI directly.
Whisper models can be downloaded from the Models tab inside the app.

The save location is user-configurable in the app: the desktop app has
a **Settings** tab where any writable folder can be chosen (native
folder picker or a typed path). The choice is persisted in
`settings.json` in the OS user-data dir, applied immediately, and
existing data (models, recordings, API key) is moved to the new
location. Unwritable locations are rejected with a clear error. This
matters because a packaged AppImage is read-only — the default data
location for packaged apps is the OS user-data dir (e.g.
`~/.local/share/minutebud` on Linux), and the Settings tab lets you
point it anywhere else.

Environment overrides (all optional): `MINUTEBUD_WHISPER_BIN`,
`MINUTEBUD_MODELS_DIR`, `MINUTEBUD_RECORDINGS_DIR`,
`MINUTEBUD_OPENROUTER_KEY_FILE`, `MINUTEBUD_DATA_DIR` (root for all
data in packaged apps), `MINUTEBUD_NOTES_MODEL`,
`MINUTEBUD_OPENROUTER_API_KEY`, plus the usual GPU/thread settings.

The Python backend in `backend/` remains the server/CLI version of the
same functionality and shares the data formats (`.meta.json`,
`.transcript.json`, `.notes.json` sidecars).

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

Interactive API docs are available at `/docs`.

## Frontend

A deliberately lightweight web UI is served by the backend at `/capture` —
plain HTML/CSS/JS in `backend/app/static/` with no framework, no build step,
and no npm dependencies.

- **Record**: microphone (`getUserMedia`), device / tab audio
  (`getDisplayMedia` screen-share audio), or an imported audio file. A live
  timer shows the recording length; an optional name and tags can be set
  before recording. On stop the recording is saved to the server-side cache
  and no transcription runs automatically.
- **Meetings**: saved recordings, filterable by tag. Clicking a meeting
  opens its detail view: rename, set language and tags, transcribe on
  demand, view the persisted transcript with copy / `.txt` / `.srt`
  export, and a placeholder for AI meeting notes.
- **Models**: install, cancel, and delete whisper models in-app, with live
  download progress.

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

### Meetings (recording cache)

Recordings are cached in a configurable directory
(`MINUTEBUD_RECORDINGS_DIR`, default `backend/data/recordings`) and can be
transcribed on demand at any time:

| Endpoint | Description |
| --- | --- |
| `POST /api/meetings` | Save an uploaded recording to the cache (optional name / language / tags) |
| `GET /api/meetings` | List cached recordings with metadata |
| `GET /api/meetings/{id}` | Meeting detail incl. persisted transcript |
| `PATCH /api/meetings/{id}` | Rename, set language and tags |
| `GET /api/meetings/{id}/audio` | Download / stream a recording |
| `POST /api/meetings/{id}/transcribe` | Transcribe on demand (saves `.txt` and `.transcript.json` next to it) |
| `DELETE /api/meetings/{id}` | Delete a recording with its metadata and transcript |

Metadata (display name, language, tags) is stored in a `<id>.meta.json`
sidecar; the last transcription result in `<id>.transcript.json` and the
AI meeting notes in `<id>.notes.json`.

### AI meeting notes (OpenRouter)

Notes are generated from the meeting transcript through
[OpenRouter](https://openrouter.ai). The API key is read from the
`MINUTEBUD_OPENROUTER_API_KEY` environment variable; if unset, a key can
be saved once from the meeting detail view (`PUT /api/notes/config/api-key`)
and is stored locally in `backend/data/.openrouter_key` with `0600`
permissions (the directory is gitignored). The key is never returned by
any endpoint — only whether one is configured.

| Endpoint | Description |
| --- | --- |
| `GET /api/notes/config` | Whether an API key is configured and the default model |
| `PUT /api/notes/config/api-key` | Store an API key locally |
| `DELETE /api/notes/config/api-key` | Remove the locally stored key |
| `GET /api/notes/models` | Available OpenRouter models |
| `POST /api/meetings/{id}/notes` | Generate notes (saves `<id>.notes.json` next to the recording) |

Model selection happens in the meeting detail view (dropdown from the
OpenRouter catalog, or a custom model id); the default is configurable
via `MINUTEBUD_NOTES_MODEL` (default `openai/gpt-4o-mini`). Notes are
written in the transcript's language.

### Configuration

All settings use the `MINUTEBUD_` env prefix, e.g. `MINUTEBUD_WHISPER_BACKEND=cuda`,
`MINUTEBUD_MODELS_DIR=/data/models`,
`MINUTEBUD_RECORDINGS_DIR=/data/recordings`, `MINUTEBUD_USE_GPU=false`,
`MINUTEBUD_WHISPER_BIN=/opt/whisper.cpp/build/bin/whisper-cli`.

### Tests

```bash
cd backend && python -m pytest tests -q
```
