#pragma once
#include "MeloUiArchives.h"
#include "MeloUiQueueView.h"
#include "PluginJsGuard.h"

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QObject>
#include <cstdio>
#include <QPointer>
#include <QRect>
#include <QString>
#include <QVariant>
#include <QVariantList>
#include <QVariantMap>
#include <QColor>
#include <QFont>

class PlayerState;
class PlaybackCoordinator;
class SidecarService;
class QueueModel;
class SpectrumSource;
class SuggestionsModel;

class MeloUiPlayer : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool playing READ playing NOTIFY changed)
    Q_PROPERTY(bool loading READ loading NOTIFY changed)
    Q_PROPERTY(double position READ position NOTIFY changed)
    Q_PROPERTY(double duration READ duration NOTIFY changed)
    Q_PROPERTY(QString title READ title NOTIFY changed)
    Q_PROPERTY(QString channel READ channel NOTIFY changed)
    Q_PROPERTY(bool hasTrack READ hasTrack NOTIFY changed)
    Q_PROPERTY(double volume READ volume NOTIFY changed)
    Q_PROPERTY(double balance READ balance NOTIFY changed)
    Q_PROPERTY(bool shuffle READ shuffle NOTIFY changed)
    Q_PROPERTY(int repeat READ repeat NOTIFY changed)
    Q_PROPERTY(QString trackId READ trackId NOTIFY changed)
    Q_PROPERTY(QString source READ source NOTIFY changed)
public:
    MeloUiPlayer(PlayerState* state, PlaybackCoordinator* coord, QObject* parent = nullptr);

    bool playing() const;
    bool loading() const;
    double position() const;
    double duration() const;
    QString title() const;
    QString channel() const;
    bool hasTrack() const;
    double volume() const;
    double balance() const;
    bool shuffle() const;
    int repeat() const;
    QString trackId() const;
    QString source() const;

    Q_INVOKABLE void play();
    Q_INVOKABLE void pause();
    Q_INVOKABLE void stop();
    Q_INVOKABLE void next();
    Q_INVOKABLE void prev();
    Q_INVOKABLE void seek(double seconds);
    Q_INVOKABLE void setVolume(double v);
    Q_INVOKABLE void setBalance(double v);
    Q_INVOKABLE void setShuffle(bool on);
    Q_INVOKABLE void setRepeat(int mode);

signals:
    void changed();

private:
    PlayerState* state_;
    PlaybackCoordinator* coord_;
};

class MeloUiSettings : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap values READ values NOTIFY changed)
public:
    MeloUiSettings(QString pluginId, SidecarService* sidecar, QObject* parent = nullptr);

    QVariantMap values() const { return values_; }
    Q_INVOKABLE QVariant get(const QString& key) const;
    Q_INVOKABLE void set(const QString& key, const QVariant& value);

    void refresh();
    void onWriteReply(quint64 seq, const QString& key, const QJsonObject& reply);
    void onWriteFailed(quint64 seq, const QString& key);

signals:
    void changed();

private:
    void applyRemote(const QVariantMap& v, quint64 seq);
    void recompute();

    struct Pending { quint64 seq; QVariant value; };

    QString id_;
    SidecarService* sidecar_;
    QVariantMap values_;
    QVariantMap remote_;
    QHash<QString, Pending> pending_;
    quint64 nextSeq_ = 1;
    quint64 lastRemoteSeq_ = 0;
    bool refreshWanted_ = false;
};

class MeloUiQueue : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* model READ model CONSTANT)
    Q_PROPERTY(int currentIndex READ currentIndex NOTIFY changed)
    Q_PROPERTY(int count READ count NOTIFY changed)
public:
    MeloUiQueue(QueueModel* queue, PlaybackCoordinator* coord, QObject* parent = nullptr);
    void setOnServer(std::function<bool(const QString& url)> f);

    QObject* model() const;
    int currentIndex() const;
    int count() const;

    Q_INVOKABLE void jumpTo(int i);
    Q_INVOKABLE void removeAt(int i);
    Q_INVOKABLE void move(int from, int to);
    Q_INVOKABLE void clear();

