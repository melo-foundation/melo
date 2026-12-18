#!/usr/bin/env bash
set -euo pipefail

case "$(uname -s)" in MINGW*|MSYS*) WIN=1 ;; *) WIN=0 ;; esac
EXE=""; [ "$WIN" = 1 ] && EXE=".exe"
TOOLCHAIN=(); [ "$WIN" = 1 ] && TOOLCHAIN=(--target-os=win64 --arch=x86_64 --toolchain=msvc)
PIC=(); [ "$WIN" = 0 ] && PIC=(--enable-pic)

VER="9.1"
SHA256="1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433"
CP_VER="1.6.0"
CP_SHA256="9d33482e56a1389a37a0d6742c376139fa43e3b8a63d29003222b93db2cb40da"

CONF=(--disable-everything --disable-autodetect --disable-doc --disable-debug
    --disable-ffplay --disable-ffprobe --disable-avdevice --disable-swscale
    --disable-x86asm
    --enable-small --enable-static --disable-shared
    --enable-protocol=file,pipe,http,tcp,crypto
    --enable-demuxer=matroska,mov,ogg,mp3,flac,wav,aac,ffmetadata,image2,jpeg_pipe,png_pipe,hls,mpegts,aiff,wv,ape,dsf,iff
    --enable-decoder=opus,vorbis,aac,mp3,mp3float,flac,pcm_s16le,pcm_s24le,pcm_f32le,mjpeg,wavpack,alac,pcm_s16be,pcm_s24be,pcm_s32be,pcm_f32be,pcm_f64be,pcm_s8
    --enable-decoder=wmav1,wmav2,wmapro,wmalossless,wmavoice,ac3,eac3,dca,ape,dsd_lsbf,dsd_msbf,dsd_lsbf_planar,dsd_msbf_planar
    --enable-parser=opus,vorbis,aac,mpegaudio,flac,mjpeg,png
    --enable-encoder=pcm_f32le --enable-muxer=pcm_f32le,opus,ogg,ipod,mp4,mp3,ffmetadata,image2pipe,null
    --enable-filter=aresample,aformat,anull,atrim,ebur128 --enable-swresample
    ${TOOLCHAIN[@]+"${TOOLCHAIN[@]}"} ${PIC[@]+"${PIC[@]}"})
CP_CONF=(-DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DBUILD_TOOLS=ON -DBUILD_TESTS=OFF
    -DFFT_LIB=kissfft -DAUDIO_PROCESSOR_LIB=swresample)
STAMP=$({ cat "$0"; printf '%s\n' "$VER" "$SHA256" "$CP_VER" "$CP_SHA256"; } | sha256sum | cut -d' ' -f1)

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/vendor/ffmpeg"
current() {
    [ -x "$OUT/bin/ffmpeg$EXE" ] && [ -x "$OUT/bin/fpcalc$EXE" ] && [ "$(cat "$OUT/build-stamp" 2>/dev/null)" = "$STAMP" ]
}
if current; then
    echo "ffmpeg and fpcalc at vendor/ffmpeg are current."
    exit 0
fi
mkdir -p "$ROOT/vendor"
if command -v flock >/dev/null; then
    exec 9>"$ROOT/vendor/.ffmpeg.lock"
    flock 9
fi
if [ ! -d "$OUT" ] && [ -d "$OUT.old" ]; then mv -T "$OUT.old" "$OUT"; fi
if current; then
    echo "ffmpeg and fpcalc at vendor/ffmpeg are current."
    exit 0
fi
if [ -d "$OUT" ]; then echo "vendor/ffmpeg was built from another build-ffmpeg.sh: rebuilding" >&2; fi
NEW="$ROOT/vendor/ffmpeg.new"
STAGE="$ROOT/vendor/ffmpeg.stage"
rm -rf "$NEW" "$STAGE"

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

./configure --prefix="$OUT" "${CONF[@]}"
make -j"$(nproc)"
make install-libs install-headers DESTDIR="$STAGE"
mv "$STAGE$OUT" "$NEW"
rm -rf "$STAGE"
mkdir -p "$NEW/bin"
if [ "$WIN" = 1 ]; then
    cp ffmpeg.exe "$NEW/bin/ffmpeg.exe"
else
    strip -o "$NEW/bin/ffmpeg" ffmpeg
fi
cp COPYING.LGPLv2.1 "$NEW/"
echo "built ffmpeg$EXE ($(du -h "$NEW/bin/ffmpeg$EXE" | cut -f1))"

cd "$WORK"
rm -rf "chromaprint-$CP_VER" cp-build
tar -xzf "chromaprint-$CP_VER.tar.gz"
GEN=(); [ "$WIN" = 1 ] && GEN=(-G "NMake Makefiles")
LIBS=""; for l in avformat avcodec swresample avutil; do
    f="$NEW/lib/lib$l.a"; [ -f "$f" ] || f="$NEW/lib/$l.lib"
    LIBS="$LIBS -DFFMPEG_LIB${l^^}_LIBRARIES=$f -DFFMPEG_LIB${l^^}_INCLUDE_DIRS=$NEW/include"
done
SYSLIBS=$(sed -n 's/^Libs: //p' "$NEW"/lib/pkgconfig/lib{avformat,avcodec,swresample,avutil}.pc \
    | tr ' ' '\n' | awk '{ sub(/^-l/, ""); sub(/\.lib$/, "") }
        /^[A-Za-z0-9_]+$/ && !/^(avformat|avcodec|swresample|avutil)$/ { print }' | sort -u | tr '\n' ' ' || true)
[ "$WIN" = 1 ] && SYSLIBS=$(for l in $SYSLIBS; do case $l in m|atomic|pthread) ;; *) printf '%s ' "$l" ;; esac; done)
echo "fpcalc links: $SYSLIBS"
LDF="-pthread$(for l in $SYSLIBS; do printf ' -l%s' "$l"; done)"
if [ "$WIN" = 0 ] && echo 'int main(){}' | c++ -x c++ - -static-libstdc++ -static-libgcc -o /dev/null 2>/dev/null; then
    LDF="$LDF -static-libstdc++ -static-libgcc"
fi
# shellcheck disable=SC2086
cmake -S "chromaprint-$CP_VER" -B cp-build ${GEN[@]+"${GEN[@]}"} "${CP_CONF[@]}" -DFFMPEG_ROOT="$NEW" $LIBS \
    -DCMAKE_EXE_LINKER_FLAGS="$([ "$WIN" = 1 ] && { for l in bcrypt $SYSLIBS; do printf '%s.lib ' "$l"; done; } || echo "$LDF")"
cmake --build cp-build --target fpcalc
if [ "$WIN" = 1 ]; then
    cp cp-build/src/cmd/fpcalc.exe "$NEW/bin/fpcalc.exe"
else
    strip -o "$NEW/bin/fpcalc" cp-build/src/cmd/fpcalc
fi
cp "chromaprint-$CP_VER/LICENSE.md" "$NEW/chromaprint-LICENSE.md"
"$NEW/bin/fpcalc$EXE" -version
echo "built fpcalc$EXE ($(du -h "$NEW/bin/fpcalc$EXE" | cut -f1))"

echo "$STAMP" > "$NEW/build-stamp"
if [ -d "$OUT" ] && mv --exchange -T "$NEW" "$OUT" 2>/dev/null; then
    rm -rf "$NEW"
else
    rm -rf "$OUT.old"
    if [ -d "$OUT" ]; then mv -T "$OUT" "$OUT.old"; fi
    mv -T "$NEW" "$OUT"
    rm -rf "$OUT.old"
fi
echo "vendor/ffmpeg is current"
