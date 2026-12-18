#pragma once

#include <QObject>
#include <QString>
#include <QUrl>
#include <QVariantMap>

#include "PluginArchive.h"
#include "PluginJsGuard.h"

class PluginFiles : public QObject {
    Q_OBJECT
public:
    explicit PluginFiles(QString configDir, QObject* parent = nullptr)
        : QObject(parent), configDir_(std::move(configDir)) {}

    Q_INVOKABLE QVariantMap stage(const QString& path) const {
        if (meloRefuseFromPlugin("PluginFiles.stage")) return {{QStringLiteral("error"), QStringLiteral("Refused.")}};
        QString error;
        const QString dir = PluginArchive::stage(local(path), configDir_ + QStringLiteral("/plugin-staging"), &error);
        if (dir.isEmpty()) return {{QStringLiteral("error"), error}};
        return {{QStringLiteral("staged"), dir}};
    }
    Q_INVOKABLE QString exportPlugin(const QString& pluginDir, const QString& path) const {
        if (meloRefuseFromPlugin("PluginFiles.exportPlugin")) return QStringLiteral("Refused.");
        return PluginArchive::exportTo(pluginDir, local(path));
    }

private:
    static QString local(const QString& p) {
        return p.startsWith(QStringLiteral("file://")) ? QUrl(p).toLocalFile() : p;
    }
    QString configDir_;
};
