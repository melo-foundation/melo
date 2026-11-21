#pragma once

#include <QMetaObject>
#include <QObject>
#include <QString>
#include <QVariant>

// MeloUi.app.openPluginSettings(): melo's Settings window at the plugin's page.
// `meloRoot` is Main.qml's root, whose settingsWindow() builds the window. Runs
// from the event loop: the page's reads are melo's, never inside the plugin's call.
inline void meloOpenPluginSettings(QObject* meloRoot, const QString& id) {
    QMetaObject::invokeMethod(meloRoot, [meloRoot, id] {
        QVariant w;
        QMetaObject::invokeMethod(meloRoot, "settingsWindow", Q_RETURN_ARG(QVariant, w));
        QObject* sw = w.value<QObject*>();
        if (!sw) return;
        QMetaObject::invokeMethod(sw, "open", Q_ARG(QVariant, QVariant(QStringLiteral("plugins"))));
        // after open(), which resets the window to the plugin list
        QMetaObject::invokeMethod(sw, "openPluginSettings", Q_ARG(QVariant, QVariant(id)));
    }, Qt::QueuedConnection);
}
