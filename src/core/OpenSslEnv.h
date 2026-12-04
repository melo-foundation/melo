#pragma once
#include <QDir>
#include <QList>
#include <QString>
#include <utility>

// OpenSSL reads its config, providers and engines only from melo's folder, over the
// environment: the compiled-in folders are on C:, which any user can create when
// Windows is on another drive. The config is in sidecar so the plugin box can read it.
inline QList<std::pair<QString, QString>> meloOpenSslEnv(const QString& appDir) {
    const QString dir = QDir::cleanPath(appDir);
    return { {QStringLiteral("OPENSSL_CONF"), dir + QStringLiteral("/sidecar/openssl.cnf")},
             {QStringLiteral("OPENSSL_MODULES"), dir},
             {QStringLiteral("OPENSSL_ENGINES"), dir} };
}
