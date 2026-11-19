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
    QDir().mkpath(dir_ + QStringLiteral("/scenes"));
    loadIndex();
    // a rename or a save changes nothing a key reads, or everything: the key
    // decides, so only the index entry of a changed file is dropped
    if (themes_) connect(themes_, &ThemeStore::themesChanged, this, [this] { body_.clear(); ++gen_; emit generationChanged(); });
    // the worn theme's values move with its edits, colours and settings; the
    // theme left is drawn as its file has it, edits gone with the switch
    if (themes_) {
        worn_ = themes_->activeId();
        const auto moved = [this] {
            body_.remove(worn_);
            const QString now = themes_->activeId();
            const bool switched = now != worn_;
            worn_ = now;
            body_.remove(worn_);
            // a style's preview is the worn theme with the style on it
            for (auto it = body_.begin(); it != body_.end();)
                if (it.key().startsWith(QLatin1String("variant:"))) it = body_.erase(it); else ++it;
            if (switched) { ++gen_; emit generationChanged(); }
        };
        connect(themes_, &ThemeStore::revisionChanged, this, moved);
        connect(themes_, &ThemeStore::settingsChanged, this, moved);
        connect(themes_, &ThemeStore::themeChanged, this, moved);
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
    if (themeId.startsWith(QLatin1String("variant:"))) h2.addData(themeId.section(QLatin1Char(':'), 1, 1).toUtf8());
    h2.addData(QStringLiteral("|v%1|%2|%3|%4x%5").arg(kPreviewVersion).arg(QCoreApplication::applicationVersion())
                   .arg(dpr, 0, 'f', 3).arg(w).arg(h).toUtf8());
    const QString k = QString::fromLatin1(h2.result().toHex().left(32));
    if (previewDebug()) std::fprintf(stderr, "[pv] key %s %.3g %dx%d = %s in %.2f ms\n", qPrintable(themeId), dpr, w, h, qPrintable(k), clock.nsecsElapsed() / 1e6);
    return k;
}
QByteArray PreviewStore::bodyOf(const QString& themeId) const {
    auto it = body_.constFind(themeId);
    if (it == body_.constEnd()) {
        const QVariantMap r = themes_->themeResolved(themeId);
        QCryptographicHash h1(QCryptographicHash::Sha256);
        h1.addData(QJsonDocument(QJsonObject::fromVariantMap(r)).toJson(QJsonDocument::Compact));
        h1.addData(themes_->resolveFont(r.value("settings").toMap().value("font").toString()).toUtf8());
        it = body_.insert(themeId, h1.result().toHex().left(32));
    }
    return it.value();
}
QString PreviewStore::pathFor(const QString& key) const { return dir_ + QLatin1Char('/') + key + QStringLiteral(".png"); }
bool PreviewStore::has(const QString& key) const { return !key.isEmpty() && QFile::exists(pathFor(key)); }
QString PreviewStore::urlFor(const QString& themeId, qreal dpr, int w, int h) const {
    const QString k = key(themeId, dpr, w, h);
    if (has(k)) {
        if (previewDebug()) std::fprintf(stderr, "[pv] hit %s\n", qPrintable(themeId));
        return QStringLiteral("image://preview/") + k;
    }
    // the same theme baked at another size or scale: that image, drawn to
    // this size, until this size's bake lands (a window's scale arrives late)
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
    return commitImage(themeId, key, image);
}
bool PreviewStore::commitImage(const QString& themeId, const QString& key, const QImage& image) {
    if (!commit(themeId, key)) return false;
    // what was written is what a decode would give
    hold(key, image);
    return true;
}
QString PreviewStore::scenePath(const QString& key) const { return dir_ + QStringLiteral("/scenes/") + key + QStringLiteral(".png"); }
void PreviewStore::sceneWritten(const QString& themeId, const QString& key) {
    const QString old = sceneIndex_.value(themeId);
    sceneIndex_[themeId] = key;
    writeIndex();
    if (old.isEmpty() || old == key) return;
    for (auto it = sceneIndex_.constBegin(); it != sceneIndex_.constEnd(); ++it)
        if (it.key() != themeId && it.value() == old) return;
    QFile::remove(scenePath(old));
}
QImage PreviewStore::image(const QString& key) {
    {
        QMutexLocker lock(&memMutex_);
        const auto it = mem_.constFind(key);
        if (it != mem_.constEnd()) {
            lru_.removeOne(key);
            lru_.prepend(key);
            return it.value();
        }
    }
    QImage img(pathFor(key));
    if (previewDebug()) std::fprintf(stderr, "[pv] decode %s %s\n", qPrintable(key), img.isNull() ? "missing" : "ok");
    if (!img.isNull()) hold(key, img);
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
void PreviewStore::drop(const QString& key) {
    QMutexLocker lock(&memMutex_);
    if (!mem_.contains(key)) return;
    memBytes_ -= mem_.take(key).sizeInBytes();
    lru_.removeOne(key);
}
QImage PreviewImageProvider::requestImage(const QString& id, QSize* size, const QSize& requestedSize) {
    QImage img = store_ ? store_->image(id) : QImage();
    if (!img.isNull() && requestedSize.isValid() && requestedSize != img.size())
        img = img.scaled(requestedSize, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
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
        if (e.contains("scene")) sceneIndex_[it.key()] = e.value("scene").toString();
    }
}
void PreviewStore::writeIndex() const {
    QJsonObject o;
    for (auto it = index_.constBegin(); it != index_.constEnd(); ++it)
        o[it.key()] = QJsonObject{{"key", it.value()}, {"body", QString::fromLatin1(indexBody_.value(it.key()))}};
    for (auto it = sceneIndex_.constBegin(); it != sceneIndex_.constEnd(); ++it) {
        QJsonObject e = o.value(it.key()).toObject();
        e["scene"] = it.value();
        o[it.key()] = e;
    }
    QFile f(dir_ + QStringLiteral("/index.json"));
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
}
