# Builds the GStreamer plugins melo patches (patches/gst-plugins-bad-<version>-*.patch, already
# applied to <src>) against the installed GStreamer and puts each over the installed one, which
# deploy-win.ps1 then ships. Run in an MSVC developer shell.
#   scripts/build-gst-patched.ps1 <patched gst-plugins-bad dir> [-GstRoot <dir>]
param(
  [Parameter(Mandatory)][string]$Src,
  [string]$GstRoot = $env:GSTREAMER_1_0_ROOT_MSVC_X86_64
)
$ErrorActionPreference = 'Stop'
$GstRoot = $GstRoot.TrimEnd('\')
# meson option = the plugin it builds
#   wasapi2: the sink's buffer-time sizes its buffer (500 ms without the patch); exclusive-active
#     says whether the open device plays exclusive without converting
#   videoparsers: av1parse drops a broken temporal unit's rest instead of aborting
$plugins = [ordered]@{
  wasapi2      = 'sys/wasapi2/gstwasapi2.dll'
  videoparsers = 'gst/videoparsers/gstvideoparsersbad.dll'
}

python -m pip install --quiet --disable-pip-version-check meson==1.9.1 ninja==1.13.0
if ($LASTEXITCODE) { throw "meson and ninja install failed" }
$scripts = python -c "import sysconfig; print(sysconfig.get_path('scripts'))"
$meson = Join-Path $scripts 'meson.exe'
$ninja = Join-Path $scripts 'ninja.exe'
$env:PKG_CONFIG = "$GstRoot\bin\pkg-config.exe"
$env:PKG_CONFIG_PATH = "$GstRoot\lib\pkgconfig"

$b = "$Src-build"
$opts = @('--buildtype=release', '-Db_vscrt=md', '--auto-features=disabled',
          '-Dexamples=disabled', '-Dtests=disabled', '-Dnls=disabled', '-Dintrospection=disabled',
          '-Dorc=disabled', '-Ddoc=disabled') + ($plugins.Keys | ForEach-Object { "-D$_=enabled" })
& $meson setup $b $Src @opts *> "$b.log"
if ($LASTEXITCODE) { Get-Content -Tail 60 "$b.log"; throw "gst-plugins-bad configure failed" }
foreach ($t in $plugins.Values) {
  $dll = Split-Path -Leaf $t
  & $ninja -C $b $t
  if ($LASTEXITCODE) { throw "$dll build failed" }
  Copy-Item -Force (Join-Path $b $t) "$GstRoot\lib\gstreamer-1.0\$dll"
  Write-Host "patched: $dll"
}
