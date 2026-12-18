#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APPDIR="${1:?usage: $0 <AppDir> <out.tar>}"
OUT="$(realpath -m "${2:?usage: $0 <AppDir> <out.tar>}")"
ARCH_LIST="${3:+$(realpath "$3")}"
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
S="$W/melo-sources"
mkdir -p "$S/qt" "$S/projectm" "$S/ffmpeg" "$S/ubuntu"

QT=6.12.0
QTBASE="https://download.qt.io/archive/qt/${QT%.*}/$QT/submodules"
for m in qtbase qtshadertools qtdeclarative qtwayland qtsvg qtimageformats qt5compat; do
    curl -fsSLo "$S/qt/$m-everywhere-src-$QT.tar.xz" "$QTBASE/$m-everywhere-src-$QT.tar.xz"
    "$ROOT/scripts/check-qt-source.sh" "$S/qt/$m-everywhere-src-$QT.tar.xz" "$m-everywhere-src-$QT.tar.xz"
done
cp "$ROOT"/patches/qt*-"$QT"-*.patch "$S/qt/"

PM="$(sed -n 's/^PM_VER="\(.*\)"$/\1/p' "$ROOT/scripts/setup-vendor.sh")"
PMC="$(sed -n 's/^PM_COMMIT="\(.*\)"$/\1/p' "$ROOT/scripts/setup-vendor.sh")"
git clone -q --recursive --depth 1 --branch "$PM" \
    https://github.com/projectM-visualizer/projectm.git "$W/projectm-$PM"
[ "$(git -C "$W/projectm-$PM" rev-parse HEAD)" = "$PMC" ] \
    || { echo "FATAL: projectM $PM is not commit $PMC" >&2; exit 1; }
tar -C "$W" --exclude=.git -czf "$S/projectm/projectm-$PM.tar.gz" "projectm-$PM"
cp "$ROOT/patches/projectm-caller-fbo.patch" "$S/projectm/"

FV="$(sed -n 's/^VER="\(.*\)"$/\1/p' "$ROOT/scripts/build-ffmpeg.sh")"
FSHA="$(sed -n 's/^SHA256="\(.*\)"$/\1/p' "$ROOT/scripts/build-ffmpeg.sh")"
FBUILT="$ROOT/vendor/ffmpeg-src/ffmpeg-$FV.tar.xz"
if [ -f "$FBUILT" ] && echo "$FSHA  $FBUILT" | sha256sum -c --status; then
    cp "$FBUILT" "$S/ffmpeg/"
else
    curl -fsSL --retry 3 --retry-all-errors --retry-delay 5 --connect-timeout 30 \
        -o "$S/ffmpeg/ffmpeg-$FV.tar.xz" "https://github.com/melo-foundation/build-inputs/releases/download/ffmpeg-$FV/ffmpeg-$FV.tar.xz" \
      || curl -fsSL --retry 5 --retry-all-errors --retry-delay 10 --connect-timeout 30 \
        -o "$S/ffmpeg/ffmpeg-$FV.tar.xz" "https://ffmpeg.org/releases/ffmpeg-$FV.tar.xz"
fi
echo "$FSHA  $S/ffmpeg/ffmpeg-$FV.tar.xz" | sha256sum -c --quiet
cp "$ROOT/scripts/build-ffmpeg.sh" "$S/ffmpeg/"
CV="$(sed -n 's/^CP_VER="\(.*\)"$/\1/p' "$ROOT/scripts/build-ffmpeg.sh")"
CSHA="$(sed -n 's/^CP_SHA256="\(.*\)"$/\1/p' "$ROOT/scripts/build-ffmpeg.sh")"
CBUILT="$ROOT/vendor/ffmpeg-src/chromaprint-$CV.tar.gz"
if [ -f "$CBUILT" ] && echo "$CSHA  $CBUILT" | sha256sum -c --status; then
    cp "$CBUILT" "$S/ffmpeg/"
else
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 10 --connect-timeout 30 \
        -o "$S/ffmpeg/chromaprint-$CV.tar.gz" "https://github.com/acoustid/chromaprint/releases/download/v$CV/chromaprint-$CV.tar.gz"
fi
echo "$CSHA  $S/ffmpeg/chromaprint-$CV.tar.gz" | sha256sum -c --quiet

SV="$(sed -n 's/^set(MELO_SMB2_VER \(.*\))$/\1/p' "$ROOT/cmake/Smb2.cmake")"
SSHA="$(sed -n 's/^set(MELO_SMB2_SHA256 \(.*\))$/\1/p' "$ROOT/cmake/Smb2.cmake")"
mkdir -p "$S/libsmb2"
if [ -f "$ROOT/vendor/libsmb2-src/libsmb2-$SV.tar.gz" ]; then
    cp "$ROOT/vendor/libsmb2-src/libsmb2-$SV.tar.gz" "$S/libsmb2/"
