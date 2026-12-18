#include "PluginArchive.h"

#include "ZipReader.h"
#include "ZipWriter.h"

#include <QCryptographicHash>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRandomGenerator>
#include <QSaveFile>
#include <QSet>
#include <QStringList>

#ifndef Q_OS_WIN
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace PluginArchive {
namespace {

QString damaged() { return QStringLiteral("The file is damaged."); }

QString badPath(const QString& name) {
    if (name.isEmpty() || name.toUtf8().size() > kMaxPathBytes) return QStringLiteral("Unsafe path %1.").arg(name);
    if (name.startsWith(QLatin1Char('/'))) return QStringLiteral("Unsafe path %1.").arg(name);
    for (const QChar c : name)
        if (c.unicode() < 0x20 || c.unicode() == 0x7f || c == QLatin1Char('\\') || c == QLatin1Char(':'))
            return QStringLiteral("Unsafe path %1.").arg(name);
    const QStringList parts = name.split(QLatin1Char('/'));
    for (const QString& p : parts)
        if (p.isEmpty() || p == QLatin1String(".") || p == QLatin1String(".."))
            return QStringLiteral("Unsafe path %1.").arg(name);
    if (parts.size() - 1 > kMaxDepth)
        return QStringLiteral("%1 is more than %2 folders deep.").arg(name).arg(kMaxDepth);
    return {};
}

bool nativeCode(const QByteArray& b) {
    if (b.startsWith("\x7f" "ELF")) return true;
    if (b.size() >= 64 && b.startsWith("MZ")) {
        const quint32 pe = quint32(quint8(b[60])) | quint32(quint8(b[61])) << 8
                         | quint32(quint8(b[62])) << 16 | quint32(quint8(b[63])) << 24;
        if (qint64(pe) + 4 <= b.size() && b.mid(int(pe), 4) == QByteArray("PE\0\0", 4)) return true;
    }
    static const char* macho[] = {"\xfe\xed\xfa\xce", "\xfe\xed\xfa\xcf", "\xce\xfa\xed\xfe",
                                  "\xcf\xfa\xed\xfe", "\xca\xfe\xba\xbe", "\xbe\xba\xfe\xca"};
    for (const char* m : macho) if (b.startsWith(QByteArray(m, 4))) return true;
    return false;
}

bool qmldirPlugin(const QString& name, const QByteArray& b) {
    if (name.section(QLatin1Char('/'), -1) != QLatin1String("qmldir")) return false;
    for (QByteArray line : b.split('\n')) {
        line = line.trimmed();
        if (line.startsWith("optional ")) line = line.mid(9).trimmed();
        if (line.startsWith("plugin ") || line.startsWith("plugin\t") || line == "plugin") return true;
    }
    return false;
}

QString topFolder(const QStringList& names) {
    if (names.contains(QStringLiteral("manifest.json"))) return {};
    QString top;
    for (const QString& n : names) {
        const int slash = n.indexOf(QLatin1Char('/'));
        if (slash <= 0) return {};
        const QString first = n.left(slash + 1);
        if (top.isEmpty()) top = first;
        else if (first != top) return {};
    }
    return top;
}

QString sha256(const QByteArray& b) {
    return QString::fromLatin1(QCryptographicHash::hash(b, QCryptographicHash::Sha256).toHex());
}

}

Checked check(const QByteArray& bytes) {
    Checked c;
    if (bytes.size() > kMaxFileBytes) { c.error = QStringLiteral("The file is over %1 MB.").arg(kMaxFileBytes >> 20); return c; }
    const ZipReader zip(bytes);
    if (!zip.isValid()) { c.error = damaged(); return c; }
    const QStringList names = zip.entryNames();
    if (names.size() > kMaxEntries) { c.error = QStringLiteral("It holds more than %1 files.").arg(kMaxEntries); return c; }
    const QString prefix = topFolder(names);

    QHash<QString, QString> folded;
    QStringList files;
    qint64 total = 0;
    const auto claim = [&](const QString& path) {
        const QString key = path.toLower();
        const auto it = folded.constFind(key);
        if (it != folded.constEnd() && *it != path) return false;
        folded.insert(key, path);
        return true;
    };
    QSet<QString> seen;
    for (const QString& entry : names) {
        if (!entry.startsWith(prefix)) { c.error = damaged(); return c; }
        QString name = entry.mid(prefix.size());
        const quint32 type = zip.unixMode(entry) & 0170000;
        const bool folder = entry.endsWith(QLatin1Char('/'));
        if (folder) name.chop(1);
        if (name.isEmpty()) continue;
        if (const QString why = badPath(name); !why.isEmpty()) { c.error = why; return c; }
        if (zip.isLink(entry) || (type != 0 && type != (folder ? 0040000u : 0100000u)))
            { c.error = QStringLiteral("%1 is a link or a special file.").arg(name); return c; }
        if (seen.contains(name)) { c.error = QStringLiteral("%1 is in it twice.").arg(name); return c; }
        seen.insert(name);
        const QStringList parts = name.split(QLatin1Char('/'));
        for (int i = 1; i <= parts.size(); ++i)
            if (!claim(parts.mid(0, i).join(QLatin1Char('/'))))
                { c.error = QStringLiteral("%1 and %2 differ only in case.").arg(name, folded.value(parts.mid(0, i).join(QLatin1Char('/')).toLower())); return c; }
        if (folder) continue;
        const qint64 size = zip.declaredSize(entry);
        if (size > kMaxEntryBytes) { c.error = QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxEntryBytes >> 20); return c; }
        total += size;
        if (total > kMaxTotalBytes) { c.error = QStringLiteral("Its files are over %1 MB together.").arg(kMaxTotalBytes >> 20); return c; }
        files.append(name);
    }
    if (!files.contains(QStringLiteral("manifest.json"))) { c.error = QStringLiteral("Not a melo plugin."); return c; }
    if (zip.declaredSize(prefix + QStringLiteral("manifest.json")) > kMaxManifestBytes)
        { c.error = QStringLiteral("manifest.json is over 1 MB."); return c; }
    if (!files.contains(checksumsEntry())) { c.error = damaged(); return c; }

    for (const QString& name : files) {
        const QByteArray data = zip.read(prefix + name);
        if (data.size() != zip.declaredSize(prefix + name)) { c.error = damaged(); return c; }
        if (nativeCode(data) || qmldirPlugin(name, data))
            { c.error = QStringLiteral("%1 is a native library.").arg(name); return c; }
        c.files.insert(name, data);
    }

    const QJsonObject manifest = QJsonDocument::fromJson(c.files.value(QStringLiteral("manifest.json"))).object();
    const QJsonObject sums = QJsonDocument::fromJson(c.files.value(checksumsEntry())).object();
    const QJsonObject listed = sums.value(QStringLiteral("files")).toObject();
    c.id = manifest.value(QStringLiteral("id")).toString();
    c.version = manifest.value(QStringLiteral("version")).toString();
    if (sums.value(QStringLiteral("format")).toInt() != 1 || c.id.isEmpty()
        || sums.value(QStringLiteral("id")).toString() != c.id
        || sums.value(QStringLiteral("version")).toString() != c.version) { c.error = damaged(); c.files.clear(); return c; }
    int outside = 0;
    for (auto it = c.files.cbegin(); it != c.files.cend(); ++it) {
        if (it.key().startsWith(QLatin1String("META-INF/"))) continue;
        ++outside;
        if (listed.value(it.key()).toString() != sha256(it.value())) { c.error = damaged(); c.files.clear(); return c; }
    }
    if (listed.size() != outside) { c.error = damaged(); c.files.clear(); return c; }
    return c;
}

