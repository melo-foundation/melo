#include "PreviewStore.h"
#include "ThemeStore.h"
#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>
#include <QRegularExpression>
#include <QSet>
#include <QUrl>
#include <QElapsedTimer>
#include <QQuickWindow>
#include <QSGTexture>
#include <cstdio>

// MELO_PREVIEW_DEBUG=1: every key, hit and miss on stderr
static bool previewDebug() { static const bool on = qEnvironmentVariableIsSet("MELO_PREVIEW_DEBUG"); return on; }

static QString previewDir() {
    const QString cache = qEnvironmentVariable("MELO_CACHE_DIR");
    if (!cache.isEmpty()) return cache + QStringLiteral("/previews");
    const QString cfg = qEnvironmentVariable("MELO_CONFIG_DIR");
    if (!cfg.isEmpty()) return cfg + QStringLiteral("/cache/previews");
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
    if (themes_) connect(themes_, &ThemeStore::themesChanged, this, [this] { ++gen_; emit generationChanged(); });
    // a tile is the theme as saved, so edits move no key; the profile's
    // size and behaviour are in every theme's; a style's picture is the worn
    // theme with the style on it
    if (themes_) {
        worn_ = themes_->activeId();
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
    h2.addData(QStringLiteral("|v%1").arg(kPreviewVersion).toUtf8());
    // a theme's tile is one size; a style's picture is drawn at its own
    if (style) h2.addData(QStringLiteral("|%1|%2x%3").arg(dpr, 0, 'f', 3).arg(w).arg(h).toUtf8());
    const QString k = QString::fromLatin1(h2.result().toHex().left(32));
    if (previewDebug()) std::fprintf(stderr, "[pv] key %s %.3g %dx%d = %s in %.2f ms\n", qPrintable(themeId), dpr, w, h, qPrintable(k), clock.nsecsElapsed() / 1e6);
    return k;
}
QByteArray PreviewStore::bodyOf(const QString& themeId) const {
    const QJsonArray stamp = themes_->savedStamp(themeId);
    auto it = body_.constFind(themeId);
    if (it != body_.constEnd() && it->stamp == stamp && themes_->resolveFont(it->family, false) == it->font) return it->hash;
    ++resolved_;
    const QVariantMap r = themes_->themeSaved(themeId);
    QCryptographicHash h1(QCryptographicHash::Sha256);
    QByteArray json = QJsonDocument(QJsonObject::fromVariantMap(r)).toJson(QJsonDocument::Compact);
    // a bundled theme's pictures are named by where melo is installed: its file URL is
    // file://@qml on every system (file:///C:/… on Windows), a bare path @qml
    if (!qmlDir_.isEmpty()) {
        json.replace(QUrl::fromLocalFile(qmlDir_).toString().toUtf8(), QByteArrayLiteral("file://@qml"));
        json.replace(qmlDir_.toUtf8(), QByteArrayLiteral("@qml"));
    }
    h1.addData(json);
    // naming the family is enough for the key; drawing the tile loads it
    const QString family = r.value("settings").toMap().value("font").toString(), font = themes_->resolveFont(family, false);
    h1.addData(font.toUtf8());
    return body_.insert(themeId, Body{stamp, family, font, h1.result().toHex().left(32)})->hash;
}
void PreviewStore::setQmlDir(const QString& qmlDir) {
    qmlDir_ = qmlDir.isEmpty() ? QString() : QDir(qmlDir).absolutePath();
    QElapsedTimer clock; clock.start();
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
    if (previewDebug()) std::fprintf(stderr, "[pv] %d shipped, in %.1f ms\n", int(shipped_.size()), clock.nsecsElapsed() / 1e6);
    ++gen_;
    emit generationChanged();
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
    // a style at another size or scale: that image until this one's bake lands
    const QString slot = slotOf(themeId), near = index_.value(slot);
    if (!near.isEmpty() && indexBody_.value(slot) == bodyOf(themeId) && has(near)) {
        if (previewDebug()) std::fprintf(stderr, "[pv] near %s\n", qPrintable(themeId));
        return QStringLiteral("image://preview/") + near;
    }
    if (previewDebug()) std::fprintf(stderr, "[pv] miss %s\n", qPrintable(themeId));
    return QString();
}
QString PreviewStore::stagingPath(const QString& key) const { return dir_ + QLatin1Char('/') + key + QStringLiteral(".part.png"); }

QString PreviewStore::slotOf(const QString& themeId) const {
    if (!themes_ || !themeId.startsWith(QLatin1String("variant:"))) return themeId;
    return themeId + QLatin1Char('@') + themes_->activeId();
}
bool PreviewStore::commit(const QString& themeId, const QString& key, const QString& slot) {
    const QString staged = stagingPath(key), final = pathFor(key);
    if (!QFile::exists(staged)) return false;
    QFile::remove(final);
    if (!QFile::rename(staged, final)) return false;
    drop(key);
    const QString at = slot.isEmpty() ? slotOf(themeId) : slot;
    const QString old = index_.value(at);
    index_[at] = key;
    indexBody_[at] = bodyOf(themeId);
    writeIndex();
    if (old != key) sweep(at, old);
    ++gen_;
    emit generationChanged();
    return true;
}
bool PreviewStore::save(const QString& themeId, const QString& key, const QImage& image, const QString& slot) {
    if (image.isNull() || !image.save(stagingPath(key), "PNG")) return false;
    return commit(themeId, key, slot);
}
QImage PreviewStore::held(const QString& key, const QSize& size) {
    const QString held = size.isValid() ? key + QStringLiteral("@%1x%2").arg(size.width()).arg(size.height()) : key;
    QMutexLocker lock(&memMutex_);
    return mem_.value(held);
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
    {
        QMutexLocker lock(&memMutex_);
        mem_.clear();
        lru_.clear();
        memBytes_ = 0;
    }
    for (auto it = tex_.begin(); it != tex_.end(); ++it) { it->byKey.clear(); it->lru.clear(); it->bytes = 0; }
}

namespace {
// One tile's view of a texture its window shares: every call goes to the shared one,
// which lives as long as any tile shows it or the store holds it.
class SharedTexture : public QSGTexture {
public:
    explicit SharedTexture(std::shared_ptr<QSGTexture> base) : base_(std::move(base)) {}
    qint64 comparisonKey() const override { return base_->comparisonKey(); }
    QRhiTexture* rhiTexture() const override { return base_->rhiTexture(); }
    QSize textureSize() const override { return base_->textureSize(); }
    bool hasAlphaChannel() const override { return base_->hasAlphaChannel(); }
    bool hasMipmaps() const override { return base_->hasMipmaps(); }
    QRectF normalizedTextureSubRect() const override { return base_->normalizedTextureSubRect(); }
    bool isAtlasTexture() const override { return base_->isAtlasTexture(); }
    QSGTexture* removedFromAtlas(QRhiResourceUpdateBatch* updates) const override { return base_->removedFromAtlas(updates); }
    void commitTextureOperations(QRhi* rhi, QRhiResourceUpdateBatch* updates) override {
        base_->commitTextureOperations(rhi, updates);
    }
private:
    std::shared_ptr<QSGTexture> base_;
};

// What Qt holds for an image://preview url: the size, and the texture on demand.
class PreviewTextureFactory : public QQuickTextureFactory {
public:
    PreviewTextureFactory(PreviewStore* store, const QString& key, const QSize& size)
        : store_(store), key_(key), size_(size) {}
    QSGTexture* createTexture(QQuickWindow* window) const override {
        if (!store_) return nullptr;
        auto shared = store_->texture(window, key_, size_);
        return shared ? new SharedTexture(std::move(shared)) : nullptr;
    }
    QSize textureSize() const override { return size_; }
    int textureByteCount() const override { return size_.width() * size_.height() * 4; }
    // Only the picture still held before its upload: Qt asks this for each image's
    // colour space as it loads, and decoding here would decode every reused tile again.
    // Drawing, the software scene graph's included, goes through createTexture.
    QImage image() const override { return store_ ? store_->held(key_, size_) : QImage(); }
private:
    QPointer<PreviewStore> store_;
    QString key_;
    QSize size_;
};
}  // namespace

std::shared_ptr<QSGTexture> PreviewStore::texture(QQuickWindow* window, const QString& key, const QSize& size) {
    if (!window) return {};
    const QString held = size.isValid() ? key + QStringLiteral("@%1x%2").arg(size.width()).arg(size.height()) : key;
    if (!watched_.contains(window)) {
        // the window's textures go with its graphics: a hidden window releases them, a closed one too
        watched_.insert(window);
        connect(window, &QQuickWindow::sceneGraphInvalidated, this, [this, window] { forgetWindow(window); }, Qt::DirectConnection);
        connect(window, &QObject::destroyed, this, [this, window] { forgetWindow(window); watched_.remove(window); });
    }
    WinTex& w = tex_[window];
    const auto it = w.byKey.constFind(held);
    if (it != w.byKey.constEnd()) {
        w.lru.removeOne(held);
        w.lru.prepend(held);
        return it->t;
    }
    const QImage img = image(key, size);
    if (img.isNull()) return {};
    QSGTexture* made = window->createTextureFromImage(img, QQuickWindow::TextureCanUseAtlas);
    if (!made) return {};
    std::shared_ptr<QSGTexture> t(made);
    const qint64 bytes = img.sizeInBytes();
    w.byKey.insert(held, Tex{t, bytes});
    w.lru.prepend(held);
    w.bytes += bytes;
    while (w.bytes > kMemBudget && w.lru.size() > 1) w.bytes -= w.byKey.take(w.lru.takeLast()).bytes;
    // the texture holds the picture now: the decoded copy goes once it is uploaded
    // (QSGPlainTexture drops its own after the upload)
    {
        QMutexLocker lock(&memMutex_);
        const auto m = mem_.find(held);
        if (m != mem_.end()) { memBytes_ -= m->sizeInBytes(); mem_.erase(m); lru_.removeOne(held); }
    }
    return t;
}

void PreviewStore::forgetWindow(QQuickWindow* window) {
    tex_.remove(window);
}
// a key's image at every size it is held
void PreviewStore::drop(const QString& key) {
    for (auto w = tex_.begin(); w != tex_.end(); ++w)
        for (auto it = w->byKey.begin(); it != w->byKey.end();) {
            if (it.key() == key || it.key().startsWith(key + QLatin1Char('@'))) {
                w->bytes -= it->bytes;
                w->lru.removeOne(it.key());
                it = w->byKey.erase(it);
            } else ++it;
        }
    QMutexLocker lock(&memMutex_);
    for (auto it = mem_.begin(); it != mem_.end();) {
        if (it.key() == key || it.key().startsWith(key + QLatin1Char('@'))) {
            memBytes_ -= it.value().sizeInBytes();
            lru_.removeOne(it.key());
            it = mem_.erase(it);
        } else ++it;
    }
}
QQuickTextureFactory* PreviewImageProvider::requestTexture(const QString& id, QSize* size, const QSize& requestedSize) {
    if (!store_) return nullptr;
    QSize at(requestedSize);
    // the tile's own size needs its file read; a sized request is answered without decoding
    if (at.width() <= 0 || at.height() <= 0) {
        const QImage img = store_->image(id);
        if (img.isNull()) return nullptr;
        at = img.size();
    }
    if (size) *size = at;
    return new PreviewTextureFactory(store_, id, at);
}
void PreviewStore::invalidate(const QString& themeId) {
    // the file stays until a new one replaces it; only the claim goes
    const QString slot = slotOf(themeId);
    indexBody_.remove(slot);
    if (index_.remove(slot)) writeIndex();
}
// the file a theme's last image was, unless another theme's index still names it
void PreviewStore::sweep(const QString& slot, const QString& oldKey) {
    if (oldKey.isEmpty()) return;
    for (auto it = index_.constBegin(); it != index_.constEnd(); ++it)
        if (it.key() != slot && it.value() == oldKey) return;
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