else
    curl -fsSL --retry 5 --connect-timeout 30 -o "$S/libsmb2/libsmb2-$SV.tar.gz" \
        "https://github.com/sahlberg/libsmb2/archive/refs/tags/libsmb2-$SV.tar.gz"
fi
echo "$SSHA  $S/libsmb2/libsmb2-$SV.tar.gz" | sha256sum -c --quiet
cp "$ROOT/cmake/Smb2.cmake" "$S/libsmb2/"

GV="$(sed -n 's/^  GST_VERSION: \(.*\)$/\1/p' "$ROOT/.github/workflows/windows.yml")"
GSHA="$(sed -n 's/^  GST_BAD_SHA256: \(.*\)$/\1/p' "$ROOT/.github/workflows/windows.yml")"
mkdir -p "$S/gstreamer"
curl -fsSL --retry 5 --retry-all-errors --retry-delay 10 --connect-timeout 30 -o "$S/gstreamer/gst-plugins-bad-$GV.tar.xz" \
    "https://gstreamer.freedesktop.org/src/gst-plugins-bad/gst-plugins-bad-$GV.tar.xz"
echo "$GSHA  $S/gstreamer/gst-plugins-bad-$GV.tar.xz" | sha256sum -c --quiet
cp "$ROOT"/patches/gst-plugins-bad-*.patch "$S/gstreamer/" 2>/dev/null || true

GST_BUILT=""
if [ -f "$APPDIR/usr/share/melo/gstreamer-COPYING" ]; then
    GST_BUILT=1
    GB="$ROOT/scripts/build-gstreamer-linux.sh"
    gpin() { sed -n "s/^$1=\(.*\)$/\1/p" "$GB"; }
    BV="$(gpin GST_VERSION)"
    mkdir -p "$S/gstreamer-linux"
    while read -r mod ver sha; do
        f="$S/gstreamer-linux/$mod-$ver.tar.xz"
        curl -fsSL --retry 5 --retry-all-errors --retry-delay 10 --connect-timeout 30 -o "$f" \
            "https://gstreamer.freedesktop.org/src/$mod/$mod-$ver.tar.xz"
        echo "$sha  $f" | sha256sum -c --quiet
    done <<SRCS
orc $(gpin ORC_VERSION) $(gpin ORC_SHA256)
gstreamer $BV $(gpin GST_SHA256)
gst-plugins-base $BV $(gpin GST_BASE_SHA256)
gst-plugins-good $BV $(gpin GST_GOOD_SHA256)
gst-plugins-bad $BV $(gpin GST_BAD_SHA256)
gst-plugins-ugly $BV $(gpin GST_UGLY_SHA256)
gst-libav $BV $(gpin GST_LIBAV_SHA256)
SRCS
    cp "$GB" "$ROOT/scripts/build-gst-libav.sh" "$ROOT/scripts/gst-plugins.txt" "$S/gstreamer-linux/"
    cp "$ROOT"/patches/gst-plugins-base-"$BV"-*.patch "$ROOT"/patches/gst-plugins-bad-"$BV"-*.patch "$S/gstreamer-linux/"
fi

RT=20251108
mkdir -p "$S/appimage-runtime"
curl -fsSLo "$S/appimage-runtime/type2-runtime-$RT.tar.gz" \
    "https://github.com/AppImage/type2-runtime/archive/refs/tags/$RT.tar.gz"
curl -fsSLo "$S/appimage-runtime/fuse-3.15.0.tar.xz" \
    https://github.com/libfuse/libfuse/releases/download/fuse-3.15.0/fuse-3.15.0.tar.xz
curl -fsSLo "$S/appimage-runtime/squashfuse-0.5.2.tar.gz" \
    https://github.com/vasi/squashfuse/archive/0.5.2.tar.gz
( cd "$S/appimage-runtime" && sha256sum -c --quiet ) <<'SUMS'
70589cfd5e1cff7ccd6ac91c86c01be340b227285c5e200baa284e401eea2ca0  fuse-3.15.0.tar.xz
db0238c5981dabbd80ee09ae15387f390091668ca060a7bc38047912491443d3  squashfuse-0.5.2.tar.gz
SUMS

