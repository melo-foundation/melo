#include "DesktopEntry.h"
#include "HostEnv.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QProcess>
#include <QSaveFile>
#include <QStandardPaths>

namespace {

const QString kTemplate = QStringLiteral(":/melo/desktop/melo.desktop");
const QString kIcon = QStringLiteral(":/melo/desktop/melo.png");

QByteArray readAll(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}

bool saveAs(const QString& path, const QByteArray& data) {
    QDir().mkpath(QFileInfo(path).absolutePath());
    QSaveFile f(path);
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(data);
    return f.commit();
}

// the desktop file string escapes: \s \n \t \r \\ .
QString unescapeString(const QString& v) {
    QString out;
    out.reserve(v.size());
    for (qsizetype i = 0; i < v.size(); ++i) {
        const QChar c = v[i];
        if (c != u'\\' || i + 1 == v.size()) { out += c; continue; }
        const QChar n = v[++i];
        out += n == u's' ? QChar(u' ') : n == u'n' ? QChar(u'\n') : n == u't' ? QChar(u'\t')
             : n == u'r' ? QChar(u'\r') : n;
    }
    return out;
}

QString escapeString(QString v) {
    return v.replace(u'\\', QStringLiteral("\\\\"));
}

// the first Exec argument, from a string-unescaped value, and where the rest starts
QString takeArg(const QString& s, qsizetype& pos) {
    while (pos < s.size() && s[pos].isSpace()) ++pos;
    QString out;
    if (pos < s.size() && s[pos] == u'"') {
        for (++pos; pos < s.size(); ++pos) {
            if (s[pos] == u'\\' && pos + 1 < s.size()) { out += s[++pos]; continue; }
            if (s[pos] == u'"') { ++pos; break; }
            out += s[pos];
        }
    } else {
        for (; pos < s.size() && !s[pos].isSpace(); ++pos) out += s[pos];
    }
    return out.replace(QStringLiteral("%%"), QStringLiteral("%"));
}

QString canonical(const QString& path) {
    const QFileInfo fi(path);
    const QString c = fi.canonicalFilePath();
    return c.isEmpty() ? QDir::cleanPath(fi.absoluteFilePath()) : c;
}

bool isGroup(const QByteArray& line) { return line.startsWith('['); }
bool hasKey(const QByteArray& line, const char* key) {
    return line.startsWith(QByteArray(key) + '=');
}
QString valueOf(const QByteArray& line) {
    return QString::fromUtf8(line.mid(line.indexOf('=') + 1));
}

}   // namespace

DesktopEntry::DesktopEntry(const QString& appImage, QObject* parent)
    : QObject(parent), appImage_(appImage) {
    refresh();
}

QString DesktopEntry::appsDir() {
    return QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)
         + QStringLiteral("/applications");
}

// melo.desktop: the window's app_id and the packages' file name, so the dock groups them
QString DesktopEntry::entryFile() { return appsDir() + QStringLiteral("/melo.desktop"); }

QString DesktopEntry::iconFile() {
    return QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)
         + QStringLiteral("/icons/hicolor/512x512/apps/melo-appimage.png");
}

QString DesktopEntry::quoteExec(const QString& path) {
    QString q;
    for (const QChar c : path) {
        if (c == u'"' || c == u'`' || c == u'$' || c == u'\\') q += u'\\';
        q += c;
    }
    q = u'"' + q.replace(u'%', QStringLiteral("%%")) + u'"';
    return escapeString(q);
}

QString DesktopEntry::execProgram(const QString& value) {
    qsizetype pos = 0;
    return takeArg(unescapeString(value), pos);
}

bool DesktopEntry::ownedBy(const QByteArray& entry) {
    for (const QByteArray& line : entry.split('\n'))
        if (hasKey(line.trimmed(), kOwnerKey)) return true;
    return false;
}

bool DesktopEntry::runs(const QByteArray& entry, const QString& appImage) {
    const QString target = canonical(appImage);
    bool main = false;
    for (const QByteArray& raw : entry.split('\n')) {
        const QByteArray line = raw.trimmed();
        if (isGroup(line)) { main = line == "[Desktop Entry]"; continue; }
        if (!main) continue;
        if (hasKey(line, "TryExec") && canonical(unescapeString(valueOf(line))) == target) return true;
        if (!hasKey(line, "Exec")) continue;
        // every argument: a wrapper such as env or firejail runs the AppImage second
        const QString v = unescapeString(valueOf(line));
        for (qsizetype pos = 0; pos < v.size();) {
            const QString arg = takeArg(v, pos);
            if (arg.startsWith(u'/') && canonical(arg) == target) return true;
        }
    }
    return false;
}

