; Inno Setup script for melo - LZMA2/max compression installer.
; Built in CI: iscc /O<outdir> scripts/melo.iss (dist/ prepared by the deploy step)
; the version comes from CMakeLists.txt: iscc /DAppVersion=<x.y.z> (windows.yml)
#ifndef AppVersion
  #error AppVersion is not set: iscc /DAppVersion=<x.y.z>
#endif
; the art: python scripts/installer-art.py parts build-installer-art <x.y.z>
#define ArtDir "..\build-installer-art"

; a preview (iscc /DPreview) installs beside the release: its own AppId, folder, shortcuts,
; AppUserModelID and registration
#ifdef Preview
  #define AppKey "melo-preview"
  #define AppTitle "melo preview"
  #define AppUmid "MeloFoundation.melo.preview"
  #define AppGuid "{{B6F3C1E2-7A4D-4E8B-9C2F-5D1A8E3B7F60}"
#else
  #define AppKey "melo"
  #define AppTitle "melo"
  #define AppUmid "MeloFoundation.melo"
  #define AppGuid "{{54490D21-C3EC-42E2-8B30-D6314E8FA569}"
#endif

[Setup]
; fixed, so a newer installer upgrades the old install in place
AppId={#AppGuid}
AppName={#AppTitle}
AppVersion={#AppVersion}
AppPublisher=melo-foundation
DefaultDirName={autopf}\{#AppKey}
DisableProgramGroupPage=yes
Compression=lzma2/max
SolidCompression=yes
OutputBaseFilename=melo-setup
ArchitecturesAllowed=x64compatible
; Qt 6.12 needs Windows 10 1809 or later
MinVersion=10.0.17763
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequiredOverridesAllowed=dialog
UninstallDisplayIcon={app}\melo.exe
ChangesAssociations=yes
; GPL-3.0 s4/s5: the licence is conveyed with the work. The installer showed
; none, and no file in dist\ carried one either.
LicenseFile=..\LICENSE
SetupIconFile=..\resources\melo.ico
DisableWelcomePage=no
DisableReadyPage=yes
WizardStyle=modern
WizardImageFile={#ArtDir}\wz-classic-1.png,{#ArtDir}\wz-classic-2.png
WizardSmallImageFile={#ArtDir}\wzs-1.png,{#ArtDir}\wzs-2.png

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
; first in the solid archive, so extracting one costs little
Source: "{#ArtDir}\*.png"; Flags: dontcopy
Source: "..\dist\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#AppTitle}"; Filename: "{app}\melo.exe"; AppUserModelID: "{#AppUmid}"
Name: "{autodesktop}\{#AppTitle}"; Filename: "{app}\melo.exe"; AppUserModelID: "{#AppUmid}"; Tasks: desktopicon

; melo writes this on start; it goes with melo
[Registry]
; melo in Open with and Default apps for the audio it imports; no type is taken over
Root: HKA; Subkey: "Software\Classes\{#AppKey}.audio"; ValueType: string; ValueData: "Audio file"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\{#AppKey}.audio\DefaultIcon"; ValueType: string; ValueData: "{app}\melo.exe,0"
Root: HKA; Subkey: "Software\Classes\{#AppKey}.audio\shell\open\command"; ValueType: string; ValueData: """{app}\melo.exe"" ""%1"""
Root: HKA; Subkey: "Software\Classes\{#AppKey}.plugin"; ValueType: string; ValueData: "melo plugin"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\Classes\{#AppKey}.plugin\DefaultIcon"; ValueType: string; ValueData: "{app}\melo.exe,0"
Root: HKA; Subkey: "Software\Classes\{#AppKey}.plugin\shell\open\command"; ValueType: string; ValueData: """{app}\melo.exe"" ""%1"""
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\.meloplugin"; ValueType: string; ValueData: "{#AppKey}.plugin"; Flags: uninsdeletevalue
#endif
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\shell\open\command"; ValueType: string; ValueData: """{app}\melo.exe"" ""%1"""; Flags: uninsdeletekey
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "{#AppTitle}"; Flags: uninsdeletekey
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "A YouTube integrated native desktop music player."
Root: HKA; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "{#AppTitle}"; ValueData: "Software\{#AppKey}\Capabilities"; Flags: uninsdeletevalue
Root: HKA; Subkey: "Software\Classes\.mp3\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".mp3"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".mp3"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.opus\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".opus"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".opus"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.ogg\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".ogg"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".ogg"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.webm\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".webm"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".webm"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.m4a\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".m4a"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".m4a"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.flac\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".flac"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".flac"; ValueData: "{#AppKey}.audio"
Root: HKA; Subkey: "Software\Classes\.wav\OpenWithProgids"; ValueType: string; ValueName: "{#AppKey}.audio"; ValueData: ""; Flags: uninsdeletevalue
#ifndef Preview
Root: HKA; Subkey: "Software\Classes\Applications\melo.exe\SupportedTypes"; ValueType: string; ValueName: ".wav"; ValueData: ""
#endif
Root: HKA; Subkey: "Software\{#AppKey}\Capabilities\FileAssociations"; ValueType: string; ValueName: ".wav"; ValueData: "{#AppKey}.audio"
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\{#AppUmid}"; Flags: uninsdeletekey dontcreatekey

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; Flags: unchecked

[UninstallRun]
; the plugin box's grants on the user's files and its AppContainer profiles
Filename: "{app}\app\melo-plugin-box.exe"; Parameters: "forget-all"; Flags: runhidden waituntilterminated; RunOnceId: "PluginBoxForget"

[Run]
Filename: "{app}\melo.exe"; Description: "Launch {#AppTitle}"; Flags: nowait postinstall skipifsilent

[Code]
#include ArtDir + "\art.isi"

{ Each run draws a random backdrop, lockup, shadow and wizard look from the pool.
  /ART=B,L,S,W picks one: W is 0 classic, 1 Win95, 2 dark, 3 Hi-Fi amber, 4 Hi-Fi green. }
function GetSystemMetrics(Index: Integer): Integer; external 'GetSystemMetrics@user32.dll stdcall';
function SetWindowTheme(Wnd: HWND; SubApp, IdList: String): Integer; external 'SetWindowTheme@uxtheme.dll stdcall';
function DwmSetWindowAttribute(Wnd: HWND; Attr: Integer; var Value: Integer; Size: Integer): Integer; external 'DwmSetWindowAttribute@dwmapi.dll stdcall';
function SetTimer(Wnd, Id, Elapse, Func: Longword): Longword; external 'SetTimer@user32.dll stdcall';
function SetWindowLong(Wnd: HWND; Index: Integer; NewLong: Longword): Longword; external 'SetWindowLongW@user32.dll stdcall';
function CallWindowProc(Proc: Longword; Wnd: HWND; Msg, WParam, LParam: Longint): Longint; external 'CallWindowProcW@user32.dll stdcall';
function GetTickCount: Longword; external 'GetTickCount@kernel32.dll stdcall';
function GetCurrentProcessId: Longword; external 'GetCurrentProcessId@kernel32.dll stdcall';
function KillTimer(Wnd, Id: Longword): Boolean; external 'KillTimer@user32.dll stdcall';
function GetAsyncKeyState(Key: Integer): Integer; external 'GetAsyncKeyState@user32.dll stdcall';
type TPt = record X, Y: Longint; end;
function GetCursorPos(var P: TPt): Boolean; external 'GetCursorPos@user32.dll stdcall';

var
  Seed: Int64;
  ArtB, ArtL, ArtS, ArtW, K: Integer;
  Back: TSetupForm;
  Skin: array[0..2] of TBitmapButton;
  SkinNow: array[0..2] of String;
  SkinPrefix: String;
  Readout: TNewStaticText;
  OldProc: Longword;
  TimerId: Longword;
  Done: Boolean;
  Close: TBitmapButton;
  Bar: TBitmapButton;
  BarNow: Integer;
  ClosePressed: Integer;
  Inset: Integer;
  Boxes: array of TButtonControl;
  BoxLabels: array of TNewStaticText;
  CaptionPx: Integer;
  Ground, Ink, Dim, Tint: TColor;

function RGB(R, G, B: Integer): TColor;
begin
  Result := R + G * 256 + B * 65536;
end;

function Pick(Range: Integer): Integer;
begin
  { Setup never seeds Random: a Lehmer generator seeded from the clock and process }
  if Seed = 0 then Seed := (Int64(GetTickCount) * 7919 + GetCurrentProcessId) mod 2147483646 + 1;
  Seed := (Seed * 48271) mod 2147483647;
  Result := Seed mod Range;
end;

function ArtFile(const Name: String): String;
begin
  { once: Setup's extractor cannot run while it installs, and the exit question can show then }
  Result := ExpandConstant('{tmp}\' + Name);
  if not FileExists(Result) then ExtractTemporaryFile(Name);
end;

function Scaled(const Name: String): String;
begin
  Result := ArtFile(Format('%s-%d.png', [Name, K]));
end;

function Picture(Parent: TWinControl; const Path: String; X, Y, W, H: Integer): TBitmapImage;
begin
  Result := TBitmapImage.Create(Parent);
  Result.Parent := Parent;
  Result.BackColor := clNone;
  Result.Stretch := True;
  Result.PngImage.LoadFromFile(Path);
  Result.SetBounds(X, Y, W, H);
end;

function NextInt(var S: String): Integer;
var P: Integer;
begin
  P := Pos(',', S);
  if P = 0 then P := Length(S) + 1;
  Result := StrToIntDef(Copy(S, 1, P - 1), -1);
  Delete(S, 1, P);
end;

procedure Choose;
var Arg, Need: String; Tries: Integer;
begin
  Arg := ExpandConstant('{param:ART|}');
  if Arg <> '' then begin
    ArtB := NextInt(Arg); ArtL := NextInt(Arg); ArtS := NextInt(Arg); ArtW := NextInt(Arg);
  end else begin
    { re-pick until the lockup reads on the backdrop: 3.5:1, a glow 4.5:1 }
    for Tries := 1 to 1000 do begin
      ArtB := Pick(ArtBackdrops); ArtL := Pick(ArtLockups);
      repeat ArtS := Pick(ArtShadows + 1) until ArtShadowPool[ArtS + 1] = '1';
      Need := '1';
      if ArtS = ArtGlow then Need := '2';
      if Copy(ArtMask(ArtB), ArtL + 1, 1) >= Need then Break;
    end;
    { the wizard follows the backdrop's era }
    ArtW := ArtLook(ArtB);
    if ArtW = 3 then ArtW := 3 + Pick(2);
    if (ArtW > 4) or (ArtLookPool[ArtW + 1] <> '1') then
      repeat ArtW := Pick(5) until ArtLookPool[ArtW + 1] = '1';
  end;
  Log(Format('Art: %s / look %d (/ART=%d,%d,%d,%d)', [ArtName(ArtB, ArtL, ArtS), ArtW, ArtB, ArtL, ArtS, ArtW]));
end;

procedure ShowBackdrop;
var W, H, LH, LW, P: Integer; Sc: Extended; Lk: TBitmapImage; L: TPngImage;
begin
  W := GetSystemMetrics(0); H := GetSystemMetrics(1);
  Back := CreateCustomForm(W, H, False, False);
  Back.CenterOnShow := False;
  Back.BorderStyle := bsNone;
  Back.Position := poDesigned;
  Back.Color := clBlack;
  Back.Caption := 'melo';
  Back.SetBounds(0, 0, W, H);
  Picture(Back, ArtFile(Format('bd%.3d.png', [ArtB])), 0, 0, W, H);
  { the art is drawn for 1024x640: the lockup at 16,14, 104 high }
  Sc := H / 640.0;
  L := TPngImage.Create;
  try
    L.LoadFromFile(ArtFile(Format('lk%.2d-%d.png', [ArtL, K])));
    LH := Round(104 * Sc);
    { on a short screen the lockup shrinks to clear the wizard }
    P := (H - WizardForm.Height) div 2 - Round(14 * Sc) - ScaleY(10);
    if LH > P then LH := P;
    if LH < ScaleY(40) then LH := ScaleY(40);
    LW := Round(L.Width * LH / L.Height);
    if ArtS < ArtShadows then begin
      P := Round(ArtPad * LH / 104.0);
      Picture(Back, ArtFile(Format('sh%d-%d.png', [ArtS, K])), Round(16 * Sc) - P, Round(14 * Sc) - P, LW + 2 * P, LH + 2 * P);
    end;
    Lk := Picture(Back, ArtFile(Format('lk%.2d-%d.png', [ArtL, K])), Round(16 * Sc), Round(14 * Sc), LW, LH);
  finally
    L.Free;
  end;
  Back.Enabled := False;   { a click on it never brings it over the wizard }
  Back.Show;
end;

{ --- drawing at device pixels ------------------------------------------------------------- }

function Mix(A, B: TColor; T: Integer): TColor;
begin
  { A to B by T/255 }
  Result := ((A and $FF) * (255 - T) + (B and $FF) * T) div 255
    + (((A shr 8) and $FF) * (255 - T) + ((B shr 8) and $FF) * T) div 255 * 256
    + (((A shr 16) and $FF) * (255 - T) + ((B shr 16) and $FF) * T) div 255 * 65536;
end;

function Root(V: Extended): Extended;
var I: Integer;
begin
  Result := V;
  if V <= 0 then begin Result := 0; Exit; end;
  for I := 1 to 24 do Result := (Result + V / Result) / 2;
end;

procedure Box(C: TCanvas; X0, Y0, X1, Y1: Integer; Col: TColor);
begin
  { fills X0..X1-1, Y0..Y1-1 }
  if (X1 <= X0) or (Y1 <= Y0) then Exit;
  C.Brush.Style := bsSolid; C.Brush.Color := Col; C.Pen.Color := Col;
  C.Rectangle(X0, Y0, X1, Y1);
end;

procedure RoundFill(C: TCanvas; X0, Y0, W, H, R: Integer; Col: TColor);
var X, Y, Cov, PX, PY: Integer; D: Extended;
begin
  { a rounded rectangle with anti-aliased corners, blended over what is already there }
  if R < 1 then begin Box(C, X0, Y0, X0 + W, Y0 + H, Col); Exit; end;
  Box(C, X0 + R, Y0, X0 + W - R, Y0 + H, Col);
  Box(C, X0, Y0 + R, X0 + W, Y0 + H - R, Col);
  for Y := 0 to R - 1 do
    for X := 0 to R - 1 do begin
      D := Root((R - X - 0.5) * (R - X - 0.5) + (R - Y - 0.5) * (R - Y - 0.5));
      Cov := Round((R - D + 0.5) * 255);
      if Cov > 255 then Cov := 255;
      if Cov > 0 then begin
        PX := X0 + X; PY := Y0 + Y; C.Pixels[PX, PY] := Mix(C.Pixels[PX, PY], Col, Cov);
        PX := X0 + W - 1 - X; C.Pixels[PX, PY] := Mix(C.Pixels[PX, PY], Col, Cov);
        PY := Y0 + H - 1 - Y; C.Pixels[PX, PY] := Mix(C.Pixels[PX, PY], Col, Cov);
        PX := X0 + X; C.Pixels[PX, PY] := Mix(C.Pixels[PX, PY], Col, Cov);
      end;
    end;
end;

function NewBitmap(W, H: Integer; Ground: TColor): TBitmap;
begin
  Result := TBitmap.Create;
  Result.Width := W; Result.Height := H;
  Box(Result.Canvas, 0, 0, W, H, Ground);
end;

procedure PaintText(C: TCanvas; const Text, Face: String; Px: Integer; Bold: Boolean; Col: TColor; X, Y: Integer);
begin
  C.Brush.Style := bsClear;
  C.Font.Name := Face;
  C.Font.Height := -Px;
  if Bold then C.Font.Style := [fsBold] else C.Font.Style := [];
  C.Font.Color := Col;
  C.TextOut(X, Y, Text);
end;

{ --- helpers --------------------------------------------------------------------------- }

function Plain(const Text: String): String;
begin
  Result := Text;
  StringChangeEx(Result, '&', '', True);
  StringChangeEx(Result, '<', '', True);
  StringChangeEx(Result, '>', '', True);
  Result := Trim(Result);
end;

function Native(I: Integer): TNewButton;
begin
  case I of
    0: Result := WizardForm.BackButton;
    1: Result := WizardForm.NextButton;
  else
    Result := WizardForm.CancelButton;
  end;
end;

function AbsX(C: TControl): Integer;
begin
  { a control's left edge in the wizard's client area }
  Result := C.Left;
  while (C.Parent <> nil) and (C.Parent <> WizardForm) do begin
    C := C.Parent; Result := Result + C.Left;
  end;
end;

function AbsY(C: TControl): Integer;
begin
  Result := C.Top;
  while (C.Parent <> nil) and (C.Parent <> WizardForm) do begin
    C := C.Parent; Result := Result + C.Top;
  end;
end;

procedure Geo(const Name: String; C: TControl);
begin
  if C.Visible then
    Log(Format('Geo %s %d %d %d %d', [Name, AbsX(C), AbsY(C), C.Width, C.Height]));
end;

procedure LogGeometry(Page: Integer);
begin
  { the layout as built, for the review's table of edges and gaps }
  Log(Format('Geo page %d client %d %d dpi %d', [Page, WizardForm.ClientWidth, WizardForm.ClientHeight, ScaleX(96)]));
  if (Page = wpWelcome) or (Page = wpFinished) then begin
    if Page = wpWelcome then begin
      Geo('image', WizardForm.WizardBitmapImage); Geo('title', WizardForm.WelcomeLabel1); Geo('text', WizardForm.WelcomeLabel2);
    end else begin
      Geo('image', WizardForm.WizardBitmapImage2); Geo('title', WizardForm.FinishedHeadingLabel); Geo('text', WizardForm.FinishedLabel);
      Geo('runlist', WizardForm.RunList);
    end;
  end else begin
    Geo('header', WizardForm.MainPanel); Geo('title', WizardForm.PageNameLabel); Geo('subtitle', WizardForm.PageDescriptionLabel);
    Geo('tile', WizardForm.WizardSmallBitmapImage); Geo('body', WizardForm.InnerNotebook);
  end;
  Geo('back', WizardForm.BackButton); Geo('next', WizardForm.NextButton); Geo('cancel', WizardForm.CancelButton);
end;

{ --- the boxes and colours of the dark looks ------------------------------------------- }

procedure BoxLabelClick(Sender: TObject);
var I: Integer;
begin
  for I := 0 to GetArrayLength(BoxLabels) - 1 do
    if Sender = BoxLabels[I] then begin
      if Boxes[I] is TNewRadioButton then TNewRadioButton(Boxes[I]).Checked := True
      else TNewCheckBox(Boxes[I]).Checked := not TNewCheckBox(Boxes[I]).Checked;
    end;
end;

procedure DarkBox(B: TButtonControl);
var L: TNewStaticText; N: Integer;
begin
  { Windows draws a themed box's text black: the box keeps its caption but shows only the box, a label shows the text }
  L := TNewStaticText.Create(WizardForm);
  L.Parent := B.Parent;
  L.Color := Ground; L.Font.Color := Ink;
  L.AutoSize := False;
  L.SetBounds(B.Left + ScaleX(18), B.Top, B.Width - ScaleX(18), B.Height);
  L.OnClick := @BoxLabelClick;
  N := GetArrayLength(Boxes);
  SetLength(Boxes, N + 1); SetLength(BoxLabels, N + 1);
  Boxes[N] := B; BoxLabels[N] := L;
  SetWindowTheme(B.Handle, 'DarkMode_Explorer', '');
end;

procedure BoxSync;
var I: Integer;
begin
  { the labels follow the boxes Setup shows, moves and renames at run time (the preparing page does all three) }
  for I := 0 to GetArrayLength(Boxes) - 1 do begin
    if Boxes[I].Width > ScaleX(16) then begin
      BoxLabels[I].Width := Boxes[I].Width - ScaleX(18);
      Boxes[I].Width := ScaleX(16);
    end;
    BoxLabels[I].Left := Boxes[I].Left + ScaleX(18);
    BoxLabels[I].Top := Boxes[I].Top + (Boxes[I].Height - ScaleY(15)) div 2;
    BoxLabels[I].Height := ScaleY(15);
    if Boxes[I] is TNewRadioButton then BoxLabels[I].Caption := TNewRadioButton(Boxes[I]).Caption
    else BoxLabels[I].Caption := TNewCheckBox(Boxes[I]).Caption;
    BoxLabels[I].Visible := Boxes[I].Visible;
  end;
end;

procedure Recolour(C: TWinControl);
var I: Integer; Ctl: TControl; Text: String;
begin
  for I := 0 to C.ControlCount - 1 do begin
    Ctl := C.Controls[I];
    if Ctl is TNewStaticText then begin
      TNewStaticText(Ctl).Color := Ground; TNewStaticText(Ctl).Font.Color := Dim;
    end else if Ctl is TNewNotebookPage then
      TNewNotebookPage(Ctl).Color := Ground
    else if Ctl is TPanel then
      TPanel(Ctl).Color := Ground
    else if Ctl is TNewCheckBox then begin
      TNewCheckBox(Ctl).Color := Ground; DarkBox(TNewCheckBox(Ctl));
    end else if Ctl is TNewRadioButton then begin
      TNewRadioButton(Ctl).Color := Ground; DarkBox(TNewRadioButton(Ctl));
    end else if Ctl is TRichEditViewer then begin
      { rich text keeps its own black: the plain-text memo takes Font.Color }
      Text := TRichEditViewer(Ctl).Text;
      TRichEditViewer(Ctl).UseRichEdit := False;
      TRichEditViewer(Ctl).Text := Text;
      TRichEditViewer(Ctl).Color := RGB(17, 17, 17); TRichEditViewer(Ctl).Font.Color := Ink;
      TRichEditViewer(Ctl).BorderStyle := bsNone;   { an unthemed edge is white }
      TRichEditViewer(Ctl).BevelKind := bkNone;
    end else if Ctl is TMemo then begin
      TMemo(Ctl).Color := RGB(17, 17, 17); TMemo(Ctl).Font.Color := Ink;
      TMemo(Ctl).BorderStyle := bsNone;
      TMemo(Ctl).ScrollBars := ssVertical; TMemo(Ctl).WordWrap := True;   { no scroll corner: dark scroll bars leave it light }
    end else if Ctl is TEdit then begin
      TEdit(Ctl).Color := RGB(17, 17, 17); TEdit(Ctl).Font.Color := Ink;
    end else if Ctl is TNewCheckListBox then begin
      TNewCheckListBox(Ctl).Color := Ground; TNewCheckListBox(Ctl).Font.Color := Ink;
    end else if Ctl is TBevel then
      Ctl.Visible := False;
    if Ctl is TWinControl then begin
      if (Ctl is TNewCheckBox) or (Ctl is TNewRadioButton) then
        { DarkBox themed it }
      else if Ctl is TNewProgressBar then
        SetWindowTheme(TWinControl(Ctl).Handle, ' ', ' ')   { unthemed: it takes PBM_SETBARCOLOR }
      else if Ctl is TEdit then
        SetWindowTheme(TWinControl(Ctl).Handle, 'DarkMode_CFD', '')
      else
        SetWindowTheme(TWinControl(Ctl).Handle, 'DarkMode_Explorer', '');
      Recolour(TWinControl(Ctl));
    end;
  end;
end;

procedure Unthemed(C: TWinControl);
var I: Integer; Ctl: TControl;
begin
  { Windows draws unthemed controls the Windows 95 way }
  for I := 0 to C.ControlCount - 1 do begin
    Ctl := C.Controls[I];
    if Ctl is TWinControl then begin
      SetWindowTheme(TWinControl(Ctl).Handle, ' ', ' ');
      Unthemed(TWinControl(Ctl));
    end;
    if Ctl is TNewStaticText then TNewStaticText(Ctl).Font.Name := 'Microsoft Sans Serif';
  end;
end;

{ --- drawn captions -------------------------------------------------------------------- }

procedure CancelClick(Sender: TObject);
begin
  WizardForm.CancelButton.OnClick(WizardForm.CancelButton);
end;

function CaptionProc(Wnd: HWND; Msg, WParam, LParam: Longint): Longint;
var Y: Integer;
begin
  { the drawn caption answers hit tests as a title bar, so Windows moves the window by it }
  Result := CallWindowProc(OldProc, Wnd, Msg, WParam, LParam);
  if Done then Exit;
  if (Msg = $0084) and (Result = 1) then begin   { WM_NCHITTEST on the client area }
    Y := (LParam shr 16) and $FFFF;
    if Y > 32767 then Y := Y - 65536;
    if Y - WizardForm.Top < CaptionPx then Result := 2;   { HTCAPTION }
  end;
end;

function Win95CloseOf(W, H: Integer; Pressed, Disabled: Boolean): TBitmap;
var C: TCanvas; Lt, Dk, Hi, Sh: TColor; S: Extended; GW, GH, T, X, Y, OX, OY: Integer;
begin
  { Windows 98's caption close button (DrawFrameControl, DFCS_CAPTIONCLOSE): a raised 16x14 face, the Marlett "r" cross }
  Result := NewBitmap(W, H, RGB(192, 192, 192));
  C := Result.Canvas;
  Hi := RGB(255, 255, 255); Lt := RGB(192, 192, 192); Sh := RGB(128, 128, 128); Dk := RGB(0, 0, 0);
  if Pressed then begin
    Box(C, 0, 0, W, 1, Dk); Box(C, 0, 0, 1, H, Dk); Box(C, 0, H - 1, W, H, Hi); Box(C, W - 1, 0, W, H, Hi);
    Box(C, 1, 1, W - 1, 2, Sh); Box(C, 1, 1, 2, H - 1, Sh); Box(C, 1, H - 2, W - 1, H - 1, Lt); Box(C, W - 2, 1, W - 1, H - 1, Lt);
  end else begin
    Box(C, 0, 0, W, 1, Hi); Box(C, 0, 0, 1, H, Hi); Box(C, 0, H - 1, W, H, Dk); Box(C, W - 1, 0, W, H, Dk);
    Box(C, 1, 1, W - 1, 2, Lt); Box(C, 1, 1, 2, H - 1, Lt); Box(C, 1, H - 2, W - 1, H - 1, Sh); Box(C, W - 2, 1, W - 1, H - 1, Sh);
  end;
  { the cross: 8x7 with 2 px strokes at 96 dpi, the same proportions at other scales }
  S := H / 14.0;
  GW := Round(8 * S); GH := Round(7 * S); T := Round(2 * S);
  OX := (W - GW) div 2; OY := (H - GH) div 2;
  if Pressed then begin OX := OX + 1; OY := OY + 1; end;
  if Disabled then begin
    { a disabled caption button: the cross in grey with a white copy 1 px down-right }
    for Y := 0 to GH - 1 do begin
      if GH > 1 then X := Round(Y * (GW - T) / (GH - 1)) else X := 0;
      Box(C, OX + X + 1, OY + Y + 1, OX + X + T + 1, OY + Y + 2, Hi);
      Box(C, OX + GW - X - T + 1, OY + Y + 1, OX + GW - X + 1, OY + Y + 2, Hi);
    end;
    Dk := Sh;
  end;
  for Y := 0 to GH - 1 do begin
    if GH > 1 then X := Round(Y * (GW - T) / (GH - 1)) else X := 0;
    Box(C, OX + X, OY + Y, OX + X + T, OY + Y + 1, Dk);
    Box(C, OX + GW - X - T, OY + Y, OX + GW - X, OY + Y + 1, Dk);
  end;
end;

function Win95Close(W, H: Integer; Pressed: Boolean): TBitmap;
begin
  Result := Win95CloseOf(W, H, Pressed, False);
end;

function HiFiClose(W, H: Integer): TBitmap;
var C: TCanvas; M, L: Integer;
begin
  { Hi-Fi's title-bar key (tb-rest) with a cross }
  Result := NewBitmap(W, H, RGB(44, 46, 50));
  C := Result.Canvas;
  RoundFill(C, 0, 0, W, H, ScaleX(3), RGB(14, 14, 15));
  RoundFill(C, 1, 1, W - 2, H - 2, ScaleX(3) - 1, RGB(67, 67, 68));
  Box(C, ScaleX(3), 1, W - ScaleX(3), 1 + ScaleY(1), RGB(123, 123, 124));
  M := W div 2; L := ScaleX(4);
  C.Pen.Color := RGB(209, 209, 210); C.Pen.Width := ScaleX(2);
  C.MoveTo(M - L, H div 2 - L); C.LineTo(M + L, H div 2 + L);
  C.MoveTo(M - L, H div 2 + L); C.LineTo(M + L, H div 2 - L);
  C.Pen.Width := 1;
end;

function CaptionBarAt(const Look, Title: String; W, H, TitleX: Integer): TBitmap;
var C: TCanvas; X, Y: Integer;
begin
  { the caption drawn at device pixels: Windows 98's gradient or Hi-Fi's graphite, and the title }
  Result := NewBitmap(W, H, RGB(31, 33, 36));
  C := Result.Canvas;
  if Look = 'win95' then begin
    for X := 0 to W - 1 do
      Box(C, X, 0, X + 1, H, Mix(RGB(0, 0, 128), RGB(16, 132, 208), X * 255 div W));
    PaintText(C, Title, 'Microsoft Sans Serif', ScaleY(11), True, RGB(255, 255, 255), TitleX, (H - ScaleY(13)) div 2);
  end else begin
    for Y := 0 to H - 1 do
      Box(C, 0, Y, W, Y + 1, Mix(RGB(54, 55, 59), RGB(34, 35, 38), Y * 255 div H));
    Box(C, 0, 0, W, 1, RGB(96, 98, 104));
    PaintText(C, Title, 'Segoe UI', ScaleY(13), False, RGB(209, 209, 210), TitleX, (H - ScaleY(17)) div 2);
  end;
end;

function CaptionBar(const Look, Title: String; W, H: Integer): TBitmap;
begin
  if Look = 'win95' then Result := CaptionBarAt(Look, Title, W, H, ScaleX(21)) else Result := CaptionBarAt(Look, Title, W, H, ScaleX(24));
end;

function OwnCaption(const Look: String; CapH, Extra, CloseW, CloseH, CloseRight, CloseTop: Integer): Integer;
var I, W, Dy, N: Integer; BL, BT, BW, BH: array of Integer; Bar: TBitmapImage; Bmp: TBitmap;
begin
  { a caption of the look's own: the form loses its frame and everything moves down }
  N := WizardForm.ControlCount;
  SetLength(BL, N); SetLength(BT, N); SetLength(BW, N); SetLength(BH, N);
  for I := 0 to N - 1 do begin
    BL[I] := WizardForm.Controls[I].Left; BT[I] := WizardForm.Controls[I].Top;
    BW[I] := WizardForm.Controls[I].Width; BH[I] := WizardForm.Controls[I].Height;
  end;
  I := WizardForm.ClientHeight; W := WizardForm.ClientWidth;
  Dy := Inset + ScaleY(CapH + Extra);
  WizardForm.BorderStyle := bsNone;
  WizardForm.ClientWidth := W;
  WizardForm.ClientHeight := I + Dy + Inset;
  for I := 0 to N - 1 do
    WizardForm.Controls[I].SetBounds(BL[I], BT[I] + Dy, BW[I], BH[I]);
  Bar := TBitmapImage.Create(WizardForm);
  Bar.Parent := WizardForm;
  Bar.SetBounds(Inset, Inset, W - 2 * Inset, ScaleY(CapH));
  Bmp := CaptionBar(Look, 'melo Setup', Bar.Width, Bar.Height);
  try
    Bar.Bitmap := Bmp;
  finally
    Bmp.Free;
  end;
  if Look = 'win95' then begin
    { the icon, at a size made for the scale }
    I := ScaleX(16);
    if I > 48 then I := 48;
    with TBitmapImage.Create(WizardForm) do begin
      Parent := WizardForm; BackColor := clNone; Stretch := False;
      PngImage.LoadFromFile(ArtFile(Format('icon-%d.png', [I])));
      SetBounds(Inset + ScaleX(2), Inset + (ScaleY(CapH) - I) div 2, I, I);
    end;
  end;
  Close := TBitmapButton.Create(WizardForm);
  Close.Parent := WizardForm;
  Close.Stretch := False;
  Close.SetBounds(W - Inset - ScaleX(CloseRight) - ScaleX(CloseW), Inset + ScaleY(CloseTop), ScaleX(CloseW), ScaleY(CloseH));
  if Look = 'win95' then Bmp := Win95Close(Close.Width, Close.Height, False) else Bmp := HiFiClose(Close.Width, Close.Height);
  try
    Close.Bitmap := Bmp;
  finally
    Bmp.Free;
  end;
  Close.OnClick := @CancelClick;
  Close.TabStop := False;   { Enter and Esc stay with Setup's own buttons }
  Result := Inset + ScaleY(CapH);
  CaptionPx := Result;
  OldProc := SetWindowLong(WizardForm.Handle, -4, CreateCallback(@CaptionProc));   { GWL_WNDPROC }
end;

procedure Win95Frame(F: TForm);
var W, H, I: Integer; P: TPanel;
begin
  { Windows 98's window edge (EDGE_RAISED plus a face pad): light/black outside, white/grey inside, 3 px }
  W := F.ClientWidth; H := F.ClientHeight;
  for I := 0 to 7 do begin
    P := TPanel.Create(F);
    P.Parent := F;
    P.BevelOuter := bvNone; P.ParentBackground := False;
    case I of
      0: begin P.SetBounds(0, 0, W, 1); P.Color := RGB(192, 192, 192); end;
      1: begin P.SetBounds(0, 0, 1, H); P.Color := RGB(192, 192, 192); end;
      2: begin P.SetBounds(1, 1, W - 2, 1); P.Color := RGB(255, 255, 255); end;
      3: begin P.SetBounds(1, 1, 1, H - 2); P.Color := RGB(255, 255, 255); end;
      4: begin P.SetBounds(0, H - 1, W, 1); P.Color := RGB(0, 0, 0); end;
      5: begin P.SetBounds(W - 1, 0, 1, H); P.Color := RGB(0, 0, 0); end;
      6: begin P.SetBounds(1, H - 2, W - 2, 1); P.Color := RGB(128, 128, 128); end;
    else
      begin P.SetBounds(W - 2, 1, 1, H - 2); P.Color := RGB(128, 128, 128); end;
    end;
  end;
end;

{ --- keys ------------------------------------------------------------------------------- }

function KeyBitmap(Cap: String; Enabled, Default: Boolean; W, H: Integer): TBitmap;
var C: TCanvas; Face, Edge, Text: TColor; TX, Lamp, LY: Integer;
begin
  { a key drawn at the button's device pixel size, its caption in the system font: nothing is scaled }
  Result := NewBitmap(W, H, Ground);
  C := Result.Canvas;
  Lamp := 0;
  if SkinPrefix = 'win95' then begin
    { Windows 98's push button (DFCS_BUTTONPUSH): white/light over black/grey; the default one framed in black
      with the dotted focus rectangle; a disabled caption embossed }
    Face := RGB(192, 192, 192);
    Box(C, 0, 0, W, H, Face);
    Edge := 0;
    if Default then begin
      Box(C, 0, 0, W, 1, clBlack); Box(C, 0, 0, 1, H, clBlack); Box(C, 0, H - 1, W, H, clBlack); Box(C, W - 1, 0, W, H, clBlack);
      Edge := 1;
    end;
    Box(C, Edge, Edge, W - Edge, Edge + 1, clWhite); Box(C, Edge, Edge, Edge + 1, H - Edge, clWhite);
    Box(C, Edge, H - Edge - 1, W - Edge, H - Edge, clBlack); Box(C, W - Edge - 1, Edge, W - Edge, H - Edge, clBlack);
    Box(C, Edge + 1, H - Edge - 2, W - Edge - 1, H - Edge - 1, RGB(128, 128, 128)); Box(C, W - Edge - 2, Edge + 1, W - Edge - 1, H - Edge - 1, RGB(128, 128, 128));
    if Default and Enabled then begin
      TX := Edge + 3;
      Lamp := 0;
      while TX < W - Edge - 3 do begin
        C.Pixels[TX, Edge + 3] := clBlack; C.Pixels[TX, H - Edge - 4] := clBlack; TX := TX + 2;
      end;
      TX := Edge + 3;
      while TX < H - Edge - 3 do begin
        C.Pixels[Edge + 3, TX] := clBlack; C.Pixels[W - Edge - 4, TX] := clBlack; TX := TX + 2;
      end;
    end;
    C.Brush.Style := bsClear;
    C.Font.Name := 'Microsoft Sans Serif'; C.Font.Height := -ScaleY(11); C.Font.Style := [];
    { the access key underlined, as Windows 98 drew it }
    Lamp := Pos('&', Cap);
    Edge := 0;
    if Lamp > 0 then begin
      Edge := C.TextWidth(Copy(Cap, Lamp + 1, 1));
      Cap := Copy(Cap, 1, Lamp - 1) + Copy(Cap, Lamp + 1, Length(Cap));
    end;
    TX := (W - C.TextWidth(Cap)) div 2;
    LY := (H - C.TextHeight(Cap)) div 2;
    if Enabled then begin
      C.Font.Color := clBlack; C.TextOut(TX, LY, Cap);
      if Lamp > 0 then Box(C, TX + C.TextWidth(Copy(Cap, 1, Lamp - 1)), LY + C.TextHeight(Cap) - 1,
        TX + C.TextWidth(Copy(Cap, 1, Lamp - 1)) + Edge, LY + C.TextHeight(Cap), clBlack);
    end else begin
      C.Font.Color := clWhite; C.TextOut(TX + 1, LY + 1, Cap);
      C.Font.Color := RGB(128, 128, 128); C.TextOut(TX, LY, Cap);
    end;
    Exit;
  end;
  if SkinPrefix = 'dark' then begin
    { Windows 11 dark: the default key in the accent, the rest a faint fill inside a 1 px edge, 4 px corners }
    if Default then begin
      if Enabled then begin Face := RGB(40, 112, 204); Text := RGB(255, 255, 255); end
      else begin Face := Mix(Ground, clWhite, 40); Text := Mix(Ground, clWhite, 135); end;
      RoundFill(C, 0, 0, W, H, ScaleX(4), Face);
    end else begin
      if Enabled then begin Edge := Mix(Ground, clWhite, 28); Face := Mix(Ground, clWhite, 16); Text := RGB(255, 255, 255); end
      else begin Edge := Mix(Ground, clWhite, 18); Face := Mix(Ground, clWhite, 10); Text := Mix(Ground, clWhite, 95); end;
      RoundFill(C, 0, 0, W, H, ScaleX(4), Edge);
      RoundFill(C, 1, 1, W - 2, H - 2, ScaleX(4) - 1, Face);
    end;
  end else begin
    { Hi-Fi's key (key-rest.png): a black rim, a lit top and left edge, a graphite face, a shaded foot }
    RoundFill(C, 0, 0, W, H, ScaleX(3), RGB(14, 14, 15));
    RoundFill(C, 1, 1, W - 2, H - 2, ScaleX(3) - 1, RGB(67, 67, 68));
    Box(C, ScaleX(3), 1, W - ScaleX(3), 1 + ScaleY(1), RGB(123, 123, 124));
    Box(C, 1, ScaleY(3), 1 + ScaleX(1), H - ScaleY(3), RGB(106, 106, 107));
    Box(C, ScaleX(3), H - 1 - ScaleY(1), W - ScaleX(3), H - 1, RGB(32, 32, 33));
    if not Enabled then Text := RGB(110, 110, 112)
    else if Default then Text := RGB(246, 246, 247)   { the default key: brighter label and lit top edge }
    else Text := RGB(196, 196, 198);
    if Default and Enabled then Box(C, ScaleX(3), 1, W - ScaleX(3), 1 + ScaleY(1), RGB(176, 176, 178));
  end;
  C.Brush.Style := bsClear;
  C.Font.Name := 'Segoe UI';
  C.Font.Height := -ScaleY(12);
  C.Font.Style := [];
  C.Font.Color := Text;
  TX := Lamp + (W - Lamp - C.TextWidth(Cap)) div 2;
  C.TextOut(TX, (H - C.TextHeight(Cap)) div 2, Cap);
end;

procedure SkinSync;
var I: Integer; B: TNewButton; Name: String; Bmp: TBitmap;
begin
  for I := 0 to 2 do begin
    B := Native(I);
    Skin[I].Visible := B.Visible;
    Skin[I].SetBounds(B.Left, B.Top, B.Width, B.Height);
    Name := Format('%s|%d|%d|%d', [Plain(B.Caption), Ord(B.Enabled), B.Width, B.Height]);
    if Name <> SkinNow[I] then begin
      SkinNow[I] := Name;
      if SkinPrefix = 'win95' then begin   { Windows 98 keeps the access key }
        Name := B.Caption; StringChangeEx(Name, '<', '', True); StringChangeEx(Name, '>', '', True); Name := Trim(Name);
      end else Name := Plain(B.Caption);
      Bmp := KeyBitmap(Name, B.Enabled, I = 1, B.Width, B.Height);
      try
        Skin[I].Bitmap := Bmp;
      finally
        Bmp.Free;
      end;
    end;
  end;
end;

procedure BarSync;
var G: TNewProgressBar; Bmp: TBitmap; C: TCanvas; F, R: Integer; Track, Fill: TColor;
begin
  { the progress bar drawn in the look: Windows leaves an unthemed bar's track white whatever PBM_SETBKCOLOR says }
  G := WizardForm.ProgressGauge;
  if Bar = nil then begin
    Bar := TBitmapButton.Create(WizardForm); Bar.Parent := G.Parent; Bar.Stretch := False; Bar.TabStop := False; Bar.Enabled := False;
    BarNow := -1;
  end;
  Bar.SetBounds(G.Left, G.Top, G.Width, G.Height);
  Bar.Visible := G.Visible;
  if G.Max > G.Min then F := MulDiv(G.Position - G.Min, G.Width - 2, G.Max - G.Min) else F := 0;
  if (F = BarNow) or not G.Visible then Exit;
  BarNow := F;
  if SkinPrefix = 'dark' then begin Track := Mix(Ground, clWhite, 22); Fill := RGB(40, 112, 204); end
  else begin Track := RGB(17, 17, 17); Fill := Tint; end;
  Bmp := NewBitmap(G.Width, G.Height, Ground);
  try
    C := Bmp.Canvas; R := ScaleX(3);
    RoundFill(C, 0, 0, G.Width, G.Height, R, Track);
    if F > 0 then RoundFill(C, 1, 1, F, G.Height - 2, R - 1, Fill);
    Bar.Bitmap := Bmp;
  finally
    Bmp.Free;
  end;
end;

procedure SkinClick(Sender: TObject);
var I: Integer;
begin
  for I := 0 to 2 do
    if (Sender = Skin[I]) and Native(I).Enabled then
      Native(I).OnClick(Native(I));
end;

procedure SkinButtons(const Prefix: String);
var I: Integer;
begin
  { the look's own keys over Setup's buttons, which keep Enter and Esc }
  SkinPrefix := Prefix;
  for I := 0 to 2 do begin
    Skin[I] := TBitmapButton.Create(WizardForm);
    Skin[I].Parent := WizardForm;
    Skin[I].Stretch := False;
    Skin[I].BackColor := Ground;
    Skin[I].OnClick := @SkinClick;
    Skin[I].TabStop := False;   { Enter and Esc stay with Setup's own buttons }
  end;
end;

procedure Tick(Wnd, Msg, Id, Time: Longword);
var P: TPt; Down: Integer; Bmp: TBitmap;
begin
  if Done then Exit;
  if SkinPrefix <> '' then begin SkinSync; BoxSync; if SkinPrefix <> 'win95' then BarSync; end;   { Win95 keeps Windows' unthemed bar }
  if (Close <> nil) and (Inset > 0) then begin
    { the Windows 98 close button shows pressed while the mouse is held on it }
    Down := 0;
    if (GetAsyncKeyState(1) < 0) and GetCursorPos(P) then
      if (P.X >= WizardForm.Left + Close.Left) and (P.X < WizardForm.Left + Close.Left + Close.Width)
         and (P.Y >= WizardForm.Top + Close.Top) and (P.Y < WizardForm.Top + Close.Top + Close.Height) then Down := 1;
    if Down <> ClosePressed then begin
      ClosePressed := Down;
      Bmp := Win95Close(Close.Width, Close.Height, Down = 1);
      try
        Close.Bitmap := Bmp;
      finally
        Bmp.Free;
      end;
    end;
  end;
end;

procedure HiFiEdge(F: TForm);
var I: Integer; P: TPanel;
begin
  { Hi-Fi's window edge: 1 px near-black round the panel }
  for I := 0 to 3 do begin
    P := TPanel.Create(F); P.Parent := F; P.BevelOuter := bvNone; P.ParentBackground := False; P.Color := RGB(12, 12, 13);
    case I of
      0: P.SetBounds(0, 0, F.ClientWidth, 1);
      1: P.SetBounds(0, F.ClientHeight - 1, F.ClientWidth, 1);
      2: P.SetBounds(0, 0, 1, F.ClientHeight);
    else
      P.SetBounds(F.ClientWidth - 1, 0, 1, F.ClientHeight);
    end;
  end;
end;

procedure DarkTitleBarOf(F: TForm);
var On: Integer;
begin
  On := 1;
  DwmSetWindowAttribute(F.Handle, 20, On, 4);
end;

{ --- the exit question in the look's own dress ------------------------------------------ }

var
  Ask: TSetupForm;
  AskYes: Boolean;

procedure AskClick(Sender: TObject);
begin
  AskYes := TComponent(Sender).Tag = 1;
  Ask.Close;
end;

{ a drawn key closes the question as Cancel, so its answer is AskYes; Y, N, Enter and Esc reach Setup's own buttons }
function AskAnswer: Boolean;
begin
  AskYes := False;
  Result := (Ask.ShowModal = mrYes) or AskYes;
end;

procedure AskKey(F: TSetupForm; const Cap: String; Yes, Default: Boolean; X, Y, W, H: Integer);
var N: TNewButton; B: TBitmapButton; Bmp: TBitmap;
begin
  { Setup's own button keeps Enter and Esc; a drawn key covers it in the dark looks }
  N := TNewButton.Create(F); N.Parent := F; N.SetBounds(X, Y, W, H); N.Caption := Cap;
  if Yes then N.ModalResult := mrYes else N.ModalResult := mrNo;
  N.Default := Default; N.Cancel := not Yes;
  if ArtW = 1 then SetWindowTheme(N.Handle, ' ', ' ');
  if SkinPrefix <> '' then begin
    B := TBitmapButton.Create(F); B.Parent := F; B.SetBounds(X, Y, W, H); B.TabStop := False;
    if Yes then B.Tag := 1 else B.Tag := 0;
    B.OnClick := @AskClick;
    if SkinPrefix = 'win95' then Bmp := KeyBitmap(Cap, True, Default, W, H) else Bmp := KeyBitmap(Plain(Cap), True, Default, W, H);
    try B.Bitmap := Bmp; finally Bmp.Free; end;
  end;
end;

function AskExitWin95: Boolean;
var W, H, Cap, TX, BW, BH, BX, I: Integer; T: TNewStaticText; Img: TBitmapImage; Bmp: TBitmap; B: TBitmapButton; N: TNewButton;
begin
  { Windows 98's MessageBox (MB_YESNO, MB_ICONQUESTION, MB_DEFBUTTON2), measured from a Windows 98 SE setup's exit question:
    3 px frame, 18 px caption with a disabled close button, the 32 px icon 10,11 below the caption, text at 60,
    95x23 buttons 6 px apart, centred, 11 px from the bottom }
  W := ScaleX(390); Cap := ScaleY(18); BW := ScaleX(95); BH := ScaleY(23); TX := ScaleX(60);
  Ask := CreateCustomForm(W, ScaleY(190), False, False);
  try
    Ask.Caption := SetupMessage(msgExitSetupTitle);
    Ask.BorderStyle := bsNone;
    Ask.Color := Ground;
    Ask.Font.Name := 'Microsoft Sans Serif'; Ask.Font.Height := -ScaleY(11);
    Ask.ClientWidth := W;
    Img := TBitmapImage.Create(Ask); Img.Parent := Ask;
    Img.SetBounds(3, 3, W - 6, Cap);
    Bmp := CaptionBarAt('win95', SetupMessage(msgExitSetupTitle), Img.Width, Img.Height, ScaleX(2));   { a message box's caption has no icon }
    try Img.Bitmap := Bmp; finally Bmp.Free; end;
    B := TBitmapButton.Create(Ask); B.Parent := Ask; B.Enabled := False; B.TabStop := False;
    B.SetBounds(W - 3 - ScaleX(2) - ScaleX(16), 3 + ScaleY(2), ScaleX(16), ScaleY(14));
    Bmp := Win95CloseOf(B.Width, B.Height, False, True);
    try B.Bitmap := Bmp; finally Bmp.Free; end;
    I := ScaleX(32); if I > 96 then I := 96;
    Img := TBitmapImage.Create(Ask); Img.Parent := Ask; Img.BackColor := clNone; Img.Stretch := False;
    Img.PngImage.LoadFromFile(ArtFile(Format('question-%d.png', [I])));
    Img.SetBounds(3 + ScaleX(10), 3 + Cap + ScaleY(11), I, I);
    T := TNewStaticText.Create(Ask); T.Parent := Ask;
    T.AutoSize := False; T.WordWrap := True; T.Color := Ground; T.Font.Color := clBlack;
    T.Font.Name := 'Microsoft Sans Serif'; T.Font.Height := -ScaleY(11);
    T.Caption := SetupMessage(msgExitSetupMessage);
    T.SetBounds(3 + TX, 3 + Cap + ScaleY(14), W - 3 - TX - ScaleX(14) - 3, ScaleY(20));
    T.AdjustHeight;
    H := T.Top + T.Height + ScaleY(18) + BH + ScaleY(11) + 3;
    Ask.ClientHeight := H;
    BX := (W - 2 * BW - ScaleX(6)) div 2;
    AskKey(Ask, '&Yes', True, False, BX, H - 3 - ScaleY(11) - BH, BW, BH);
    AskKey(Ask, '&No', False, True, BX + BW + ScaleX(6), H - 3 - ScaleY(11) - BH, BW, BH);
    Ask.ActiveControl := TWinControl(Ask.Controls[Ask.ControlCount - 2]);   { No, as Setup's own question }
    Win95Frame(Ask);
    Result := AskAnswer;
  finally
    Ask.Free;
  end;
end;

function AskExit: Boolean;
var W, H, Top, BW, BH, M: Integer; T: TNewStaticText; Bar: TBitmapImage; Bmp: TBitmap; Look: String;
begin
  if ArtW = 1 then begin Result := AskExitWin95; Exit; end;
  { Setup's "Exit Setup?" in the wizard's look: caption, ground, text and keys }
  M := ScaleX(24); W := ScaleX(400); BW := WizardForm.CancelButton.Width; BH := WizardForm.CancelButton.Height;
  if ArtW = 1 then Look := 'win95' else Look := 'vfd';
  Ask := CreateCustomForm(W, ScaleY(190), False, False);
  try
    Ask.Caption := SetupMessage(msgExitSetupTitle);
    Ask.Color := Ground;
    Ask.Font.Name := WizardForm.Font.Name;
    Ask.ClientWidth := W;   { CreateCustomForm scales its size again at high DPI }
    Top := 0;
    if ArtW = 2 then begin
      DarkTitleBarOf(Ask);
    end else begin
      Ask.BorderStyle := bsNone;
      Ask.ClientWidth := W;
      Bar := TBitmapImage.Create(Ask); Bar.Parent := Ask;
      if ArtW = 1 then Bar.SetBounds(3, 3, W - 6, ScaleY(18)) else Bar.SetBounds(0, 0, W, ScaleY(30));
      Bmp := CaptionBar(Look, SetupMessage(msgExitSetupTitle), Bar.Width, Bar.Height);
      try Bar.Bitmap := Bmp; finally Bmp.Free; end;
      Top := Bar.Top + Bar.Height;
    end;
    T := TNewStaticText.Create(Ask); T.Parent := Ask;
    T.AutoSize := False; T.WordWrap := True;
    T.Color := Ground;
    if ArtW = 1 then T.Font.Color := clBlack else T.Font.Color := Ink;
    T.Caption := SetupMessage(msgExitSetupMessage);
    T.SetBounds(M, Top + M, W - 2 * M, ScaleY(20));
    T.AdjustHeight;   { the whole message: three paragraphs, the last the question }
    H := T.Top + T.Height + M + BH + M;
    Ask.ClientHeight := H;
    AskKey(Ask, '&Yes', True, False, W - M - 2 * BW - ScaleX(8), H - M - BH, BW, BH);   { Y and N answer, as in a message box }
    AskKey(Ask, '&No', False, True, W - M - BW, H - M - BH, BW, BH);
    Ask.ActiveControl := TWinControl(Ask.Controls[Ask.ControlCount - 1 - Ord(SkinPrefix <> '')]);   { focus on No, as Setup's own question }
    if ArtW = 1 then Win95Frame(Ask);
    if ArtW >= 3 then HiFiEdge(Ask);
    Result := AskAnswer;
  finally
    Ask.Free;
  end;
end;

procedure Unhook;
begin
  { before Setup tears its windows down: no timer or window procedure may call into the script after this }
  if Done then Exit;
  Done := True;
  if TimerId <> 0 then KillTimer(0, TimerId);
  if OldProc <> 0 then SetWindowLong(WizardForm.Handle, -4, OldProc);
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if ArtW <> 0 then begin
    Confirm := False;
    Cancel := AskExit;
    if Cancel then Unhook;
  end;
end;

{ --- the layout grid -------------------------------------------------------------------- }

var BodyBottom: Integer;

procedure HeaderLayout;
var P, H, Y: Integer;
begin
  { the header fits its text: 12 px above the title and below the subtitle, the page text 12 px under the header,
    so the subtitle-to-text gap is the 24 px margin on every page and look; the tile sits centred in the header }
  if ExpandConstant('{param:GRID|1}') = '0' then Exit;
  P := ScaleY(12);
  with WizardForm do begin
    if BodyBottom = 0 then BodyBottom := InnerNotebook.Top + InnerNotebook.Height;
    if PageNameLabel.Visible then begin
      PageNameLabel.Top := P; PageNameLabel.AdjustHeight;
      PageDescriptionLabel.Top := PageNameLabel.Top + PageNameLabel.Height + ScaleY(2);
    end else
      PageDescriptionLabel.Top := P;
    PageDescriptionLabel.AdjustHeight;
    H := PageDescriptionLabel.Top + PageDescriptionLabel.Height + P;
    if WizardSmallBitmapImage.Visible and (H < ScaleY(52)) then H := ScaleY(52);   { room for the 40 px tile }
    MainPanel.Height := H;
    WizardSmallBitmapImage.SetBounds(MainPanel.Width - ScaleX(24) - Inset - ScaleX(40), (H - ScaleY(40)) div 2, ScaleX(40), ScaleY(40));
    Bevel1.Top := MainPanel.Top + H;
    Y := MainPanel.Top + H + P;   { not "Top": inside "with WizardForm" that is the window's own }
    InnerNotebook.SetBounds(InnerNotebook.Left, Y, InnerNotebook.Width, BodyBottom - Y);
  end;
end;

procedure Grid;
var M, G, W, T, X, I: Integer; C: TControl;
begin
  { one grid for every look: a 24 px margin, 8 px gaps; header text, body and buttons share the margins }
  M := ScaleX(24) + Inset; G := ScaleX(8); W := WizardForm.ClientWidth;   { Win95's 3 px frame is outside the margin }
  with WizardForm do begin
    { inner pages: title, subtitle and body on one left edge; the tile inset by the margin }
    WizardSmallBitmapImage.Stretch := True;
    WizardSmallBitmapImage.SetBounds(MainPanel.Width - M - ScaleX(40), (MainPanel.Height - ScaleY(40)) div 2, ScaleX(40), ScaleY(40));
    PageNameLabel.SetBounds(M, PageNameLabel.Top, WizardSmallBitmapImage.Left - G - M, PageNameLabel.Height);
    PageDescriptionLabel.SetBounds(M, PageDescriptionLabel.Top, WizardSmallBitmapImage.Left - G - M, PageDescriptionLabel.Height);
    InnerNotebook.SetBounds(M - InnerPage.Left, InnerNotebook.Top, W - 2 * M, InnerNotebook.Height);
    { welcome and finished: the text column a margin right of the picture and a margin from the edge }
    for I := 0 to 4 do begin
      case I of
        0: C := WelcomeLabel1;
        1: C := WelcomeLabel2;
        2: C := FinishedHeadingLabel;
        3: C := FinishedLabel;
      else
        C := RunList;
      end;
      if I < 2 then X := WizardBitmapImage.Left + WizardBitmapImage.Width + M
      else X := WizardBitmapImage2.Left + WizardBitmapImage2.Width + M;
      C.SetBounds(X, C.Top, W - M - X, C.Height);
    end;
    { the titles on the top margin; the text under them moves with them }
    T := M - WelcomeLabel1.Top;
    WelcomeLabel1.Top := WelcomeLabel1.Top + T;
    WelcomeLabel2.SetBounds(WelcomeLabel2.Left, WelcomeLabel2.Top + T, WelcomeLabel2.Width, WelcomeLabel2.Height - T);
    T := M - FinishedHeadingLabel.Top;
    FinishedHeadingLabel.Top := FinishedHeadingLabel.Top + T;
    FinishedLabel.Top := FinishedLabel.Top + T;
    RunList.Top := RunList.Top + T;
    YesRadio.Top := YesRadio.Top + T; NoRadio.Top := NoRadio.Top + T;
    { buttons: the right edge on the margin, equal gaps }
    T := W - M;
    CancelButton.Left := T - CancelButton.Width;
    NextButton.Left := CancelButton.Left - G - NextButton.Width;
    BackButton.Left := NextButton.Left - G - BackButton.Width;
  end;
end;

{ --- the looks -------------------------------------------------------------------------- }

procedure LookImages(const Name: String);
begin
  WizardForm.WizardBitmapImage.PngImage.LoadFromFile(Scaled('wz-' + Name));
  WizardForm.WizardBitmapImage2.PngImage.LoadFromFile(Scaled('wz-' + Name));
end;

procedure LookWin95;
var Fr: TBevel; W, H, I: Integer; Icon: String;
begin
  Ground := RGB(192, 192, 192);
  WizardForm.Color := Ground;
  WizardForm.Font.Name := 'Microsoft Sans Serif';
  WizardForm.WelcomePage.Color := Ground;
  WizardForm.FinishedPage.Color := Ground;
  WizardForm.InnerPage.Color := Ground;
  WizardForm.WelcomeLabel1.Color := Ground; WizardForm.WelcomeLabel2.Color := Ground;
  WizardForm.FinishedHeadingLabel.Color := Ground; WizardForm.FinishedLabel.Color := Ground;
  WizardForm.WelcomeLabel1.Font.Size := 12; WizardForm.FinishedHeadingLabel.Font.Size := 12;
  Unthemed(WizardForm);
  Inset := 3;
  OwnCaption('win95', 18, 2, 16, 14, 2, 2);
  { the wizard image in a sunken frame, inset by the 16 px step of the grid }
  H := WizardForm.WelcomePage.Height - ScaleY(32); W := H * 164 div 286;
  WizardForm.WizardBitmapImage.SetBounds(ScaleX(16) + Inset, ScaleY(16), W, H);
  WizardForm.WizardBitmapImage2.SetBounds(ScaleX(16) + Inset, ScaleY(16), W, H);
  for I := 0 to 1 do begin
    Fr := TBevel.Create(WizardForm);
    if I = 0 then Fr.Parent := WizardForm.WelcomePage else Fr.Parent := WizardForm.FinishedPage;
    Fr.Shape := bsBox; Fr.Style := bsLowered;
    Fr.SetBounds(ScaleX(16) + Inset - 2, ScaleY(16) - 2, W + 4, H + 4);
  end;
  LookImages('win95');
  I := ScaleX(32); if I > 96 then I := 96;
  Icon := ArtFile(Format('question-%d.png', [I]));   { the exit question's icon, ready before the install }
  Win95Frame(WizardForm);
  SkinButtons('win95');
end;


procedure LookDark;
begin
  Ground := RGB(28, 28, 34); Ink := RGB(244, 244, 247); Dim := RGB(176, 176, 188);
  WizardForm.Color := Ground;
  Recolour(WizardForm);
  WizardForm.WelcomeLabel1.Font.Color := Ink; WizardForm.PageNameLabel.Font.Color := Ink;
  WizardForm.FinishedHeadingLabel.Font.Color := Ink;
  WizardForm.PreparingLabel.Font.Color := Ink;
  WizardForm.MainPanel.Color := RGB(22, 22, 26);
  WizardForm.PageNameLabel.Color := RGB(22, 22, 26); WizardForm.PageDescriptionLabel.Color := RGB(22, 22, 26);
  LookImages('dark');
  DarkTitleBarOf(WizardForm);
  SkinButtons('dark');
end;

procedure LookHiFi(TintColour: TColor);
var Top, X, W: Integer; Left: TNewStaticText;
begin
  Ground := RGB(31, 33, 36); Ink := RGB(209, 209, 210); Dim := RGB(150, 151, 154); Tint := TintColour;
  WizardForm.Color := Ground;
  Recolour(WizardForm);
  WizardForm.WelcomeLabel1.Font.Color := RGB(232, 232, 234); WizardForm.PageNameLabel.Font.Color := RGB(232, 232, 234);
  WizardForm.FinishedHeadingLabel.Font.Color := RGB(232, 232, 234);
  WizardForm.PreparingLabel.Font.Color := Ink;
  Top := OwnCaption('vfd', 30, 46, 24, 20, 6, 5);
  { the readout: Hi-Fi's display bezel on the grid's margins, the version on the left, the page on the right }
  X := ScaleX(24); W := WizardForm.ClientWidth - 2 * X;
  Picture(WizardForm, Scaled('strip-l'), X, Top + ScaleY(6), ScaleX(12), ScaleY(34));
  Picture(WizardForm, Scaled('strip-m'), X + ScaleX(12), Top + ScaleY(6), W - ScaleX(24), ScaleY(34));
  Picture(WizardForm, Scaled('strip-r'), X + W - ScaleX(12), Top + ScaleY(6), ScaleX(12), ScaleY(34));
  Left := TNewStaticText.Create(WizardForm); Left.Parent := WizardForm;
  Left.Color := RGB(17, 17, 17); Left.Font.Color := TintColour; Left.Font.Size := 10;
  Left.Caption := 'melo {#AppVersion}';
  Left.SetBounds(X + ScaleX(14), Top + ScaleY(15), ScaleX(200), ScaleY(17));
  Readout := TNewStaticText.Create(WizardForm); Readout.Parent := WizardForm;
  Readout.Color := RGB(17, 17, 17); Readout.Font.Color := TintColour; Readout.Font.Size := 10;
  Readout.AutoSize := False; Readout.Alignment := taRightJustify;
  Readout.SetBounds(X + W - ScaleX(214), Top + ScaleY(15), ScaleX(200), ScaleY(17));
  { the silver tile on the plain panel, on the grid's margin }
  LookImages('vfd');
  WizardForm.WizardBitmapImage.BackColor := Ground; WizardForm.WizardBitmapImage2.BackColor := Ground;
  WizardForm.WizardBitmapImage.SetBounds(ScaleX(24), ScaleY(24), ScaleX(100), ScaleY(100));
  WizardForm.WizardBitmapImage2.SetBounds(ScaleX(24), ScaleY(24), ScaleX(100), ScaleY(100));
  WizardForm.WizardSmallBitmapImage.Visible := False;
  { the readout shows the page's title; the header keeps its subtitle, moved up }
  WizardForm.PageNameLabel.Visible := False;

  WizardForm.PageDescriptionLabel.Font.Color := Ink;
  SkinButtons('hifi');
end;

procedure InitializeWizard;
begin
  if WizardSilent then Exit;   { a silent install shows no wizard: no art, no timer, no hooks }
  K := 1;
  if ScaleX(100) > 125 then K := 2;
  Choose;
  WizardForm.BorderIcons := [biSystemMenu];   { a minimise box brings a disabled maximise box with it }
  case ArtW of
    1: LookWin95;
    2: LookDark;
    3: LookHiFi(RGB(255, 180, 68));
    4: LookHiFi(RGB(109, 255, 156));
  end;
  if ExpandConstant('{param:GRID|1}') <> '0' then Grid;
  ShowBackdrop;   { after the look: the lockup is sized to clear the wizard }
  TimerId := SetTimer(0, 0, 40, CreateCallback(@Tick));
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if WizardSilent then Exit;
  Log(Format('Page %d', [CurPageID]));
  if Readout <> nil then begin
    case CurPageID of
      wpWelcome: Readout.Caption := 'Welcome';
      wpFinished: Readout.Caption := 'Finished';
    else
      Readout.Caption := WizardForm.PageNameLabel.Caption;
    end;
  end;
  { with no Ready page, the tasks page starts the install }
  if CurPageID = wpSelectTasks then WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall);
  HeaderLayout;
  if SkinPrefix <> '' then begin SkinSync; BoxSync; end;
  LogGeometry(CurPageID);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then Unhook;
end;

procedure DeinitializeSetup;
begin
  try
    Unhook;
  except
  end;
  if Back <> nil then Back.Free;
end;