: > "$S/UNRESOLVED.txt"
if [ -d "$APPDIR/usr/lib" ]; then
    find "$APPDIR/usr/lib" -type f -name '*.so*' -printf '%f\n' | sort -u |
    while read -r lib; do
        if [ -n "$GST_BUILT" ] && [ "$lib" != libgstdav1d.so ]; then
            case "$lib" in libgst*-1.0.so*|liborc-0.4.so*|libgst*.so|gst-plugin-scanner) continue ;; esac
        fi
        owner="$(dpkg -S "*/$lib" 2>/dev/null | head -1 | cut -d: -f1 || true)"
        if [ -z "$owner" ]; then echo "$lib" >> "$S/UNRESOLVED.txt"; continue; fi
        dpkg-query -W -f='${source:Package}=${source:Version}\n' "$owner"
    done | sort -u > "$W/srcpkgs.txt"
    while IFS='=' read -r pkg ver; do
        [ -n "$pkg" ] || continue
        ( cd "$S/ubuntu" && apt-get source --download-only -qq "$pkg=$ver" ) \
            || ( cd "$S/ubuntu" && pull-lp-source --download-only "$pkg" "$ver" ) \
            || { echo "no source for $pkg $ver" >&2; exit 1; }
    done < "$W/srcpkgs.txt"
    cp "$W/srcpkgs.txt" "$S/ubuntu/PACKAGES.txt"
fi

if [ -n "$ARCH_LIST" ]; then
    AL="$S/anylinux"
    mkdir -p "$AL/arch"
    pin() { sed -n "s/^$1=\(.*\)$/\1/p" "$ROOT/scripts/anylinux-appimage.sh"; }
    gh_src() {
        curl -fsSL --retry 5 --retry-all-errors --retry-delay 5 -o "$AL/$3.tar.gz" "https://github.com/$1/archive/$2.tar.gz"
    }
    gh_src VHSgunzo/uruntime "refs/tags/$(pin URUNTIME_VERSION)" "uruntime-$(pin URUNTIME_VERSION)"
    gh_src VHSgunzo/squashfuse-static 6a4acb585b00309563a1fcffa1c143f21d9ac96b squashfuse-static-v0.6.3.r2
    gh_src vasi/squashfuse 1a211e20fff55e9ce4c74ad03f0aa26a7b760bd3 squashfuse-0.6.3
    gh_src libfuse/libfuse 033844748010a3b8265bf1c90b9ae8ffe4cd9ca7 libfuse-3.18.2
    gh_src VHSgunzo/squashfs-tools-static 7b2e08bfc1787d8c4f06ffd399b25b1b9c29d6df squashfs-tools-static-v4.7.5.r2
    gh_src plougher/squashfs-tools 708c59ae80853b0845017c33b42e56061cc546cd squashfs-tools-4.7.5
    gh_src pkgforge-dev/Anylinux-sharun "refs/tags/$(pin SHARUN_VERSION)" "Anylinux-sharun-$(pin SHARUN_VERSION)"
    gh_src pkgforge-dev/Anylinux-AppImages "$(pin ANYLINUX_COMMIT)" "Anylinux-AppImages-$(pin ANYLINUX_COMMIT)"
    gh_src pkgforge-dev/cross-libc-dlopen refs/tags/v0.2.7 cross-libc-dlopen-v0.2.7
    curl -fsSL --retry 5 --retry-all-errors --retry-delay 10 -o "$AL/gst-libav-$(pin GST_LIBAV_VERSION).tar.xz" \
        "https://gstreamer.freedesktop.org/src/gst-libav/gst-libav-$(pin GST_LIBAV_VERSION).tar.xz"
    echo "$(pin GST_LIBAV_SHA256)  $AL/gst-libav-$(pin GST_LIBAV_VERSION).tar.xz" | sha256sum -c --quiet
    cp "$ROOT/scripts/build-gst-libav.sh" "$AL/"

    C="curl -fsSL --retry 5 --retry-all-errors --retry-delay 5"
    : > "$AL/UNRESOLVED.txt"
    MIRRORED="68cd5aff1467638c086f1bedcc750e34917168e4 libasyncns-68cd5af/libasyncns-68cd5aff1467638c086f1bedcc750e34917168e4.tar.gz 69597d5a2791f857f1660888d60cf5bf59284c972a4f318bba064752b0641436"
    mirrored() {
        local c f s
        while read -r c f s; do
            [ "$c" = "$1" ] || continue
            $C -o "$2" "https://github.com/melo-foundation/build-inputs/releases/download/$f" || return 1
            echo "$s  $2" | sha256sum -c --quiet || { rm -f "$2"; return 1; }
            return 0
        done <<< "$MIRRORED"
        return 1
    }
    # Files whose host times out from the runner (gmplib.org: 6 × 134 s), kept there too:
    # url, file, sha256. The mirror is tried first.
    MIRRORED_URLS="https://gmplib.org/download/gmp/gmp-6.3.0.tar.lz gmp-6.3.0/gmp-6.3.0.tar.lz be5c908a7a836c3a9bd9d62aa58563c5e9e7fef94c43a7f42dbc35bb6d02733c
