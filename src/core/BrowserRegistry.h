#pragma once
#include <QString>
#include <QVariantMap>
#include <functional>

#ifdef Q_OS_WIN
QVariantMap browserRegistrySnapshot();
#else
inline QVariantMap browserRegistrySnapshot() { return {}; }
#endif

inline QVariantMap withBrowserRegistry(const QString& method, QVariantMap params,
                                       const std::function<QVariantMap()>& read = browserRegistrySnapshot) {
    if (method != QLatin1String("signin/start") && method != QLatin1String("signin/browsers")) return params;
    const QVariantMap snapshot = read();
    if (!snapshot.isEmpty()) params.insert(QStringLiteral("registry"), snapshot);
    return params;
}
