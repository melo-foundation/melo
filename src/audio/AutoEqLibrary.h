#pragma once
#include "ParametricEq.h"

#include <QList>
#include <QString>
#include <memory>
#include <optional>

struct AutoEqEntry {
    QString key;
    QString name, source, rig;
};

std::optional<PeqPreset> parseAutoEqLine(const QString& line);

namespace AutoEqLibrary {
std::shared_ptr<const QList<AutoEqEntry>> held();
QList<AutoEqEntry> entries();
std::optional<PeqPreset> preset(const QString& key);
int reads();
QString commit();
}