namespace {

QByteArray readNoFollow(const QString& file, QString* error) {
    const QString tooBig = QStringLiteral("The file is over %1 MB.").arg(kMaxFileBytes >> 20);
#ifndef Q_OS_WIN
    const int fd = ::open(QFile::encodeName(file).constData(), O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
    struct stat st {};
    if (fd < 0 || ::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        if (fd >= 0) ::close(fd);
        *error = QStringLiteral("Could not read %1.").arg(file);
        return {};
    }
    if (st.st_size > kMaxFileBytes) { ::close(fd); *error = tooBig; return {}; }
    QFile f;
    if (!f.open(fd, QIODevice::ReadOnly, QFileDevice::AutoCloseHandle)) { ::close(fd); *error = QStringLiteral("Could not read %1.").arg(file); return {}; }
#else
    QFileInfo info(file);
    if (info.isSymLink() || !info.isFile()) { *error = QStringLiteral("Could not read %1.").arg(file); return {}; }
    QFile f(file);
    if (!f.open(QIODevice::ReadOnly)) { *error = QStringLiteral("Could not read %1.").arg(file); return {}; }
    if (f.size() > kMaxFileBytes) { *error = tooBig; return {}; }
#endif
    const QByteArray bytes = f.read(kMaxFileBytes + 1);
    if (bytes.size() > kMaxFileBytes) { *error = tooBig; return {}; }
    return bytes;
}

}

QString stage(const QString& file, const QString& stagingRoot, QString* error) {
    const QByteArray bytes = readNoFollow(file, error);
    if (bytes.isEmpty()) { if (error->isEmpty()) *error = damaged(); return {}; }
    const Checked c = check(bytes);
    if (!c.error.isEmpty()) { *error = c.error; return {}; }
    QDir().mkpath(stagingRoot);
    const QString dir = stagingRoot + QLatin1Char('/')
        + QString::number(QRandomGenerator::system()->generate64(), 16).rightJustified(16, QLatin1Char('0'));
    if (!QDir().mkdir(dir)) { *error = QStringLiteral("Could not write %1.").arg(dir); return {}; }
    QFile::setPermissions(dir, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
    for (auto it = c.files.cbegin(); it != c.files.cend(); ++it) {
        const QString path = dir + QLatin1Char('/') + it.key();
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile out(path);
        if (!out.open(QIODevice::NewOnly | QIODevice::WriteOnly) || out.write(it.value()) != it.value().size()) {
            QDir(dir).removeRecursively();
            *error = QStringLiteral("Could not write %1.").arg(path);
            return {};
        }
    }
    return dir;
}

QByteArray pack(const QString& pluginDir, QString* error) {
    const QDir root(pluginDir);
    QStringList names;
    QDirIterator it(pluginDir, QDir::Files | QDir::Dirs | QDir::NoDotAndDotDot | QDir::Hidden | QDir::System,
                    QDirIterator::Subdirectories);
    while (it.hasNext()) {
        const QFileInfo fi(it.next());
        const QString rel = root.relativeFilePath(fi.filePath());
        if (fi.isSymLink()) { *error = QStringLiteral("%1 is a link.").arg(rel); return {}; }
        if (fi.isFile() && !rel.startsWith(QLatin1String("META-INF/"))) names.append(rel);
    }
    names.sort();
    QFile mf(root.filePath(QStringLiteral("manifest.json")));
    if (!mf.open(QIODevice::ReadOnly)) { *error = QStringLiteral("Not a melo plugin."); return {}; }
    const QJsonObject manifest = QJsonDocument::fromJson(mf.read(kMaxManifestBytes + 1)).object();
    ZipWriter zip;
    QJsonObject listed;
    qint64 total = 0;
    for (const QString& name : names) {
        QFile f(root.filePath(name));
        if (!f.open(QIODevice::ReadOnly) || f.size() > kMaxEntryBytes || (total += f.size()) > kMaxTotalBytes) {
            *error = QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxEntryBytes >> 20);
            return {};
        }
        const QByteArray data = f.readAll();
        zip.add(name, data);
        listed.insert(name, sha256(data));
    }
    const QJsonObject sums{{QStringLiteral("format"), 1},
                           {QStringLiteral("id"), manifest.value(QStringLiteral("id"))},
                           {QStringLiteral("version"), manifest.value(QStringLiteral("version"))},
                           {QStringLiteral("files"), listed}};
    zip.add(checksumsEntry(), QJsonDocument(sums).toJson(QJsonDocument::Indented));
    QByteArray bytes = zip.finish();
    if (const QString why = check(bytes).error; !why.isEmpty()) { *error = why; return {}; }
    return bytes;
}

QString exportTo(const QString& pluginDir, const QString& file) {
    QString error;
    const QByteArray bytes = pack(pluginDir, &error);
    if (bytes.isEmpty()) return error.isEmpty() ? damaged() : error;
    QSaveFile out(file);
    if (!out.open(QIODevice::WriteOnly) || out.write(bytes) != bytes.size() || !out.commit())
        return QStringLiteral("Could not write %1. Pick another folder.").arg(file);
    return {};
}

}
