#include "AnimatedImages.h"
#include "AnimationClock.h"
#include "Apng.h"
#include "ThemeAssets.h"
#include <QFile>
#include <QFileInfo>
#include <QTimer>
#include <QImageReader>
#include <QMutexLocker>
#include <QThreadPool>
#include <QCoreApplication>
#include <cmath>

// GIF and WebP through Qt's readers; APNG through Apng. Over the caps, or one
// frame only, there is nothing to play.
AnimatedDecode::Frames AnimatedDecode::decodeFile(const QString& path, const Apng::Caps& caps) {
    Frames out;
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly) || f.size() > (64ll << 20)) return out;
    const QByteArray bytes = f.readAll();
    // decoded only as the format the name gives: APNG is a .png
    if (Apng::isApng(bytes) && ThemeAssets::pictureFormat(path) == "png") {
        const Apng::Animation a = Apng::decode(bytes, caps);
        out.frames = a.frames; out.delays = a.delays; out.loops = a.loops;
        return out;
    }
    QImageReader r(path);
    if (!ThemeAssets::pin(r, path) || !r.supportsAnimation()) return out;
    const QSize s = r.size();
    if (s.width() > caps.maxSide || s.height() > caps.maxSide) return out;
    qint64 bytesUsed = 0;
    while (out.frames.size() < caps.maxFrames) {
        QImage img = r.read();
        if (img.isNull()) break;
        img = img.convertToFormat(QImage::Format_ARGB32_Premultiplied);
        bytesUsed += img.sizeInBytes();
        if (bytesUsed > caps.maxBytes) return {};
        out.frames.append(img);
        out.delays.append(r.nextImageDelay());
        if (!r.canRead()) break;
    }
    // Qt: -1 loops forever, n plays n more times; kept as APNG's 0 forever, n plays
    const int lc = r.loopCount();
    out.loops = lc < 0 ? 0 : lc + 1;
    if (out.frames.size() < 2) return {};
    return out;
}

namespace {
quint64 sizeKey(const QSize& s) { return (quint64(quint32(s.width())) << 32) | quint32(s.height()); }
}

AnimatedPicture::AnimatedPicture(const QUrl& url, int id, QObject* parent)
    : QObject(parent), url_(url), id_(id), source_(url.toString()) {
    timer_.setSingleShot(true);
    connect(&timer_, &QTimer::timeout, this, &AnimatedPicture::step);
    release_.setSingleShot(true);
    release_.setInterval(1000);
    connect(&release_, &QTimer::timeout, this, &AnimatedPicture::release);
}

QString AnimatedPicture::fileSource() const {
    return stamp_ == 0 ? url_.toString() : url_.toString() + QLatin1Char('#') + QString::number(stamp_);
}

// one decode at a time, none for a file known to be still; frames that arrive
// with nobody left to show them are not kept
void AnimatedPicture::decode() {
    if (still_ || decoding_ == stamp_ || !AnimatedImages::moves(url_.toLocalFile())) return;
    QPointer<AnimatedPicture> guard(this);
    const QString path = url_.toLocalFile();
    const int stamp = decoding_ = stamp_;
    QThreadPool::globalInstance()->start([guard, path, stamp] {
        AnimatedDecode::Frames d = AnimatedDecode::decodeFile(path);
        QMetaObject::invokeMethod(qApp, [guard, stamp, d = std::move(d)]() mutable {
            if (!guard) return;
            if (guard->decoding_ == stamp) guard->decoding_ = -1;
            if (guard->stamp_ != stamp) return;
            if (d.frames.isEmpty()) { guard->still_ = true; return; }
            if (guard->users_.isEmpty()) return;
            guard->setFrames(std::move(d.frames), std::move(d.delays), d.loops);
        }, Qt::QueuedConnection);
    });
}

void AnimatedPicture::reload() {
    ++stamp_;
    timer_.stop();
    {
        QMutexLocker l(&lock_);
        frames_.clear();
        scaled_.clear();
    }
    delays_.clear();
    at_ = 0; played_ = 0; done_ = false;
    still_ = false;
    source_ = fileSource();
    emit sourceChanged();
    emit playingChanged();
    if (!users_.isEmpty()) decode();
}

