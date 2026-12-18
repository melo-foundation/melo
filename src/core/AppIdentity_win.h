#pragma once
#include <QString>

#ifdef MELO_PREVIEW_EDITION
inline constexpr wchar_t kMeloAppId[] = L"MeloFoundation.melo.preview";
#else
inline constexpr wchar_t kMeloAppId[] = L"MeloFoundation.melo";
#endif

void meloSetAppIdentity(const QString& icon, const QString& exe, bool portable);
void meloStampWindowIdentity(void* hwnd);
