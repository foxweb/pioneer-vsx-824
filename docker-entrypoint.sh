#!/bin/sh
set -e
if [ -z "${RECEIVER_HOST:-}" ]; then
  echo "RECEIVER_HOST is required (copy .env.example to .env)" >&2
  exit 1
fi
exec python3 /app/bridge.py \
  --receiver "${RECEIVER_HOST}" \
  --receiver-port "${RECEIVER_PORT:-8102}" \
  --listen "${LISTEN:-0.0.0.0}" \
  --port "${PORT:-8765}"
