# Assemble dist\ from a Release build: melo.exe on top, and in app\ melo.dll with
# everything it looks for beside itself (main.cpp, SidecarProcess.cpp,
# SidecarService.cpp). Input for scripts/melo.iss and the portable zip.
param(
  [string]$Build = "build",
  [string]$Out = "dist",
  [string]$GstRoot = $env:GSTREAMER_1_0_ROOT_MSVC_X86_64,
  [string]$VcpkgBin = "$env:VCPKG_INSTALLATION_ROOT\installed\x64-windows\bin"
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path "$PSScriptRoot\..").Path

function Robo($from, $to, [string[]]$extra = @()) {
  # robocopy copies symlink targets by default
  robocopy $from $to /E /NFL /NDL /NJH /NJS /NP @extra | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy $from -> $to failed ($LASTEXITCODE)" }
  $global:LASTEXITCODE = 0
}

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
$App = "$Out\app"
New-Item -ItemType Directory $Out, $App | Out-Null

# melo.exe runs app\melo.dll in its own process (src\exe_win.cpp)
Copy-Item "$Build\melo.exe" $Out
Copy-Item "$Build\melo.dll" $App
# the icon Windows shows beside melo's name (media flyout, notifications)
Copy-Item "$Root\resources\melo.ico" $App
# Qt is linked statically (windows.yml): no Qt DLLs, plugins or qml\ to deploy.
# A shared Qt build would deploy without its Qt DLLs and fail on a clean PC.
$meloImports = @(& dumpbin /nologo /dependents "$App\melo.dll" | Where-Object { $_ -match '^\s+\S+\.dll\s*$' } | ForEach-Object { $_.Trim() })
if (-not $meloImports) { throw "dumpbin listed no imports for $App\melo.dll" }
$qtImports = @($meloImports | Where-Object { $_ -match '^Qt6\S*\.dll$' })
if ($qtImports) { throw "melo.dll links a shared Qt ($($qtImports -join ', ')): build against the static Qt (-DMELO_STATIC_QT=ON)" }

# MSVC C++ runtime, app-local: GStreamer's bin\ carries none, and a clean PC
# may not have the VC++ redistributable installed
if (-not $env:VCToolsRedistDir) { throw "VCToolsRedistDir is not set; run from an MSVC developer shell (ilammy/msvc-dev-cmd)" }
$crt = Get-ChildItem "$env:VCToolsRedistDir\x64" -Directory -Filter 'Microsoft.VC14*.CRT' | Select-Object -First 1
if (-not $crt) { throw "no Microsoft.VC14*.CRT under $env:VCToolsRedistDir\x64" }
foreach ($pat in 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140*.dll', 'concrt140.dll') {
  Copy-Item -Force "$($crt.FullName)\$pat" $App
}

# visualiser
Copy-Item -Force "$Root\vendor\projectm4\bin\*.dll" $App
Copy-Item -Force "$VcpkgBin\glew32.dll" $App
# zlib: the DLL of vcpkg's zlib package that melo.dll imports; the name follows
# the port version (z.dll up to 1.3, libz.dll from 1.4)
$zlibInfo = @(Get-ChildItem "$VcpkgBin\..\..\vcpkg\info" -Filter 'zlib_*_x64-windows.list' -ErrorAction SilentlyContinue)
if (-not $zlibInfo) { throw "vcpkg has no zlib installed under $VcpkgBin\..\.." }
$zlibDlls = @(Get-Content $zlibInfo.FullName | Where-Object { $_ -match '^x64-windows/bin/[^/]+\.dll$' } | ForEach-Object { Split-Path -Leaf $_ })
$zlibDll = @($zlibDlls | Where-Object { $_ -in $meloImports })
if ($zlibDll.Count -ne 1) { throw "melo.dll imports $($zlibDll.Count) of zlib's DLLs ($($zlibDlls -join ', ')); its imports: $($meloImports -join ', ')" }
Copy-Item -Force "$VcpkgBin\$($zlibDll[0])" $App
Write-Host "zlib: $($zlibDll[0])"

