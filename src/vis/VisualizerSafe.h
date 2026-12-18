#pragma once
#include <QFile>
#include <QSaveFile>
#include <QString>
#include <QTextStream>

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

inline DriverId unfinished(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.open(QIODevice::ReadOnly | QIODevice::Text)) return {};
    QTextStream in(&f);
    return DriverId::fromString(in.readLine().trimmed());
}

inline void begin(const QString& configDir) {
    QSaveFile f(markerPath(configDir));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Text)) return;
    QTextStream out(&f);
    out << "unknown\n";
    f.commit();
}

inline void setDriver(const QString& configDir, const DriverId& driver) {
    QSaveFile f(markerPath(configDir));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Text)) return;
    QTextStream out(&f);
    out << driver.toString() << '\n';
    f.commit();
}

inline void cleared(const QString& configDir) {
    QFile::remove(markerPath(configDir));
}

inline bool hasUnknownMarker(const QString& configDir) {
    QFile f(markerPath(configDir));
    if (!f.exists()) return false;
    return unfinished(configDir).vendor.isEmpty();
}

inline bool shouldDisable(const QString& configDir, const DriverId& currentDriver) {
    QFile f(markerPath(configDir));
    if (!f.exists()) return false;
    const DriverId prev = unfinished(configDir);
    if (prev.vendor.isEmpty()) return true;
    return prev == currentDriver;
}

}
