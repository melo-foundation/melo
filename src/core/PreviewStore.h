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

class PreviewStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(int generation READ generation NOTIFY generationChanged)
public:
    static constexpr int kPreviewVersion = 8;
    static constexpr int kTileW = 960, kTileH = 600;
    explicit PreviewStore(ThemeStore* themes, QObject* parent = nullptr);
    int generation() const { return gen_; }
    QString dir() const { return dir_; }
    void setQmlDir(const QString& qmlDir);
    static constexpr const char* kTileFolder = "preview";
    QPair<QString, QByteArray> tileOf(const QString& themeId) const;
    bool adopt(const QString& themeId, const QString& key, const QByteArray& png);

    Q_INVOKABLE QString key(const QString& themeId, qreal dpr, int w, int h) const;
    Q_INVOKABLE QString pathFor(const QString& key) const;
    QString readPath(const QString& key) const;
    Q_INVOKABLE bool has(const QString& key) const;
    Q_INVOKABLE QString urlFor(const QString& themeId, qreal dpr, int w, int h) const;
    Q_INVOKABLE QString stagingPath(const QString& key) const;
    Q_INVOKABLE bool commit(const QString& themeId, const QString& key, const QString& slot = {});
    bool save(const QString& themeId, const QString& key, const QImage& image, const QString& slot = {});
    QString slotOf(const QString& themeId) const;
    Q_INVOKABLE void invalidate(const QString& themeId);
    QImage image(const QString& key, const QSize& size = {});
    QImage held(const QString& key, const QSize& size = {});
    std::shared_ptr<QSGTexture> texture(QQuickWindow* window, const QString& key, const QSize& size);
    qint64 heldBytes() const { return memBytes_; }
    Q_INVOKABLE void release();
    static constexpr const char* kProviderId = "preview";
    int resolvedCount() const { return resolved_; }

signals:
    void generationChanged();

private:
    void loadIndex();
    void writeIndex() const;
    void sweep(const QString& slot, const QString& oldKey);
    ThemeStore* themes_;
    QString dir_;
    QHash<QString, QString> index_;
    struct Body { QJsonArray stamp; QString family, font; QByteArray hash; };
    mutable QHash<QString, Body> body_;
    mutable int resolved_ = 0;
    QString qmlDir_;
    QHash<QString, QString> shipped_;
    QString worn_;
    QHash<QString, QByteArray> indexBody_;
    QByteArray bodyOf(const QString& themeId) const;
    int gen_ = 0;
    void hold(const QString& key, const QImage& img);
    void drop(const QString& key);
    struct Tex { std::shared_ptr<QSGTexture> t; qint64 bytes = 0; };
    struct WinTex { QHash<QString, Tex> byKey; QList<QString> lru; qint64 bytes = 0; };
    QHash<QQuickWindow*, WinTex> tex_;
    QSet<QQuickWindow*> watched_;
    void forgetWindow(QQuickWindow* window);
    QMutex memMutex_;
    QHash<QString, QImage> mem_;
    QList<QString> lru_;
    qint64 memBytes_ = 0;
    static constexpr qint64 kMemBudget = 64LL * 1024 * 1024;
};

class PreviewImageProvider : public QQuickImageProvider {
public:
    explicit PreviewImageProvider(PreviewStore* store)
        : QQuickImageProvider(QQuickImageProvider::Texture), store_(store) {}
    QQuickTextureFactory* requestTexture(const QString& id, QSize* size, const QSize& requestedSize) override;
private:
    QPointer<PreviewStore> store_;
};
