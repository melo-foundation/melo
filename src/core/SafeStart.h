#pragma once
#include <QFile>
#include <QSaveFile>
#include <QString>

// A theme that crashed or hung the last start is not worn again: melo starts in
// Modern and says so. As KWin's OpenGLIsUnsafe: a marker written before the
// risky step, removed once it is through, found at the next start means it
// was not. `--safe-theme` starts in Modern whatever the marker says.
namespace SafeStart {

inline QString markerPath(const QString& configDir) { return configDir + QStringLiteral("/theme-start"); }

// The theme the last start was wearing when it stopped short of its first frame; empty if none.
inline QString unfinished(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.open(QIODevice::ReadOnly)) return {};
    return QString::fromUtf8(f.read(256)).trimmed();
}

// Whether this start wears Modern instead of `worn`: a built-in never falls back.
inline bool fallBack(const QString& configDir, const QString& worn, bool builtIn, bool forced) {
    if (builtIn || worn.isEmpty()) return false;
    return forced || unfinished(configDir) == worn;
}

// Before the window is built: this start wears `worn`. A built-in leaves no marker.
inline void begin(const QString& configDir, const QString& worn, bool builtIn) {
    if (builtIn || worn.isEmpty()) { QFile::remove(markerPath(configDir)); return; }
    QSaveFile f(markerPath(configDir));
    if (f.open(QIODevice::WriteOnly)) { f.write(worn.toUtf8()); f.commit(); }
}

// The first frame is drawn: the theme started.
inline void drawn(const QString& configDir) { QFile::remove(markerPath(configDir)); }

// At start, before the window is built: Modern in place of a theme that did not
// start, and the note that says so; then this start's marker. "" when nothing changed.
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

}   // namespace SafeStart
