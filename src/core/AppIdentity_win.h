#pragma once
#include <QString>

// melo's AppUserModelID: one taskbar group, and the name and icon Windows shows
// for it (the media flyout, notifications). The installer's shortcuts carry it too.
inline constexpr wchar_t kMeloAppId[] = L"MeloFoundation.melo";

// For the process, and in HKCU\Software\Classes\AppUserModelId with melo's name and
// icon, rewritten when either changes. `icon`: melo.ico; `exe`: melo.exe. A portable
// melo removes the key again when it exits.
void meloSetAppIdentity(const QString& icon, const QString& exe, bool portable);
// On one window: the ID and how to start melo again, so a pin from it starts melo.
void meloStampWindowIdentity(void* hwnd);
