#pragma once
#include <QString>
#include <QFileInfo>
#include <QCoreApplication>
#include "../core/paths.h"

#ifdef MELO_QT_STATIC
inline QString meloPluginImportDir() {
    return QStringLiteral(":/qt-project.org/imports");
}
#else
inline QString meloPluginImportDir() {
    const QString env = qEnvironmentVariable("MELO_PLUGIN_IMPORT_DIR");
    if (!env.isEmpty() && QFileInfo::exists(env + "/QtQuick/qmldir")) return env;
    const QString local = meloAppDir() + "/plugin-qml-imports";
    if (QFileInfo::exists(local + "/QtQuick/qmldir")) return local;
    const QString dev = QStringLiteral(MELO_DEV_PLUGIN_IMPORT_DIR);
    if (QFileInfo::exists(dev + "/QtQuick/qmldir")) return dev;
    return QString();
}
#endif
