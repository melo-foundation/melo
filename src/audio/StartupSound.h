#pragma once
#include <gst/gst.h>
#include <QByteArray>
#include <QFile>
#include <QUrl>
#include <QVariantMap>
#include <QObject>
#include <QString>
#include <QVariant>

// The sound melo plays once when its window first shows. Its own pipeline:
// the queue, the player state and the media session never see it.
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

    // The file a theme's startSound ({"src": file URL}) names, at most 16 MB; empty when it has none.
    static QByteArray themeSound(const QVariant& startSound) {
        const QString src = startSound.toMap().value(QStringLiteral("src")).toString();
        const QString path = src.startsWith(QLatin1String("file:")) ? QUrl(src).toLocalFile()
                           : src.startsWith(QLatin1Char('/')) ? src : QString();
        QFile f(path);
        if (path.isEmpty() || f.size() > (16 << 20) || !f.open(QIODevice::ReadOnly)) return {};
        return f.readAll();
    }

    // sink: floating, always taken; gain: linear. False when nothing plays:
    // no data, no sink, or a gain of 0 (melo is muted).
    bool play(const QByteArray& encoded, GstElement* sink, double gain);
    // play() unless the setting is off; off builds nothing
    bool start(const QVariant& setting, const QByteArray& encoded, GstElement* sink, double gain) {
        if (wanted(setting)) return play(encoded, sink, gain);
        if (sink) gst_object_unref(gst_object_ref_sink(sink));
        return false;
    }
    bool active() const { return pipeline_ != nullptr; }
    GstElement* sink() const { return sink_; }
    double appliedGain() const;   // read back off the element that applies it; -1 when idle

signals:
    void finished();

private:
    void stop();
    GstElement* pipeline_ = nullptr;
    GstElement* sink_ = nullptr;
    GstElement* gainEl_ = nullptr;   // the sink when it is a stream volume, else a volume element
};
