#pragma once
#include <QDir>
#include <QFontDatabase>
#include <QSet>
#include <QStringList>

// The fonts melo ships. The default family loads at start; the others load
// the first time a theme's `font` resolves to them.
namespace BundledFonts {

inline QStringList& dirs() { static QStringList d; return d; }
inline QSet<QString>& loaded() { static QSet<QString> s; return s; }

// family -> its file pattern in a fonts folder
inline const QList<QPair<QString, QString>>& onDemand() {
    static const QList<QPair<QString, QString>> t{
        {QStringLiteral("Selawik"), QStringLiteral("selawk*.ttf")},
        {QStringLiteral("Noto Sans"), QStringLiteral("NotoSans-*.ttf")},
        {QStringLiteral("Inter"), QStringLiteral("Inter-*.ttf")},
        {QStringLiteral("Inter Display"), QStringLiteral("InterDisplay-*.ttf")},
    };
    return t;
}
inline QString patternOf(const QString& family) {
    for (const auto& [f, p] : onDemand())
        if (f == family) return p;
    return {};
}

inline int addFiles(const QString& dir, const QStringList& patterns, const QStringList& skip = {}) {
    QDir d(dir);
    if (!d.exists()) return 0;
    int n = 0;
    for (const QString& f : d.entryList(patterns, QDir::Files, QDir::Name)) {
        if (QDir::match(skip, f)) continue;
        const int id = QFontDatabase::addApplicationFont(d.filePath(f));
        if (id < 0) continue;
        ++n;
        for (const QString& fam : QFontDatabase::applicationFontFamilies(id)) loaded().insert(fam);
    }
    return n;
}

// Every font in `folders` except the on-demand families; returns the files loaded.
inline int loadAtStart(const QStringList& folders) {
    dirs() = folders;
    QStringList skip;
    for (const auto& fp : onDemand()) skip << fp.second;
    int n = 0;
    for (const QString& d : folders)
        n += addFiles(d, {"*.otf", "*.ttf", "*.ttc", "*.woff2"}, skip);
    return n;
}

// An on-demand family with files in the fonts folders.
inline bool isBundled(const QString& family) {
    const QString p = patternOf(family);
    if (p.isEmpty()) return false;
    for (const QString& d : dirs())
        if (!QDir(d).entryList({p}, QDir::Files).isEmpty()) return true;
    return false;
}

// Loads an on-demand family once; true when it is loaded now.
inline bool ensure(const QString& family) {
    if (loaded().contains(family)) return true;
    const QString p = patternOf(family);
    if (p.isEmpty()) return false;
    int n = 0;
    for (const QString& d : dirs()) n += addFiles(d, {p});
    if (n) qInfo("[fonts] loaded %s: %d", qPrintable(family), n);
    return loaded().contains(family);
}

}  // namespace BundledFonts
