#include "MeloUiArchives.h"

#include "SkinArchive.h"
#include "paths.h"

#include <QColor>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonObject>
#include <QJsonValue>
#include <QQmlEngine>
#include <QRegularExpression>
#include <QUrl>

#include <utility>

#if defined(Q_OS_UNIX)
#include <climits>
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#elif defined(Q_OS_WIN)
#include <windows.h>
#include <string>
#endif

namespace {

QString pluginDataDir(const QString& pluginId) {
    static const QRegularExpression slug(
        QStringLiteral("\\A[A-Za-z0-9][A-Za-z0-9_-]*\\z"));
    if (!slug.match(pluginId).hasMatch()) return {};
    return QDir(meloConfigDir()).filePath(QStringLiteral("plugin-data/") + pluginId);
}

QString encodeComponent(const QString& s) {
    return QString::fromLatin1(QUrl::toPercentEncoding(s));
}

bool isBareFileName(const QString& v) {
    if (v.isEmpty()) return false;
    if (v == QLatin1String(".") || v == QLatin1String("..")) return false;
    if (v.contains(QLatin1Char('/'))) return false;
    if (v.contains(QLatin1Char('\\'))) return false;
    if (v.contains(QLatin1Char(':'))) return false;
    if (v.contains(QChar(u'\0'))) return false;
    return QFileInfo(v).fileName() == v;
}

bool isContainedRelativeDir(const QString& dir) {
    if (dir.isEmpty()) return true;
    if (dir.startsWith(QLatin1Char('/')) || dir.startsWith(QLatin1Char('\\'))) return false;
    if (dir.size() >= 2 && dir.at(1) == QLatin1Char(':')) return false;
    const QStringList segs = dir.split(QRegularExpression(QStringLiteral("[\\\\/]")));
    for (const QString& s : segs)
        if (s == QLatin1String("..")) return false;
    return true;
}

}

