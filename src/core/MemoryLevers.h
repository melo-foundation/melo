#pragma once
#include "SettingsStore.h"

inline bool memoryLeverOn(const SettingsStore& s, const QString& key) {
    const QString level = s.uiGet(QStringLiteral("memory"), QStringLiteral("smooth")).toString();
    if (level == QLatin1String("custom")) return s.uiGet(key, false).toBool();
    return level == QLatin1String("low");
}
