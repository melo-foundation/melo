#!/bin/bash
set -e
QSB="${QSB:-/usr/lib64/qt6/bin/qsb}"
cd "$(dirname "$0")"
for f in *.frag.in; do
  base="${f%.frag.in}"
  awk '/^\/\/COMMON\/\/$/ { while ((getline line < "common.glsl") > 0) print line; next } { print }' "$f" > "$base.tmp.frag"
  "$QSB" --glsl "300 es,120,150" --hlsl 50 --msl 12 -o "$base.frag.qsb" "$base.tmp.frag"
  rm "$base.tmp.frag"
  echo "built $base.frag.qsb"
done
