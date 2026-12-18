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

namespace AnimatedDecode {
struct Frames { QList<QImage> frames; QList<int> delays; int loops = 0; };
Frames decodeFile(const QString& path, const Apng::Caps& caps = {});
}

class AnimatedPicture : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString source READ source NOTIFY sourceChanged)
    Q_PROPERTY(bool playing READ playing NOTIFY playingChanged)
    Q_PROPERTY(bool moves READ moves NOTIFY movesChanged)
public:
    AnimatedPicture(const QUrl& url, int id, QObject* parent);
    QString source() const { return source_; }
    bool playing() const { return timer_.isActive(); }
    bool moves() const { return moves_; }
    Q_INVOKABLE void use(QObject* user, bool active);
    Q_INVOKABLE void drop(QObject* user);
    bool holdsFrames() const { QMutexLocker l(&lock_); return !frames_.isEmpty(); }

    int id() const { return id_; }
    void reload();
    void decode();
    QImage frame(int i, const QSize& want);
    void setFrames(QList<QImage> frames, QList<int> delays, int loops);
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
    int carry_ = 0, iv_ = 0;
    bool done_ = false;
    bool moves_ = false, still_ = false;
    int decoding_ = -1;
    QTimer release_;
    mutable QMutex lock_;
    QList<QImage> frames_;
    QHash<quint64, QList<QImage>> scaled_;
};

class AnimatedImages : public QObject {
    Q_OBJECT
public:
    explicit AnimatedImages(QObject* parent = nullptr);
    static constexpr const char* kProviderId = "anim";
    Q_INVOKABLE AnimatedPicture* track(const QString& url);
    AnimatedPicture* byId(int id) const;
    static bool moves(const QString& path);
    static int playDelay(int ms) { return ms <= 10 ? 100 : ms; }
    void claim(QObject* user, AnimatedPicture* p);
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
