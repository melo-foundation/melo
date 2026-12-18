#!/usr/bin/env bash
set -euo pipefail
db=()
if [ "${1:-}" = -d ]; then db=(--database="$2"); shift 2; fi
[ $# -gt 0 ] || { echo "usage: $0 [-d DATABASE_DIR] FILE..." >&2; exit 2; }

W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
fail=0
n=0
for f in "$@"; do
  [ -e "$f" ] || { echo "::error::$f is missing"; fail=1; continue; }
  [ -f "$f" ] || continue
  f=$(realpath "$f")
  n=$((n + 1)); d="$W/$n-$(basename "$f")"; mkdir -p "$d"
  ok=1 unpacked=1
  case "$f" in
    *.AppImage)
      shoff=$(od -An -t u8 -j 40 -N 8 "$f" | tr -d ' ')
      shentsize=$(od -An -t u2 -j 58 -N 2 "$f" | tr -d ' ')
      shnum=$(od -An -t u2 -j 60 -N 2 "$f" | tr -d ' ')
      off=$((shoff + shentsize * shnum))
      magic=$(dd if="$f" bs=1 skip="$off" count=6 2>/dev/null | tr -dc 'A-Za-z')
      case "$magic" in
        hsqs*) unsquashfs -q -n -no-xattrs -o "$off" -d "$d/fs" "$f" >/dev/null || ok=0 ;;
        DWARFS) dwarfsextract -i "$f" -O "$off" -o "$d" --log-level=warn || ok=0 ;;
        *) echo "::error::$f: no SquashFS or DwarFS image at offset $off"; ok=0 ;;
      esac ;;
    *.deb) dpkg-deb -x "$f" "$d" || ok=0 ;;
    *.rpm) (cd "$d" && rpm2cpio "$f" | cpio -idm --quiet --no-absolute-filenames) || ok=0 ;;
    *.pkg.tar.zst) tar --zstd -xf "$f" -C "$d" || ok=0 ;;
    *.zip) unzip -q "$f" -d "$d" || ok=0 ;;
    *) unpacked=0 ;;
  esac
  if [ "$ok" = 0 ]; then echo "::error::$(basename "$f") does not unpack"; fail=1; fi
  [ "$unpacked" = 0 ] || echo "$(basename "$f"): $(find "$d" -type f | wc -l) files unpacked"
done

set +e
clamscan "${db[@]}" --recursive --infected --stdout \
  --max-filesize=2047M --max-scansize=4000M --max-files=1000000 \
  "$@" "$W"
rc=$?
set -e
case $rc in
  0) ;;
  1) echo "::error::ClamAV flagged a release file"; fail=1 ;;
  *) echo "::error::ClamAV could not scan every file (exit $rc)"; fail=1 ;;
esac
exit "$fail"
