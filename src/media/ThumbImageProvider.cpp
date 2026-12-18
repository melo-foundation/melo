#include "ThumbImageProvider.h"
#include "MediaFilter.h"
#include "PictureSigner.h"
#include "../audio/UriLog.h"
#include "PictureNet.h"
#include "RedirectGuard.h"

#include <QBuffer>
#include <QColor>
#include <QImageReader>
#include <QNetworkAccessManager>
#include <QNetworkDiskCache>
#include <atomic>
#include <limits>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QQuickImageResponse>
#include <QStringView>
#include <QUrl>

namespace {

QString keyFor(const QString& url, const QSize& req, const QString& tone) {
    return url + QLatin1Char('|') + QString::number(req.width())
         + QLatin1Char('x') + QString::number(req.height()) + tone;
}

bool parseKeySuffix(QStringView suffix, QSize& req, QStringView& tone) {
    const qsizetype x = suffix.indexOf(QLatin1Char('x'));
    if (x <= 0) return false;
    bool okW = false;
    const int w = suffix.left(x).toInt(&okW);
    if (!okW) return false;
    const qsizetype hStart = x + 1;
    qsizetype hEnd = hStart;
    if (hEnd < suffix.size() && suffix.at(hEnd) == QLatin1Char('-')) ++hEnd;
    const qsizetype digitsStart = hEnd;
    while (hEnd < suffix.size() && suffix.at(hEnd).isDigit()) ++hEnd;
    if (hEnd == digitsStart) return false;
    bool okH = false;
    const int h = suffix.mid(hStart, hEnd - hStart).toInt(&okH);
    if (!okH) return false;
    req = QSize(w, h);
    tone = suffix.mid(hEnd);
    return true;
}

bool isPixelFilter(const QString& tone) {
    if (!tone.startsWith(QLatin1Char('f'))) return false;
    const QStringView code = QStringView(tone).mid(1);
    qsizetype pos = 0;
    while (pos < code.size()) {
        const qsizetype semi = code.indexOf(QLatin1Char(';'), pos);
        const QStringView layer = semi < 0 ? code.mid(pos) : code.mid(pos, semi - pos);
        if (layer.startsWith(u"1:") || layer.startsWith(u"10:") || layer.startsWith(u"11:"))
            return true;
        if (semi < 0) break;
        pos = semi + 1;
    }
    return false;
}

}

QImage ThumbImageProvider::tint(const QImage& src, QRgb dark, QRgb light) {
    QImage grey = src.convertToFormat(QImage::Format_Grayscale8);
    QImage out(grey.size(), QImage::Format_RGB32);
    QRgb lut[256];
    for (int i = 0; i < 256; ++i)
        lut[i] = qRgb(qRed(dark) + (qRed(light) - qRed(dark)) * i / 255,
                      qGreen(dark) + (qGreen(light) - qGreen(dark)) * i / 255,
                      qBlue(dark) + (qBlue(light) - qBlue(dark)) * i / 255);
    for (int y = 0; y < grey.height(); ++y) {
        const uchar* in = grey.constScanLine(y);
        auto* row = reinterpret_cast<QRgb*>(out.scanLine(y));
        for (int x = 0; x < grey.width(); ++x) row[x] = lut[in[x]];
    }
    return out;
}

namespace {

qint64 costOf(const QImage& img) {
    return static_cast<qint64>(img.sizeInBytes());
}

class ThumbResponse : public QQuickImageResponse {
    Q_OBJECT
public:
    ThumbResponse(ThumbImageProvider* owner, QString url, QSize requested, QString tone, QString source)
        : owner_(owner), url_(std::move(url)), requested_(requested), tone_(std::move(tone)) {
        const QImage hit = owner_->takeFor(url_, requested_, tone_);
        if (!hit.isNull()) {
            image_ = hit;
            QMetaObject::invokeMethod(this, "settle", Qt::QueuedConnection);
            return;
        }
        PictureSigner* signer = owner_->signer();
        const QString signs = signer ? signer->sourceFor(QUrl(url_)) : QString();
        if (signs.isEmpty()) { fetch(url_, false); return; }
        if (signs != source) {
            error_ = QStringLiteral("a server's picture shows only in its own source's rows");
            QMetaObject::invokeMethod(this, "settle", Qt::QueuedConnection);
            return;
        }
        signer->sign(signs, url_, this, [this](const QString& signedUrl) { fetch(signedUrl, true); });
    }

