#!/usr/bin/env bash
set -euo pipefail

USAGE="usage: $0 <version> <sha256> <plugin dir> <licence dir> [<ffmpeg prefix>]"
VER=${1:?$USAGE}
SHA256=${2:?$USAGE}
PLUGINS=${3:?$USAGE}
LICENCES=${4:?$USAGE}
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FF=$(cd "${5:-$ROOT/vendor/ffmpeg}" && pwd)
[ -f "$FF/lib/libavcodec.a" ] || { echo "no $FF/lib/libavcodec.a: run scripts/build-ffmpeg.sh first" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
curl -fsSL --retry 5 --retry-all-errors -o "$WORK/gst-libav.tar.xz" \
    "https://gstreamer.freedesktop.org/src/gst-libav/gst-libav-$VER.tar.xz"
echo "$SHA256  $WORK/gst-libav.tar.xz" | sha256sum -c --quiet \
    || { echo "FATAL: gst-libav-$VER.tar.xz does not match the given SHA-256" >&2; exit 1; }
tar -xJf "$WORK/gst-libav.tar.xz" -C "$WORK"

mkdir "$WORK/pc"
for pc in "$FF"/lib/pkgconfig/*.pc; do
    sed -e "s|^prefix=.*|prefix=$FF|" -e "s|^libdir=.*|libdir=$FF/lib|" \
        -e "s|^includedir=.*|includedir=$FF/include|" "$pc" > "$WORK/pc/${pc##*/}"
done

PKG_CONFIG_PATH="$WORK/pc${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}" meson setup "$WORK/build" "$WORK/gst-libav-$VER" \
    --buildtype=release -Ddoc=disabled -Dtests=disabled \
    -Dc_link_args="-Wl,--exclude-libs,ALL -Wl,-Bsymbolic"
ninja -C "$WORK/build"
if ldd "$WORK/build/ext/libav/libgstlibav.so" | grep -E 'lib(avcodec|avformat|avutil|avfilter|swresample)\.so'; then
    echo "FATAL: libgstlibav.so links a shared FFmpeg, not melo's" >&2; exit 1
fi
mkdir -p "$PLUGINS" "$LICENCES"
strip -o "$PLUGINS/libgstlibav.so" "$WORK/build/ext/libav/libgstlibav.so"
cp "$WORK/gst-libav-$VER/COPYING" "$LICENCES/gst-libav-COPYING"
echo "built $PLUGINS/libgstlibav.so ($(du -h "$PLUGINS/libgstlibav.so" | cut -f1)) for GStreamer $VER"
