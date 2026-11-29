#!/bin/bash
# Builds the patched videoparsers plugin from gst-plugins-bad matching the
# installed version and replaces the system plugin with it. For the Anylinux
# AppImage (Arch container) where gst-plugins-bad's version floats.
#
#   scripts/build-gst-patched-linux.sh <gst version> <sha256> <install path>
#
# Example:
#   scripts/build-gst-patched-linux.sh 1.28.9 <sha> /usr/lib/gstreamer-1.0
set -euo pipefail

GST_VERSION=$1
GST_SHA256=$2
INSTALL_PATH=$3

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
PATCHES_DIR="$SCRIPT_DIR/../patches"

echo "=== Building patched videoparsers for GStreamer $GST_VERSION"

PATCH="$PATCHES_DIR/gst-plugins-bad-$GST_VERSION-av1parse-broken-tu.patch"
[ -f "$PATCH" ] || { echo "ERROR: no $PATCH"; exit 1; }

# Download and verify source
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

cd "$WORK"
curl -fsSL --retry 5 --retry-all-errors -o bad.tar.xz \
  "https://gstreamer.freedesktop.org/src/gst-plugins-bad/gst-plugins-bad-$GST_VERSION.tar.xz"
echo "$GST_SHA256  bad.tar.xz" | sha256sum -c --quiet

tar xJf bad.tar.xz
rm bad.tar.xz
cd "gst-plugins-bad-$GST_VERSION"

# Apply patch
echo "Applying $(basename "$PATCH")..."
if ! patch -p1 --forward --fuzz=0 < "$PATCH"; then
  echo "ERROR: Patch failed to apply"
  exit 1
fi

# Build only videoparsers
echo "Building videoparsers..."
meson setup build \
  --buildtype=release \
  --auto-features=disabled \
  -Dexamples=disabled \
  -Dtests=disabled \
  -Dnls=disabled \
  -Dintrospection=disabled \
  -Dorc=disabled \
  -Ddoc=disabled \
  -Dvideoparsers=enabled

ninja -C build gst/videoparsers/libgstvideoparsersbad.so

# Install over system plugin
PLUGIN_SO=build/gst/videoparsers/libgstvideoparsersbad.so
if [ ! -f "$PLUGIN_SO" ]; then
  echo "ERROR: Built plugin not found at $PLUGIN_SO"
  exit 1
fi

echo "Installing patched plugin to $INSTALL_PATH/"
cp "$PLUGIN_SO" "$INSTALL_PATH/libgstvideoparsersbad.so"

# Verify it's different from the package's
ORIG_HASH=$(pacman -Ql gst-plugins-bad 2>/dev/null | \
            grep '/libgstvideoparsersbad\.so$' | \
            awk '{print $2}' | head -1 | \
            xargs sha256sum 2>/dev/null | awk '{print $1}' || true)
NEW_HASH=$(sha256sum "$INSTALL_PATH/libgstvideoparsersbad.so" | awk '{print $1}')

if [ -n "$ORIG_HASH" ] && [ "$ORIG_HASH" = "$NEW_HASH" ]; then
  echo "ERROR: Patched plugin hash matches the system package"
  exit 1
fi

echo "✓ Patched videoparsers installed"