    QQuickTextureFactory* textureFactory() const override {
        return QQuickTextureFactory::textureFactoryForImage(image_);
    }
    QString errorString() const override { return error_; }

public slots:
    void settle() { emit finished(); }
    void cancel() override {
        cancelled_ = true;
        if (reply_ && reply_->isRunning()) reply_->abort();
    }

private:
    void fetch(const QString& url, bool isSigned) {
        if (cancelled_ || url.isEmpty()) {
            error_ = cancelled_ ? QStringLiteral("cancelled") : QStringLiteral("the picture could not be signed");
            emit finished();
            return;
        }
        QNetworkRequest req{QUrl(url)};
        req.setAttribute(QNetworkRequest::CacheLoadControlAttribute,
                         isSigned ? QNetworkRequest::AlwaysNetwork : QNetworkRequest::PreferCache);
        if (isSigned) req.setAttribute(QNetworkRequest::CacheSaveControlAttribute, false);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,
                         QNetworkRequest::UserVerifiedRedirectPolicy);
        keepPictureConnection(req);
        reply_ = owner_->nam()->get(req);
        guardPictureRedirects(reply_);
        logSlowPicture(reply_);
        QObject::connect(reply_, &QNetworkReply::finished, this, &ThumbResponse::onReply);
    }

    void onReply() {
        reply_->deleteLater();
        if (cancelled_) { error_ = QStringLiteral("cancelled"); emit finished(); return; }
        if (reply_->error() != QNetworkReply::NoError) {
            error_ = redactUrisIn(reply_->errorString());
            emit finished();
            return;
        }
        const QByteArray bytes = reply_->readAll();
        QBuffer buf;
        buf.setData(bytes);
        buf.open(QIODevice::ReadOnly);
        QImageReader reader(&buf);
        reader.setAutoTransform(true);
        if (requested_.width() > 0 || requested_.height() > 0) {
            const QSize full = reader.size();
            if (full.isValid() && !full.isEmpty()) {
                QSize want = full;
                const bool both = requested_.width() > 0 && requested_.height() > 0;
                want.scale(requested_.width() > 0 ? requested_.width() : full.width(),
                           requested_.height() > 0 ? requested_.height() : full.height(),
                           both ? Qt::KeepAspectRatioByExpanding : Qt::KeepAspectRatio);
                reader.setScaledSize(want);
            }
        }
        QImage img = reader.read();
        if (img.isNull()) {
            error_ = reader.errorString();
            emit finished();
            return;
        }
        if (tone_.startsWith(QLatin1Char('f'))) img = mediafilter::apply(img, mediafilter::parse(tone_.mid(1)));
        else if (tone_ == QLatin1String("g")) img = img.convertToFormat(QImage::Format_Grayscale8);
        else if (tone_.startsWith(QLatin1Char('t')))
            img = ThumbImageProvider::tint(img, QColor(QLatin1Char('#') + tone_.mid(1, 6)).rgb(), QColor(QLatin1Char('#') + tone_.mid(7, 6)).rgb());
        image_ = img;
        owner_->put(keyFor(url_, requested_, tone_), img, tone_.startsWith(QLatin1Char('f')) ? url_ : QString());
        emit finished();
    }

    ThumbImageProvider* owner_;
    QString url_;
    QSize requested_;
    QString tone_;
    QImage image_;
    QString error_;
    QNetworkReply* reply_ = nullptr;
    std::atomic<bool> cancelled_{false};
};

}

ThumbImageProvider::ThumbImageProvider(QString cacheDir, qint64 budgetBytes)
    : cacheDir_(std::move(cacheDir)), budget_(budgetBytes) {}

ThumbImageProvider::~ThumbImageProvider() = default;

