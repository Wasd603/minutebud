#!/usr/bin/env bash
set -e
APPDIR="${APPDIR:-$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)}"
export MINUTEBUD_WHISPER_BIN="$APPDIR/usr/bin/whisper-cli"
export MINUTEBUD_MODELS_DIR="${MINUTEBUD_MODELS_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/minutebud/models}"
mkdir -p "$MINUTEBUD_MODELS_DIR"
exec "$APPDIR/usr/bin/python3.10" -m uvicorn app.main:app --host 127.0.0.1 --port 8000 "$@"
