#include "BarButtons.h"
#include "PluginJsGuard.h"

#include <QVariantMap>

QString BarButtons::keyOf(const QString& pluginId, const QString& id) {
    return pluginId + QLatin1Char('/') + id;
}

QVariantList BarButtons::forBar(const QString& bar) const {
    QVariantList out;
    for (const QVariant& v : buttons_) {
        const QVariantMap m = v.toMap();
        if (m.value(QStringLiteral("bar")).toString() != bar) continue;
        if (isHidden(m.value(QStringLiteral("pluginId")).toString(),
                     m.value(QStringLiteral("id")).toString())) continue;
        out << m;
    }
    return out;
}

bool BarButtons::isHidden(const QString& pluginId, const QString& id) const {
    return hidden_.contains(keyOf(pluginId, id));
}

void BarButtons::setHidden(const QString& pluginId, const QString& id, bool on) {
    if (meloRefuseFromPlugin("BarButtons.setHidden")) return;
    const QString k = keyOf(pluginId, id);
    if (hidden_.contains(k) == on) return;
    if (on) hidden_.insert(k); else hidden_.remove(k);
    bump();
}

QStringList BarButtons::hiddenKeys() const {
    QStringList out(hidden_.cbegin(), hidden_.cend());
    out.sort();
    return out;
}

void BarButtons::setHiddenKeys(const QStringList& keys) {
    if (meloRefuseFromPlugin("BarButtons.setHiddenKeys")) return;
    hidden_ = QSet<QString>(keys.cbegin(), keys.cend());
    bump();
}

void BarButtons::setButtons(const QVariantList& buttons) {
    buttons_ = buttons;
    bump();
}