QByteArray DesktopEntry::retarget(const QByteArray& entry, const QString& appImage) {
    QList<QByteArray> lines = entry.split('\n');
    for (QByteArray& line : lines) {
        if (hasKey(line, "TryExec")) {
            line = "TryExec=" + escapeString(appImage).toUtf8();
        } else if (hasKey(line, "Exec")) {
            const QString v = unescapeString(valueOf(line));
            qsizetype pos = 0;
            takeArg(v, pos);
            line = "Exec=" + (quoteExec(appImage) + escapeString(v.mid(pos))).toUtf8();
        }
    }
    return lines.join('\n');
}

QByteArray DesktopEntry::render(const QByteArray& tmpl, const QString& appImage) {
    QList<QByteArray> out;
    bool main = false;
    const auto closeMain = [&out] {
        const qsizetype at = !out.isEmpty() && out.last().isEmpty() ? out.size() - 1 : out.size();
        out.insert(at, QByteArray(kOwnerKey) + "=true");
    };
    for (const QByteArray& line : tmpl.split('\n')) {
        if (isGroup(line)) {
            if (main) closeMain();
            main = line.trimmed() == "[Desktop Entry]";
        }
        if (hasKey(line, "TryExec") || hasKey(line, kOwnerKey)) continue;
        // an icon name of melo's own, so removing it never takes a package's or a hand-made melo.png
        if (main && hasKey(line, "Icon")) { out << "Icon=melo-appimage"; continue; }
        out << line;
        if (main && hasKey(line, "Exec")) out << "TryExec=";
    }
    if (main) closeMain();
    return retarget(out.join('\n'), appImage);
}

void DesktopEntry::refresh() {
    const bool was = integrated_, wasAvailable = available_;
    available_ = integrated_ = false;
    if (appImage_.isEmpty()) return;
    const QByteArray own = readAll(entryFile());
    const bool exists = QFileInfo::exists(entryFile());
    bool owned = exists && ownedBy(own);
    bool foreign = false;
    const QDir dir(appsDir());
    for (const QString& name : dir.entryList({ QStringLiteral("*.desktop") }, QDir::Files)) {
        if (dir.filePath(name) == entryFile()) continue;
        const QByteArray e = readAll(dir.filePath(name));
        if (!ownedBy(e) && runs(e, appImage_)) { foreign = true; break; }
    }
    // another integrator has it: melo's own would be a second entry
    if (owned && foreign) { remove(); owned = false; }
    if (owned) {
        const QByteArray moved = retarget(own, appImage_);
        const QByteArray icon = readAll(kIcon);
        bool wrote = false;
        if (moved != own) wrote = saveAs(entryFile(), moved);
        if (readAll(iconFile()) != icon) wrote = saveAs(iconFile(), icon) || wrote;
        if (wrote) notifyMenus();
    }
    available_ = !foreign && (!exists || owned);
    integrated_ = owned;
    if (was != integrated_ || wasAvailable != available_) emit changed();
}

void DesktopEntry::setIntegrated(bool on) {
    if (!available_ || on == integrated_) return;
    if (on) write(); else remove();
    refresh();
}

bool DesktopEntry::write() {
    const QByteArray tmpl = readAll(kTemplate);
    if (tmpl.isEmpty()) return false;
    const bool ok = saveAs(entryFile(), render(tmpl, appImage_)) && saveAs(iconFile(), readAll(kIcon));
    notifyMenus();
    return ok;
}

void DesktopEntry::remove() {
    if (!ownedBy(readAll(entryFile()))) return;
    QFile::remove(entryFile());
    QFile::remove(iconFile());
    notifyMenus();
}

void DesktopEntry::notifyMenus() {
    const QProcessEnvironment env = meloHostEnvironment();
    const QString tool = QStandardPaths::findExecutable(
        QStringLiteral("update-desktop-database"), env.value(QStringLiteral("PATH")).split(u':', Qt::SkipEmptyParts));
    if (tool.isEmpty()) return;
    QProcess p;
    p.setProgram(tool);
    p.setArguments({ appsDir() });
    p.setProcessEnvironment(env);
    p.setStandardOutputFile(QProcess::nullDevice());
    p.setStandardErrorFile(QProcess::nullDevice());
    p.startDetached();
}
