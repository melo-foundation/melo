#pragma once
#include <QHash>
#include <QImage>
#include <QList>
#include <QMutex>
#include <QObject>
#include <QPair>
#include <QPointer>
#include <QQuickImageProvider>
#include <QString>

class ThemeStore;

// Theme preview images on disk, one PNG per content key: a hash of the
// theme's resolved values, the font, the preview's version and the code that
// draws it (codeHash). A theme's tile is one size, kTileW x kTileH, scaled to
// whatever shows it; a style's picture is drawn at its own size and scale,
// which its key holds too. A changed theme has a new key, so a stale image
// is never shown; the old file goes once the new one is written.
// Under <cache>/previews; with MELO_CONFIG_DIR set, under <config>/cache.
class PreviewStore : public QObject {
    Q_OBJECT
    // moves on every commit, for bindings that ask urlFor
    Q_PROPERTY(int generation READ generation NOTIFY generationChanged)
public:
    static constexpr int kPreviewVersion = 6;
    // the preview scene as laid out, 1:1: a 468-wide tile at scale 2 is not upscaled
    static constexpr int kTileW = 960, kTileH = 600;
    explicit PreviewStore(ThemeStore* themes, QObject* parent = nullptr);
    int generation() const { return gen_; }
    QString dir() const { return dir_; }
    // the QML tree melo loads: its preview code is hashed into every key, and
    // its paths are left out of the theme's values
    void setQmlDir(const QString& qmlDir);
    // the files the preview draws with, as <qmlDir>/previews/code.txt lists
    // them, hashed by content; every .qml, .js and qmldir when there is no list
    static QByteArray codeHash(const QString& qmlDir);
    static constexpr const char* kCodeList = "previews/code.txt";
    // Tiles that ship: <qmlDir>/previews/<key>.png for the compiled-in
    // themes, <qmlDir>/themes/<id>/preview/<key>.png for a bundled one. A
    // theme archive carries its tile as preview/<key>.png.
    static constexpr const char* kTileFolder = "preview";
    // the tile of a theme as saved, when there is one: {key, png}
    QPair<QString, QByteArray> tileOf(const QString& themeId) const;
    // a tile a theme brought with it: its picture until this melo draws its own
    bool adopt(const QString& themeId, const QString& key, const QByteArray& png);

    Q_INVOKABLE QString key(const QString& themeId, qreal dpr, int w, int h) const;
    // where a key's image is written
    Q_INVOKABLE QString pathFor(const QString& key) const;
    // where it is read: a shipped tile, else pathFor
    QString readPath(const QString& key) const;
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
    // a key's image at `size` pixels (its own when invalid), decoded and
    // scaled once and held: Qt keeps 2 MB of unreferenced pixmaps, about five
    // tiles, so a scrolled grid decoded each 2.2 times
    QImage image(const QString& key, const QSize& size = {});
    // the held images let go; a shown one stays with what shows it
    Q_INVOKABLE void release();
    static constexpr const char* kProviderId = "preview";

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
    QString qmlDir_;
    QHash<QString, QString> shipped_;   // key -> path of a tile that ships
    QByteArray code_;
    QString worn_;   // the active theme whose body last held its edits
    QHash<QString, QByteArray> indexBody_;   // theme id -> the body its image was baked from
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