# GStreamer: runtime DLLs beside melo.dll, plugins and gio modules in the
# folders main.cpp points GST_PLUGIN_PATH / GIO_EXTRA_MODULES at
Copy-Item -Force "$GstRoot\bin\*.dll" $App
# vcpkg's OpenSSL over GStreamer's 3.5.0 (CVE-2026-35189): same DLL names, same 3.x ABI
foreach ($n in 'libcrypto-3-x64.dll', 'libssl-3-x64.dll') {
  if (-not (Test-Path "$VcpkgBin\$n")) { throw "vcpkg has no $n in $VcpkgBin" }
  Copy-Item -Force "$VcpkgBin\$n" $App
}
Copy-Item "$VcpkgBin\..\share\openssl\copyright" "$App\openssl-LICENSE.txt"
# proxy-1.dll (gio's libproxy module) imports pxbackend-1.0.dll from lib\libproxy
Copy-Item -Force "$GstRoot\lib\libproxy\*.dll" $App
New-Item -ItemType Directory "$App\gst-plugins", "$App\gio-modules" | Out-Null
# only melo's plugins (scripts\gst-plugins.txt): a first start scans every one shipped
$plugins = @(Get-Content "$Root\scripts\gst-plugins.txt" | ForEach-Object {
  $p, $where = -split $_
  if ($p -and -not $p.StartsWith('#') -and $where -in 'all', 'windows') { $p }
})
if (-not $plugins) { throw "no plugins in scripts\gst-plugins.txt" }
foreach ($p in $plugins) {
  $dll = "$GstRoot\lib\gstreamer-1.0\gst$p.dll"
  if (-not (Test-Path $dll)) { throw "no GStreamer plugin $p ($dll)" }
  Copy-Item $dll "$App\gst-plugins"
}
Write-Host "GStreamer plugins: $($plugins.Count) of $(@(Get-ChildItem "$GstRoot\lib\gstreamer-1.0" -Filter *.dll).Count)"
Copy-Item "$GstRoot\lib\gio\modules\*.dll" "$App\gio-modules"
Copy-Item "$GstRoot\libexec\gstreamer-1.0\gst-plugin-scanner.exe" $App

# Node + sidecar; jsdom reads data files beside its package, so it ships unbundled
$node = (Get-Command node).Source
Copy-Item $node "$App\node.exe"
Copy-Item "$Build\melo-plugin-box.exe" $App
# Japanese readings: MeCab's helper; its dictionary goes beside the sidecar (cmake/MeCab.cmake)
Copy-Item "$Build\melo-mecab.exe" $App
$nodeLicense = Join-Path (Split-Path $node) "LICENSE"
if (-not (Test-Path $nodeLicense)) { throw "no LICENSE beside $node" }
Copy-Item $nodeLicense "$App\node-LICENSE"
New-Item -ItemType Directory "$App\sidecar" | Out-Null
Copy-Item "$Root\sidecar\dist\melo-sidecar.mjs", "$Root\sidecar\dist\melo-plugin-host.mjs", "$Root\sidecar\dist\melo-plugin-definition.mjs", "$Root\sidecar\dist\melo-plugin-markup.mjs", "$Root\sidecar\dist\melo-potoken.mjs", "$Root\sidecar\dist\melo-readings.cjs", "$Root\sidecar\dist\melo-kit.mjs" "$App\sidecar"
# the plugins melo ships; the sidecar loads them beside itself
Copy-Item -Recurse "$Root\sidecar\dist\plugins" "$App\sidecar\plugins"
New-Item -ItemType Directory "$App\sidecar\readings\ja" -Force | Out-Null
Copy-Item "$Build\readings\ja\sys.dic", "$Build\readings\ja\matrix.bin", "$Build\readings\ja\char.bin", "$Build\readings\ja\unk.dic", "$Build\readings\ja\dicrc" "$App\sidecar\readings\ja"
# the OpenSSL config main.cpp names: empty, so no provider or engine loads
Set-Content -NoNewline -Encoding ascii "$App\sidecar\openssl.cnf" ""
# copied from the lockfile install: no registry resolve, no install scripts
& node "$Root\scripts\bundle-jsdom.mjs" "$App\sidecar"
if ($LASTEXITCODE) { throw "bundle-jsdom failed" }
$nm = "$App\sidecar\node_modules"
Get-ChildItem $nm -Recurse -File -Include *.map, *.d.ts, *.d.mts, *.d.cts, *.md, CHANGELOG* | Remove-Item -Force
Get-ChildItem $nm -Recurse -Directory -Include test, tests, __tests__, .github, example, examples |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
if (-not (Test-Path "$nm\jsdom")) { throw "jsdom missing" }

# melo's QML, fonts, presets. No plugin-qml-imports: plugin engines import from
# the static Qt's resources (PluginImportDir.h)
Robo "$Root\src\qml" "$App\melo-qml" @('/XF', '*.frag.in', 'common.glsl', 'build-shaders.sh')
Robo "$Root\assets\fonts" "$App\fonts"
Robo "$Root\vendor\presets" "$App\presets"

