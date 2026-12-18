#pragma once
#include <QVariantMap>
#include <array>
#include "DeckSpec.h"
#include "Leveling.h"

inline constexpr std::array<int, 6> kFixedRates{44100, 48000, 88200, 96000, 176400, 192000};

struct AudioSettings {
    bool gapless = true;
    int rate = 0;
    bool exclusive = false;
    LevelMode leveling = LevelMode::Auto;
    double targetLufs = kTargetNormal;
    int crossfeed = 0;
    QString peq;
    QVariantMap peqPreset;
    QVariantMap peqAutoEq;
};

inline AudioSettings audioSettingsOf(const QVariantMap& ui) {
    AudioSettings s;
    const QVariant gapless = ui.value(QStringLiteral("gapless"));
    if (gapless.typeId() == QMetaType::Bool) s.gapless = gapless.toBool();
    const QVariant rate = ui.value(QStringLiteral("sampleRate"));
    if (rate.typeId() == QMetaType::QString)
        for (int r : kFixedRates)
            if (rate.toString() == QString::number(r)) s.rate = r;
    const QVariant levelValue = ui.value(QStringLiteral("leveling"));
    const QString level = levelValue.typeId() == QMetaType::QString ? levelValue.toString() : QString();
    if (level == QLatin1String("off")) s.leveling = LevelMode::Off;
    else if (level == QLatin1String("track")) s.leveling = LevelMode::Track;
    else if (level == QLatin1String("album")) s.leveling = LevelMode::Album;
    const QVariant targetValue = ui.value(QStringLiteral("levelingTarget"));
    const QString target = targetValue.typeId() == QMetaType::QString ? targetValue.toString() : QString();
    if (target == QLatin1String("quiet")) s.targetLufs = kTargetQuiet;
    else if (target == QLatin1String("loud")) s.targetLufs = kTargetLoud;
    const QVariant feed = ui.value(QStringLiteral("crossfeed"));
    if (feed.typeId() == QMetaType::QString) {
        const QString f = feed.toString();
        s.crossfeed = f == QLatin1String("light") ? 1 : f == QLatin1String("medium") ? 2 : f == QLatin1String("strong") ? 3 : 0;
    }
    const QVariant peq = ui.value(QStringLiteral("peq"));
    if (peq.typeId() == QMetaType::QString) s.peq = peq.toString();
    if (!s.peq.isEmpty())
        for (const QVariant& v : ui.value(QStringLiteral("peqPresets")).toList()) {
            const QVariantMap preset = v.toMap();
            if (preset.value(QStringLiteral("name")).toString() == s.peq) { s.peqPreset = preset; break; }
        }
    if (s.peq.startsWith(QLatin1String("autoeq:"))) s.peqAutoEq = ui.value(QStringLiteral("peqAutoEq")).toMap();
#ifdef Q_OS_WIN
    const QVariant mode = ui.value(QStringLiteral("outputMode"));
    s.exclusive = mode.typeId() == QMetaType::QString && mode.toString() == QLatin1String("exclusive");
#endif
    return s;
}

class SettingsStore;
AudioSettings audioSettingsOf(const SettingsStore& store);
