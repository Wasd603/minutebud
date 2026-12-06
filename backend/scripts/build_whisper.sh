#!/usr/bin/env bash
# Clone and build whisper.cpp (whisper-cli target).
# Backend selection via MINUTEBUD_WHISPER_BACKEND: cpu (default) | cuda | vulkan | metal | hip
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(dirname "$SCRIPT_DIR")"
REPO_URL="${MINUTEBUD_WHISPER_REPO:-https://github.com/ggml-org/whisper.cpp}"
BACKEND="${MINUTEBUD_WHISPER_BACKEND:-cpu}"
SRC_DIR="$BACKEND_DIR/vendor/whisper.cpp"
BUILD_DIR="$SRC_DIR/build"
JOBS="${MINUTEBUD_BUILD_JOBS:-$(nproc 2>/dev/null || echo 4)}"

case "$BACKEND" in
  cpu)    EXTRA_FLAGS=(-DGGML_NATIVE=ON) ;;
  cuda)   EXTRA_FLAGS=(-DGGML_CUDA=ON) ;;
  vulkan) EXTRA_FLAGS=(-DGGML_VULKAN=ON) ;;
  metal)  EXTRA_FLAGS=(-DGGML_METAL=ON) ;;
  hip)    EXTRA_FLAGS=(-DGGML_HIP=ON) ;;
  *) echo "error: unknown backend '$BACKEND' (cpu|cuda|vulkan|metal|hip)" >&2; exit 1 ;;
esac

if [ ! -d "$SRC_DIR/.git" ]; then
  echo "Cloning whisper.cpp from $REPO_URL ..."
  git clone --depth 1 "$REPO_URL" "$SRC_DIR"
fi

echo "Configuring whisper.cpp (backend=$BACKEND) ..."
cmake -S "$SRC_DIR" -B "$BUILD_DIR" \
  -DCMAKE_BUILD_TYPE=Release \
  -DWHISPER_BUILD_EXAMPLES=ON \
  -DWHISPER_BUILD_TESTS=OFF \
  -DWHISPER_BUILD_SERVER=OFF \
  "${EXTRA_FLAGS[@]}"

echo "Building whisper-cli with $JOBS jobs ..."
cmake --build "$BUILD_DIR" --target whisper-cli -j "$JOBS"

echo "Done: $BUILD_DIR/bin/whisper-cli"