void AnimatedPicture::use(QObject* user, bool active) {
    if (!user) return;
    if (!users_.contains(user)) {
        users_.insert(user);
        connect(user, &QObject::destroyed, this, [this, user] {
            active_.remove(user); users_.remove(user);
            if (auto* images = qobject_cast<AnimatedImages*>(parent())) images->unclaim(user, this);
            sync(); left();
        });
        if (auto* images = qobject_cast<AnimatedImages*>(parent())) images->claim(user, this);
        release_.stop();
        if (delays_.isEmpty()) decode();
    }
    if (active) active_.insert(user); else active_.remove(user);
    sync();
}

void AnimatedPicture::drop(QObject* user) {
    if (!user || !users_.contains(user)) return;
    disconnect(user, &QObject::destroyed, this, nullptr);
    active_.remove(user);
    users_.remove(user);
    if (auto* images = qobject_cast<AnimatedImages*>(parent())) images->unclaim(user, this);
    sync();
    left();
}

void AnimatedPicture::left() {
    if (users_.isEmpty() && !delays_.isEmpty()) release_.start();
}

// Nobody shows it: the frames go, and it is the file again, whose first frame
// is the next user's at once while the frames decode again.
void AnimatedPicture::release() {
    if (!users_.isEmpty()) return;
    const bool wasPlaying = timer_.isActive();
    timer_.stop();
    {
        QMutexLocker l(&lock_);
        frames_.clear();
        scaled_.clear();
    }
    delays_.clear();
    at_ = 0; played_ = 0; done_ = false; carry_ = 0;
    if (wasPlaying) emit playingChanged();
    const QString file = fileSource();
    if (source_ != file) { source_ = file; emit sourceChanged(); }
}

// plays while someone shows it, from where it stopped; never past its loops
void AnimatedPicture::sync() {
    const bool want = !active_.isEmpty() && !done_ && delays_.size() > 1;
    if (want && !timer_.isActive()) { carry_ = 0; arm(); emit playingChanged(); }
    else if (!want && timer_.isActive()) { timer_.stop(); emit playingChanged(); }
}

// The next frame no sooner than the animation rate allows; frames that fall
// inside one tick are skipped, so the picture keeps its own speed.
void AnimatedPicture::arm() {
    const int floorMs = int(std::ceil(1000.0 / AnimationClock::capFps()));
    iv_ = std::max(floorMs, AnimatedImages::playDelay(delays_.value(at_)) - carry_);
    timer_.start(iv_);
}

bool AnimatedPicture::advance() {
    if (at_ + 1 >= delays_.size()) {
        ++played_;
        if (loops_ > 0 && played_ >= loops_) { done_ = true; emit playingChanged(); return false; }
        at_ = 0;
    } else ++at_;
    return true;
}

void AnimatedPicture::step() {
    const int n = delays_.size();
    if (n < 2) return;
    carry_ += iv_;
    const int was = at_;
    while (carry_ >= AnimatedImages::playDelay(delays_.value(at_))) {
        carry_ -= AnimatedImages::playDelay(delays_.value(at_));
        if (!advance()) return;
    }
    if (at_ != was) {
        source_ = QStringLiteral("image://anim/%1/%2").arg(id_).arg(at_);
        emit sourceChanged();
    }
    arm();
}

void AnimatedPicture::setFrames(QList<QImage> frames, QList<int> delays, int loops) {
    {
        QMutexLocker l(&lock_);
        frames_ = std::move(frames);
        scaled_.clear();
    }
    delays_ = std::move(delays);
    loops_ = loops;
    at_ = 0; played_ = 0; done_ = false;
    if (!moves_ && delays_.size() > 1) { moves_ = true; emit movesChanged(); }
    // frame 0 is what the file showed: switch without a visible change
    if (delays_.size() > 1) { source_ = QStringLiteral("image://anim/%1/0").arg(id_); emit sourceChanged(); }
    sync();
}

