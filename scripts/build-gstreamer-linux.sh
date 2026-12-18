#!/usr/bin/env bash
set -euo pipefail

GST_VERSION=1.28.9
GST_SHA256=6dbf744f583131a34845cc641e803843766a9ba80ce00378a9043fd6d8d5fb38
GST_BASE_SHA256=c1fda668b520e6aef763c0eb962c032c9fe52bce322e8b00c69b4e9e847bddc1
GST_GOOD_SHA256=e518cd97483706a252e95e60312a22d23dec6f5e7673af6f5bde719c3a9ca7f4
GST_BAD_SHA256=4a4e0b7bf84f868378c48f143a7ac3a98923b488a5b74f1a35ba46bc3c43f6b1
GST_UGLY_SHA256=550a52536962186f5488e06b5c08f31ae0f18400aee32a3385156d31cb4b1189
GST_LIBAV_SHA256=4b3df21fa70972a80891d2298cf32c14a62c3db4483d545c7ac018230399186b
ORC_VERSION=0.4.41
ORC_SHA256=cb1bfd4f655289cd39bc04642d597be9de5427623f0861c1fc19c08d98467fa2

PLUGIN_MAP="
coreelements      gstreamer -
app               base      app
playback          base      playback
typefindfunctions base      typefind
audioconvert      base      audioconvert
audioresample     base      audioresample
volume            base      volume
audiomixer        base      audiomixer
ogg               base      ogg
vorbis            base      vorbis
opus              base      opus
videoconvertscale base      videoconvertscale
alsa              base      alsa
autodetect        good      autodetect
equalizer         good      equalizer
audiofx           good      audiofx
audioparsers      good      audioparsers
flac              good      flac
wavparse          good      wavparse
wavpack           good      wavpack
isomp4            good      isomp4
matroska          good      matroska
id3demux          good      id3demux
apetag            good      apetag
soup              good      soup
pulseaudio        good      pulse
vpx               good      vpx
mpg123            good      mpg123
opusparse         bad       opus
aiff              bad       aiff
videoparsersbad   bad       videoparsers
hls               bad       hls
asf               ugly      asfdemux
libav             libav     -
"

USAGE="usage: $0 <prefix> [<ffmpeg prefix>]"
PREFIX=$(mkdir -p "${1:?$USAGE}" && cd "$1" && pwd)
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FF=$(cd "${2:-$ROOT/vendor/ffmpeg}" && pwd)
J=${MELO_BUILD_JOBS:-$(nproc)}

PLUGINS=$(while read -r p where _; do
	case "$p:$where" in '#'*|:*) ;; *:all|*:linux) echo "$p" ;; esac
done < "$ROOT/scripts/gst-plugins.txt")
declare -A OPTS=([gstreamer]="" [base]="" [good]="" [bad]="" [ugly]="")
for p in $PLUGINS; do
	read -r _ mod opt < <(printf '%s\n' "$PLUGIN_MAP" | awk -v p="$p" '$1 == p') || true
	[ -n "${mod:-}" ] || { echo "FATAL: $p is in gst-plugins.txt but not in $0's PLUGIN_MAP" >&2; exit 1; }
	[ "$opt" = - ] || OPTS[$mod]+=" -D$opt=enabled"
	mod=""
done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
fetch() {
	curl -fsSL --retry 5 --retry-all-errors -o "$WORK/$1.tar.xz" "https://gstreamer.freedesktop.org/src/$1/$1-$2.tar.xz"
	echo "$3  $WORK/$1.tar.xz" | sha256sum -c --quiet \
		|| { echo "FATAL: $1-$2.tar.xz does not match its pinned SHA-256" >&2; exit 1; }
	tar -xJf "$WORK/$1.tar.xz" -C "$WORK"
}
fetch orc "$ORC_VERSION" "$ORC_SHA256"
fetch gstreamer "$GST_VERSION" "$GST_SHA256"
fetch gst-plugins-base "$GST_VERSION" "$GST_BASE_SHA256"
fetch gst-plugins-good "$GST_VERSION" "$GST_GOOD_SHA256"
fetch gst-plugins-bad "$GST_VERSION" "$GST_BAD_SHA256"
fetch gst-plugins-ugly "$GST_VERSION" "$GST_UGLY_SHA256"
for p in "$ROOT"/patches/gst-plugins-base-"$GST_VERSION"-*.patch; do
	patch -d "$WORK/gst-plugins-base-$GST_VERSION" -p1 --forward --fuzz=0 < "$p"
