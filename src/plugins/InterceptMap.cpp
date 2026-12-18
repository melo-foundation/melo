#include "InterceptMap.h"
#include <QSet>

namespace {
const QSet<QString> kActions = {
    QStringLiteral("play"),
    QStringLiteral("pause"),
    QStringLiteral("stop"),
    QStringLiteral("next"),
    QStringLiteral("prev"),
    QStringLiteral("toggleCompact"),
    QStringLiteral("toggleQueue"),
    QStringLiteral("toggleEq"),
    QStringLiteral("toggleVisualizer"),
    QStringLiteral("toggleSearch"),
    QStringLiteral("openSettings"),
    QStringLiteral("togglePin"),
};
}

InterceptMap::InterceptMap(QObject* parent) : QObject(parent), occupancy_(kActions) {}

void InterceptMap::setOccupant(const QString& action, const QString& pluginId) {
    if (pluginId.isEmpty()) return;
    occupancy_.set(action, pluginId);
}

QString InterceptMap::occupant(const QString& action) const {
    return occupancy_.occupant(action);
}

void InterceptMap::clearOccupants() { occupancy_.clear(); }

bool InterceptMap::offer(const QString& action) {
    if (offering_) return false;
    if (!occupancy_.knows(action)) return false;
    const QString id = occupancy_.occupant(action);
    if (id.isEmpty() || !pluginInvoker_) return false;
    offering_ = true;
    const bool ok = pluginInvoker_(id, action);
    offering_ = false;
    return ok;
}

void InterceptMap::setPluginInvoker(std::function<bool(const QString&, const QString&)> fn) {
    pluginInvoker_ = std::move(fn);
}
