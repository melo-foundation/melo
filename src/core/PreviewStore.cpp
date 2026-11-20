#include "PreviewStore.h"
#include "ThemeStore.h"
#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>
#include <QRegularExpression>
#include <QSet>
#include <QUrl>
#include <QElapsedTimer>
#include <cstdio>

// MELO_PREVIEW_DEBUG=1: every key, hit and miss on stderr
static bool previewDebug() { static const bool on = qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG"); return on; }

static QString previewDir() {
    const QByteArray cache = qgetenv("MELO_CACHE_DIR");
    if (!cache.isEmpty()) return QString::fromLocal8Bit(cache) + QStringLiteral("/previews");
    const QByteArray cfg = qgetenv("MELO_CONFIG_DIR");
    if (!cfg.isEmpty()) return QString::fromLocal8Bit(cfg) + QStringLiteral("/cache/previews");
    return QStandardPaths::writableLocation(QStandardPaths::CacheLocation) + QStringLiteral("/previews");
}

PreviewStore::PreviewStore(ThemeStore* themes, QObject* parent)
    : QObject(parent), themes_(themes), dir_(previewDir()) {
    QDir().mkpath(dir_);
    // a tile is one size: older versions' per-theme scenes go
    QDir(dir_ + QStringLiteral("/scenes")).removeRecursively();
    loadIndex();
    // what no theme's index names: older sizes and versions, unfinished writes
    QSet<QString> named;
    for (const QString& k : std::as_const(index_)) named.insert(k + QStringLiteral(".png"));
    for (const QString& f : QDir(dir_).entryList({QStringLiteral("*.png")}, QDir::Files))
        if (!named.contains(f)) QFile::remove(dir_ + QLatin1Char('/') + f);
    // a rename or a save changes nothing a key reads, or everything: the key
    // decides, so only the index entry of a changed file is dropped
    if (themes_) connect(themes_, &ThemeStore::themesChanged, this, [this] { body_.clear(); ++gen_; emit generationChanged(); });
    // a tile is the theme as saved, so edits move no key; the profile's
    // size and behaviour are in every theme's; a style's picture is the worn
    // theme with the style on it
    if (themes_) {
        worn_ = themes_->activeId();
        connect(themes_, &ThemeStore::settingsChanged, this, [this] { body_.clear(); });
        connect(themes_, &ThemeStore::themeChanged, this, [this] {
            if (themes_->activeId() == worn_) return;
            worn_ = themes_->activeId();
            for (auto it = body_.begin(); it != body_.end();)
                if (it.key().startsWith(QLatin1String("variant:"))) it = body_.erase(it); else ++it;
            ++gen_;
            emit generationChanged();
        });
    }
    // the System theme and systemaccent follow the desktop's palette
    connect(qGuiApp, &QGuiApplication::paletteChanged, this, [this] { body_.clear(); ++gen_; emit generationChanged(); });
}

QString PreviewStore::key(const QString& themeId, qreal dpr, int w, int h) const {
    if (!themes_) return {};
    QElapsedTimer clock; clock.start();
    QCryptographicHash h2(QCryptographicHash::Sha256);
    h2.addData(bodyOf(themeId));
    // a style's picture is of its kind: two kinds of one body draw different parts
    const bool style = themeId.startsWith(QLatin1String("variant:"));
    if (style) h2.addData(themeId.section(QLatin1Char(':'), 1, 1).toUtf8());
    h2.addData(QStringLiteral("|v%1|%2").arg(kPreviewVersion).arg(QString::fromLatin1(code_)).toUtf8());
    // a theme's tile is one size; a style's picture is drawn at its own
    if (style) h2.addData(QStringLiteral("|%1|%2x%3").arg(dpr, 0, 'f', 3).arg(w).arg(h).toUtf8());
    const QString k = QString::fromLatin1(h2.result().toHex().left(32));
    if (previewDebug()) std::fprintf(stderr, "[pv] key %s %.3g %dx%d = %s in %.2f ms\n", qPrintable(themeId), dpr, w, h, qPrintable(k), clock.nsecsElapsed() / 1e6);
    return k;
}
QByteArray PreviewStore::bodyOf(const QString& themeId) const {
    auto it = body_.constFind(themeId);
    if (it == body_.constEnd()) {
        const QVariantMap r = themes_->themeSaved(themeId);
        QCryptographicHash h1(QCryptographicHash::Sha256);
        QByteArray json = QJsonDocument(QJsonObject::fromVariantMap(r)).toJson(QJsonDocument::Compact);
        // a bundled theme's pictures are named by where melo is installed
        if (!qmlDir_.isEmpty()) json.replace(qmlDir_.toUtf8(), QByteArrayLiteral("@qml"));
        h1.addData(json);
        h1.addData(themes_->resolveFont(r.value("settings").toMap().value("font").toString()).toUtf8());
        it = body_.insert(themeId, h1.result().toHex().left(32));
    }
    return it.value();
}
void PreviewStore::setQmlDir(const QString& qmlDir) {
    qmlDir_ = qmlDir.isEmpty() ? QString() : QDir(qmlDir).absolutePath();
    QElapsedTimer clock; clock.start();
    code_ = qmlDir_.isEmpty() ? QByteArray() : codeHash(qmlDir_);
    shipped_.clear();
    if (!qmlDir_.isEmpty()) {
        QStringList dirs{qmlDir_ + QStringLiteral("/previews")};
        for (const QString& id : QDir(qmlDir_ + QStringLiteral("/themes")).entryList(QDir::Dirs | QDir::NoDotAndDotDot))
            dirs << qmlDir_ + QStringLiteral("/themes/") + id + QLatin1Char('/') + QLatin1String(kTileFolder);
        for (const QString& d : std::as_const(dirs))
            for (const QString& f : QDir(d).entryList({QStringLiteral("*.png")}, QDir::Files))
                shipped_.insert(f.chopped(4), d + QLatin1Char('/') + f);
    }
    body_.clear();
    if (previewDebug()) std::fprintf(stderr, "[pv] code %s, %d shipped, in %.1f ms\n", code_.constData(), int(shipped_.size()), clock.nsecsElapsed() / 1e6);
    ++gen_;
    emit generationChanged();
}
QByteArray PreviewStore::codeHash(const QString& qmlDir) {
    const QDir root(qmlDir);
    QStringList files;
    QFile list(root.filePath(QLatin1String(kCodeList)));
    if (list.open(QIODevice::ReadOnly)) {
        for (const QByteArray& line : list.readAll().split('\n'))
            if (!line.trimmed().isEmpty()) files << QString::fromUtf8(line.trimmed());
    } else {
        QDirIterator it(qmlDir, {QStringLiteral("*.qml"), QStringLiteral("*.js"), QStringLiteral("*.mjs"), QStringLiteral("qmldir")},
                        QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QString rel = root.relativeFilePath(it.next());
            if (!rel.startsWith(QLatin1String("previews/"))) files << rel;
        }
        files.sort();
    }
    QCryptographicHash h(QCryptographicHash::Sha256);
    for (const QString& rel : std::as_const(files)) {
        QFile f(root.filePath(rel));
        h.addData(rel.toUtf8());
        h.addData(f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArrayLiteral("\0missing"));
        h.addData(QByteArrayView("\0", 1));
    }
    return h.result().toHex().left(16);
}
QString PreviewStore::pathFor(const QString& key) const { return dir_ + QLatin1Char('/') + key + QStringLiteral(".png"); }
QString PreviewStore::readPath(const QString& key) const { return shipped_.value(key, pathFor(key)); }
bool PreviewStore::has(const QString& key) const { return !key.isEmpty() && (shipped_.contains(key) || QFile::exists(pathFor(key))); }
QPair<QString, QByteArray> PreviewStore::tileOf(const QString& themeId) const {
    const QString k = key(themeId, 1, kTileW, kTileH);
    QFile f(readPath(k));
    if (k.isEmpty() || !f.open(QIODevice::ReadOnly)) return {};
    return {k, f.readAll()};
}
bool PreviewStore::adopt(const QString& themeId, const QString& key, const QByteArray& png) {
    // a name of ours and a picture of a tile's size, or nothing
    static const QRegularExpression name(QStringLiteral("^[0-9a-f]{32}$"));
    if (!name.match(key).hasMatch() || has(key)) return false;
    QImage img;
    if (!img.loadFromData(png, "PNG") || img.size() != QSize(kTileW, kTileH)) return false;
    QFile f(stagingPath(key));
    if (!f.open(QIODevice::WriteOnly) || f.write(png) != png.size()) return false;
    f.close();
    // its body is this melo's reading of the theme: shown until this melo's own lands
    return commit(themeId, key);
}
QString PreviewStore::urlFor(const QString& themeId, qreal dpr, int w, int h) const {
    const QString k = key(themeId, dpr, w, h);
    if (has(k)) {
        if (previewDebug()) std::fprintf(stderr, "[pv] hit %s\n", qPrintable(themeId));
        return QStringLiteral("image://preview/") + k;
    }
    // the same theme baked by other preview code, or a style at another size
    // or scale: that image until this one's bake lands
    const QString near = index_.value(themeId);
    if (!near.isEmpty() && indexBody_.value(themeId) == bodyOf(themeId) && has(near)) {
        if (previewDebug()) std::fprintf(stderr, "[pv] near %s\n", qPrintable(themeId));
        return QStringLiteral("image://preview/") + near;
    }
    if (previewDebug()) std::fprintf(stderr, "[pv] miss %s\n", qPrintable(themeId));
    return QString();
}
QString PreviewStore::stagingPath(const QString& key) const { return dir_ + QLatin1Char('/') + key + QStringLiteral(".part.png"); }

bool PreviewStore::commit(const QString& themeId, const QString& key) {
    const QString staged = stagingPath(key), final = pathFor(key);
    if (!QFile::exists(staged)) return false;
    QFile::remove(final);
    if (!QFile::rename(staged, final)) return false;
    drop(key);
    const QString old = index_.value(themeId);
    index_[themeId] = key;
    indexBody_[themeId] = bodyOf(themeId);
    writeIndex();
    if (old != key) sweep(themeId, old);
    ++gen_;
    emit generationChanged();
    return true;
}
bool PreviewStore::save(const QString& themeId, const QString& key, const QImage& image) {
    if (image.isNull() || !image.save(stagingPath(key), "PNG")) return false;
    return commit(themeId, key);
}
QImage PreviewStore::image(const QString& key, const QSize& size) {
    const QString held = size.isValid() ? key + QStringLiteral("@%1x%2").arg(size.width()).arg(size.height()) : key;
    {
        QMutexLocker lock(&memMutex_);
        const auto it = mem_.constFind(held);
        if (it != mem_.constEnd()) {
            lru_.removeOne(held);
            lru_.prepend(held);
            return it.value();
        }
    }
    QElapsedTimer clock; clock.start();
    QImage img(readPath(key));
    if (!img.isNull() && size.isValid() && size != img.size())
        img = img.scaled(size, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    // in the format Qt Quick uploads, so the texture shares this copy instead of converting its own
    if (!img.isNull() && img.format() != QImage::Format_ARGB32_Premultiplied && img.format() != QImage::Format_RGB32)
        img.convertTo(img.hasAlphaChannel() ? QImage::Format_ARGB32_Premultiplied : QImage::Format_RGB32);
    if (previewDebug()) std::fprintf(stderr, "[pv] decode %s at %dx%d %s in %.1f ms\n", qPrintable(key), img.width(), img.height(),
                                     img.isNull() ? "missing" : "ok", clock.nsecsElapsed() / 1e6);
    if (!img.isNull()) hold(held, img);
    return img;
}
void PreviewStore::hold(const QString& key, const QImage& img) {
    QMutexLocker lock(&memMutex_);
    if (mem_.contains(key)) { memBytes_ -= mem_.value(key).sizeInBytes(); lru_.removeOne(key); }
    mem_.insert(key, img);
    lru_.prepend(key);
    memBytes_ += img.sizeInBytes();
    while (memBytes_ > kMemBudget && lru_.size() > 1) memBytes_ -= mem_.take(lru_.takeLast()).sizeInBytes();
}
void PreviewStore::release() {
    QMutexLocker lock(&memMutex_);
    mem_.clear();
    lru_.clear();
    memBytes_ = 0;
}
// a key's image at every size it is held
void PreviewStore::drop(const QString& key) {
    QMutexLocker lock(&memMutex_);
    for (auto it = mem_.begin(); it != mem_.end();) {
        if (it.key() == key || it.key().startsWith(key + QLatin1Char('@'))) {
            memBytes_ -= it.value().sizeInBytes();
            lru_.removeOne(it.key());
            it = mem_.erase(it);
        } else ++it;
    }
}
QImage PreviewImageProvider::requestImage(const QString& id, QSize* size, const QSize& requestedSize) {
    const bool sized = requestedSize.width() > 0 && requestedSize.height() > 0;
    const QImage img = store_ ? store_->image(id, sized ? requestedSize : QSize()) : QImage();
    if (size) *size = img.size();
    return img;
}
void PreviewStore::invalidate(const QString& themeId) {
    // the file stays until a new one replaces it; only the claim goes
    indexBody_.remove(themeId);
    if (index_.remove(themeId)) writeIndex();
}
// the file a theme's last image was, unless another theme's index still names it
void PreviewStore::sweep(const QString& themeId, const QString& oldKey) {
    if (oldKey.isEmpty()) return;
    for (auto it = index_.constBegin(); it != index_.constEnd(); ++it)
        if (it.key() != themeId && it.value() == oldKey) return;
    QFile::remove(pathFor(oldKey));
    drop(oldKey);
}
void PreviewStore::loadIndex() {
    QFile f(dir_ + QStringLiteral("/index.json"));
    if (!f.open(QIODevice::ReadOnly)) return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    for (auto it = o.constBegin(); it != o.constEnd(); ++it) {
        // {key, body}; a bare key (older index) has no body to match
        const QJsonObject e = it.value().toObject();
        index_[it.key()] = it.value().isString() ? it.value().toString() : e.value("key").toString();
        if (e.contains("key")) index_[it.key()] = e.value("key").toString();
        else if (it.value().isString()) index_[it.key()] = it.value().toString();
        if (e.contains("body")) indexBody_[it.key()] = e.value("body").toString().toLatin1();
    }
}
void PreviewStore::writeIndex() const {
    QJsonObject o;
    for (auto it = index_.constBegin(); it != index_.constEnd(); ++it)
        o[it.key()] = QJsonObject{{"key", it.value()}, {"body", QString::fromLatin1(indexBody_.value(it.key()))}};
    QFile f(dir_ + QStringLiteral("/index.json"));
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
}