https://gmplib.org/download/gmp/gmp-6.3.0.tar.lz.sig gmp-6.3.0/gmp-6.3.0.tar.lz.sig ecc20ea069574880a8d482653e4dc2262a92021281c3fcb2c8bb55c44054fe7c"
    mirroredUrl() {   # mirroredUrl <url> <out>
        local u f s
        while read -r u f s; do
            [ "$u" = "$1" ] || continue
            $C -o "$2" "https://github.com/melo-foundation/build-inputs/releases/download/$f" || return 1
            echo "$s  $2" | sha256sum -c --quiet || { rm -f "$2"; return 1; }
            return 0
        done <<< "$MIRRORED_URLS"
        return 1
    }
    swh() {   # swh <commit> <out.tar.gz>: the commit's tree from the archive's vault
        local api=https://archive.softwareheritage.org/api/1 dir st i
        dir=$($C "$api/revision/$1/" | sed -n 's/.*"directory":"\([0-9a-f]*\)".*/\1/p') || return 1
        [ -n "$dir" ] || return 1
        $C -X POST "$api/vault/flat/swh:1:dir:$dir/" > /dev/null || return 1
        for i in $(seq 90); do
            st=$($C "$api/vault/flat/swh:1:dir:$dir/" | sed -n 's/.*"status":"\([a-z]*\)".*/\1/p') || st=""
            if [ "$st" = done ]; then $C -o "$2" "$api/vault/flat/swh:1:dir:$dir/raw/"; return; fi
            [ "$st" = failed ] && return 1
            sleep 10
        done
        return 1
    }
    while read -r base ver; do
        [ -n "$base" ] || continue
        tag=$(printf '%s' "$ver" | tr ':' '-')
        d="$AL/arch/$base-$tag"
        P="https://gitlab.archlinux.org/archlinux/packaging/packages/$base/-"
        mkdir -p "$d"
        # MELO_SRC_CACHE: a package and version fetched whole before is copied, not fetched again
        c=${MELO_SRC_CACHE:+$MELO_SRC_CACHE/arch/$base-$tag}
        if [ -n "$c" ] && [ -f "$c/.whole" ]; then
            cp -a "$c/." "$d/"; rm -f "$d/.whole"
            continue
        fi
        unresolvedBefore=$(wc -l < "$AL/UNRESOLVED.txt")
        $C -o "$d/packaging.tar.gz" "$P/archive/$tag/$base-$tag.tar.gz"
        $C "$P/raw/$tag/.SRCINFO" | sed -n 's/^\tsource\(_x86_64\)\{0,1\} = //p' > "$W/srcinfo"
        while read -r s; do
            name=""; url=$s
            case "$s" in *::*) name=${s%%::*}; url=${s#*::} ;; esac
            case "$url" in
            git+*)
                u=${url#git+}; frag=""
                case "$u" in *'#'*) frag=${u#*#}; u=${u%%#*} ;; esac
                u=${u%%\?*}; ref=${frag#*=}; ref=${ref%%\?*}; [ -n "$ref" ] || ref=HEAD
                n=${name:-$(basename "${u%.git}")}
                g="$W/git"; rm -rf "$g"; git init -q "$g"
                if git -C "$g" fetch -q --depth 1 "$u" "$ref" 2>/dev/null \
                        || git -C "$g" fetch -q "$u" "$ref" 2>/dev/null; then
                    git -C "$g" archive --prefix="$n/" -o "$d/$n.tar.gz" FETCH_HEAD
                elif ! { [[ "$ref" =~ ^[0-9a-f]{40}$ ]] && { mirrored "$ref" "$d/$n.tar.gz" || swh "$ref" "$d/$n.tar.gz"; }; }; then
                    echo "$base $ver $url" >> "$AL/UNRESOLVED.txt"
                fi
                rm -rf "$g" ;;
            http://*|https://*|ftp://*)
                mirroredUrl "$url" "$d/${name:-${url##*/}}" || $C -o "$d/${name:-${url##*/}}" "$url" \
                    || echo "$base $ver $url" >> "$AL/UNRESOLVED.txt" ;;
            esac   # anything else is a file in the packaging tarball
        done < "$W/srcinfo"
        # cached only whole: a source that failed is fetched again next time
        if [ -n "$c" ] && [ "$(wc -l < "$AL/UNRESOLVED.txt")" = "$unresolvedBefore" ]; then
            mkdir -p "$c"; cp -a "$d/." "$c/"; touch "$c/.whole"
        fi
    done < "$ARCH_LIST"
    cp "$ARCH_LIST" "$AL/arch/PACKAGES.txt"
fi

tar -C "$W" -cf "$OUT" melo-sources
echo "wrote $OUT ($(du -h "$OUT" | cut -f1)); unresolved libraries: $(wc -l < "$S/UNRESOLVED.txt")"
[ -z "$ARCH_LIST" ] || echo "anylinux sources unresolved: $(wc -l < "$S/anylinux/UNRESOLVED.txt")"
