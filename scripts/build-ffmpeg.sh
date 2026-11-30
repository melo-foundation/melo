#!/usr/bin/env bash
# The ffmpeg melo ships: one static binary for the silence scan
# (sidecar/src/silence.ts) and the tags inside files (sidecar/src/file-tags.ts).
# Reads YouTube and local-import formats from a file or plain HTTP, writes raw
# float samples, and stream-copies audio into .opus or .m4a with tags and a
# cover. No TLS: an https source is read through the sidecar's local relay.
# Beside it, Chromaprint's fpcalc linked statically against the same libraries:
# the audio fingerprint AcoustID matches (sidecar/src/acoustid.ts).
#
# LGPL-2.1-or-later: no --enable-gpl, no nonfree. The pinned tarball and this
# configure line are the corresponding source; release-sources.sh ships both.
#
#   scripts/build-ffmpeg.sh        -> vendor/ffmpeg/bin/ffmpeg[.exe], vendor/ffmpeg/bin/fpcalc[.exe]
set -euo pipefail

# MSYS2 on Windows: the same configure line with the MSVC toolchain, and an
# .exe that MSVC already built without symbols. configure refuses an MSYS host
# unless the target OS is named.
case "$(uname -s)" in MINGW*|MSYS*) WIN=1 ;; *) WIN=0 ;; esac
EXE=""; [ "$WIN" = 1 ] && EXE=".exe"
TOOLCHAIN=(); [ "$WIN" = 1 ] && TOOLCHAIN=(--target-os=win64 --arch=x86_64 --toolchain=msvc)

VER="9.1"
# ffmpeg.org's tarball; its release-key signature was checked when pinned
SHA256="1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433"
CP_VER="1.6.0"
# acoustid/chromaprint's release tarball; the hash is the digest GitHub lists for the asset
CP_SHA256="9d33482e56a1389a37a0d6742c376139fa43e3b8a63d29003222b93db2cb40da"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/vendor/ffmpeg"
if [ -x "$OUT/bin/ffmpeg$EXE" ] && [ -x "$OUT/bin/fpcalc$EXE" ]; then
    echo "ffmpeg and fpcalc already built at vendor/ffmpeg — delete it to rebuild."
    exit 0
fi
rm -rf "$OUT"

WORK="$ROOT/vendor/ffmpeg-src"
mkdir -p "$WORK"
cd "$WORK"
if [ ! -f "ffmpeg-$VER.tar.xz" ]; then
    curl -fsSLo "ffmpeg-$VER.tar.xz.part" "https://ffmpeg.org/releases/ffmpeg-$VER.tar.xz"
    mv "ffmpeg-$VER.tar.xz.part" "ffmpeg-$VER.tar.xz"
fi
echo "$SHA256  ffmpeg-$VER.tar.xz" | sha256sum -c --quiet \
    || { echo "FATAL: ffmpeg-$VER.tar.xz does not match the pinned SHA-256" >&2; exit 1; }
if [ ! -f "chromaprint-$CP_VER.tar.gz" ]; then
    curl -fsSLo "chromaprint-$CP_VER.tar.gz.part" \
        "https://github.com/acoustid/chromaprint/releases/download/v$CP_VER/chromaprint-$CP_VER.tar.gz"
    mv "chromaprint-$CP_VER.tar.gz.part" "chromaprint-$CP_VER.tar.gz"
fi
echo "$CP_SHA256  chromaprint-$CP_VER.tar.gz" | sha256sum -c --quiet \
    || { echo "FATAL: chromaprint-$CP_VER.tar.gz does not match the pinned SHA-256" >&2; exit 1; }
rm -rf "ffmpeg-$VER"
tar -xJf "ffmpeg-$VER.tar.xz"
cd "ffmpeg-$VER"

./configure --prefix="$OUT" \
    --disable-everything --disable-autodetect --disable-doc --disable-debug \
    --disable-ffplay --disable-ffprobe --disable-avdevice --disable-swscale \
    --disable-x86asm \
    --enable-small --enable-static --disable-shared \
    --enable-protocol=file,pipe,http,tcp \
    --enable-demuxer=matroska,mov,ogg,mp3,flac,wav,aac,ffmetadata,image2,jpeg_pipe,png_pipe \
    --enable-decoder=opus,vorbis,aac,mp3,mp3float,flac,pcm_s16le,pcm_s24le,pcm_f32le,mjpeg \
    --enable-parser=opus,vorbis,aac,mpegaudio,flac,mjpeg,png \
    --enable-encoder=pcm_f32le --enable-muxer=pcm_f32le,opus,ogg,ipod,mp4,ffmetadata,image2pipe \
    --enable-filter=aresample,aformat,anull,atrim --enable-swresample \
    ${TOOLCHAIN[@]+"${TOOLCHAIN[@]}"}