# silence scan + licences
Copy-Item "$Root\vendor\ffmpeg\bin\ffmpeg.exe" $App
Copy-Item "$Root\vendor\ffmpeg\COPYING.LGPLv2.1" "$App\ffmpeg-COPYING.LGPLv2.1"
# AcoustID's fingerprinter, built with ffmpeg; the sidecar looks beside ffmpeg.exe
Copy-Item "$Root\vendor\ffmpeg\bin\fpcalc.exe" $App
Copy-Item "$Root\vendor\ffmpeg\chromaprint-LICENSE.md" "$App\chromaprint-LICENSE.md"
Copy-Item "$Root\LICENSE", "$Root\THIRD-PARTY.md" $App
Robo "$Root\LICENSES" "$App\LICENSES"


# every DLL the shipped binaries import must be in app\ or be a Windows system
# DLL; the loader otherwise fails with 0xC0000135 and no message. melo.exe loads
# before app\ is searched, so it may import system DLLs only.
$have = @{}
Get-ChildItem $App -File -Filter *.dll | ForEach-Object { $have[$_.Name.ToLower()] = $true }
$missing = @{}
# every binary except node's packages
$sidecarDir = (Resolve-Path "$App\sidecar").Path + '\'
$bins = @(Get-ChildItem $Out -Recurse -File | Where-Object {
  $_.Extension -in '.exe', '.dll' -and -not $_.FullName.StartsWith($sidecarDir, [StringComparison]::OrdinalIgnoreCase) })
$topExe = (Resolve-Path "$Out\melo.exe").Path
# the VC++ runtime families: a System32 copy exists only where some installer
# put one, so a clean PC may lack it
$redist = 'msvcr*', 'msvcp*', 'vcruntime*', 'vcomp*', 'concrt*', 'mfc*', 'ucrtbased*'
foreach ($b in $bins) {
  $isTop = $b.FullName -eq $topExe
  $deps = & dumpbin /nologo /dependents $b.FullName | Where-Object { $_ -match '^\s+\S+\.dll\s*$' } |
    ForEach-Object { $_.Trim().ToLower() }
  foreach ($d in $deps) {
    if ($d -like 'api-ms-win-*' -or $d -like 'ext-ms-*' -or ($have[$d] -and -not $isTop)) { continue }
    $isRedist = @($redist | Where-Object { $d -like $_ }).Count -gt 0
    if (-not $isRedist -and (Test-Path "$env:SystemRoot\System32\$d")) { continue }
    $where = @(& where.exe $d 2>$null) + @(Get-ChildItem $GstRoot -Recurse -File -Filter $d -ErrorAction SilentlyContinue | ForEach-Object FullName)
    $global:LASTEXITCODE = 0
    $missing["$d (needed by $($b.Name); found at: $($where -join ', '))"] = $true
  }
}
if ($missing.Count) { throw "dist is missing DLLs:`n  $($missing.Keys -join "`n  ")" }

$top = @(Get-ChildItem $Out -Force | ForEach-Object Name | Sort-Object)
if (($top -join ',') -ne 'app,melo.exe') { throw "dist\ must hold only melo.exe and app\, found: $($top -join ', ')" }
foreach ($f in 'melo.dll', 'node.exe', 'ffmpeg.exe', 'fpcalc.exe', 'melo-mecab.exe', 'gst-plugin-scanner.exe', 'vcruntime140.dll',
               'sidecar\melo-sidecar.mjs', 'sidecar\melo-readings.cjs', 'sidecar\melo-plugin-definition.mjs', 'sidecar\melo-plugin-markup.mjs', 'sidecar\melo-kit.mjs', 'sidecar\readings\ja\sys.dic',
               'sidecar\plugins\soundcloud\manifest.json',
               'sidecar\openssl.cnf', 'melo-qml\Main.qml', 'LICENSES\mecab-ipadic.txt', 'LICENSES\mecab-BSD.txt',
               'gst-plugins\gstwasapi2.dll', 'gst-plugins\gstvideoparsersbad.dll', 'node-LICENSE', 'LICENSE', 'THIRD-PARTY.md') {
  if (-not (Test-Path "$App\$f")) { throw "dist\app is missing $f" }
}
# the qsb shaders are build outputs written into src\qml\components, so a
# deploy from a tree that never built them ships QML that can't draw
if (-not (Get-ChildItem "$App\melo-qml" -Recurse -File -Filter *.qsb | Select-Object -First 1)) {
  throw "dist\app is missing melo-qml\**\*.qsb" }
if (-not (Get-ChildItem "$App\presets" -Recurse -File -Filter *.milk | Select-Object -First 1)) {
  throw "dist\app is missing presets\*.milk" }
Write-Host "dist ready: $([math]::Round((Get-ChildItem $Out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)) MB"
