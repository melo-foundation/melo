#pragma once
#include <gst/gst.h>
#include <atomic>
#include <cmath>
#include <mutex>
#include <QByteArray>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>
#include <QVariantMap>
#include <QObject>
#include <QString>
#include <QVariant>
#include "../core/LocalPath.h"

// The sound melo plays once when its window first shows. Its own pipeline:
// the queue, the player state and the media session never see it. It is decoded
// by a fixed chain for its name's format and plays at most 10 s. It is readied
// before melo shows (prepare) and set playing as the splash or window is about to (go).
class StartupSound : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    ~StartupSound() override;
    // ui key startupSound, on unless switched off. MELO_STARTUP_SOUND=0 silences any launch;
    // a harness launch (MELO_FAKE_SINK) is silent unless it is 1
    static constexpr const char* kSettingKey = "startupSound";
    static bool wanted(const QVariant& setting) {
        const QByteArray env = qgetenv("MELO_STARTUP_SOUND");
        if (env == "0") return false;
        if (env != "1" && qEnvironmentVariableIsSet("MELO_FAKE_SINK"))
            return false;
        return !setting.isValid() || setting.toBool();
    }

    static constexpr int kMaxMs = 10000;
    // The file name a theme's startSound names; its suffix picks the decoder.
    static QString themeSoundName(const QVariant& startSound) {
        return QUrl(startSound.toMap().value(QStringLiteral("src")).toString()).fileName();
    }
    // The file a theme's startSound ({"src": file URL}) names, at most 16 MB; empty when it has none.
    static QByteArray themeSound(const QVariant& startSound) {
        const QString src = startSound.toMap().value(QStringLiteral("src")).toString();
        const QString path = meloLocalPath(src);
        QFile f(path);
        if (path.isEmpty() || f.size() > (16 << 20) || !f.open(QIODevice::ReadOnly)) return {};
        return f.readAll();
    }

    // What the start plays, read before the settings and the theme engine load:
    // known is false when only those can tell (a chosen device, a splash.json from
    // before it named the sound).
    struct Early {
        bool known = false;
        bool wanted = false;
        QString sound;     // the theme's file; empty for melo's
        double gain = 1.0;
    };
    static Early early(const QString& configDir) {
        Early e;
        QFile sf(configDir + QStringLiteral("/settings.v2.json"));
        const QJsonObject ui = sf.size() < (16 << 20) && sf.open(QIODevice::ReadOnly)
            ? QJsonDocument::fromJson(sf.readAll()).object().value(QStringLiteral("ui")).toObject() : QJsonObject();
        if (!ui.value(QStringLiteral("audioDevice")).toString().isEmpty() && !qEnvironmentVariableIsSet("MELO_FAKE_SINK"))
            return e;
        e.wanted = wanted(ui.contains(QLatin1String(kSettingKey)) ? ui.value(QLatin1String(kSettingKey)).toVariant() : QVariant());
        const double v = ui.contains(QStringLiteral("volumeUi")) ? ui.value(QStringLiteral("volumeUi")).toDouble()
                                                                : std::cbrt(ui.value(QStringLiteral("volume")).toDouble(1.0));
        e.gain = v * v * v;
        if (ui.value(QStringLiteral("startupSoundSource")).toString() != QLatin1String("melo")) {
            QFile jf(configDir + QStringLiteral("/splash.json"));
            const QJsonObject r = jf.size() < (1 << 20) && jf.open(QIODevice::ReadOnly)
                ? QJsonDocument::fromJson(jf.readAll()).object() : QJsonObject();
            if (!r.contains(QStringLiteral("sound"))) return e;
            e.sound = r.value(QStringLiteral("sound")).toString();
        }
        e.known = true;
        return e;
    }

    // The system's output as AudioEngine would make it, before AudioEngine exists:
    // a fake sink under MELO_FAKE_SINK, else PulseAudio's, else autoaudiosink. Floating.
    static GstElement* defaultSink() {
        if (qEnvironmentVariableIsSet("MELO_FAKE_SINK")) {
            GstElement* e = gst_element_factory_make("fakesink", nullptr);
            if (e) g_object_set(e, "sync", TRUE, nullptr);
            return e;
        }
#ifndef Q_OS_WIN
        if (GstElement* e = gst_element_factory_make("pulsesink", nullptr)) return e;
#endif
        return gst_element_factory_make("autoaudiosink", nullptr);
    }

    // sink: floating, always taken; gain: linear. False when nothing plays:
    // no data, no sink, or a gain of 0 (melo is muted).
    // `name`'s suffix picks the decoder: .ogg .oga .opus .mp3 .flac .wav; any other plays nothing.
    bool play(const QByteArray& encoded, GstElement* sink, double gain,
              const QString& name = QStringLiteral("startup.mp3")) {
        if (!prepare(encoded, sink, gain, name)) return false;
        go();
        return active();
    }
    // play() up to the sink holding its first buffer, PAUSED; go() plays it, from any
    // thread, before or after.
    bool prepare(const QByteArray& encoded, GstElement* sink, double gain,
                 const QString& name = QStringLiteral("startup.mp3"));
    void go();
    // play() unless the setting is off; off builds nothing
    bool start(const QVariant& setting, const QByteArray& encoded, GstElement* sink, double gain,
               const QString& name = QStringLiteral("startup.mp3")) {
        if (wanted(setting)) return play(encoded, sink, gain, name);
        if (sink) gst_object_unref(gst_object_ref_sink(sink));
        return false;
    }
    bool active() const { return pipeline_ != nullptr; }
    GstElement* sink() const { return sink_; }
    double appliedGain() const;   // read back off the element that applies it; -1 when idle
    void setMaxMs(int ms) { maxMs_ = ms; }   // kMaxMs of sound unless a test says otherwise

signals:
    void finished();

private:
    void stop();
    void end();
    std::atomic<int> maxMs_{kMaxMs};
    std::mutex lock_;      // pipeline_'s state between go()'s thread and this one
    bool goAsked_ = false;
    bool ready_ = false;   // built: go() may set it playing
    GstElement* pipeline_ = nullptr;
    GstElement* sink_ = nullptr;
    GstElement* gainEl_ = nullptr;   // the sink when it is a stream volume, else a volume element
};