make -j"$(nproc)"
# the static libraries and headers fpcalc links against, in vendor/ffmpeg/{lib,include}
make install-libs install-headers
mkdir -p "$OUT/bin"
if [ "$WIN" = 1 ]; then
    cp ffmpeg.exe "$OUT/bin/ffmpeg.exe"
else
    strip -o "$OUT/bin/ffmpeg" ffmpeg
fi
cp COPYING.LGPLv2.1 "$OUT/"   # the licence text ships with the binary
echo "built vendor/ffmpeg/bin/ffmpeg$EXE ($(du -h "$OUT/bin/ffmpeg$EXE" | cut -f1))"

# --- fpcalc: Chromaprint's tool, KissFFT inside, FFmpeg's libraries static ---
cd "$WORK"
rm -rf "chromaprint-$CP_VER" cp-build
tar -xzf "chromaprint-$CP_VER.tar.gz"
GEN=(); [ "$WIN" = 1 ] && GEN=(-G "NMake Makefiles")
LIBS=""; for l in avformat avcodec swresample avutil; do
    f="$OUT/lib/lib$l.a"; [ -f "$f" ] || f="$OUT/lib/$l.lib"
    LIBS="$LIBS -DFFMPEG_LIB${l^^}_LIBRARIES=$f -DFFMPEG_LIB${l^^}_INCLUDE_DIRS=$OUT/include"
done
# the system libraries ffmpeg's static libraries need, as its .pc files list them
# (Windows: ws2_32 for the tcp protocol, bcrypt, ...)
SYSLIBS=$(sed -n 's/^Libs: //p' "$OUT"/lib/pkgconfig/lib{avformat,avcodec,swresample,avutil}.pc \
    | tr ' ' '\n' | awk '{ sub(/^-l/, ""); sub(/\.lib$/, "") }
        /^[A-Za-z0-9_]+$/ && !/^(avformat|avcodec|swresample|avutil)$/ { print }' | sort -u | tr '\n' ' ' || true)
# MSVC has no libm, libatomic or libpthread to name
[ "$WIN" = 1 ] && SYSLIBS=$(for l in $SYSLIBS; do case $l in m|atomic|pthread) ;; *) printf '%s ' "$l" ;; esac; done)
echo "fpcalc links: $SYSLIBS"
# libstdc++ inside fpcalc when the toolchain has it static (Fedora: libstdc++-static), so it runs on any distro
LDF="-pthread$(for l in $SYSLIBS; do printf ' -l%s' "$l"; done)"
if [ "$WIN" = 0 ] && echo 'int main(){}' | c++ -x c++ - -static-libstdc++ -static-libgcc -o /dev/null 2>/dev/null; then
    LDF="$LDF -static-libstdc++ -static-libgcc"
fi
# shellcheck disable=SC2086
cmake -S "chromaprint-$CP_VER" -B cp-build ${GEN[@]+"${GEN[@]}"} -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF -DBUILD_TOOLS=ON -DBUILD_TESTS=OFF \
    -DFFT_LIB=kissfft -DAUDIO_PROCESSOR_LIB=swresample -DFFMPEG_ROOT="$OUT" $LIBS \
    -DCMAKE_EXE_LINKER_FLAGS="$([ "$WIN" = 1 ] && { for l in bcrypt $SYSLIBS; do printf '%s.lib ' "$l"; done; } || echo "$LDF")"
cmake --build cp-build --target fpcalc
if [ "$WIN" = 1 ]; then
    cp cp-build/src/cmd/fpcalc.exe "$OUT/bin/fpcalc.exe"
else
    strip -o "$OUT/bin/fpcalc" cp-build/src/cmd/fpcalc
fi
cp "chromaprint-$CP_VER/LICENSE.md" "$OUT/chromaprint-LICENSE.md"
"$OUT/bin/fpcalc$EXE" -version
echo "built vendor/ffmpeg/bin/fpcalc$EXE ($(du -h "$OUT/bin/fpcalc$EXE" | cut -f1))"