done
for p in "$ROOT"/patches/gst-plugins-bad-"$GST_VERSION"-*.patch; do
	[ "${p##*/}" = "gst-plugins-bad-$GST_VERSION-wasapi2-buffer-time.patch" ] && continue
	patch -d "$WORK/gst-plugins-bad-$GST_VERSION" -p1 --forward --fuzz=0 < "$p"
done

export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
export LD_LIBRARY_PATH="$PREFIX/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
COMMON=(--prefix="$PREFIX" --libdir=lib --buildtype=release --wrap-mode=nofallback)
GST_COMMON=(-Dauto_features=disabled -Dtests=disabled -Dexamples=disabled -Ddoc=disabled -Dnls=disabled)
build() {
	local src=$1; shift
	meson setup "$WORK/b-${src##*/}" "$src" "${COMMON[@]}" "$@"
	ninja -C "$WORK/b-${src##*/}" -j"$J" install
}
build "$WORK/orc-$ORC_VERSION" -Dtests=disabled -Dexamples=disabled -Dbenchmarks=disabled -Dgtk_doc=disabled
# shellcheck disable=SC2086
build "$WORK/gstreamer-$GST_VERSION" "${GST_COMMON[@]}" -Dtools=enabled -Dintrospection=disabled \
	-Dptp-helper=disabled -Dbenchmarks=disabled -Dcheck=disabled ${OPTS[gstreamer]}
# shellcheck disable=SC2086
build "$WORK/gst-plugins-base-$GST_VERSION" "${GST_COMMON[@]}" -Dintrospection=disabled -Dorc=enabled \
	-Dtools=disabled ${OPTS[base]}
# shellcheck disable=SC2086
build "$WORK/gst-plugins-good-$GST_VERSION" "${GST_COMMON[@]}" -Dorc=enabled ${OPTS[good]}
# shellcheck disable=SC2086
build "$WORK/gst-plugins-bad-$GST_VERSION" "${GST_COMMON[@]}" -Dintrospection=disabled -Dorc=enabled \
	-Dhls-crypto=nettle ${OPTS[bad]}
# shellcheck disable=SC2086
build "$WORK/gst-plugins-ugly-$GST_VERSION" -Dauto_features=disabled -Dtests=disabled -Ddoc=disabled -Dnls=disabled \
	-Dgpl=disabled ${OPTS[ugly]}

LIC="$PREFIX/share/melo-licences"
mkdir -p "$LIC"
if printf '%s\n' $PLUGINS | grep -qx libav; then
	"$ROOT/scripts/build-gst-libav.sh" "$GST_VERSION" "$GST_LIBAV_SHA256" "$PREFIX/lib/gstreamer-1.0" "$LIC" "$FF"
fi
cp "$WORK/gstreamer-$GST_VERSION/COPYING" "$LIC/gstreamer-COPYING"
cp "$WORK/orc-$ORC_VERSION/COPYING" "$LIC/orc-COPYING"

missing=""
for p in $PLUGINS; do [ -f "$PREFIX/lib/gstreamer-1.0/libgst$p.so" ] || missing="$missing $p"; done
[ -z "$missing" ] || { echo "FATAL: not built:$missing (a -dev package missing?)" >&2; exit 1; }
[ -x "$PREFIX/libexec/gstreamer-1.0/gst-plugin-scanner" ] || { echo "FATAL: no gst-plugin-scanner" >&2; exit 1; }
echo "built GStreamer $GST_VERSION and ORC $ORC_VERSION in $PREFIX: $(printf '%s\n' $PLUGINS | wc -l) plugins"
