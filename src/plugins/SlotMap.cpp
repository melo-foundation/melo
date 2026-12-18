#include "SlotMap.h"
#include "PluginJsGuard.h"

#include <QSet>

namespace {
const QSet<QString> kSlots = {
    QStringLiteral("playerBar"),  QStringLiteral("titleBar"),
    QStringLiteral("searchBar"),  QStringLiteral("tabBar"),
    QStringLiteral("queuePanel"), QStringLiteral("home"),
    QStringLiteral("library"),    QStringLiteral("search"),
    QStringLiteral("visualizer"), QStringLiteral("background"),
    QStringLiteral("eq"),
};
}

SlotMap::SlotMap(QObject* parent) : QObject(parent), occupancy_(kSlots) {}

void SlotMap::bump() { ++generation_; emit changed(); }

QStringList SlotMap::slotIds() const {
    QStringList ids(kSlots.cbegin(), kSlots.cend());
    ids.sort();
    return ids;
}

QString SlotMap::occupant(const QString& slot) const { return occupancy_.occupant(slot); }

void SlotMap::setOccupant(const QString& slot, const QString& pluginId) {
    if (meloRefuseFromPlugin("SlotMap.setOccupant")) return;
    if (!occupancy_.knows(slot)) return;
    if (occupancy_.occupant(slot) == pluginId) return;
    occupancy_.set(slot, pluginId);
    bump();
}

void SlotMap::clearOccupants() {
    if (meloRefuseFromPlugin("SlotMap.clearOccupants")) return;
    occupancy_.clear();
    bump();
}

bool SlotMap::isHidden(const QString& slot) const {
    return occupancy_.occupant(slot) == hiddenId();
}

QString SlotMap::qmlFor(const QString& slot) const {
    const QString id = occupancy_.occupant(slot);
    if (id.isEmpty() || id == hiddenId()) return {};
    return offers_.value(id).value(slot);
}

QStringList SlotMap::offersFor(const QString& slot) const {
    if (!occupancy_.knows(slot)) return {};
    QStringList out;
    for (auto it = offers_.cbegin(); it != offers_.cend(); ++it)
        if (it.value().contains(slot)) out << it.key();
    out.sort();
    return out;
}

void SlotMap::setOffers(const QHash<QString, QHash<QString, QString>>& byPlugin) {
    offers_ = byPlugin;
    bump();
}
