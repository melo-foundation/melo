#pragma once
#include <QHash>
#include <QImage>
#include <QList>
#include <QFileSystemWatcher>
#include <QMutex>
#include <QObject>
#include <QPointer>
#include <QQuickImageProvider>
#include <QSet>
#include <QTimer>
#include <QUrl>

#include "Apng.h"

// The frames of an animated GIF, WebP or APNG, whole canvases; none for a still
// picture, a file over 64 MB or one over the caps.
namespace AnimatedDecode {
struct Frames { QList<QImage> frames; QList<int> delays; int loops = 0; };   // loops: 0 forever
Frames decodeFile(const QString& path, const Apng::Caps& caps = {});
}

// Animated GIF, WebP and APNG pictures for the image fills and the image
// background. One decode per picture, shared by every surface showing it; its
// frames are served as image://anim/<id>/<frame>, so items showing the same
// frame share one texture per window. A picture plays while some user of it is
// active and stops at its loop count. Until the frames are decoded (and for a
// still picture, always) a user shows the file itself, which is the first frame.
// The frames are let go a second after the last user drops it, and decoded
// again for the next one.
// A file that changes on disk is shown again: its url takes a new #<n>, which
// the pixmap cache keys on and the file loader ignores.
class AnimatedPicture : public QObject {
    Q_OBJECT
    // the file until decoded or when it does not move; the current frame after
    Q_PROPERTY(QString source READ source NOTIFY sourceChanged)
    Q_PROPERTY(bool playing READ playing NOTIFY playingChanged)
    // it has decoded to frames before: its file is the first frame, shown at once
    Q_PROPERTY(bool moves READ moves NOTIFY movesChanged)
public:
    AnimatedPicture(const QUrl& url, int id, QObject* parent);
    QString source() const { return source_; }
    bool playing() const { return timer_.isActive(); }
    bool moves() const { return moves_; }
    // a user that is (or is not) showing it now: hidden, minimised and held are not
    Q_INVOKABLE void use(QObject* user, bool active);
    Q_INVOKABLE void drop(QObject* user);
    // whether its frames are decoded and held
    bool holdsFrames() const { QMutexLocker l(&lock_); return !frames_.isEmpty(); }

    int id() const { return id_; }
    // the file changed: show it again, and decode it again if it moves
    void reload();
    // frames off the GUI thread, for a picture that moves
    void decode();
    QImage frame(int i, const QSize& want);   // any thread
    void setFrames(QList<QImage> frames, QList<int> delays, int loops);   // GUI thread
signals:
    void sourceChanged();
    void playingChanged();
    void movesChanged();
private:
    void step();
    void left();
    void release();
    void sync();
    void arm();
    bool advance();
    QString fileSource() const;
    QUrl url_;
    int id_;
    int stamp_ = 0;
    QString source_;
    QSet<QObject*> users_, active_;
    QTimer timer_;
    QList<int> delays_;
    int loops_ = 0, played_ = 0, at_ = 0;
    int carry_ = 0, iv_ = 0;   // ms into the shown frame; the timer's last interval
    bool done_ = false;
    bool moves_ = false, still_ = false;   // decoded to frames once; decoded to none
    int decoding_ = -1;                    // the stamp a decode is under way for
    QTimer release_;
    mutable QMutex lock_;
    QList<QImage> frames_;
    QHash<quint64, QList<QImage>> scaled_;   // frames at a requested size
};

class AnimatedImages : public QObject {
    Q_OBJECT
public:
    explicit AnimatedImages(QObject* parent = nullptr);
    static constexpr const char* kProviderId = "anim";
    // the shared player for a local picture, watched for changes; null for anything else.
    // Only a GIF, WebP or PNG is decoded for frames.
    Q_INVOKABLE AnimatedPicture* track(const QString& url);
    AnimatedPicture* byId(int id) const;
    static bool moves(const QString& path);
    // a GIF delay of 0 or 10 ms plays at 100 ms, as browsers do
    static int playDelay(int ms) { return ms <= 10 ? 100 : ms; }
    // a user shows one picture at a time: taking up another drops the last
    void claim(QObject* user, AnimatedPicture* p);
    // ...and showing none drops it too
    Q_INVOKABLE void drop(QObject* user) { if (AnimatedPicture* p = userOf_.value(user)) p->drop(user); }
    void unclaim(QObject* user, AnimatedPicture* p);
private:
    void changed(const QString& path);
    QHash<QObject*, AnimatedPicture*> userOf_;
    QHash<QString, AnimatedPicture*> byUrl_;
    QHash<QString, AnimatedPicture*> byPath_;
    QFileSystemWatcher watcher_;
    QHash<QString, QTimer*> settling_;
    QHash<int, QPointer<AnimatedPicture>> byId_;
    mutable QMutex lock_;
    int next_ = 1;
};

class AnimatedImageProvider : public QQuickImageProvider {
public:
    explicit AnimatedImageProvider(AnimatedImages* images)
        : QQuickImageProvider(QQuickImageProvider::Image), images_(images) {}
    QImage requestImage(const QString& id, QSize* size, const QSize& requested) override;
private:
    AnimatedImages* images_;
};
