# minutebud

Meeting transcript creator built on [whisper.cpp](https://github.com/ggml-org/whisper.cpp),
with speaker-ready segments, GPU acceleration and custom models.
Target languages: **English, Hungarian, Romanian**.

Self-contained **desktop app** (Electron): the main process *is* the
backend — it invokes whisper-cli, downloads models from Hugging Face,
manages meetings on disk and calls OpenRouter. No localhost server, no
port, no Python at runtime. The UI (plain HTML/CSS/JS in
`desktop/static/`, no framework) loads via a custom `app://` scheme and
talks to the main process over IPC.

## Features

- **Record** — microphone, desktop (system) audio, **desktop + microphone
  simultaneously**, or imported audio files; live recording timer;
  optional name and tags before recording; saved to the configurable
  save location, never transcribed automatically

  System-audio loopback is captured natively (no virtual audio driver)
  via `session.setDisplayMediaRequestHandler` with Chromium loopback
  feature flags. Platform support: Windows, macOS 13+ (Screen Recording
  permission required), Linux/X11 with PulseAudio. On Wayland without
  PipeWire screen-audio, desktop audio is unavailable and the app says
  so explicitly — use the microphone there. For **desktop + microphone**,
  both streams are merged through a Web Audio graph so one recording
  contains both.
- **Meetings** — saved recordings with tag filter; click one to open
  the detail view: rename, language, tags, on-demand transcription,
  timestamped transcript with copy / `.txt` / `.srt` export
- **AI meeting notes** — generated from the transcript via
  [OpenRouter](https://openrouter.ai) with model selection (catalog
  dropdown or custom id); structured Summary / Key points /
  Discussion and conclusions (per-point table) / Action items / Open
  questions; rendered as markdown; API key stored with `0600`
  permissions and never echoed back
- **Models** — install / cancel / delete whisper models with live
  download progress
- **Settings** — custom save location for everything (recordings,
  models, API key) via a native folder picker or typed path; applied
  immediately with existing data moved; persisted in `settings.json`
  (important because a packaged AppImage is read-only)

## Setup (from source)

```bash
# one-time: build whisper.cpp (CPU by default; GPU via MINUTEBUD_WHISPER_BACKEND=cuda|vulkan|hip)
desktop/scripts/build_whisper.sh

cd desktop
npm install
npm start
```

## Package installers

```bash
desktop/scripts/build_whisper.sh   # bundles whisper-cli into the package
cd desktop && npm run dist
```

Builds a Linux AppImage (installable e.g. with Gear Lever), a Windows
installer or a macOS dmg. Packaged apps default their data to the OS
user-data dir (e.g. `~/.local/share/minutebud`); the Settings tab lets
you point it anywhere writable.

## Tests

```bash
cd desktop && npm test
```

## Configuration (optional environment overrides)

| Variable | Purpose |
| --- | --- |
| `MINUTEBUD_WHISPER_BIN` | Path to a prebuilt `whisper-cli` binary |
| `MINUTEBUD_WHISPER_BACKEND` | cpu (default) / cuda / vulkan / metal / hip, for the build script |
| `MINUTEBUD_DATA_DIR` | Root for all data (takes priority over the Settings tab) |
| `MINUTEBUD_MODELS_DIR` / `MINUTEBUD_RECORDINGS_DIR` / `MINUTEBUD_OPENROUTER_KEY_FILE` | Fine-grained paths |
| `MINUTEBUD_OPENROUTER_API_KEY` | API key from the environment (disables in-app key storage) |
| `MINUTEBUD_NOTES_MODEL` | Default notes model (default `openai/gpt-4o-mini`) |
| `MINUTEBUD_USE_GPU`, `MINUTEBUD_THREADS` | whisper-cli GPU flag and thread count |

## Storage layout

Data lives in the save location (Settings tab) with `.meta.json`
(name, language, tags), `.transcript.json`, `.txt` and `.notes.json`
sidecars next to each recording.