QNetworkAccessManager* ThumbImageProvider::nam() {
    if (!nam_) {
        nam_ = new QNetworkAccessManager;
        auto* disk = new QNetworkDiskCache(nam_);
        disk->setCacheDirectory(cacheDir_);
        disk->setMaximumCacheSize(512LL * 1024 * 1024);
        nam_->setCache(disk);
    }
    return nam_;
}

QImage ThumbImageProvider::take(const QString& key) const {
    QMutexLocker lock(&mutex_);
    const auto it = cache_.constFind(key);
    if (it == cache_.cend()) { ++misses_; return {}; }
    ++hits_;
    auto* self = const_cast<ThumbImageProvider*>(this);
    self->lru_.removeOne(key);
    self->lru_.prepend(key);
    return it.value();
}

QImage ThumbImageProvider::takeFor(const QString& url, const QSize& requested, const QString& tone) {
    const QString exactKey = keyFor(url, requested, tone);
    QImage best;
    {
        QMutexLocker lock(&mutex_);
        const auto exact = cache_.constFind(exactKey);
        if (exact != cache_.cend()) {
            ++hits_;
            lru_.removeOne(exactKey);
            lru_.prepend(exactKey);
            return exact.value();
        }
        if (!isPixelFilter(tone)) {
            const QString stem = url + QLatin1Char('|');
            const int reqW = requested.width();
            const int reqH = requested.height();
            const bool reqUnconstrained = reqW <= 0 && reqH <= 0;
            const bool reqWidthOnly = reqW > 0 && reqH <= 0;
            const bool reqHeightOnly = reqW <= 0 && reqH > 0;
            const bool reqBoth = reqW > 0 && reqH > 0;

            QString bestKey;
            qint64 bestPixels = std::numeric_limits<qint64>::max();
            for (auto it = cache_.constBegin(); it != cache_.constEnd(); ++it) {
                const QString& k = it.key();
                if (!k.startsWith(stem)) continue;
                QSize cachedReq;
                QStringView cachedTone;
                if (!parseKeySuffix(QStringView(k).mid(stem.size()), cachedReq, cachedTone)) continue;
                if (cachedTone != tone) continue;

                const QImage& img = it.value();
                if (img.isNull()) continue;
                const bool cachedUnconstrained = cachedReq.width() <= 0 && cachedReq.height() <= 0;
                bool ok = false;
                if (reqUnconstrained) {
                    ok = cachedUnconstrained;
                } else if (reqWidthOnly) {
                    ok = img.width() >= reqW || cachedUnconstrained
                      || (cachedReq.width() >= reqW && cachedReq.height() <= 0);
                } else if (reqHeightOnly) {
                    ok = img.height() >= reqH || cachedUnconstrained
                      || (cachedReq.height() >= reqH && cachedReq.width() <= 0);
                } else if (reqBoth) {
                    ok = (img.width() >= reqW && img.height() >= reqH) || cachedUnconstrained;
                }
                if (!ok) continue;

                const qint64 px = static_cast<qint64>(img.width()) * img.height();
                if (px < bestPixels) {
                    bestPixels = px;
                    bestKey = k;
                    best = img;
                }
            }
            if (!best.isNull()) {
                ++hits_;
                lru_.removeOne(bestKey);
                lru_.prepend(bestKey);
            } else {
                ++misses_;
            }
        } else {
            ++misses_;
        }
    }
    if (best.isNull()) return {};

    QImage out = best;
    const int reqW = requested.width();
    const int reqH = requested.height();
    if (reqW > 0 && reqH <= 0) {
        if (best.width() > reqW)
            out = best.scaledToWidth(reqW, Qt::SmoothTransformation);
    } else if (reqW <= 0 && reqH > 0) {
        if (best.height() > reqH)
            out = best.scaledToHeight(reqH, Qt::SmoothTransformation);
    } else if (reqW > 0 && reqH > 0) {
        const QSize want = best.size().scaled(reqW, reqH, Qt::KeepAspectRatioByExpanding);
        if (want != best.size() && want.width() <= best.width() && want.height() <= best.height())
            out = best.scaled(want, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    }
    put(exactKey, out);
    return out;
}

void ThumbImageProvider::put(const QString& key, const QImage& img, const QString& filteredOf) {
    if (img.isNull()) return;
    QMutexLocker lock(&mutex_);
    if (!filteredOf.isEmpty()) {
        const QString stem = filteredOf + QLatin1Char('|');
        auto filtered = [&](const QString& k) {
            qsizetype i = stem.size();
            while (i < k.size() && (k[i].isDigit() || k[i] == QLatin1Char('x') || k[i] == QLatin1Char('-'))) ++i;
            return i < k.size() && k[i] == QLatin1Char('f');
        };
        for (auto it = cache_.begin(); it != cache_.end();) {
            if (it.key() != key && it.key().startsWith(stem) && filtered(it.key()) && it.value().isDetached()) {
                bytes_ -= costOf(it.value());
                lru_.removeOne(it.key());
                it = cache_.erase(it);
            } else ++it;
        }
    }
    if (cache_.contains(key)) {
        bytes_ -= costOf(cache_.value(key));
        lru_.removeOne(key);
    }
    cache_.insert(key, img);
    lru_.prepend(key);
    bytes_ += costOf(img);
    trim();
}

void ThumbImageProvider::trim() {
    while (bytes_ > budget_ && !lru_.isEmpty()) {
        const QString oldest = lru_.takeLast();
        bytes_ -= costOf(cache_.value(oldest));
        cache_.remove(oldest);
    }
}

qint64 ThumbImageProvider::dropUnused(const QSet<QString>& keepUrls, qint64 keepBytes) {
    QMutexLocker lock(&mutex_);
    qint64 freed = 0, kept = 0;
    QList<QString> stay;
    stay.reserve(lru_.size());
    for (const QString& key : std::as_const(lru_)) {
        const QImage& img = cache_[key];
        const qint64 cost = costOf(img);
        const QString url = key.left(key.lastIndexOf(QLatin1Char('|')));
        const bool shown = !img.isDetached();
        const bool library = keepUrls.contains(url) && kept + cost <= keepBytes;
        if (shown || library) {
            if (library && !shown) kept += cost;
            stay.append(key);
            continue;
        }
        freed += cost;
        bytes_ -= cost;
        cache_.remove(key);
    }
    lru_ = stay;
    return freed;
}

ThumbImageProvider::Stats ThumbImageProvider::stats() const {
    QMutexLocker lock(&mutex_);
    return Stats{hits_, misses_, bytes_, static_cast<int>(cache_.size())};
}

QQuickImageResponse* ThumbImageProvider::requestImageResponse(const QString& id,
                                                              const QSize& requestedSize) {
    static const QString src = QStringLiteral("src/");
    QString source;
    QStringView rest(id);
    if (id.startsWith(src)) {
        const qsizetype end = id.indexOf(QLatin1Char('/'), src.size());
        if (end > src.size()) {
            source = id.mid(src.size(), end - src.size());
            rest = rest.mid(end + 1);
        }
    }
    const QString body = rest.toString();
    static const QString media = QStringLiteral("mf/");
    if (body.startsWith(media)) {
        const qsizetype end = body.indexOf(QLatin1Char('/'), media.size());
        if (end > 0) return new ThumbResponse(this, body.mid(end + 1), requestedSize,
                                              QLatin1Char('f') + body.mid(media.size(), end - media.size()), source);
    }
    static const QString grey = QStringLiteral("grey:"), tint = QStringLiteral("tint:");
    if (body.startsWith(grey))
        return new ThumbResponse(this, body.mid(grey.size()), requestedSize, QStringLiteral("g"), source);
    if (body.startsWith(tint) && body.size() > 19 && body.at(11) == QLatin1Char('-') && body.at(18) == QLatin1Char(':'))
        return new ThumbResponse(this, body.mid(19), requestedSize, QLatin1Char('t') + body.mid(5, 6) + body.mid(12, 6),
                                 source);
    return new ThumbResponse(this, body, requestedSize, QString(), source);
}

#include "ThumbImageProvider.moc"
