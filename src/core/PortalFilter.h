// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <QList>
#include <QString>
#include <QStringList>

struct PortalFilter {
    QString name;
    QString spec;
};

inline QList<PortalFilter> portalFilters(const QString& filterName, const QStringList& patterns) {
    if (patterns.isEmpty()) return {};
    const QString spec = patterns.join(QLatin1Char(';'));
    return {{filterName.isEmpty() ? spec : filterName, spec}};
}

inline QString portalDefaultExtension(const QStringList& patterns) {
    if (patterns.isEmpty()) return {};
    const QString& p = patterns.first();
    if (!p.startsWith(QLatin1String("*.")) || p.size() < 3) return {};
    return p.mid(2);
}
