#!/usr/bin/env bash
set -euo pipefail

APPDIR=${1:?usage: $0 <AppDir> <gst prefix> [<plugin built elsewhere>...]}
PREFIX=${2:?usage: $0 <AppDir> <gst prefix> [<plugin built elsewhere>...]}
shift 2
GLIBC_MAX=${MELO_GLIBC_MAX:-2.35}
bid() { readelf -n "$1" 2>/dev/null | sed -n 's/.*Build ID: //p'; }
bad=0
fail() { echo "check-appimage-gst: $*" >&2; bad=1; }

same() {
	local a b
	a=$(bid "$1"); b=$(bid "$2")
	[ -n "$a" ] && [ "$a" = "$b" ] || fail "${1#"$APPDIR"/} is not the built one (build ID ${a:-none}, want ${b:-none})"
}

n=0
while IFS= read -r f; do
	name=${f##*/}
	case "$name" in
	libgst*-1.0.so*|liborc-*.so*)
		[ -e "$PREFIX/lib/$name" ] || { fail "${f#"$APPDIR"/} is not from the build (the host's GStreamer?)"; continue; }
		same "$f" "$PREFIX/lib/$name" ;;
	*) continue ;;
	esac
	n=$((n + 1))
done < <(find "$APPDIR" -path '*/gstreamer-1.0' -prune -o -type f -print)

plugins=0
for f in "$APPDIR"/usr/lib/gstreamer-1.0/*.so; do
	[ -e "$f" ] || { fail "no plugins in usr/lib/gstreamer-1.0"; break; }
	name=${f##*/}
	if [ -e "$PREFIX/lib/gstreamer-1.0/$name" ]; then
		same "$f" "$PREFIX/lib/gstreamer-1.0/$name"; plugins=$((plugins + 1))
	else
		case " $* " in *" $name "*) ;; *) fail "usr/lib/gstreamer-1.0/$name is not from the build" ;; esac
	fi
done

scanners=$(find "$APPDIR" -type f -name gst-plugin-scanner)
[ -n "$scanners" ] || fail "no gst-plugin-scanner"
for f in $scanners; do same "$f" "$PREFIX/libexec/gstreamer-1.0/gst-plugin-scanner"; done

top=$(find "$APPDIR" -type f -print0 | while IFS= read -r -d '' f; do
	[ "$(head -c4 "$f" | od -An -c | tr -d ' ')" = 177ELF ] || continue
	objdump -T "$f" 2>/dev/null | grep -o 'GLIBC_[0-9][0-9.]*' || true
done | sed 's/GLIBC_//' | sort -uV | tail -1)
if [ -n "$top" ] && [ "$(printf '%s\n%s\n' "$top" "$GLIBC_MAX" | sort -V | tail -1)" != "$GLIBC_MAX" ]; then
	fail "a file needs GLIBC_$top, above the $GLIBC_MAX floor"
fi

[ "$bad" = 0 ] || exit 1
echo "check-appimage-gst: $n libraries and $plugins plugins are the built GStreamer; highest glibc symbol GLIBC_${top:-none}"
