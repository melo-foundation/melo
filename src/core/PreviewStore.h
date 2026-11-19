#pragma once
#include <QHash>
#include <QImage>
#include <QList>
#include <QMutex>
#include <QObject>
#include <QPointer>
#include <QQuickImageProvider>
#include <QString>

class ThemeStore;

// Theme preview images on disk, one PNG per content key: a hash of the
// theme's resolved values, the preview's version, the app's, the device
// pixel ratio, the tile size and the font. A changed theme has a new key, so
// a stale image is never shown; the old file goes once the new one is written.
// Under <cache>/previews; with MELO_CONFIG_DIR set, under <config>/cache.
class PreviewStore : public QObject {
    Q_OBJECT
    // moves on every commit, for bindings that ask urlFor
    Q_PROPERTY(int generation READ generation NOTIFY generationChanged)
public:
    static constexpr int kPreviewVersion = 6;
    explicit PreviewStore(ThemeStore* themes, QObject* parent = nullptr);
    int generation() const { return gen_; }
    QString dir() const { return dir_; }

    Q_INVOKABLE QString key(const QString& themeId, qreal dpr, int w, int h) const;
    Q_INVOKABLE QString pathFor(const QString& key) const;
    Q_INVOKABLE bool has(const QString& key) const;
    // the cached image of a theme as it is now, as an image://preview url, or ""
    Q_INVOKABLE QString urlFor(const QString& themeId, qreal dpr, int w, int h) const;
    // where a grab writes before commit
    Q_INVOKABLE QString stagingPath(const QString& key) const;
    // the staged file becomes the theme's image; the one it replaces goes
    Q_INVOKABLE bool commit(const QString& themeId, const QString& key);
    bool save(const QString& themeId, const QString& key, const QImage& image);
    // a theme's image no longer stands: dropped from the index, the file kept
    // until its replacement is written
    Q_INVOKABLE void invalidate(const QString& themeId);
    // a key's image, decoded once and held: Qt keeps 2 MB of unreferenced
    // pixmaps, about five tiles, so a scrolled grid decoded each 2.2 times
    QImage image(const QString& key);
    static constexpr const char* kProviderId = "preview";
    // the staged file of `key` committed, `image` held as its decode
    bool commitImage(const QString& themeId, const QString& key, const QImage& image);
    // A theme's whole scene as drawn, before it is scaled to a tile: one per
    // theme as it is now, so a new tile size scales it instead of building
    // the scene again (40-120 ms on the GUI thread, ~10 ms off it).
    QString sceneKey(const QString& themeId) const { return key(themeId, 0, 0, 0); }
    QString scenePath(const QString& key) const;
    // a scene written for the theme; the one it replaces goes
    void sceneWritten(const QString& themeId, const QString& key);

signals:
    void generationChanged();

private:
    void loadIndex();
    void writeIndex() const;
    void sweep(const QString& themeId, const QString& oldKey);
    ThemeStore* themes_;
    QString dir_;
    QHash<QString, QString> index_;   // theme id -> key of its image
    // a theme's resolved values, hashed once until the themes change: a key is
    // asked per tile per commit, and resolving costs ~0.75 ms
    mutable QHash<QString, QByteArray> body_;
    QString worn_;   // the active theme whose body last held its edits
    QHash<QString, QByteArray> indexBody_;   // theme id -> the body its image was baked from
    QHash<QString, QString> sceneIndex_;     // theme id -> key of its scene
    QByteArray bodyOf(const QString& themeId) const;
    int gen_ = 0;
    void hold(const QString& key, const QImage& img);
    void drop(const QString& key);
    QMutex memMutex_;
    QHash<QString, QImage> mem_;
    QList<QString> lru_;   // front = most recently used
    qint64 memBytes_ = 0;
    static constexpr qint64 kMemBudget = 64LL * 1024 * 1024;
};

// image://preview/<key>: PreviewStore::image
class PreviewImageProvider : public QQuickImageProvider {
public:
    explicit PreviewImageProvider(PreviewStore* store)
        : QQuickImageProvider(QQuickImageProvider::Image), store_(store) {}
    QImage requestImage(const QString& id, QSize* size, const QSize& requestedSize) override;
private:
    QPointer<PreviewStore> store_;
};
