#pragma once
#include <QFile>
#include <QSaveFile>
#include <QString>

namespace SafeStart {

inline QString markerPath(const QString& configDir) { return configDir + QStringLiteral("/theme-start"); }

inline QString unfinished(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.open(QIODevice::ReadOnly)) return {};
    return QString::fromUtf8(f.read(256)).trimmed();
}

inline bool fallBack(const QString& configDir, const QString& worn, bool builtIn, bool forced) {
    if (builtIn || worn.isEmpty()) return false;
    return forced || unfinished(configDir) == worn;
}

inline void begin(const QString& configDir, const QString& worn, bool builtIn) {
    if (builtIn || worn.isEmpty()) { QFile::remove(markerPath(configDir)); return; }
    QSaveFile f(markerPath(configDir));
    if (f.open(QIODevice::WriteOnly)) { f.write(worn.toUtf8()); f.commit(); }
}

inline void drawn(const QString& configDir) { QFile::remove(markerPath(configDir)); }

template <class Store>
QString apply(Store& store, const QString& configDir, bool forced) {
    QString note;
    if (fallBack(configDir, store.activeId(), store.activeBuiltIn(), forced)) {
        note = QStringLiteral("%1 stopped melo starting. Wearing Modern. Pick it in Appearance to try again.")
                   .arg(store.activeName());
        store.setActive(QStringLiteral("modern"));
    }
    begin(configDir, store.activeId(), store.activeBuiltIn());
    return note;
}

}
