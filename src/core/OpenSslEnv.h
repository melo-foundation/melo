#pragma once
#include <QDir>
#include <QList>
#include <QString>
#include <utility>

inline QList<std::pair<QString, QString>> meloOpenSslEnv(const QString& appDir) {
    const QString dir = QDir::cleanPath(appDir);
    return { {QStringLiteral("OPENSSL_CONF"), dir + QStringLiteral("/sidecar/openssl.cnf")},
             {QStringLiteral("OPENSSL_MODULES"), dir},
             {QStringLiteral("OPENSSL_ENGINES"), dir} };
}
