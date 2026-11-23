#include "PictureBake.h"
#include "ThemeAssets.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QElapsedTimer>
#include <QFile>
#include <QFileInfo>
#include <QImageReader>
#include <QStandardPaths>
#include <QUrl>
#include <QUuid>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <thread>
#include <vector>

namespace PictureBake {

QString cacheRoot() {
    const QString cache = qEnvironmentVariable("MELO_CACHE_DIR");
    if (!cache.isEmpty()) return cache + QStringLiteral("/shifted");
    const QString cfg = qEnvironmentVariable("MELO_CONFIG_DIR");
    if (!cfg.isEmpty()) return cfg + QStringLiteral("/cache/shifted");
    return QStandardPaths::writableLocation(QStandardPaths::CacheLocation) + QStringLiteral("/shifted");
}

static int byte(double v) { return std::clamp(int(std::lround(v * 255.0)), 0, 255); }

QRgb shiftPixel(QRgb argb, const ThemeFormat::Shift& s) {
    ThemeFormat::Rgb c{qRed(argb) / 255.0, qGreen(argb) / 255.0, qBlue(argb) / 255.0, 1, true};
    const ThemeFormat::Rgb o = ThemeFormat::shiftColour(c, s);
    return qRgba(byte(o.r), byte(o.g), byte(o.b), qAlpha(argb));
}

QRgb recolourPixel(QRgb argb, const Recipe& r) {
    if (r.move.none()) return shiftPixel(argb, r.shift);
    ThemeFormat::Rgb c{qRed(argb) / 255.0, qGreen(argb) / 255.0, qBlue(argb) / 255.0, 1, true};
    const ThemeFormat::Rgb o = ThemeFormat::shiftColour(ThemeFormat::moveColour(c, r.move), r.shift);
    return qRgba(byte(o.r), byte(o.g), byte(o.b), qAlpha(argb));
}

QImage shifted(const QImage& source, const Recipe& s) {
    QImage img = source.convertToFormat(QImage::Format_ARGB32);
    if (s.none() || img.isNull()) return img;
    const int h = img.height(), w = img.width();
    // detached once here: scanLine() from several threads would each detach
    uchar* const base = img.bits();
    const qsizetype bpl = img.bytesPerLine();
    // one colour is worked out once per band; a 1024px picture is 4 bands
    const int bands = std::clamp(int(qint64(w) * h / (256 * 1024)), 1, std::max(1, int(std::thread::hardware_concurrency()) / 2));
    const auto run = [&](int y0, int y1) {
        QHash<QRgb, QRgb> seen;
        for (int y = y0; y < y1; ++y) {
            QRgb* line = reinterpret_cast<QRgb*>(base + y * bpl);
            for (int x = 0; x < w; ++x) {
                const QRgb p = line[x];
                if (!qAlpha(p)) continue;
                const QRgb key = p | 0xff000000u;
                auto it = seen.constFind(key);
                const QRgb out = it != seen.constEnd() ? *it : *seen.insert(key, recolourPixel(key, s));
                line[x] = (out & 0x00ffffffu) | (p & 0xff000000u);
            }
        }
    };
    if (bands == 1) { run(0, h); return img; }
    std::vector<std::thread> ts;
    for (int b = 0; b < bands; ++b) ts.emplace_back(run, h * b / bands, h * (b + 1) / bands);
    for (auto& t : ts) t.join();
    return img;
}

static QString shiftKey(const ThemeFormat::Shift& s) {
    const double h = s.hueSet ? s.h : std::fmod(std::fmod(s.h, 360) + 360, 360);
    return QString::asprintf("%.4f/%.4f/%.3f/%d", s.l, s.c, h, int(s.hueSet));
}
static QString recipeKey(const Recipe& r) {
    const QString m = r.move.key();
    return m.isEmpty() ? shiftKey(r.shift) : shiftKey(r.shift) + QLatin1Char('|') + m;
}
QString showKey(const QString& src, const ThemeFormat::PictureMove& m) {
    const QString k = m.key();
    return k.isEmpty() ? src : src + QLatin1Char('\n') + k;
}
static QString stamp(const QString& path) {
    const QFileInfo fi(path);
    if (!fi.exists()) return QStringLiteral("-");
    return QString::number(fi.size()) + QLatin1Char(':') + QString::number(fi.lastModified().toMSecsSinceEpoch());
}

QString folder(const QString& root, const QString& path, const Recipe& s) {
    QCryptographicHash h(QCryptographicHash::Sha1);
    h.addData(QStringLiteral("v1|%1|%2|%3|%4").arg(recipeKey(s), QFileInfo(path).absoluteFilePath(),
                                                     stamp(path), stamp(ThemeAssets::variant2x(path))).toUtf8());
    return root + QLatin1Char('/') + QString::fromLatin1(h.result().toHex().left(24));
}

static QString copyName(const QString& path) { return QFileInfo(path).completeBaseName() + QStringLiteral(".png"); }

QString bakedUrl(const QString& root, const QString& src, const Recipe& s) {
    const QString path = ThemeAssets::localPath(src);
    if (path.isEmpty() || s.none()) return src;
    const QString dir = folder(root, path, s);
    if (!QFileInfo::exists(dir)) return {};
    const QString one = dir + QLatin1Char('/') + copyName(path);
    if (QFileInfo::exists(one) || QFileInfo::exists(ThemeAssets::variant2x(one))) return QUrl::fromLocalFile(one).toString();
    return src;
}

// an SVG keeps its curves and an animation its frames: both are drawn as they are
static bool stays(const QString& path) {
    const QString suf = QFileInfo(path).suffix().toLower();
    if (suf == QLatin1String("svg") || suf == QLatin1String("svgz")) return true;
    QImageReader r(path);
    ThemeAssets::pin(r, path);
    return r.supportsAnimation() && r.imageCount() != 1;
}

bool bake(const QString& root, const QString& src, const Recipe& s) {
    const QString path = ThemeAssets::localPath(src);
    if (path.isEmpty()) return false;
    const QString dir = folder(root, path, s);
    if (QFileInfo::exists(dir)) return true;
    const QString part = dir + QStringLiteral(".part-") + QUuid::createUuid().toString(QUuid::Id128).left(8);
    if (!QDir().mkpath(part)) return false;
    const QString one = copyName(path);
    const QList<QPair<QString, QString>> files{{path, one}, {ThemeAssets::variant2x(path), ThemeAssets::variant2x(one)}};
    for (const auto& [from, to] : files) {
        if (!QFileInfo::exists(from) || stays(from)) continue;
        QImageReader r(from);
        if (!ThemeAssets::pin(r, from)) continue;
        r.setAutoTransform(true);
        const QImage img = r.read();
        if (img.isNull()) continue;
        // compression 1 of 9: a bake waits on the write, not on the size
        if (!shifted(img, s).save(part + QLatin1Char('/') + to, "PNG", 90)) { QDir(part).removeRecursively(); return false; }
    }
    if (!QDir().rename(part, dir)) QDir(part).removeRecursively();
    return QFileInfo::exists(dir);
}

void prune(const QString& root, qint64 budget) {
    struct Entry { QString dir; qint64 bytes; qint64 used; };
    std::vector<Entry> all;
    qint64 total = 0;
    const QFileInfoList dirs = QDir(root).entryInfoList(QDir::Dirs | QDir::NoDotAndDotDot);
    for (const QFileInfo& d : dirs) {
        Entry e{d.absoluteFilePath(), 0, d.lastModified().toMSecsSinceEpoch()};
        for (const QFileInfo& f : QDir(e.dir).entryInfoList(QDir::Files | QDir::Hidden)) {
            e.bytes += f.size();
            if (f.fileName() == QLatin1String(".used")) e.used = std::max(e.used, f.lastModified().toMSecsSinceEpoch());
        }
        total += e.bytes;
        all.push_back(e);
    }
    if (total <= budget) return;
    std::sort(all.begin(), all.end(), [](const Entry& a, const Entry& b) { return a.used < b.used; });
    for (const Entry& e : all) {
        if (total <= budget) break;
        if (QDir(e.dir).removeRecursively()) total -= e.bytes;
    }
}

static void touch(const QString& root, const QString& src, const Recipe& s) {
    const QString path = ThemeAssets::localPath(src);
    if (path.isEmpty()) return;
    QFile f(folder(root, path, s) + QStringLiteral("/.used"));
    if (f.open(QIODevice::WriteOnly | QIODevice::Truncate)) f.close();
}

}   // namespace PictureBake