signals:
    void changed();

private:
    QueueModel* queue_;
    PlaybackCoordinator* coord_;
    QPointer<MeloUiQueueView> view_;
};

class MeloUiSuggestions : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* model READ model CONSTANT)
    Q_PROPERTY(int count READ count NOTIFY changed)
public:
    MeloUiSuggestions(SuggestionsModel* suggestions, PlaybackCoordinator* coord,
                      QObject* parent = nullptr);

    QObject* model() const;
    int count() const;
    Q_INVOKABLE void play(int i);

signals:
    void changed();

private:
    SuggestionsModel* suggestions_;
    PlaybackCoordinator* coord_;
    QPointer<MeloUiSuggestionsView> view_;
};

class MeloUiSpectrum : public QObject {
    Q_OBJECT
public:
    MeloUiSpectrum(SpectrumSource* src, QObject* parent = nullptr);

    Q_INVOKABLE QVariantList bins() const;
    Q_INVOKABLE QVariantList wave() const;
    Q_INVOKABLE int binCount() const;
    Q_INVOKABLE int waveCount() const;

signals:
    void updated();

private:
    SpectrumSource* src_;
};

class MeloUiEq : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantList bands READ bands NOTIFY changed)
    Q_PROPERTY(double preamp READ preamp NOTIFY changed)
public:
    MeloUiEq(PlaybackCoordinator* coord, QObject* parent = nullptr);

    QVariantList bands() const;
    double preamp() const;
    Q_INVOKABLE void setBand(int index, double db);
    Q_INVOKABLE void setPreamp(double db);

signals:
    void changed();

private:
    PlaybackCoordinator* coord_;
};

class PluginWindowBackend {
public:
    virtual ~PluginWindowBackend() = default;
    virtual QRect pluginWindowRect(const QString& id) const = 0;
    virtual bool pluginWindowShown(const QString& id) const = 0;
    virtual bool pluginWindowShaded(const QString& id) const = 0;
    virtual void setPluginWindowShown(const QString& id, bool on) = 0;
    virtual void togglePluginWindowShade(const QString& id) = 0;
    virtual void startPluginWindowDrag(const QString& id) = 0;
    virtual void startPluginWindowResize(const QString& id) = 0;
    virtual void setPluginWindowShape(const QString& id, const QVariantList& polygons) = 0;
};

class MeloUiWindow : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString id READ id CONSTANT)
    Q_PROPERTY(int x READ x NOTIFY changed)
    Q_PROPERTY(int y READ y NOTIFY changed)
    Q_PROPERTY(int width READ width NOTIFY changed)
    Q_PROPERTY(int height READ height NOTIFY changed)
    Q_PROPERTY(bool visible READ visible NOTIFY changed)
    Q_PROPERTY(bool shaded READ shaded NOTIFY changed)
public:
    MeloUiWindow(QString id, PluginWindowBackend* backend, QObject* parent = nullptr);

    QString id() const { return id_; }
    int x() const;
    int y() const;
    int width() const;
    int height() const;
    bool visible() const;
    bool shaded() const;

    Q_INVOKABLE void show();
    Q_INVOKABLE void hide();
    Q_INVOKABLE void toggleShade();
    Q_INVOKABLE void startDrag();

    Q_INVOKABLE void startResize();

    Q_INVOKABLE void setShape(const QVariantList& polygons);

    void notifyChanged() { emit changed(); }

signals:
    void changed();

private:
    QString id_;
    PluginWindowBackend* backend_;
};

class MeloUiApp : public QObject {
    Q_OBJECT
public:
    explicit MeloUiApp(QObject* parent = nullptr) : QObject(parent) {}

