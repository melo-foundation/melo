#!/usr/bin/env bash
set -euo pipefail
FILE="${1:?usage: $0 <file> <tarball name>}"
NAME="${2:?usage: $0 <file> <tarball name>}"
SUM="$(awk -v f="$NAME" '$2 == f { print $1 }' "$(dirname "$0")/qt-sources.sha256")"
[ -n "$SUM" ] || { echo "FATAL: no pinned SHA-256 for $NAME in scripts/qt-sources.sha256" >&2; exit 1; }
echo "$SUM  $FILE" | sha256sum -c --quiet \
    || { echo "FATAL: $NAME does not match the pinned SHA-256" >&2; exit 1; }