PictureBaker::PictureBaker(QString root, QObject* parent) : QObject(parent), root_(std::move(root)) {
    pool_.setMaxThreadCount(1);
}
PictureBaker::~PictureBaker() { pool_.waitForDone(); }

void PictureBaker::waitForIdle() {
    while (running_) {
        pool_.waitForDone();
        QCoreApplication::sendPostedEvents(this);
    }
}

bool PictureBaker::want(const QStringList& srcs, const ThemeFormat::Shift& s) {
    QList<PictureBake::Pic> pics;
    for (const QString& src : srcs) pics.append(PictureBake::Pic{src, {}});
    return want(pics, s);
}
bool PictureBaker::want(const QList<PictureBake::Pic>& pics, const ThemeFormat::Shift& s) {
    ++wantGen_;
    QHash<QString, QString> map;
    bool missing = false;
    for (const PictureBake::Pic& p : pics) {
        const PictureBake::Recipe r(p.move, s);
        if (r.none()) continue;
        const QString u = PictureBake::bakedUrl(root_, p.src, r);
        if (u.isEmpty()) { missing = true; break; }
        if (u != p.src) map.insert(PictureBake::showKey(p.src, p.move), u);
    }
    if (missing) {
        const Job job{pics, s, wantGen_};
        if (running_) { next_ = job; pending_ = true; }
        else start(job);
        return false;
    }
    pending_ = false;
    shownGen_ = wantGen_;
    if (map == shown_) return false;
    for (const PictureBake::Pic& p : pics)
        if (!PictureBake::Recipe(p.move, s).none()) PictureBake::touch(root_, p.src, PictureBake::Recipe(p.move, s));
    shown_ = map;
    return true;
}