    Q_INVOKABLE void exitMiniMode()       { emit exitMiniModeRequested(); }
    Q_INVOKABLE void openPluginSettings() { emit pluginSettingsRequested(); }
    Q_INVOKABLE void setScale(double scale) { emit scaleRequested(scale); }
    Q_INVOKABLE void setShellHidden(bool hidden) { emit shellHiddenRequested(hidden); }
    Q_INVOKABLE void setWindowsAlwaysUp(bool on) { emit alwaysUpRequested(on); }

signals:
    void exitMiniModeRequested();
    void pluginSettingsRequested();
    void scaleRequested(double scale);
    void shellHiddenRequested(bool hidden);
    void alwaysUpRequested(bool on);
};

class MeloUiTheme : public QObject {
    Q_OBJECT
    Q_PROPERTY(QColor window READ window NOTIFY changed)
    Q_PROPERTY(QColor page READ page NOTIFY changed)
    Q_PROPERTY(QColor chrome READ chrome NOTIFY changed)
    Q_PROPERTY(QColor button READ button NOTIFY changed)
    Q_PROPERTY(QColor buttonHover READ buttonHover NOTIFY changed)
    Q_PROPERTY(QColor buttonPress READ buttonPress NOTIFY changed)
    Q_PROPERTY(QColor border READ border NOTIFY changed)
    Q_PROPERTY(QColor borderStrong READ borderStrong NOTIFY changed)
    Q_PROPERTY(QColor text READ text NOTIFY changed)
    Q_PROPERTY(QColor textSoft READ textSoft NOTIFY changed)
    Q_PROPERTY(QColor textDim READ textDim NOTIFY changed)
    Q_PROPERTY(QColor textFaint READ textFaint NOTIFY changed)
    Q_PROPERTY(QColor accent READ accent NOTIFY changed)
    Q_PROPERTY(QColor onAccent READ onAccent NOTIFY changed)
    Q_PROPERTY(QColor accentHover READ accentHover NOTIFY changed)
    Q_PROPERTY(QColor field READ field NOTIFY changed)
    Q_PROPERTY(int radiusSm READ radiusSm NOTIFY changed)
    Q_PROPERTY(int radiusMd READ radiusMd NOTIFY changed)
    Q_PROPERTY(int radiusLg READ radiusLg NOTIFY changed)
    Q_PROPERTY(QString fontFamily READ fontFamily NOTIFY changed)
    Q_PROPERTY(double fontScale READ fontScale NOTIFY changed)
    Q_PROPERTY(QString labelCase READ labelCase NOTIFY changed)
    Q_PROPERTY(QString contentCase READ contentCase NOTIFY changed)
    Q_PROPERTY(QFont labelFont READ labelFont NOTIFY changed)
    Q_PROPERTY(QFont contentFont READ contentFont NOTIFY changed)
public:
    static MeloUiTheme* instance();
    QColor window() const { return colour("window"); }
    QColor page() const { return colour("page"); }
    QColor chrome() const { return colour("chrome"); }
    QColor button() const { return colour("button"); }
    QColor buttonHover() const { return colour("buttonHover"); }
    QColor buttonPress() const { return colour("buttonPress"); }
    QColor border() const { return colour("border"); }
    QColor borderStrong() const { return colour("borderStrong"); }
    QColor text() const { return colour("text"); }
    QColor textSoft() const { return colour("textSoft"); }
    QColor textDim() const { return colour("textDim"); }
    QColor textFaint() const { return colour("textFaint"); }
    QColor accent() const { return colour("accent"); }
    QColor onAccent() const { return colour("onAccent"); }
    QColor accentHover() const { return colour("accentHover"); }
    QColor field() const { return colour("field"); }
    int radiusSm() const { return values_.value(QStringLiteral("radiusSm")).toInt(); }
    int radiusMd() const { return values_.value(QStringLiteral("radiusMd")).toInt(); }
    int radiusLg() const { return values_.value(QStringLiteral("radiusLg")).toInt(); }
    QString fontFamily() const { return values_.value(QStringLiteral("fontFamily")).toString(); }
    double fontScale() const { return values_.value(QStringLiteral("fontScale"), 1.0).toDouble(); }
    QString labelCase() const { return values_.value(QStringLiteral("labelCase"), QStringLiteral("none")).toString(); }
    QString contentCase() const { return values_.value(QStringLiteral("contentCase"), QStringLiteral("none")).toString(); }
    QFont labelFont() const { return values_.value(QStringLiteral("labelFont")).value<QFont>(); }
    QFont contentFont() const { return values_.value(QStringLiteral("contentFont")).value<QFont>(); }
    void apply(const QVariantMap& values);

signals:
    void changed();

private:
    using QObject::QObject;
    QColor colour(const char* key) const { return values_.value(QLatin1String(key)).value<QColor>(); }
    QVariantMap values_;
};

