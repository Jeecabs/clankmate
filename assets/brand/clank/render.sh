#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
blender=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
export TMPDIR=/private/tmp/clank-render
mkdir -p "$TMPDIR"

render() {
  "$blender" -b --factory-startup --python-exit-code 1 -P studio.py -- "$@"
}

render mark all 48
render wide,square,wall,icon 31 40
render plug all 36
render skills,pinned,sealed all 40
uv run --with numpy --with pillow python -B publish.py
