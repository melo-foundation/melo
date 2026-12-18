#pragma once
#include <QList>
#include <QString>
#include <QVariantMap>
#include <optional>

enum class PeqType { Peak, LowShelf, HighShelf };

struct PeqBand {
    PeqType type = PeqType::Peak;
    double freq = 1000, gainDb = 0, q = 0.70710678;
};

struct PeqPreset {
    QString name;
    double preampDb = 0;
    QList<PeqBand> bands;
};

std::optional<PeqPreset> parseEqualizerApo(const QString& text, const QString& name, QString* error);

QVariantMap toVariant(const PeqPreset& preset);
PeqPreset presetFromVariant(const QVariantMap& map);
