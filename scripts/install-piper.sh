#!/usr/bin/env bash
# Installs the Piper fallback voice (offline text-to-speech) so a Reel always has speech if ElevenLabs is out of credits.
set -euo pipefail
pip install --quiet --break-system-packages piper-tts 2>/dev/null || pip install --quiet piper-tts
mkdir -p "$HOME/.piper"
if [ ! -f "$HOME/.piper/en_AU.onnx" ]; then
  base="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alan/low"
  curl -fsSL "$base/en_GB-alan-low.onnx" -o "$HOME/.piper/en_AU.onnx" || echo "piper voice download failed; the pipeline will fall back to music + captions"
  curl -fsSL "$base/en_GB-alan-low.onnx.json" -o "$HOME/.piper/en_AU.onnx.json" || true
fi
echo "PIPER_MODEL=$HOME/.piper/en_AU.onnx" >> "${GITHUB_ENV:-/dev/null}"
