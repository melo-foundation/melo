#pragma once

#include <QMetaObject>
#include <QObject>
#include <QString>
#include <QVariant>

inline void meloOpenPluginSettings(QObject* meloRoot, const QString& id) {
    QMetaObject::invokeMethod(meloRoot, [meloRoot, id] {
        QVariant w;
        QMetaObject::invokeMethod(meloRoot, "settingsWindow", Q_RETURN_ARG(QVariant, w));
        QObject* sw = w.value<QObject*>();
        if (!sw) return;
        QMetaObject::invokeMethod(sw, "open", Q_ARG(QVariant, QVariant(QStringLiteral("plugins"))));
        QMetaObject::invokeMethod(sw, "openPluginSettings", Q_ARG(QVariant, QVariant(id)));
    }, Qt::QueuedConnection);
}
