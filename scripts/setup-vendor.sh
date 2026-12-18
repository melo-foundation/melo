#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$ROOT/vendor"
PM_VER="v4.1.7"
PM_COMMIT="e0b0a967f0ffd7d332106c366668ed271718472b"

STATIC=OFF
[ "${1:-}" = "--static" ] && STATIC=ON

if compgen -G "$VENDOR/projectm4/lib*/pkgconfig/projectM-4.pc" > /dev/null; then
    echo "projectM already built at vendor/projectm4 — delete it to rebuild."
    exit 0
fi

mkdir -p "$VENDOR"
cd "$VENDOR"

if [ ! -d projectm-src ]; then
    git clone --recursive --depth 1 --branch "$PM_VER" \
        https://github.com/projectM-visualizer/projectm.git projectm-src
    [ "$(git -C projectm-src rev-parse HEAD)" = "$PM_COMMIT" ] \
        || { echo "FATAL: projectM $PM_VER is not commit $PM_COMMIT" >&2; rm -rf projectm-src; exit 1; }
fi

cd projectm-src

if git apply --check "$ROOT/patches/projectm-caller-fbo.patch" 2>/dev/null; then
    git apply "$ROOT/patches/projectm-caller-fbo.patch"
    echo "applied projectm-caller-fbo.patch"
else
    echo "patch did not apply cleanly — checking whether it is already in"
fi

if ! grep -q callerDrawFbo src/libprojectM/ProjectM.cpp; then
    echo "FATAL: projectm-caller-fbo.patch is NOT in ProjectM.cpp." >&2
    echo "  The visualiser renders black without it. Refusing to build a" >&2
    echo "  projectM that cannot draw into a caller-bound FBO." >&2
    exit 1
fi

cmake -S . -B build -G "Unix Makefiles" \
    -DBUILD_SHARED_LIBS=$([ "$STATIC" = ON ] && echo OFF || echo ON) \
    -DCMAKE_INTERPROCEDURAL_OPTIMIZATION=$STATIC \
    -DCMAKE_BUILD_TYPE=MinSizeRel \
    -DCMAKE_INSTALL_PREFIX="$VENDOR/projectm4" \
    -DENABLE_PLAYLIST=ON -DBUILD_TESTING=OFF
cmake --build build -j"$(nproc)"
cmake --install build

sed -i 's/-l:projectM-4-playlist/-lprojectM-4-playlist/; s/-l:projectM-4/-lprojectM-4/' \
    "$VENDOR/projectm4"/lib*/pkgconfig/projectM-4*.pc

echo "projectM $PM_VER ready at vendor/projectm4"