class MeloUiThemeFeed : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    Q_INVOKABLE void publish(const QVariantMap& values) {
        if (meloRefuseFromPlugin("PluginThemeFeed.publish")) return;
        MeloUiTheme::instance()->apply(values);
    }
};

class MeloUi : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* player READ player CONSTANT)
    Q_PROPERTY(QObject* settings READ settings CONSTANT)
    Q_PROPERTY(QObject* queue READ queue CONSTANT)
    Q_PROPERTY(QObject* suggestions READ suggestions CONSTANT)
    Q_PROPERTY(QObject* eq READ eq CONSTANT)
    Q_PROPERTY(QObject* spectrum READ spectrum CONSTANT)
    Q_PROPERTY(QObject* archives READ archives CONSTANT)
    Q_PROPERTY(QVariantMap window READ window NOTIFY windowsChanged)
    Q_PROPERTY(QObject* app READ app CONSTANT)
    Q_PROPERTY(QObject* theme READ theme CONSTANT)
    Q_PROPERTY(QString pluginId READ pluginId CONSTANT)
    Q_PROPERTY(QString pluginDir READ pluginDir CONSTANT)
public:
    MeloUi(QString pluginId, QString pluginDir, PlayerState* state,
           PlaybackCoordinator* coord, SidecarService* sidecar,
           QueueModel* queue, SuggestionsModel* suggestions,
           SpectrumSource* spectrum, QObject* parent = nullptr);

    QObject* player() const { return player_.data(); }
    QObject* settings() const { return settings_.data(); }
    QObject* queue() const { return queue_.data(); }
    void setOnServer(std::function<bool(const QString& url)> f) { if (queue_) queue_->setOnServer(std::move(f)); }
    QObject* suggestions() const { return suggestions_.data(); }
    QObject* eq() const { return eq_.data(); }
    QObject* spectrum() const { return spectrum_.data(); }
    QObject* archives() const { return archives_.data(); }
    QVariantMap window() const { return windows_; }
    QObject* app() const { return app_.data(); }
    QObject* theme() const { return MeloUiTheme::instance(); }
    QString pluginId() const { return id_; }
    QString pluginDir() const { return dir_; }

    MeloUiSettings* settingsObj() const { return settings_.data(); }
    MeloUiApp* appObj() const { return app_.data(); }
    MeloUiArchives* archivesObj() const { return archives_.data(); }

    void setSettingsSchema(const QJsonArray& settings);

    void setWindows(const QVariantMap& windows);

signals:
    void windowsChanged();

private:
    QString id_, dir_;
    QVariantMap windows_;
    QPointer<MeloUiPlayer> player_;
    QPointer<MeloUiSettings> settings_;
    QPointer<MeloUiQueue> queue_;
    QPointer<MeloUiSuggestions> suggestions_;
    QPointer<MeloUiEq> eq_;
    QPointer<MeloUiSpectrum> spectrum_;
    QPointer<MeloUiArchives> archives_;
    QPointer<MeloUiApp> app_;
};
