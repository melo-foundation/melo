#pragma once

// Thumbnails decoded once and cached per (url, requested size).
//
// Qt caps unreferenced pixmaps at a hardcoded 2MB (file-static in
// qquickpixmap.cpp), about seven card thumbnails, so a scrolled feed decoded
// each image 3.7 times; holding an Image from QML does not keep the pixmap.
// Only the decode is cached here; the bytes still come from the network cache.

#include <QByteArray>
#include <QHash>
#include <QImage>
#include <QList>
#include <QSet>
#include <QMutex>
#include <QObject>
#include <QQuickAsyncImageProvider>
#include <QStringList>
#include <QSize>
#include <QString>

class QNetworkAccessManager;

class ThumbImageProvider : public QQuickAsyncImageProvider {
public:
    // a frame's lightness mapped from `dark` (black) to `light` (white), through a 256-step table
    static QImage tint(const QImage& src, QRgb dark, QRgb light);
    // "thumb": source is image://thumb/<percent-encoded url>, or image://thumb/grey:<url> in greyscale,
    // image://thumb/tint:RRGGBB-RRGGBB:<url> mapped from the first colour (black) to the second (white)
    static constexpr const char* kProviderId = "thumb";

    explicit ThumbImageProvider(QString cacheDir, qint64 budgetBytes = 96LL * 1024 * 1024);
    ~ThumbImageProvider() override;

    QQuickImageResponse* requestImageResponse(const QString& id,
                                              const QSize& requestedSize) override;

    // The decoded frame for this exact (url, requested size), or a null image.
    QImage take(const QString& key) const;
    // The decoded frame for (url, requested, tone): exact cache hit, or downscaled
    // in memory from a larger already-cached frame of the same url and tone so a
    // thumbnail shown on a card appears in the playbar or a row without I/O.
    QImage takeFor(const QString& url, const QSize& requested, const QString& tone);
    // filteredOf: a media-filtered frame's url; its frames under other filters or sizes go
    void put(const QString& key, const QImage& img, const QString& filteredOf = QString());
    // for the smoke test and for logging
    struct Stats { qint64 hits = 0; qint64 misses = 0; qint64 bytes = 0; int entries = 0; };
    Stats stats() const;

    QNetworkAccessManager* nam();

    // Drops what only this cache holds: every frame no Image is showing, except the
    // library's own (keepUrls), of which the most recently shown keepBytes stay; nothing
    // an Image still shows is touched. Returns the bytes let go.
    qint64 dropUnused(const QSet<QString>& keepUrls, qint64 keepBytes);

private:
    void trim();

    QString cacheDir_;
    qint64 budget_;
    mutable QMutex mutex_;
    QHash<QString, QImage> cache_;
    QList<QString> lru_;          // front = most recently used
    qint64 bytes_ = 0;
    mutable qint64 hits_ = 0;
    mutable qint64 misses_ = 0;
    QNetworkAccessManager* nam_ = nullptr;
};

// ThumbImageProvider for QML, as the ThumbCache context property: the engine owns the
// provider, so this holds a plain pointer and lives no longer than the engine.
class ThumbCache : public QObject {
    Q_OBJECT
public:
    // the library's own thumbnails are kept up to this many bytes
    static constexpr qint64 kLibraryBytes = 24LL * 1024 * 1024;
    ThumbCache(ThumbImageProvider* provider, QObject* parent) : QObject(parent), p_(provider) {}
    // what only the cache held, less the library's: MB let go
    Q_INVOKABLE double dropUnused(const QStringList& libraryUrls) {
        const QSet<QString> keep(libraryUrls.cbegin(), libraryUrls.cend());
        return p_ ? p_->dropUnused(keep, kLibraryBytes) / 1048576.0 : 0.0;
    }
    Q_INVOKABLE double megabytes() const { return p_ ? p_->stats().bytes / 1048576.0 : 0.0; }

private:
    ThumbImageProvider* p_;
};