void PictureBaker::start(const Job& job) {
    running_ = true;
    const QString root = root_;
    pool_.start([this, job, root] {
        QElapsedTimer clock; clock.start();
        QHash<QString, QString> map;
        int baked = 0;
        for (const PictureBake::Pic& p : job.pics) {
            const PictureBake::Recipe r(p.move, job.shift);
            if (r.none()) continue;
            QString u = PictureBake::bakedUrl(root, p.src, r);
            if (u.isEmpty()) {
                PictureBake::bake(root, p.src, r);
                ++baked;
                u = PictureBake::bakedUrl(root, p.src, r);
            }
            PictureBake::touch(root, p.src, r);
            if (!u.isEmpty() && u != p.src) map.insert(PictureBake::showKey(p.src, p.move), u);
        }
        PictureBake::prune(root, PictureBake::kBudget);
        if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
            std::fprintf(stderr, "[theme] baked %d of %d pictures in %lld ms\n", baked, int(job.pics.size()), qint64(clock.elapsed()));
        QMetaObject::invokeMethod(this, [this, job, map] { finished(job, map); }, Qt::QueuedConnection);
    });
}

void PictureBaker::finished(const Job& job, const QHash<QString, QString>& map) {
    running_ = false;
    if (job.gen > shownGen_) {
        shownGen_ = job.gen;
        if (map != shown_) { shown_ = map; emit shownChanged(); }
    }
    if (pending_) { pending_ = false; start(next_); }
}
