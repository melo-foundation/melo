#pragma once
#include <QString>
#include <QStringList>

inline QString pinModeFor(const QString& platform, const QString& desktops,
                          bool kwinAvailable, const QString& override = {}) {
    static const QStringList modes{QStringLiteral("kwin"), QStringLiteral("flag"),
                                   QStringLiteral("menu"), QStringLiteral("none")};
    const QString forced = override.trimmed().toLower();
    if (modes.contains(forced)) return forced;
    if (kwinAvailable) return QStringLiteral("kwin");
    if (platform == QLatin1String("xcb")) return QStringLiteral("flag");
    if (!platform.startsWith(QLatin1String("wayland"))) return QStringLiteral("none");
    static const QStringList withMenu{
        QStringLiteral("gnome"), QStringLiteral("cinnamon"), QStringLiteral("x-cinnamon"),
        QStringLiteral("labwc"), QStringLiteral("pantheon"), QStringLiteral("budgie"),
        QStringLiteral("budgie-desktop"), QStringLiteral("xfce"), QStringLiteral("kde")};
    for (const QString& d : desktops.split(QLatin1Char(':'), Qt::SkipEmptyParts))
        if (withMenu.contains(d.trimmed().toLower())) return QStringLiteral("menu");
    return QStringLiteral("none");
}

inline int kwinMajorFrom(const QString& supportInfo) {
    const QString key = QStringLiteral("KWin version:");
    const int at = supportInfo.indexOf(key);
    if (at < 0) return 0;
    bool ok = false;
    const int v = supportInfo.mid(at + key.size()).trimmed().section(QLatin1Char('.'), 0, 0).toInt(&ok);
    return ok ? v : 0;
}

inline bool kwinScriptingFor(const QString& platform, bool kwinOnBus,
                             const QString& kdeSessionVersion,
                             const QString& kwinSupportInfo = {}) {
    if (!kwinOnBus) return false;
    if (platform != QLatin1String("xcb") && !platform.startsWith(QLatin1String("wayland")))
        return false;
    bool ok = false;
    const int v = kdeSessionVersion.trimmed().toInt(&ok);
    if (ok) return v >= 6;
    const int k = kwinMajorFrom(kwinSupportInfo);
    return k == 0 || k >= 6;
}
