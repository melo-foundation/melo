#pragma once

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
class PictureSigner;

class ThumbImageProvider : public QQuickAsyncImageProvider {
public:
    static QImage tint(const QImage& src, QRgb dark, QRgb light);
    static constexpr const char* kProviderId = "thumb";

    explicit ThumbImageProvider(QString cacheDir, qint64 budgetBytes = 96LL * 1024 * 1024);
    ~ThumbImageProvider() override;

    QQuickImageResponse* requestImageResponse(const QString& id,
                                              const QSize& requestedSize) override;

    QImage take(const QString& key) const;
    QImage takeFor(const QString& url, const QSize& requested, const QString& tone);
    void put(const QString& key, const QImage& img, const QString& filteredOf = QString());
    struct Stats { qint64 hits = 0; qint64 misses = 0; qint64 bytes = 0; int entries = 0; };
    Stats stats() const;

    QNetworkAccessManager* nam();

    void setSigner(PictureSigner* signer) { signer_ = signer; }
    PictureSigner* signer() const { return signer_; }

    qint64 dropUnused(const QSet<QString>& keepUrls, qint64 keepBytes);

private:
    void trim();

    QString cacheDir_;
    qint64 budget_;
    mutable QMutex mutex_;
    QHash<QString, QImage> cache_;
    QList<QString> lru_;
    qint64 bytes_ = 0;
    mutable qint64 hits_ = 0;
    mutable qint64 misses_ = 0;
    QNetworkAccessManager* nam_ = nullptr;
    PictureSigner* signer_ = nullptr;
};

class ThumbCache : public QObject {
    Q_OBJECT
public:
    static constexpr qint64 kLibraryBytes = 24LL * 1024 * 1024;
    ThumbCache(ThumbImageProvider* provider, QObject* parent) : QObject(parent), p_(provider) {}
    Q_INVOKABLE double dropUnused(const QStringList& libraryUrls) {
        const QSet<QString> keep(libraryUrls.cbegin(), libraryUrls.cend());
        return p_ ? p_->dropUnused(keep, kLibraryBytes) / 1048576.0 : 0.0;
    }
    Q_INVOKABLE double megabytes() const { return p_ ? p_->stats().bytes / 1048576.0 : 0.0; }

private:
    ThumbImageProvider* p_;
};
