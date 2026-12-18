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

class StartupSound : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    ~StartupSound() override;
    static constexpr const char* kSettingKey = "startupSound";
    static bool wanted(const QVariant& setting) {
        const QByteArray env = qgetenv("MELO_STARTUP_SOUND");
        if (env == "0") return false;
        if (env != "1" && qEnvironmentVariableIsSet("MELO_FAKE_SINK"))
            return false;
        return !setting.isValid() || setting.toBool();
    }

    static constexpr int kMaxMs = 10000;
    static QString themeSoundName(const QVariant& startSound) {
        return QUrl(startSound.toMap().value(QStringLiteral("src")).toString()).fileName();
    }
    static QByteArray themeSound(const QVariant& startSound) {
        const QString src = startSound.toMap().value(QStringLiteral("src")).toString();
        const QString path = meloLocalPath(src);
        QFile f(path);
        if (path.isEmpty() || f.size() > (16 << 20) || !f.open(QIODevice::ReadOnly)) return {};
        return f.readAll();
    }

    struct Early {
        bool known = false;
        bool wanted = false;
        QString sound;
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

    bool play(const QByteArray& encoded, GstElement* sink, double gain,
              const QString& name = QStringLiteral("startup.mp3")) {
        if (!prepare(encoded, sink, gain, name)) return false;
        go();
        return active();
    }
    bool prepare(const QByteArray& encoded, GstElement* sink, double gain,
                 const QString& name = QStringLiteral("startup.mp3"));
    void go();
    bool start(const QVariant& setting, const QByteArray& encoded, GstElement* sink, double gain,
               const QString& name = QStringLiteral("startup.mp3")) {
        if (wanted(setting)) return play(encoded, sink, gain, name);
        if (sink) gst_object_unref(gst_object_ref_sink(sink));
        return false;
    }
    bool active() const { return pipeline_ != nullptr; }
    GstElement* sink() const { return sink_; }
    double appliedGain() const;
    void setMaxMs(int ms) { maxMs_ = ms; }
    static void setFloatOpus(bool on) { floatOpus_ = on; }
    static bool floatOpus() { return floatOpus_; }

signals:
    void finished();

private:
    static inline std::atomic<bool> floatOpus_{false};
    void stop();
    void end();
    std::atomic<int> maxMs_{kMaxMs};
    std::mutex lock_;
    bool goAsked_ = false;
    bool ready_ = false;
    GstElement* pipeline_ = nullptr;
    GstElement* sink_ = nullptr;
    GstElement* gainEl_ = nullptr;
};
