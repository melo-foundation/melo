#pragma once
#include <QString>

#ifdef MELO_PREVIEW_EDITION
inline constexpr bool kMeloPreview = true;
#else
inline constexpr bool kMeloPreview = false;
#endif

inline QString meloAppName(bool preview = kMeloPreview) {
    return preview ? QStringLiteral("melo-preview") : QStringLiteral("melo");
}
inline QString meloDisplayName(bool preview = kMeloPreview) {
    return preview ? QStringLiteral("melo preview") : QStringLiteral("melo");
}
inline QString meloBusName(bool preview = kMeloPreview) {
    return preview ? QStringLiteral("melo_preview") : QStringLiteral("melo");
}
inline QString meloWinAppId(bool preview = kMeloPreview) {
    return preview ? QStringLiteral("MeloFoundation.melo.preview") : QStringLiteral("MeloFoundation.melo");
}
