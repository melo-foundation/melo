#include "ThumbImageProvider.h"
#include "MediaFilter.h"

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

// a toned frame is its own entry, its tone after the size so the url stays the part before '|':
// "g" grey, "t<dark><light>" mapped between two colours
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

// Pixelate (1), dither (10) and scanlines (11) count the picture's own pixels, so a frame
// filtered at one size cannot be rescaled to stand in for another.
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

}  // namespace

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

// One request. A cache hit finishes before the engine ever looks at it; a miss
// fetches, decodes at the asked-for size, and hands the frame to the cache.
class ThumbResponse : public QQuickImageResponse {
    Q_OBJECT
public:
    ThumbResponse(ThumbImageProvider* owner, QString url, QSize requested, QString tone)
        : owner_(owner), url_(std::move(url)), requested_(requested), tone_(std::move(tone)) {
        const QImage hit = owner_->takeFor(url_, requested_, tone_);
        if (!hit.isNull()) {
            image_ = hit;
            // Queued: the engine connects to finished() after this constructor
            // returns, so emitting here would reach no one.
            QMetaObject::invokeMethod(this, "settle", Qt::QueuedConnection);
            return;
        }
        QNetworkRequest req{QUrl(url_)};
        req.setAttribute(QNetworkRequest::CacheLoadControlAttribute,
                         QNetworkRequest::PreferCache);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,
                         QNetworkRequest::NoLessSafeRedirectPolicy);
        reply_ = owner_->nam()->get(req);
        QObject::connect(reply_, &QNetworkReply::finished, this, &ThumbResponse::onReply);
    }

    QQuickTextureFactory* textureFactory() const override {
        return QQuickTextureFactory::textureFactoryForImage(image_);
    }
    QString errorString() const override { return error_; }

public slots:
    void settle() { emit finished(); }
    // A picture no longer wanted (a media filter moved on while it decoded): its fetch is
    // dropped, or its decode and filter skipped; finished still comes, from onReply
    void cancel() override {
        cancelled_ = true;
        if (reply_ && reply_->isRunning()) reply_->abort();
    }

private:
    void onReply() {
        reply_->deleteLater();
        if (cancelled_) { error_ = QStringLiteral("cancelled"); emit finished(); return; }
        if (reply_->error() != QNetworkReply::NoError) {
            error_ = reply_->errorString();
            emit finished();
            return;
        }
        const QByteArray bytes = reply_->readAll();
        QBuffer buf;
        buf.setData(bytes);
        buf.open(QIODevice::ReadOnly);
        QImageReader reader(&buf);
        reader.setAutoTransform(true);
        // Scaled by the reader where the format can do it: libjpeg scales
        // during decode, libwebp cannot and decodes whole then resizes. Asking
        // the reader either way keeps this the same picture Image would make.
        if (requested_.width() > 0 || requested_.height() > 0) {
            const QSize full = reader.size();
            if (full.isValid() && !full.isEmpty()) {
                QSize want = full;
                // both sides asked: cover them, as the Image's crop does, so its pixels are the
                // screen's (a filter that draws dots asks this); one side: that side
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
        // on the image reader's thread, where this response lives, as the decode is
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

}  // namespace

ThumbImageProvider::ThumbImageProvider(QString cacheDir, qint64 budgetBytes)
    : cacheDir_(std::move(cacheDir)), budget_(budgetBytes) {}

ThumbImageProvider::~ThumbImageProvider() = default;

QNetworkAccessManager* ThumbImageProvider::nam() {
    if (!nam_) {
        nam_ = new QNetworkAccessManager;
        // The engine's disk cache directory, so a picture already fetched is
        // not fetched again.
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
    // A picture under another media filter, or at another size under one, is superseded: a
    // filter dragged through forty values, or a dotted card decoded at each width its grid
    // passed through, leaves one frame. One an Image still shows stays.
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
    for (const QString& key : std::as_const(lru_)) {   // most recently used first
        const QImage& img = cache_[key];
        const qint64 cost = costOf(img);
        const QString url = key.left(key.lastIndexOf(QLatin1Char('|')));
        const bool shown = !img.isDetached();          // an Image holds it too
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
    // The id is the url, percent-decoded by the engine before it lands here; "grey:" before it
    // asks for the frame in greyscale, "tint:RRGGBB-RRGGBB:" mapped between two colours (the
    // theme's artTone)
    // "mf/<code>/" before it: the theme's media filter, Theme.mediaCode()'s string
    static const QString media = QStringLiteral("mf/");
    if (id.startsWith(media)) {
        const qsizetype end = id.indexOf(QLatin1Char('/'), media.size());
        if (end > 0) return new ThumbResponse(this, id.mid(end + 1), requestedSize,
                                              QLatin1Char('f') + id.mid(media.size(), end - media.size()));
    }
    static const QString grey = QStringLiteral("grey:"), tint = QStringLiteral("tint:");
    if (id.startsWith(grey)) return new ThumbResponse(this, id.mid(grey.size()), requestedSize, QStringLiteral("g"));
    if (id.startsWith(tint) && id.size() > 19 && id.at(11) == QLatin1Char('-') && id.at(18) == QLatin1Char(':'))
        return new ThumbResponse(this, id.mid(19), requestedSize, QLatin1Char('t') + id.mid(5, 6) + id.mid(12, 6));
    return new ThumbResponse(this, id, requestedSize, QString());
}

#include "ThumbImageProvider.moc"
