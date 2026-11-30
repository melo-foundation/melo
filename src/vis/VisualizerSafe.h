#pragma once
#include <QFile>
#include <QSaveFile>
#include <QString>
#include <QTextStream>

// Visualizer GL crash detection: a marker written before the GL context is
// created, removed after N good frames. Left over at the next start with the
// same driver identity means that driver hung or crashed; a different identity
// (driver update) tries again. As SafeStart for themes, KWin's OpenGLIsUnsafe.
namespace VisualizerSafe {

struct DriverId {
    QString vendor, renderer, version;
    bool operator==(const DriverId& o) const {
        return vendor == o.vendor && renderer == o.renderer && version == o.version;
    }
    bool operator!=(const DriverId& o) const { return !(*this == o); }
    QString toString() const {
        if (vendor.isEmpty()) return QStringLiteral("unknown");
        return QStringLiteral("%1 / %2 / %3").arg(vendor, renderer, version);
    }
    static DriverId fromString(const QString& s) {
        const QStringList parts = s.split(QStringLiteral(" / "));
        if (parts.size() != 3 || s == QStringLiteral("unknown")) return {};
        return {parts[0], parts[1], parts[2]};
    }
};

inline QString markerPath(const QString& configDir) {
    return configDir + QStringLiteral("/visualizer-gl-start");
}

// The driver identity left at the last start that did not finish; empty if none or unknown.
inline DriverId unfinished(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text)) return {};
    QTextStream in(&f);
    return DriverId::fromString(in.readLine().trimmed());
}

// Before GL context creation: mark this attempt. Unknown driver (before GL is queried).
inline void begin(const QString& configDir) {
    QSaveFile f(markerPath(configDir));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Text)) return;
    QTextStream out(&f);
    out << "unknown\n";
    f.commit();
}

// After GL context creation and query: update the marker with the real driver.
inline void setDriver(const QString& configDir, const DriverId& driver) {
    QSaveFile f(markerPath(configDir));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Text)) return;
    QTextStream out(&f);
    out << driver.toString() << '\n';
    f.commit();
}

// N good frames rendered: the visualizer started cleanly.
inline void cleared(const QString& configDir) {
    QFile::remove(markerPath(configDir));
}

// Marker left before GL could be queried (crashed creating the context): do not probe GL again.
inline bool hasUnknownMarker(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.exists()) return false;
    return unfinished(configDir).vendor.isEmpty();
}

// At start: whether the visualizer should be disabled this session. If the
// previous driver is known and matches, the visualizer crashed with it; if
// unknown, it crashed creating the context.
inline bool shouldDisable(const QString& configDir, const DriverId& currentDriver) {
    QFile f(markerPath(configDir));
    if (!f.exists()) return false;  // no marker
    const DriverId prev = unfinished(configDir);
    // unknown marker: crashed before GL queried
    if (prev.vendor.isEmpty()) return true;
    // same driver: crashed with it
    return prev == currentDriver;
}

}  // namespace VisualizerSafe
