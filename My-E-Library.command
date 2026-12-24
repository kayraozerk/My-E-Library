#!/bin/bash
# Double-click on macOS to open the library.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v uv >/dev/null; then
  echo "Önce uv kurulmalı: https://docs.astral.sh/uv/"
  read -r -p "Kapatmak için Enter'a bas."
  exit 1
fi
exec uv run --no-dev my-e-library
