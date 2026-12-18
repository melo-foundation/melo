#pragma once
#include <QProcessEnvironment>
#include <QStringList>

inline QProcessEnvironment meloHostEnvironment() {
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    const QString mount = env.value(QStringLiteral("APPDIR"));
    for (const QString& k : env.keys()) {
        if (mount.isEmpty() || !env.value(k).contains(mount)) continue;
        QStringList keep = env.value(k).split(u':');
        keep.removeIf([&mount](const QString& e) { return e.contains(mount); });
        if (keep.isEmpty()) env.remove(k); else env.insert(k, keep.join(u':'));
    }
    for (const char* k : { "APPDIR", "APPIMAGE", "ARGV0" }) env.remove(QString::fromLatin1(k));
    return env;
}