QImage AnimatedPicture::frame(int i, const QSize& want) {
    QMutexLocker l(&lock_);
    if (i < 0 || i >= frames_.size()) return {};
    const QImage& f = frames_[i];
    if (!want.isValid() || (want.width() <= 0 && want.height() <= 0)
        || ((want.width() <= 0 || want.width() >= f.width()) && (want.height() <= 0 || want.height() >= f.height())))
        return f;
    // decoded smaller once per size, as the fill's 1024px tile asks
    QSize to = f.size().scaled(want.width() > 0 ? want.width() : f.width(),
                               want.height() > 0 ? want.height() : f.height(), Qt::KeepAspectRatio);
    // a few sizes at once; a new one past them starts the set again
    if (!scaled_.contains(sizeKey(to)) && scaled_.size() >= 4) scaled_.clear();
    QList<QImage>& list = scaled_[sizeKey(to)];
    if (list.size() != frames_.size()) list = QList<QImage>(frames_.size());
    if (list[i].isNull()) list[i] = f.scaled(to, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
    return list[i];
}

AnimatedImages::AnimatedImages(QObject* parent) : QObject(parent) {
    connect(&watcher_, &QFileSystemWatcher::fileChanged, this, &AnimatedImages::changed);
}

bool AnimatedImages::moves(const QString& path) {
    const QString low = path.toLower();
    return low.endsWith(".gif") || low.endsWith(".webp") || low.endsWith(".png") || low.endsWith(".apng");
}

AnimatedPicture* AnimatedImages::track(const QString& url) {
    const QUrl u(url);
    if (!u.isLocalFile() || url.contains(QLatin1Char('#'))) return nullptr;
    const QString path = u.toLocalFile();
    if (AnimatedPicture* p = byUrl_.value(url)) return p;
    QMutexLocker l(&lock_);
    auto* p = new AnimatedPicture(u, next_++, this);
    byUrl_.insert(url, p);
    byId_.insert(p->id(), p);
    l.unlock();
    byPath_.insert(path, p);
    if (QFileInfo::exists(path)) watcher_.addPath(path);
    p->decode();
    return p;
}

// A save replaces the file or rewrites it in steps: shown again once it has
// settled, and watched again, since a replaced file drops out of the watcher.
// A file still missing is looked for again, 20 times over 4 s.
void AnimatedImages::changed(const QString& path) {
    if (QTimer* t = settling_.value(path)) { t->setProperty("tries", 0); t->start(); return; }
    auto* t = new QTimer(this);
    t->setInterval(200);
    settling_.insert(path, t);
    connect(t, &QTimer::timeout, this, [this, t, path] {
        const bool there = QFileInfo::exists(path);
        const int tries = t->property("tries").toInt() + 1;
        t->setProperty("tries", tries);
        if (!there && tries < 20) return;
        settling_.remove(path);
        t->deleteLater();
        if (!there) return;
        if (!watcher_.files().contains(path)) watcher_.addPath(path);
        if (AnimatedPicture* p = byPath_.value(path)) p->reload();
    });
    t->start();
}

void AnimatedImages::claim(QObject* user, AnimatedPicture* p) {
    AnimatedPicture* was = userOf_.value(user);
    userOf_.insert(user, p);
    if (was && was != p) was->drop(user);
}

void AnimatedImages::unclaim(QObject* user, AnimatedPicture* p) {
    if (userOf_.value(user) == p) userOf_.remove(user);
}

AnimatedPicture* AnimatedImages::byId(int id) const {
    QMutexLocker l(&lock_);
    return byId_.value(id);
}

QImage AnimatedImageProvider::requestImage(const QString& id, QSize* size, const QSize& requested) {
    const QStringList parts = id.split('/');
    QImage img;
    if (parts.size() == 2)
        if (AnimatedPicture* p = images_->byId(parts[0].toInt())) img = p->frame(parts[1].toInt(), requested);
    if (size) *size = img.size();
    return img;
}
