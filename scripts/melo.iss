; Inno Setup script for melo - LZMA2/max compression installer.
; Built in CI: iscc /O<outdir> scripts/melo.iss (dist/ prepared by the deploy step)
; the version comes from CMakeLists.txt: iscc /DAppVersion=<x.y.z> (windows.yml)
#ifndef AppVersion
  #error AppVersion is not set: iscc /DAppVersion=<x.y.z>
#endif

[Setup]
; fixed, so a newer installer upgrades the old install in place
AppId={{54490D21-C3EC-42E2-8B30-D6314E8FA569}
AppName=melo
AppVersion={#AppVersion}
AppPublisher=melo-foundation
DefaultDirName={autopf}\melo
DisableProgramGroupPage=yes
Compression=lzma2/max
SolidCompression=yes
OutputBaseFilename=melo-setup
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\melo.exe
ChangesAssociations=yes
; GPL-3.0 s4/s5: the licence is conveyed with the work. The installer showed
; none, and no file in dist\ carried one either.
LicenseFile=..\LICENSE
SetupIconFile=..\resources\melo.ico

[InstallDelete]
; an upgrade replaces app\ whole: files a newer build dropped must go
Type: filesandordirs; Name: "{app}\app"
; the flat layout before app\: its DLLs beside melo.exe would load ahead of app\
Type: files; Name: "{app}\*.dll"
Type: files; Name: "{app}\node.exe"
Type: files; Name: "{app}\ffmpeg.exe"
Type: files; Name: "{app}\gst-plugin-scanner.exe"
Type: files; Name: "{app}\node-LICENSE"
Type: files; Name: "{app}\ffmpeg-COPYING.LGPLv2.1"
Type: files; Name: "{app}\LICENSE"
Type: filesandordirs; Name: "{app}\LICENSES"
Type: filesandordirs; Name: "{app}\gst-plugins"
Type: filesandordirs; Name: "{app}\gio-modules"
Type: filesandordirs; Name: "{app}\melo-qml"
Type: filesandordirs; Name: "{app}\fonts"
Type: filesandordirs; Name: "{app}\presets"
Type: filesandordirs; Name: "{app}\plugin-qml-imports"
Type: filesandordirs; Name: "{app}\qml"
Type: filesandordirs; Name: "{app}\sidecar"
Type: filesandordirs; Name: "{app}\platforms"
Type: filesandordirs; Name: "{app}\imageformats"
Type: filesandordirs; Name: "{app}\iconengines"
Type: filesandordirs; Name: "{app}\tls"
Type: filesandordirs; Name: "{app}\networkinformation"
Type: filesandordirs; Name: "{app}\generic"
Type: filesandordirs; Name: "{app}\qmltooling"

[Files]
Source: "..\dist\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\melo"; Filename: "{app}\melo.exe"; AppUserModelID: "MeloFoundation.melo"
Name: "{autodesktop}\melo"; Filename: "{app}\melo.exe"; AppUserModelID: "MeloFoundation.melo"; Tasks: desktopicon

; melo writes this on start; it goes with melo
[Registry]
; melo in Open with and Default apps for the audio it imports; no type is taken over
Root: HKA; Subkey: "Software\Classes\melo.audio"; ValueType: string; ValueData: "Audio file"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\melo.audio\DefaultIcon"; ValueType: string; ValueData: "{app}\melo.exe,0"
Root: HKA; Subkey: "Software\Classes\melo.audio\shell\open\command"; ValueType: string; ValueData: """{app}\melo.exe"" ""%1"""
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\shell\open\command"; ValueType: string; ValueData: """{app}\melo.exe"" ""%1"""; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\melo\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "melo"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\melo\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "A YouTube integrated native desktop music player."
Root: HKA; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "melo"; ValueData: "Software\melo\Capabilities"; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.mp3\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".mp3"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".mp3"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.opus\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".opus"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".opus"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.ogg\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".ogg"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".ogg"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.webm\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".webm"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".webm"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.m4a\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".m4a"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".m4a"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.flac\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".flac"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".flac"; ValueData: "melo.audio"
Root: HKA; Subkey: "Software\Classes\.wav\OpenWithProgids"; ValueType: string; ValueName: "melo.audio"; ValueData: ""; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".wav"; ValueData: ""
Root: HKA; Subkey: "Software\melo\Capabilities\FileAssociations"; ValueType: string; ValueName: ".wav"; ValueData: "melo.audio"
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\MeloFoundation.melo"; Flags: uninsdeletekey dontcreatekey

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; Flags: unchecked

[UninstallRun]
; the plugin box's grants on the user's files and its AppContainer profiles
Filename: "{app}\app\melo-plugin-box.exe"; Parameters: "forget-all"; Flags: runhidden waituntilterminated; RunOnceId: "PluginBoxForget"

[Run]
Filename: "{app}\melo.exe"; Description: "Launch melo"; Flags: nowait postinstall skipifsilent
