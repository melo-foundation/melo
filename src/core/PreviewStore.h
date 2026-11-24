#pragma once
#include <QHash>
#include <QJsonArray>
#include <QImage>
#include <QList>
#include <QMutex>
#include <QObject>
#include <QPair>
#include <QPointer>
#include <QQuickImageProvider>
#include <QSet>
#include <QString>
#include <memory>

class ThemeStore;
class QQuickWindow;
class QSGTexture;

// Theme preview images on disk, one PNG per content key: a hash of the
// theme's values as saved, the font and the preview's version. Only a saved
// theme moves its key; a change to the code that draws a tile does not, so a
// tile is baked once and kept. A theme's tile is one size, kTileW x kTileH,
// scaled to whatever shows it; a style's picture is drawn at its own size and
// scale, which its key holds too, and is kept per worn theme. The old file
// goes once the new one is written.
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
    // the QML tree melo loads: its shipped tiles are found, and its paths are
    // left out of the theme's values
    void setQmlDir(const QString& qmlDir);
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
    // the staged file becomes the theme's image; the one it replaces goes.
    // slot: slotOf(themeId) when the bake began, else now
    Q_INVOKABLE bool commit(const QString& themeId, const QString& key, const QString& slot = {});
    bool save(const QString& themeId, const QString& key, const QImage& image, const QString& slot = {});
    // the index entry an image is kept under: a theme's id; a style's id and the worn theme's
    QString slotOf(const QString& themeId) const;
    // a theme's image no longer stands: dropped from the index, the file kept
    // until its replacement is written
    Q_INVOKABLE void invalidate(const QString& themeId);
    // a key's image at `size` pixels (its own when invalid), decoded and
    // scaled once and held: Qt keeps 2 MB of unreferenced pixmaps, about five
    // tiles, so a scrolled grid decoded each 2.2 times
    QImage image(const QString& key, const QSize& size = {});
    // the decoded image if it is held now, without reading the file
    QImage held(const QString& key, const QSize& size = {});
    // A key's texture at `size` in a window, uploaded once and shared by every tile
    // that shows it there; its decoded image is let go once uploaded. Kept until
    // release() or the window's scene graph goes. Null when the image is missing.
    std::shared_ptr<QSGTexture> texture(QQuickWindow* window, const QString& key, const QSize& size);
    // decoded bytes held, for the tests
    qint64 heldBytes() const { return memBytes_; }
    // the held images and textures let go; a shown one stays with what shows it
    Q_INVOKABLE void release();
    static constexpr const char* kProviderId = "preview";
    // how many times a theme's values were resolved and hashed, for the tests
    int resolvedCount() const { return resolved_; }

signals:
    void generationChanged();

private:
    void loadIndex();
    void writeIndex() const;
    void sweep(const QString& slot, const QString& oldKey);
    ThemeStore* themes_;
    QString dir_;
    QHash<QString, QString> index_;   // slotOf -> key of its image
    // a theme's resolved values, hashed once until what they are read from moves
    // (ThemeStore::savedStamp) or its font resolves elsewhere: resolving Hi-Fi costs 46-91 ms
    struct Body { QJsonArray stamp; QString family, font; QByteArray hash; };
    mutable QHash<QString, Body> body_;
    mutable int resolved_ = 0;
    QString qmlDir_;
    QHash<QString, QString> shipped_;   // key -> path of a tile that ships
    QString worn_;   // the active theme whose body last held its edits
    QHash<QString, QByteArray> indexBody_;   // slotOf -> the body its image was baked from
    QByteArray bodyOf(const QString& themeId) const;
    int gen_ = 0;
    void hold(const QString& key, const QImage& img);
    void drop(const QString& key);
    // uploaded textures per window, by key@size, within kMemBudget per window
    struct Tex { std::shared_ptr<QSGTexture> t; qint64 bytes = 0; };
    struct WinTex { QHash<QString, Tex> byKey; QList<QString> lru; qint64 bytes = 0; };
    QHash<QQuickWindow*, WinTex> tex_;
    QSet<QQuickWindow*> watched_;
    void forgetWindow(QQuickWindow* window);
    QMutex memMutex_;
    QHash<QString, QImage> mem_;
    QList<QString> lru_;   // front = most recently used
    qint64 memBytes_ = 0;
    static constexpr qint64 kMemBudget = 64LL * 1024 * 1024;
};

// image://preview/<key>: PreviewStore::texture, decoded on the first upload in a window
class PreviewImageProvider : public QQuickImageProvider {
public:
    explicit PreviewImageProvider(PreviewStore* store)
        : QQuickImageProvider(QQuickImageProvider::Texture), store_(store) {}
    QQuickTextureFactory* requestTexture(const QString& id, QSize* size, const QSize& requestedSize) override;
private:
    QPointer<PreviewStore> store_;
};