bool MeloUiArchives::readVerifiedFile(const QString& path, const QString& root,
                                      const QString& label, QByteArray* bytes,
                                      QString* error) {
    const auto fail = [error](const QString& msg) {
        if (error) *error = msg;
        return false;
    };
    const QString outside =
        QStringLiteral("\"%1\" is not inside the plugin's own data folder").arg(label);

#if defined(Q_OS_UNIX)
    const int fd = ::open(QFile::encodeName(path).constData(),
                          O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) {
        if (errno == ELOOP) return fail(outside);
        return fail(QStringLiteral("cannot open \"%1\"").arg(label));
    }
    struct FdGuard {
        int fd;
        ~FdGuard() { ::close(fd); }
    } guard{fd};

    struct stat st {};
    if (::fstat(fd, &st) != 0) return fail(QStringLiteral("cannot read \"%1\"").arg(label));
    if (!S_ISREG(st.st_mode)) return fail(QStringLiteral("\"%1\" is not a file").arg(label));

    char resolved[PATH_MAX + 1];
    const QByteArray procPath = "/proc/self/fd/" + QByteArray::number(fd);
    const ssize_t n = ::readlink(procPath.constData(), resolved, PATH_MAX);
    if (n <= 0) return fail(QStringLiteral("cannot verify \"%1\"").arg(label));
    const QString actual = QFile::decodeName(QByteArray(resolved, n));
    if (actual != root && !actual.startsWith(root + QLatin1Char('/')))
        return fail(outside);

    if (st.st_size > SkinArchive::kMaxDecodedBytes)
        return fail(QStringLiteral("\"%1\" is too large").arg(label));

    QByteArray out;
    out.reserve(int(st.st_size));
    char chunk[64 * 1024];
    for (;;) {
        const ssize_t got = ::read(fd, chunk, sizeof(chunk));
        if (got < 0) {
            if (errno == EINTR) continue;
            return fail(QStringLiteral("cannot read \"%1\"").arg(label));
        }
        if (got == 0) break;
        if (out.size() + got > SkinArchive::kMaxDecodedBytes)
            return fail(QStringLiteral("\"%1\" is too large").arg(label));
        out.append(chunk, int(got));
    }
    *bytes = std::move(out);
    return true;

#elif defined(Q_OS_WIN)
    const auto finalPath = [](HANDLE h) -> QString {
        DWORD need = ::GetFinalPathNameByHandleW(h, nullptr, 0,
                                                 FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        if (need == 0) return {};
        std::wstring buf(need + 1, L'\0');
        const DWORD got = ::GetFinalPathNameByHandleW(h, buf.data(), need,
                                                      FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        if (got == 0 || got > need) return {};
        QString s = QString::fromWCharArray(buf.data(), int(got));
        if (s.startsWith(QLatin1String("\\\\?\\"))) s.remove(0, 4);
        return QDir::fromNativeSeparators(s);
    };

    const HANDLE h = ::CreateFileW(reinterpret_cast<const wchar_t*>(
                                       QDir::toNativeSeparators(path).utf16()),
                                   GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
                                   nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE)
        return fail(QStringLiteral("cannot open \"%1\"").arg(label));
    struct HandleGuard {
        HANDLE h;
        ~HandleGuard() { ::CloseHandle(h); }
    } guard{h};

    const HANDLE rootHandle = ::CreateFileW(reinterpret_cast<const wchar_t*>(
                                                QDir::toNativeSeparators(root).utf16()),
                                            GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                            nullptr, OPEN_EXISTING,
                                            FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (rootHandle == INVALID_HANDLE_VALUE)
        return fail(QStringLiteral("the plugin's data folder does not exist yet"));
    struct RootGuard {
        HANDLE h;
        ~RootGuard() { ::CloseHandle(h); }
    } rootGuard{rootHandle};

    const QString actual = finalPath(h);
    const QString rootFinal = finalPath(rootHandle);
    if (actual.isEmpty() || rootFinal.isEmpty())
        return fail(QStringLiteral("cannot verify \"%1\"").arg(label));
    if (actual.compare(rootFinal, Qt::CaseInsensitive) != 0
        && !actual.startsWith(rootFinal + QLatin1Char('/'), Qt::CaseInsensitive))
        return fail(outside);

    if (::GetFileType(h) != FILE_TYPE_DISK)
        return fail(QStringLiteral("\"%1\" is not a file").arg(label));

    BY_HANDLE_FILE_INFORMATION info{};
    if (!::GetFileInformationByHandle(h, &info))
        return fail(QStringLiteral("cannot read \"%1\"").arg(label));
    if (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)
        return fail(QStringLiteral("\"%1\" is not a file").arg(label));

    QByteArray out;
    char chunk[64 * 1024];
    for (;;) {
        DWORD got = 0;
        if (!::ReadFile(h, chunk, DWORD(sizeof(chunk)), &got, nullptr))
            return fail(QStringLiteral("cannot read \"%1\"").arg(label));
        if (got == 0) break;
        if (out.size() + qint64(got) > SkinArchive::kMaxDecodedBytes)
            return fail(QStringLiteral("\"%1\" is too large").arg(label));
        out.append(chunk, int(got));
    }
    *bytes = std::move(out);
    return true;

#else
    Q_UNUSED(path);
    Q_UNUSED(root);
    Q_UNUSED(bytes);
    return fail(QStringLiteral("archive access is unavailable on this platform"));
#endif
}

std::shared_ptr<const SkinArchive> PluginArchiveStore::lookup(
    const QString& pluginId, const QString& settingsKey) const {
    if (pluginId != id_) return {};
    const std::lock_guard<std::mutex> lock(mutex_);
    return byKey_.value(settingsKey);
}

void PluginArchiveStore::put(const QString& settingsKey,
                             std::shared_ptr<const SkinArchive> archive) {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (archive) byKey_.insert(settingsKey, std::move(archive));
    else byKey_.remove(settingsKey);
}

MeloUiArchive::MeloUiArchive(QString pluginId, QString settingsKey, QObject* parent)
    : QObject(parent), pluginId_(std::move(pluginId)), key_(std::move(settingsKey)) {}

QStringList MeloUiArchive::names() const {
    return archive_ ? archive_->names() : QStringList();
}

QString MeloUiArchive::image(const QString& name) const {
    if (!archive_) return {};
    if (archive_->image(name).isNull()) return {};
    QString url = QStringLiteral("image://");
    url += QLatin1String(SkinImageProvider::kProviderId);
    url += QLatin1Char('/');
    url += encodeComponent(pluginId_);
    url += QLatin1Char('/');
    url += encodeComponent(key_);
    url += QLatin1Char('/');
    url += encodeComponent(name);
    url += QLatin1Char('#');
    url += QString::number(generation_);
    return url;
}

QString MeloUiArchive::text(const QString& name) const {
    return archive_ ? archive_->text(name) : QString();
}

QString MeloUiArchive::pixel(const QString& name, int x, int y) const {
    if (!archive_) return {};
    const QImage image = archive_->image(name);
    if (image.isNull() || x < 0 || y < 0 || x >= image.width() || y >= image.height())
        return {};
    return image.pixelColor(x, y).name(QColor::HexRgb);
}

void MeloUiArchive::adopt(std::shared_ptr<const SkinArchive> archive, QString error) {
    archive_ = std::move(archive);
    error_ = std::move(error);
    ++generation_;
    emit changed();
}

MeloUiArchives::MeloUiArchives(QString pluginId, ValueGetter valueOf, QObject* parent)
    : QObject(parent), id_(std::move(pluginId)), dataRoot_(pluginDataDir(id_)),
      valueOf_(std::move(valueOf)),
      store_(std::make_shared<PluginArchiveStore>(id_)) {}

void MeloUiArchives::setSchema(const QJsonArray& settings) {
    fields_.clear();
    for (const QJsonValue& v : settings) {
        const QJsonObject f = v.toObject();
        if (f.value(QStringLiteral("type")).toString() != QLatin1String("file")) continue;
        const QString key = f.value(QStringLiteral("key")).toString();
        if (key.isEmpty()) continue;
        FileField field;
        field.dir = f.value(QStringLiteral("dir")).toString();
        for (const QJsonValue& e : f.value(QStringLiteral("extensions")).toArray()) {
            QString ext = e.toString().toLower();
            while (ext.startsWith(QLatin1Char('.'))) ext.remove(0, 1);
            if (!ext.isEmpty()) field.extensions << ext;
        }
        fields_.insert(key, field);
    }
    for (auto it = facades_.cbegin(); it != facades_.cend(); ++it) {
        if (fields_.contains(it.key())) continue;
        store_->put(it.key(), nullptr);
        it.value()->loadedFrom_.clear();
        it.value()->haveLoaded_ = false;
        it.value()->adopt(nullptr, QStringLiteral("no such settings key: %1").arg(it.key()));
    }
    refresh();
}

QObject* MeloUiArchives::get(const QString& settingsKey) {
    if (!fields_.contains(settingsKey)) return nullptr;

    MeloUiArchive* facade = facades_.value(settingsKey);
    if (!facade) {
        facade = new MeloUiArchive(id_, settingsKey, this);
        facades_.insert(settingsKey, facade);
    }
    QQmlEngine::setObjectOwnership(facade, QQmlEngine::CppOwnership);

    reload(settingsKey, facade);
    return facade;
}

void MeloUiArchives::refresh() {
    for (auto it = facades_.cbegin(); it != facades_.cend(); ++it)
        if (fields_.contains(it.key())) reload(it.key(), it.value());
}

void MeloUiArchives::reload(const QString& settingsKey, MeloUiArchive* facade) {
    const QString value = valueOf_ ? valueOf_(settingsKey) : QString();
    if (facade->haveLoaded_ && value == facade->loadedFrom_) return;
    facade->haveLoaded_ = true;
    facade->loadedFrom_ = value;

    QString error;
    std::shared_ptr<const SkinArchive> archive;
    QByteArray bytes;
    if (readFileForKey(settingsKey, value, &bytes, &error))
        archive = SkinArchive::load(std::move(bytes), value, &error);

    store_->put(settingsKey, archive);
    facade->adopt(archive, archive ? QString() : error);
}

bool MeloUiArchives::readFileForKey(const QString& settingsKey, const QString& value,
                                    QByteArray* bytes, QString* error) const {
    const auto it = fields_.constFind(settingsKey);
    if (it == fields_.cend()) {
        if (error) *error = QStringLiteral("no such settings key");
        return false;
    }
    if (dataRoot_.isEmpty()) {
        if (error) *error = QStringLiteral("plugin id is not a path-safe slug");
        return false;
    }
    if (value.isEmpty()) {
        if (error) *error = QStringLiteral("no file chosen for \"%1\"").arg(settingsKey);
        return false;
    }
    if (!isBareFileName(value)) {
        if (error) *error = QStringLiteral("setting \"%1\" is not a file name").arg(settingsKey);
        return false;
    }
    if (!isContainedRelativeDir(it->dir)) {
        if (error) *error = QStringLiteral("settings field \"%1\" declares a dir outside the plugin's data folder")
                                .arg(settingsKey);
        return false;
    }
    if (!it->extensions.isEmpty()) {
        const QString suffix = QFileInfo(value).suffix().toLower();
        if (!it->extensions.contains(suffix)) {
            if (error) *error = QStringLiteral("setting \"%1\" names a %2 file, which that field does not accept")
                                    .arg(settingsKey, suffix.isEmpty() ? QStringLiteral("extensionless") : suffix);
            return false;
        }
    }

    const QString root = QFileInfo(dataRoot_).canonicalFilePath();
    if (root.isEmpty()) {
        if (error) *error = QStringLiteral("the plugin's data folder does not exist yet");
        return false;
    }
    return readVerifiedFile(QDir(QDir(root).filePath(it->dir)).filePath(value),
                            root, value, bytes, error);
}

SkinImageProvider::Resolver MeloUiArchives::resolver() const {
    return [store = store_](const QString& pluginId, const QString& settingsKey) {
        return store->lookup(pluginId, settingsKey);
    };
}
