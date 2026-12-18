#include <QtTest>
#include <QScopeGuard>
#include <QSignalSpy>
#include <QDataStream>
#include <QElapsedTimer>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QThread>
#include <QUrl>
#include <gst/gst.h>
#include <gst/audio/audio.h>
#include <atomic>
#include <cmath>
#include <map>
#include <memory>
#include <mutex>

#include "AudioEngine.h"
#include "AudioSettings.h"
#include "AutoEqLibrary.h"
#include "LoudnessMeter.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"
#include "RpcClient.h"
#include "SourceDeck.h"
#include "LoudnessMeter.h"

class TestTransitions : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QString log_;
    PcmQueue pcm_;
    std::unique_ptr<AudioEngine> engine_;
    std::unique_ptr<SidecarService> sidecar_;
    PlayerState state_;
    QueueModel queue_;
    SuggestionsModel suggestions_;
    std::unique_ptr<SettingsStore> settings_;
    std::unique_ptr<PlaybackCoordinator> coord_;

    QList<QJsonObject> requests() const {
        QList<QJsonObject> out;
        QFile f(log_);
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& l : f.readAll().split('\n'))
            if (!l.trimmed().isEmpty()) out << QJsonDocument::fromJson(l).object();
        return out;
    }
    int streamRequests(const QString& id) const {
        int n = 0;
        for (const auto& r : requests())
            if (r["m"].toString() == "song/stream" && r["p"].toObject()["track"].toObject()["id"].toString() == id) ++n;
        return n;
    }
    QStringList playerEvents(qsizetype from = 0) const {
        QStringList out;
        const QList<QJsonObject> all = requests();
        for (qsizetype i = from; i < all.size(); ++i) {
            const QJsonObject p = all[i]["p"].toObject();
            if (all[i]["m"].toString() != "player/event") continue;
            const QJsonObject pay = p["payload"].toObject();
            if (p["type"].toString() == "trackChanged") out << pay["track"].toObject()["id"].toString();
            else if (p["type"].toString() == "stateChanged") out << (pay["playing"].toBool() ? "playing" : "paused");
        }
        return out;
    }
    QStringList trackEvents(qsizetype from = 0) const {
        QStringList out;
        const QList<QJsonObject> all = requests();
        for (qsizetype i = from; i < all.size(); ++i) {
            const QJsonObject p = all[i]["p"].toObject();
            if (all[i]["m"].toString() == "player/event" && p["type"].toString() == "trackChanged")
                out << p["payload"].toObject()["track"].toObject()["id"].toString();
        }
        return out;
    }
    void fakeSet(const QJsonObject& o) {
        QSignalSpy done(sidecar_->call("fake/set", o), &RpcCall::finished);
        QTRY_VERIFY_WITH_TIMEOUT(done.size() > 0, 15000);
    }
    void setCrossfade(double s) {
        settings_->setCrossfadeSeconds(s);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->crossfadeSeconds(), s, 3000);
    }
    void setSilenceSkip(bool on) {
        settings_->setSilenceSkip(on);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->silenceSkip(), on, 3000);
    }
    void setGapless(bool on) {
        settings_->uiSet("gapless", on);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("gapless", true).toBool(), on, 3000);
    }
    void setUi(const QString& key, const QVariant& v) {
        settings_->uiSet(key, v);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet(key), v, 3000);
    }
    void clearUi(const QString& key) {
        settings_->uiApply({}, {key});
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->uiGet(key).isValid(), 3000);
    }
    static QJsonArray rows(const QStringList& ids, const QString& key = {}) {
        QJsonArray out;
        for (int i = 0; i < ids.size(); ++i) {
            QJsonObject o{{"id", ids[i]}, {"title", "Track " + ids[i]}, {"duration", 2.0}};
            if (!key.isEmpty()) { o["albumKey"] = key; o["albumIndex"] = i; }
            out.append(o);
        }
        return out;
    }
    void freshPlayer() {
        coord_.reset();
        engine_.reset();
        SourceDeck::joinAllTeardowns();
        queue_.clear();
        state_.setShuffle(false);
        state_.setRepeat(PlayerState::RepeatOff);
        state_.setRadioActive(false);
        suggestions_.clear();
        engine_ = std::make_unique<AudioEngine>(pcm_);
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
    }
    QString wav(const QString& name, quint32 rate, double lead, double tone, double tail, qint16 amp = 16384) {
        const QString path = dir_.filePath(name);
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return {};
        const quint32 frames = quint32(std::lround((lead + tone + tail) * rate));
        const quint32 bytes = frames * 4;
        QDataStream d(&f);
        d.setByteOrder(QDataStream::LittleEndian);
        f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
        d << quint32(16) << quint16(1) << quint16(2) << rate << quint32(rate * 4) << quint16(4) << quint16(16);
        f.write("data"); d << bytes;
        const quint32 from = quint32(std::lround(lead * rate)), to = quint32(std::lround((lead + tone) * rate));
        for (quint32 i = 0; i < frames; ++i) {
            const qint16 v = i >= from && i < to ? ((i / 50) % 2 ? amp : qint16(-amp)) : 0;
            d << v << v;
        }
        return QUrl::fromLocalFile(path).toString();
    }

    QString clicks(const QString& name, quint32 rate, double lead, double secs) {
        const QString path = dir_.filePath(name);
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return {};
        const quint32 frames = quint32(std::lround((lead + secs) * rate)), from = quint32(std::lround(lead * rate));
        const quint32 bytes = frames * 4, every = rate / 4, width = rate / 500;
        QDataStream d(&f);
        d.setByteOrder(QDataStream::LittleEndian);
        f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
        d << quint32(16) << quint16(1) << quint16(2) << rate << quint32(rate * 4) << quint16(4) << quint16(16);
        f.write("data"); d << bytes;
        for (quint32 i = 0; i < frames; ++i) {
            qint16 v = 0;
            if (i >= from && (i - from) % every < width) v = qint16(32767 * (0.3 + 0.15 * (((i - from) / every) % 4)));
            d << v << v;
        }
        return QUrl::fromLocalFile(path).toString();
    }
    static std::vector<qint64> onsets(const std::vector<float>& m) {
        std::vector<qint64> out;
        qint64 quiet = 0;
        for (qint64 i = 0; i < qint64(m.size()); ++i) {
            const float a = std::abs(m[size_t(i)]);
            if (a > 0.2f && quiet >= 480) out.push_back(i);
            quiet = a < 0.05f ? quiet + 1 : 0;
        }
        return out;
    }

    QString hiresFlac() {
        return encoded("hires24.flac", "audiotestsrc wave=sine samplesperbuffer=960 num-buffers=200 ! audioconvert "
                                       "! audio/x-raw,format=S24_32LE,rate=96000,channels=2 ! flacenc ! filesink location=\"%1\"");
    }
    QString cbrMp3() {
        return encoded("cbr192.mp3", "audiotestsrc wave=white-noise volume=0.3 samplesperbuffer=4410 num-buffers=40 "
                                     "! audioconvert ! audio/x-raw,rate=44100,channels=2 "
                                     "! lamemp3enc target=bitrate bitrate=192 cbr=true ! filesink location=\"%1\"");
    }
    QString encoded(const char* name, const char* launch) {
        const QString path = dir_.filePath(QString::fromLatin1(name));
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(qPrintable(QString::fromLatin1(launch).arg(path)), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return ok ? QUrl::fromLocalFile(path).toString() : QString();
    }

    QString cutFlac() {
        const QString path = dir_.filePath("cut.flac");
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(qPrintable(QStringLiteral(
            "audiotestsrc wave=sine samplesperbuffer=800 num-buffers=400 ! audio/x-raw,rate=8000,channels=1 "
            "! flacenc ! filesink location=\"%1\"").arg(path)), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        QFile f(path);
        if (!ok || !f.resize(f.size() * 3 / 4)) return {};
        return QUrl::fromLocalFile(path).toString();
    }

    struct Tap {
        std::mutex m;
        std::vector<float> ch48;
        std::map<int, qint64> frames;
        std::atomic<bool> stop{false};
    };
    std::shared_ptr<Tap> tapSink() {
        auto tap = std::make_shared<Tap>();
        GstPad* pad = gst_element_get_static_pad(engine_->audibleSink(), "sink");
        if (!pad) return tap;
        using Ref = std::shared_ptr<Tap>;
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad* pad, GstPadProbeInfo* info, gpointer user) {
            Tap& t = **static_cast<Ref*>(user);
            if (t.stop) return GST_PAD_PROBE_REMOVE;
            GstCaps* caps = gst_pad_get_current_caps(pad);
            GstAudioInfo ai;
            const bool known = caps && gst_audio_info_from_caps(&ai, caps);
            if (caps) gst_caps_unref(caps);
            if (!known) return GST_PAD_PROBE_OK;
            const GstAudioFormat f = GST_AUDIO_INFO_FORMAT(&ai);
            GstMapInfo map;
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            if ((f != GST_AUDIO_FORMAT_F32LE && f != GST_AUDIO_FORMAT_S16LE) || !gst_buffer_map(buf, &map, GST_MAP_READ))
                return GST_PAD_PROBE_OK;
            const int ch = ai.channels, bps = f == GST_AUDIO_FORMAT_F32LE ? 4 : 2;
            const gsize n = map.size / gsize(bps * ch);
            std::lock_guard<std::mutex> lk(t.m);
            t.frames[ai.rate] += qint64(n);
            if (ai.rate == 48000)
                for (gsize i = 0; i < n; ++i)
                    t.ch48.push_back(f == GST_AUDIO_FORMAT_F32LE ? reinterpret_cast<const float*>(map.data)[i * ch]
                                                                 : reinterpret_cast<const gint16*>(map.data)[i * ch] / 32768.0f);
            gst_buffer_unmap(buf, &map);
            return GST_PAD_PROBE_OK;
        }, new Ref(tap), [](gpointer p) { delete static_cast<Ref*>(p); });
        gst_object_unref(pad);
        return tap;
    }
    static qint64 firstFrom(const std::vector<float>& m, qint64 from, bool loud, float level = 0.2f) {
        for (qint64 i = std::max<qint64>(0, from); i < qint64(m.size()); ++i)
            if ((std::abs(m[size_t(i)]) > level) == loud) return i;
        return -1;
    }

    static double squareLufs(qint16 amp, double secs) {
        LoudnessMeter m(48000, 2);
        std::vector<float> f(size_t(secs * 48000) * 2);
        for (size_t i = 0; i < f.size(); ++i) f[i] = float(((i / 2 / 50) % 2 ? amp : -amp) / 32768.0);
        m.add(f.data(), f.size() / 2);
        return m.integrated();
    }
    void setLevels(const QJsonObject& byKey) { fakeSet({{"levels", byKey}}); }
    static double dbToAmp(double db) { return std::pow(10.0, db / 20.0); }
    static QList<std::pair<float, float>> bursts(const std::vector<float>& m, float floor = 0.02f) {
        QList<std::pair<float, float>> out;
        qint64 quiet = 48000;
        for (const float x : m) {
            const float a = std::abs(x);
            if (a <= floor) { ++quiet; continue; }
            if (quiet >= 4800) out.append({a, a});
            quiet = 0;
            out.last().first = std::min(out.last().first, a);
            out.last().second = std::max(out.last().second, a);
        }
        return out;
    }

    struct FadeWatch {
        QTimer timer;
        double most = 0;
        explicit FadeWatch(AudioEngine* e) {
            timer.setInterval(10);
            QObject::connect(&timer, &QTimer::timeout, [this, e] { most = std::max(most, e->fadeProgress()); });
            timer.start();
        }
    };

    struct SwitchWatch {
        QTimer timer;
        QElapsedTimer clock;
        bool paused = false, loading = false;
        double last = -1, back = 0, fadeFrom = -1, fadeTo = -1, fadeMost = 0;
        SwitchWatch(AudioEngine* e, PlayerState* s) {
            clock.start();
            timer.setInterval(10);
            QObject::connect(&timer, &QTimer::timeout, [this, e, s] {
                if (!s->isPlaying() || e->paused()) paused = true;
                if (s->loading()) loading = true;
                if (const double p = e->position(); p >= 0) {
                    if (last >= 0) back = std::max(back, last - p);
                    last = std::max(last, p);
                }
                if (const double f = e->fadeProgress(); f > 0) {
                    if (fadeFrom < 0) fadeFrom = double(clock.elapsed());
                    fadeTo = double(clock.elapsed());
                    fadeMost = std::max(fadeMost, f);
                }
            });
            timer.start();
        }
    };
    static qint64 longestQuiet(const std::vector<float>& m, float level = 0.05f) {
        qint64 run = 0, most = 0;
        for (const float x : m) {
            run = std::abs(x) < level ? run + 1 : 0;
            most = std::max(most, run);
        }
        return most;
    }
    void playTen() {
        coord_->playQueue(rows({"ten1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 8000);
    }
    static QVariantMap ten1() { return rows({"ten1"})[0].toObject().toVariantMap(); }

    struct Out {
        std::mutex m; std::vector<float> lr; std::atomic<bool> stop{false};
        double lufs(qint64 a, qint64 b) const {
            LoudnessMeter meter(48000, 2);
            a = std::max<qint64>(0, a);
            b = std::min(qint64(lr.size() / 2), b);
            if (b > a) meter.add(lr.data() + a * 2, size_t(b - a));
            return meter.integrated();
        }
    };
    std::shared_ptr<Out> tapOutput() {
        auto out = std::make_shared<Out>();
        GstPad* pad = gst_element_get_static_pad(engine_->audibleSink(), "sink");
        if (!pad) return nullptr;
        using Ref = std::shared_ptr<Out>;
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad* pad, GstPadProbeInfo* info, gpointer user) {
            Out& o = **static_cast<Ref*>(user);
            if (o.stop) return GST_PAD_PROBE_REMOVE;
            GstCaps* caps = gst_pad_get_current_caps(pad);
            GstAudioInfo ai;
            const bool known = caps && gst_audio_info_from_caps(&ai, caps);
            if (caps) gst_caps_unref(caps);
            if (!known || ai.rate != 48000 || ai.channels != 2) return GST_PAD_PROBE_OK;
            const GstAudioFormat f = GST_AUDIO_INFO_FORMAT(&ai);
            GstMapInfo map;
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            if ((f != GST_AUDIO_FORMAT_F32LE && f != GST_AUDIO_FORMAT_S16LE) || !gst_buffer_map(buf, &map, GST_MAP_READ))
                return GST_PAD_PROBE_OK;
            const gsize n = map.size / gsize(f == GST_AUDIO_FORMAT_F32LE ? 4 : 2);
            std::lock_guard<std::mutex> lk(o.m);
            for (gsize i = 0; i < n; ++i)
                o.lr.push_back(f == GST_AUDIO_FORMAT_F32LE ? reinterpret_cast<const float*>(map.data)[i]
                                                           : reinterpret_cast<const gint16*>(map.data)[i] / 32768.0f);
            gst_buffer_unmap(buf, &map);
            return GST_PAD_PROBE_OK;
        }, new Ref(out), [](gpointer p) { delete static_cast<Ref*>(p); });
        gst_object_unref(pad);
        return out;
    }

private slots:
    void aHeldSwitchMovesToTheEstimate() {
        if (!qEnvironmentVariableIsEmpty("MELO_SWITCH_A_LUFS")) QSKIP("the real-audio switch's files are set");
        SourceDeck::setEstimate(3, 3);
        const auto restore = qScopeGuard([this] {
            SourceDeck::setEstimate(kEstimateSeconds, kEstimateReach);
            setLevels({});
        });
        setLevels({{"youtube:real2", QJsonObject{{"loudness", -20.0}, {"peak", 0.2}}}});
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "real2"}, {"title", "Real"}, {"duration", 200.0}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 1, 20000);
        const double before = engine_->currentGainDb();
        QVERIFY2(before > 0, qPrintable(QString::number(before)));
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:real2");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("soundcloud"), 20000);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->switchingCopy(), 10000);
        QCOMPARE(engine_->currentGainDb(), before);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->currentGainDb() < 0, 10000);
        const auto m = engine_->currentLoudness();
        QVERIFY(m.has_value());
        QVERIFY2(std::abs(engine_->currentGainDb() - std::min(0.0, kTargetNormal - m->lufs)) < 0.5,
                 qPrintable(QStringLiteral("%1 dB at %2 LUFS").arg(engine_->currentGainDb()).arg(m->lufs)));
        coord_->stop();
    }

    void realCopiesAcrossASwitch() {
        const QByteArray stated = qgetenv("MELO_SWITCH_A_LUFS");
        if (qEnvironmentVariableIsEmpty("MELO_SWITCH_A_URL") || qEnvironmentVariableIsEmpty("MELO_SWITCH_B_URL") || stated.isEmpty())
            QSKIP("MELO_SWITCH_A_URL, MELO_SWITCH_B_URL and MELO_SWITCH_A_LUFS are not set");
        setUi("sampleRate", "48000");
        const auto restore = qScopeGuard([this] { clearUi("sampleRate"); setLevels({}); });
        QJsonObject levels{{"youtube:real1", QJsonObject{{"loudness", stated.toDouble()}}}};
        if (const QByteArray b = qgetenv("MELO_SWITCH_B_LUFS"); !b.isEmpty())
            levels["soundcloud:real1"] = QJsonObject{{"loudness", b.toDouble()}, {"peak", qgetenv("MELO_SWITCH_B_PEAK").toDouble()}};
        setLevels(levels);
        const auto out = tapOutput();
        QVERIFY(out);
        std::atomic<qint64> heardAt{-1};
        double heardPos = -1;
        connect(engine_.get(), &AudioEngine::copyAudible, this, [&] {
            heardPos = engine_->position();
            std::lock_guard<std::mutex> lk(out->m);
            heardAt = qint64(out->lr.size() / 2);
        }, Qt::SingleShotConnection);
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "real1"}, {"title", "Real"}, {"duration", 260.0}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 15, 30000);
        const double before = engine_->currentGainDb();
        coord_->playFrom(state_.currentTrack().toJson().toVariantMap(), "soundcloud:real1");
        QTRY_VERIFY_WITH_TIMEOUT(heardAt >= 0, 20000);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->switchingCopy(), 10000);
        const double after = engine_->currentGainDb();
        const double until = qEnvironmentVariableIntValue("MELO_SWITCH_UNTIL");
        QTest::qWait(14000);
        if (until > 0) QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= until, int(until * 1000) + 30000);
        const double last = engine_->currentGainDb();
        out->stop = true;
        coord_->stop();
        std::lock_guard<std::mutex> lk(out->m);
        const qint64 at = heardAt;
        const auto lufs = [&](double from, double to) { return out->lufs(at + qint64(from * 48000), at + qint64(to * 48000)); };
        qInfo().noquote() << QStringLiteral("gain %1 dB -> %2 dB, the fade starting at %3 s of the song")
                                 .arg(before, 0, 'f', 1).arg(after, 0, 'f', 1).arg(heardPos, 0, 'f', 2);
        qInfo().noquote() << QStringLiteral("before the switch (-12..-1 s): %1 LUFS; after (+3..+14 s): %2 LUFS")
                                 .arg(lufs(-12, -1), 0, 'f', 2).arg(lufs(3, 14), 0, 'f', 2);
        if (until > 0) {
            qInfo().noquote() << QStringLiteral("gain at %1 s of the song: %2 dB").arg(until, 0, 'f', 0).arg(last, 0, 'f', 1);
            for (double w = 75; w + 10 <= until; w += 10)
                qInfo().noquote() << QStringLiteral("  song %1..%2 s: %3 LUFS").arg(w, 0, 'f', 0).arg(w + 10, 0, 'f', 0)
                                         .arg(lufs(w - heardPos, w + 10 - heardPos), 0, 'f', 2);
        }
        for (double w = -6; w < 10; w += 1)
            qInfo().noquote() << QStringLiteral("  %1..%2 s: %3 LUFS").arg(w, 0, 'f', 0).arg(w + 3, 0, 'f', 0)
                                     .arg(lufs(w, w + 3), 0, 'f', 2);
        for (double w = -1; w < 3.01; w += 0.5)
            qInfo().noquote() << QStringLiteral("  m %1 s: %2 LUFS").arg(w, 0, 'f', 1).arg(lufs(w, w + 0.5), 0, 'f', 2);
    }

    void realNextTrack() {
        const QByteArray stated = qgetenv("MELO_SWITCH_A_LUFS");
        if (qEnvironmentVariableIsEmpty("MELO_SWITCH_A_URL") || qEnvironmentVariableIsEmpty("MELO_SWITCH_B_URL") || stated.isEmpty())
            QSKIP("MELO_SWITCH_A_URL, MELO_SWITCH_B_URL and MELO_SWITCH_A_LUFS are not set");
        setUi("sampleRate", "48000");
        const auto restore = qScopeGuard([this] { clearUi("sampleRate"); setLevels({}); });
        QJsonObject levels{{"youtube:real1", QJsonObject{{"loudness", stated.toDouble()}}}};
        if (const QByteArray b = qgetenv("MELO_SWITCH_B_LUFS"); !b.isEmpty())
            levels["soundcloud:realsc1"] = QJsonObject{{"loudness", b.toDouble()}, {"peak", qgetenv("MELO_SWITCH_B_PEAK").toDouble()}};
        setLevels(levels);
        const auto out = tapOutput();
        QVERIFY(out);
        std::atomic<qint64> changedAt{-1};
        coord_->playQueue(QJsonArray{QJsonObject{{"id", "real1"}, {"title", "Real"}, {"duration", 200.0}},
                                     QJsonObject{{"id", "realsc1"}, {"title", "Real next"}, {"duration", 200.0}}}, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 2, 30000);
        coord_->seek(180);
        connect(&state_, &PlayerState::trackChanged, this, [&] {
            if (state_.currentTrack().id != QLatin1String("realsc1")) return;
            std::lock_guard<std::mutex> lk(out->m);
            changedAt = qint64(out->lr.size() / 2);
        });
        QTRY_VERIFY_WITH_TIMEOUT(changedAt >= 0, 150000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 22, 40000);
        const double gain = engine_->currentGainDb();
        out->stop = true;
        coord_->stop();
        std::lock_guard<std::mutex> lk(out->m);
        const qint64 at = changedAt;
        const auto lufs = [&](double from, double to) { return out->lufs(at + qint64(from * 48000), at + qint64(to * 48000)); };
        qInfo().noquote() << QStringLiteral("next track at %1 dB: the last 10 s before it %2 LUFS; its 2..22 s %3 LUFS")
                                 .arg(gain, 0, 'f', 1).arg(lufs(-11, -1), 0, 'f', 2).arg(lufs(2, 22), 0, 'f', 2);
    }

    void initTestCase() {
        QVERIFY(dir_.isValid());
        const QString bundle = QStringLiteral(MELO_FAKE_SIDECAR);
        QVERIFY(QFile::exists(bundle));
        log_ = dir_.filePath("requests.log");
        qputenv("MELO_SIDECAR", bundle.toLocal8Bit());
        qputenv("MELO_FAKE_LOG", log_.toLocal8Bit());
        qputenv("MELO_CONFIG_DIR", dir_.filePath("cfg").toLocal8Bit());
        qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        const QString album = wav("album.wav", 48000, 0.5, 1.0, 0.5);
        const QString hires = wav("hires.wav", 96000, 0, 2.0, 0);
        const QString quiet = wav("quiet.wav", 48000, 40, 0, 0);
        const QString lp = wav("lp.wav", 48000, 0, 6, 0);
        const QString ten = wav("ten.wav", 48000, 0, 10, 0);
        QVERIFY(!ten.isEmpty());
        qputenv("MELO_FAKE_TEN_URL", ten.toLocal8Bit());
        const QString hrten = wav("hrten.wav", 96000, 0, 10, 0);
        QVERIFY(!hrten.isEmpty());
        qputenv("MELO_FAKE_HRTEN_URL", hrten.toLocal8Bit());
        const QString clk = clicks("clk.wav", 48000, 0, 12), clkd = clicks("clkd.wav", 48000, 2, 12);
        QVERIFY(!clk.isEmpty() && !clkd.isEmpty());
        qputenv("MELO_FAKE_CLK_URL", clk.toLocal8Bit());
        const QString burst = wav("burst.wav", 48000, 0, 0.5, 9.5);
        QVERIFY(!burst.isEmpty());
        qputenv("MELO_FAKE_BURST_URL", burst.toLocal8Bit());
        qputenv("MELO_FAKE_CLKD_URL", clkd.toLocal8Bit());
        const QString cut = cutFlac();
        const QString longer = wav("long.wav", 48000, 0, 6, 0);
        QVERIFY(!longer.isEmpty());
        qputenv("MELO_FAKE_LONG_URL", longer.toLocal8Bit());
        QVERIFY(!album.isEmpty() && !hires.isEmpty() && !quiet.isEmpty() && !lp.isEmpty() && !cut.isEmpty());
        qputenv("MELO_FAKE_LP_URL", lp.toLocal8Bit());
        if (qEnvironmentVariableIsEmpty("MELO_SWITCH_A_URL")) {
            qputenv("MELO_SWITCH_A_URL", wav("swa.wav", 48000, 0, 40, 0, 2000).toLocal8Bit());
            qputenv("MELO_SWITCH_B_URL", wav("swb.wav", 48000, 0, 40, 0, 16000).toLocal8Bit());
        }
        const QString soft = wav("soft.wav", 48000, 0, 6, 0, 1638);
        QVERIFY(!soft.isEmpty());
        qputenv("MELO_FAKE_SOFT_URL", soft.toLocal8Bit());
        qputenv("MELO_FAKE_CUT_URL", cut.toLocal8Bit());
        qputenv("MELO_FAKE_ALBUM_URL", album.toLocal8Bit());
        qputenv("MELO_FAKE_HIRES_URL", hires.toLocal8Bit());
        qputenv("MELO_FAKE_QUIET_URL", quiet.toLocal8Bit());
        const QString est = hiresFlac();
        QVERIFY(!est.isEmpty());
        qputenv("MELO_FAKE_EST_URL", est.toLocal8Bit());
        const QString mp3 = cbrMp3();
        QVERIFY(!mp3.isEmpty());
        qputenv("MELO_FAKE_MP3_URL", mp3.toLocal8Bit());
        engine_ = std::make_unique<AudioEngine>(pcm_);
        sidecar_ = std::make_unique<SidecarService>();
        settings_ = std::make_unique<SettingsStore>(sidecar_.get());
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
        sidecar_->start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar_->ready(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(settings_->loaded(), 5000);
    }
    void cleanupTestCase() {
        coord_.reset();
        engine_.reset();
        SourceDeck::joinAllTeardowns();
        settings_.reset();
        sidecar_.reset();
    }
    void init() {
        freshPlayer();
        setCrossfade(0);
        setSilenceSkip(false);
        setGapless(true);
        clearUi("sampleRate");
        clearUi("outputMode");
        clearUi("leveling");
        clearUi("levelingTarget");
        clearUi("crossfeed");
        clearUi("peq");
        clearUi("peqPresets");
        fakeSet({{"levels", QJsonObject{}}, {"silence", QJsonValue()}, {"failStream", QJsonObject{}},
                 {"offsets", QJsonObject{}}, {"pickDelayMs", 0}, {"httpDelayMs", 0}, {"httpFirstOnly", false},
                 {"httpBreakAfterMs", 0}, {"copyAs", QJsonObject{}}, {"noDuration", QJsonArray{}}});
    }

    void anAlbumRunAcrossRatesIsNotArmed() {
        const int before = coord_->armRefusals();
        coord_->playQueue(rows({"alb1", "hr1"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("hr1"), 8000);
        QCOMPARE(coord_->armRefusals(), before);
        QTRY_COMPARE_WITH_TIMEOUT(engine_->outputRate(), 96000, 6000);
        coord_->stop();
    }

    void aFixedRateGraphKeepsTheFadeIntoAnUnprefetchedTrack() {
        ServerReading s;
        s.present = true;
        s.graphRate = s.deviceRate = s.defaultRate = 48000;
        s.allowedRates = {48000};
        unsigned n = 0;
        engine_->setServerReader([s, n]() mutable { ServerReading r = s; r.readings = ++n; return r; });
        setCrossfade(1);
        fakeSet({{"failStream", QJsonObject{{"hr1", 1}}}});
        coord_->playQueue(rows({"alb1", "hr1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("alb1"), 6000);
        double reached = 0;
        QElapsedTimer t;
        t.start();
        while (state_.currentTrack().id == "alb1" && t.elapsed() < 10000) {
            reached = std::max(reached, engine_->position());
            QTest::qWait(10);
        }
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("hr1"), 8000);
        QVERIFY2(reached < 1.5, qPrintable(QString::number(reached)));
        QCOMPARE(engine_->outputRate(), 48000);
        coord_->stop();
    }

    void anUnprefetchedNextPlaysThisOneOut() {
        setCrossfade(1);
        fakeSet({{"failStream", QJsonObject{{"hr1", 1}}}});
        coord_->playQueue(rows({"alb1", "hr1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("alb1"), 6000);
        double reached = 0;
        QElapsedTimer t;
        t.start();
        while (state_.currentTrack().id == "alb1" && t.elapsed() < 10000) {
            reached = std::max(reached, engine_->position());
            QTest::qWait(10);
        }
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("hr1"), 8000);
        QVERIFY2(reached >= 1.8, qPrintable(QString::number(reached)));
        QTRY_COMPARE_WITH_TIMEOUT(engine_->outputRate(), 96000, 6000);
        coord_->stop();
    }

    void theRuleOrdersTheTransitions() {
        queue_.setQueue({Track::fromJson(rows({"alb1", "alb2"}, "ytm:A")[0].toObject()),
                         Track::fromJson(rows({"alb1", "alb2"}, "ytm:A")[1].toObject()),
                         Track::fromJson(rows({"x1"})[0].toObject())}, 0);
        setCrossfade(4);
        QCOMPARE(coord_->transitionTo(1, 48000), Transition::Gapless);
        QCOMPARE(coord_->transitionTo(2, 48000), Transition::Crossfade);
        QCOMPARE(coord_->transitionTo(2, 96000), Transition::Cut);
        setCrossfade(0);
        QCOMPARE(coord_->transitionTo(2, 0), Transition::Gapless);
        setGapless(false);
        QCOMPARE(coord_->transitionTo(1, 48000), Transition::Cut);
        QCOMPARE(coord_->transitionTo(2, 48000), Transition::Cut);
        settings_->uiSet("gapless", "garbage");
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("gapless").toString(), QString("garbage"), 3000);
        QCOMPARE(coord_->transitionTo(2, 48000), Transition::Gapless);
    }

    void anAlbumInOrderJoinsWithoutTheCrossfade() {
        setCrossfade(1);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        FadeWatch fade(engine_.get());
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QCOMPARE(joined.first().first().toString(), QString("alb2"));
        QCOMPARE(queue_.currentIndex(), 1);
        QCOMPARE(state_.currentTrack().id, QString("alb2"));
        QVERIFY(!state_.playingQuality().isEmpty());
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        QCOMPARE(fade.most, 0.0);
        QCOMPARE(joined.size(), 1);
    }

    void aPlayingCopyShowsWhatItDecodes() {
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] { seen << state_.playingQuality(); });
        const auto done = qScopeGuard([&] { disconnect(c); });
        coord_->playQueue(rows({"est1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("FLAC 24-bit 96 kHz"), 8000);
        seen.removeAll(QString());
        QCOMPARE(seen.first(), QString("FLAC ~44.1 kHz"));
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->stop();
    }

    void theSignalPathFollowsTheCopy() {
        const auto row = [this](const QString& label) {
            for (const QVariant& r : state_.signalPath())
                if (r.toMap().value("label").toString() == label) return r.toMap().value("value").toString();
            return QString();
        };
        coord_->setOutputName("Test DAC");
        coord_->playQueue(rows({"est1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(row("Copy"), QString("YouTube · FLAC 24-bit 96 kHz · Stereo"), 8000);
        QCOMPARE(state_.playingQuality(), QString("FLAC 24-bit 96 kHz"));
        QVERIFY(!row("Path").isEmpty());
        QVERIFY(state_.hasSignalPath());
        QTRY_VERIFY_WITH_TIMEOUT(row("Output").startsWith("Test DAC · "), 3000);
        coord_->setOutputName("Other DAC");
        QVERIFY2(row("Output").startsWith("Other DAC · "), qPrintable(row("Output")));
        coord_->playQueue(rows({"alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(row("Copy").startsWith("YouTube · WAV 16-bit 48 kHz"), 8000);
        coord_->stop();
        coord_->setOutputName({});
        PlayerState none;
        QSignalSpy told(&none, &PlayerState::signalPathChanged);
        none.setSignalPath({QVariantMap{{"label", "Path"}, {"value", "Processed"}}});
        QVERIFY(none.hasSignalPath());
        none.setSignalPath({});
        QVERIFY(!none.hasSignalPath());
        QCOMPARE(told.size(), 2);
    }

    void anotherDecksFiguresAreNoRow() {
        setUi("sampleRate", "48000");
        QList<std::pair<QString, QStringList>> seen;
        auto c = connect(&state_, &PlayerState::signalPathChanged, this, [&] {
            QStringList rows;
            for (const QVariant& r : state_.signalPath())
                rows << r.toMap().value("label").toString() + ": " + r.toMap().value("value").toString();
            seen.append({state_.currentTrack().id, rows});
        });
        const auto done = qScopeGuard([&] { disconnect(c); });
        const auto all = [&] {
            QStringList out;
            for (const auto& [id, rows] : seen) out << id + " {" + rows.join(" | ") + "}";
            return out.join('\n');
        };
        coord_->playQueue(rows({"bare1", "alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.signalPath().contains(QVariantMap{{"label", "Resample"}, {"value", "96 → 48 kHz"}}),
                                 6000);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb1" && state_.playingQuality() == "WAV 16-bit 48 kHz", 8000);
        QTRY_VERIFY_WITH_TIMEOUT(!seen.isEmpty() && seen.last().second.contains("Copy: YouTube · WAV 16-bit 48 kHz · Stereo"),
                                 3000);
        bool first = true;
        for (const auto& [id, rows] : seen) {
            if (!rows.join(' ').contains("Copy: YouTube")) continue;
            QVERIFY2(!rows.join(' ').contains("96"), qPrintable(all()));
            if (first) QVERIFY2(rows.contains("Copy: YouTube · FLAC 48 kHz") && !rows.join(' ').contains("Path:"), qPrintable(all()));
            first = false;
        }
        QVERIFY2(!first, qPrintable(all()));
        coord_->stop();
    }

    void aPlayingCopyNamesItsOwnBitrate() {
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] { seen << state_.playingQuality(); });
        const auto done = qScopeGuard([&] { disconnect(c); });
        coord_->playQueue(rows({"mp3x1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("MP3 192 kbps"), 8000);
        seen.removeAll(QString());
        QCOMPARE(seen.first(), QString("AAC ~256 kbps"));
        for (const QString& q : seen.mid(1)) QVERIFY2(!q.contains("256"), qPrintable(seen.join('|')));
        coord_->stop();
    }

    void aFormatNeverLandsOnTheWrongCopy() {
        setUi("sampleRate", "48000");
        setCrossfade(1);
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] {
            seen << state_.currentTrack().id + ": " + state_.playingQuality();
        });
        const auto done = qScopeGuard([&] { disconnect(c); });
        coord_->playQueue(rows({"hr1", "alb1"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 96 kHz"), 6000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb1" && state_.playingQuality() == "WAV 16-bit 48 kHz", 8000);
        for (const QString& l : seen)
            if (l.startsWith("alb1")) QVERIFY2(!l.contains("96"), qPrintable(seen.join('|')));
        coord_->stop();
    }

    void aCopySwitchShowsThePickedCopysFormat() {
        const auto row = [this](const QString& label) {
            for (const QVariant& r : state_.signalPath())
                if (r.toMap().value("label").toString() == label) return r.toMap().value("value").toString();
            return QString();
        };
        coord_->setSongOf([](const QString& id) { return id == "alb1" || id == "hr1" ? QString("song:alb1") : QString(); });
        const auto done = qScopeGuard([&] { coord_->setSongOf(nullptr); });
        QJsonArray q = rows({"alb1"});
        QJsonObject a = q[0].toObject();
        a["songId"] = "song:alb1";
        q[0] = a;
        coord_->playQueue(q, 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 48 kHz"), 8000);
        QStringList seen;
        auto c = connect(&state_, &PlayerState::playingCopyChanged, this, [&] {
            seen << state_.playingFrom() + ": " + state_.playingQuality();
        });
        const auto gone = qScopeGuard([&] { disconnect(c); });
        QJsonObject hr = rows({"hr1"})[0].toObject();
        hr["songId"] = "song:alb1";
        coord_->playFrom(hr.toVariantMap(), "downloaded:hr1");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 96 kHz"), 8000);
        QCOMPARE(state_.currentTrack().id, QString("alb1"));
        QCOMPARE(state_.playingFrom(), QString("Downloaded"));
        QTRY_VERIFY_WITH_TIMEOUT(row("Copy").startsWith("Downloaded · WAV 16-bit 96 kHz"), 3000);
        for (const QString& l : seen)
            if (l.startsWith("Downloaded")) QVERIFY2(!l.contains("48"), qPrintable(seen.join('|')));
        coord_->stop();
    }

    void aCopySwitchFadesInAtTheMatchingPlace() {
        fakeSet({{"offsets", QJsonObject{{"downloaded:ten2", 2.0}}}, {"pickDelayMs", 1000}});
        playTen();
        const auto tap = tapSink();
        SwitchWatch w(engine_.get(), &state_);
        QElapsedTimer t;
        t.start();
        const double from = engine_->position();
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        const double at = engine_->position(), took = double(t.elapsed()) / 1000;
        QVERIFY2(took >= 1.0, qPrintable(QString::number(took)));
        QVERIFY2(std::abs(at - (from + took + 2.0)) < 0.3,
                 qPrintable(QStringLiteral("from %1, %2 s later at %3").arg(from).arg(took).arg(at)));
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 5000);
        tap->stop = true;
        const double span = (w.fadeTo - w.fadeFrom) / 1000;
        QVERIFY2(span > 1.6 && span < 2.4, qPrintable(QString::number(span)));
        QVERIFY(!w.paused);
        QVERIFY(!w.loading);
        QVERIFY2(w.back < 0.05, qPrintable(QString::number(w.back)));
        std::lock_guard<std::mutex> lk(tap->m);
        QVERIFY2(tap->ch48.size() > 48000 * 2, qPrintable(QString::number(tap->ch48.size())));
        QVERIFY2(longestQuiet(tap->ch48) < 480, qPrintable(QString::number(longestQuiet(tap->ch48))));
        QCOMPARE(state_.currentTrack().id, QString("ten1"));
        coord_->stop();
    }

    void aCopySwitchAcrossARateCutsAtItsPlace() {
        fakeSet({{"pickDelayMs", 1000}});
        playTen();
        SwitchWatch w(engine_.get(), &state_);
        QElapsedTimer t;
        t.start();
        const double from = engine_->position();
        coord_->playFrom(ten1(), "downloaded:hrten1");
        QTest::qWait(600);
        QVERIFY2(engine_->position() > from + 0.4, qPrintable(QString::number(engine_->position())));
        QCOMPARE(engine_->outputRate(), 48000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->outputRate() == 96000 && state_.playingQuality() == "WAV 16-bit 96 kHz", 6000);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->seekPending() && engine_->position() > from + 1.0, 3000);
        const double at = engine_->position(), took = double(t.elapsed()) / 1000;
        QVERIFY2(std::abs(at - (from + took)) < 0.5,
                 qPrintable(QStringLiteral("from %1, %2 s later at %3").arg(from).arg(took).arg(at)));
        QCOMPARE(w.fadeMost, 0.0);
        QVERIFY(!w.paused);
        QVERIFY(!w.loading);
        QVERIFY2(w.back < 0.2, qPrintable(QString::number(w.back)));
        coord_->stop();
    }

    void aCopySwitchAcrossARateFadesAtAFixedRate() {
        setUi("sampleRate", "48000");
        fakeSet({{"pickDelayMs", 500}});
        playTen();
        SwitchWatch w(engine_.get(), &state_);
        coord_->playFrom(ten1(), "downloaded:hrten1");
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 8000);
        QCOMPARE(engine_->outputRate(), 48000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingQuality(), QString("WAV 16-bit 96 kHz"), 3000);
        QVERIFY(!w.paused);
        QVERIFY(!w.loading);
        QVERIFY2(w.back < 0.05, qPrintable(QString::number(w.back)));
        coord_->stop();
    }

    void aCopySwitchMeetsOnTheSound() {
        fakeSet({{"offsets", QJsonObject{{"downloaded:clkd1", 2.06}}}});
        coord_->playQueue(rows({"clk1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 8000);
        const auto tap = tapSink();
        QElapsedTimer t;
        t.start();
        SwitchWatch w(engine_.get(), &state_);
        coord_->playFrom(rows({"clk1"})[0].toObject().toVariantMap(), "downloaded:clkd1");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 5000);
        QTest::qWait(500);
        tap->stop = true;
        const double wall = double(t.elapsed()) / 1000;
        std::lock_guard<std::mutex> lk(tap->m);
        const std::vector<qint64> at = onsets(tap->ch48);
        QVERIFY2(at.size() >= 10, qPrintable(QString::number(at.size())));
        QStringList off;
        for (size_t i = 1; i < at.size(); ++i)
            if (std::abs(at[i] - at[i - 1] - 12000) > 96) off << QString::number(double(at[i] - at[i - 1]) / 48);
        QVERIFY2(off.isEmpty(), qPrintable("ms between pulses: " + off.join(' ')));
        float most = 0;
        for (const float x : tap->ch48) most = std::max(most, std::abs(x));
        QVERIFY2(most < 0.8f, qPrintable(QString::number(most)));
        const double heard = double(tap->frames[48000]) / 48000;
        QVERIFY2(std::abs(wall - heard) < 0.08, qPrintable(QStringLiteral("%1 s of sound in %2 s").arg(heard).arg(wall)));
        coord_->stop();
    }

    void aCutToAStreamCopyIsOnlyTheReopen() {
        fakeSet({{"httpDelayMs", 300}});
        playTen();
        const auto tap = tapSink();
        QElapsedTimer t;
        t.start();
        coord_->playFrom(ten1(), "downloaded:webhrten1");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->outputRate() == 96000 && state_.playingQuality() == "WAV 16-bit 96 kHz", 10000);
        QTest::qWait(1000);
        tap->stop = true;
        const double wall = double(t.elapsed()) / 1000;
        std::lock_guard<std::mutex> lk(tap->m);
        const double heard = double(tap->frames[48000]) / 48000 + double(tap->frames[96000]) / 96000;
        qInfo("copy switch gap: %.3f s (%.3f s of sound in %.3f s)", wall - heard, heard, wall);
        QVERIFY2(wall - heard < 0.15, qPrintable(QStringLiteral("%1 s of sound in %2 s").arg(heard).arg(wall)));
        coord_->stop();
    }

    void aPauseDuringACutSwitchHolds() {
        fakeSet({{"pickDelayMs", 300}});
        playTen();
        coord_->playFrom(ten1(), "downloaded:hrten1");
        coord_->togglePlay();
        QVERIFY(engine_->paused());
        QTest::qWait(1500);
        QVERIFY(engine_->paused());
        QVERIFY(!state_.isPlaying());
        QCOMPARE(engine_->outputRate(), 48000);
        coord_->togglePlay();
        QTRY_VERIFY_WITH_TIMEOUT(engine_->outputRate() == 96000 && state_.playingQuality() == "WAV 16-bit 96 kHz", 6000);
        QVERIFY(!engine_->paused());
        const double at = engine_->position();
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > at + 0.3, 3000);
        coord_->stop();
    }

    void aSeekInAPauseKeepsTheSwitch() {
        playTen();
        coord_->playFrom(ten1(), "downloaded:ten2");
        QElapsedTimer t;
        t.start();
        while (!engine_->copyPlaced() && state_.playingFrom() != "Downloaded" && t.elapsed() < 6000) QTest::qWait(2);
        if (!engine_->copyPlaced()) QSKIP("the new copy was heard before it could be caught placed");
        coord_->togglePlay();
        coord_->seek(5.0);
        QTest::qWait(300);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->togglePlay();
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        QVERIFY2(engine_->position() > 5.0 && engine_->position() < 7.0, qPrintable(QString::number(engine_->position())));
        coord_->stop();
    }

    void aSecondPickReplacesTheFirst() {
        fakeSet({{"pickDelayMs", 500}});
        playTen();
        QSignalSpy heard(engine_.get(), &AudioEngine::copyAudible);
        SwitchWatch w(engine_.get(), &state_);
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->switchingCopy(), 3000);
        coord_->playFrom(ten1(), "downloaded:lp3");
        QVERIFY(!engine_->switchingCopy());
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 5000);
        QCOMPARE(heard.size(), 1);
        QCOMPARE(state_.duration(), 6.0);
        QVERIFY(!w.paused);
        QVERIFY(!w.loading);
        coord_->stop();
    }

    void aFadeSwitchFollowsACut() {
        playTen();
        coord_->playFrom(ten1(), "downloaded:hrten1");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->outputRate() == 96000 && state_.playingQuality() == "WAV 16-bit 96 kHz", 8000);
        QTest::qWait(500);
        SwitchWatch w(engine_.get(), &state_);
        coord_->playFrom(ten1(), "downloaded:hrten2");
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 8000);
        QVERIFY(!w.paused);
        QVERIFY2(w.back < 0.05, qPrintable(QString::number(w.back)));
        coord_->stop();
    }

    void aNextDuringASwitchStillArmsTheNext() {
        fakeSet({{"pickDelayMs", 1500}});
        coord_->playQueue(rows({"ten1", "alb2", "alb3"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 8000);
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTest::qWait(100);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->next();
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("alb2"), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QCOMPARE(joined.first().first().toString(), QString("alb3"));
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        coord_->stop();
    }

    void aCrossfadeToNextLeavesTheSwitch() {
        setCrossfade(1);
        setUi("crossfadeOnSkip", true);
        coord_->playQueue(rows({"ten1", "lp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 8000);
        QSignalSpy heard(engine_.get(), &AudioEngine::copyAudible);
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->switchingCopy(), 3000);
        coord_->next();
        QVERIFY(!engine_->switchingCopy());
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "lp2" && state_.isPlaying() && !state_.loading(), 5000);
        QTest::qWait(1500);
        QCOMPARE(heard.size(), 0);
        QCOMPARE(state_.playingFrom(), QString("YouTube"));
        clearUi("crossfadeOnSkip");
        coord_->stop();
    }

    void aSeekWhileTheCopyIsPlacedIsFollowed() {
        fakeSet({{"httpDelayMs", 600}, {"httpFirstOnly", true}});
        playTen();
        coord_->seek(7.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 7.0, 5000);
        coord_->playFrom(ten1(), "downloaded:webten2");
        QElapsedTimer t;
        t.start();
        while (!engine_->copySwitchHeld() && t.elapsed() < 8000) QTest::qWait(2);
        QVERIFY(engine_->copySwitchHeld());
        QVERIFY2(!engine_->copyPlaced(), "the copy was placed before the seek could come");
        coord_->seek(2.0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 8000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QVERIFY2(engine_->position() > 2.0 && engine_->position() < 6.0, qPrintable(QString::number(engine_->position())));
        coord_->stop();
    }

    void aCopyThatCannotBePlacedIsLoadedThere() {
        playTen();
        engine_->setSeekTimeoutMs(1);
        coord_->playFrom(ten1(), "downloaded:ten2");
        QElapsedTimer t;
        t.start();
        while (!engine_->switchingCopy() && t.elapsed() < 5000) QTest::qWait(2);
        while (engine_->switchingCopy() && t.elapsed() < 8000) QTest::qWait(2);
        engine_->setSeekTimeoutMs(10000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 5000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 1.0, 5000);
        coord_->stop();
    }

    void aSwitchedCopyIsToldOnceHeard() {
        playTen();
        const auto told = [this] {
            int n = 0;
            for (const auto& r : requests())
                if (r["m"].toString() == "song/switched" && r["p"].toObject()["copy"].toObject()["key"].toString() == "downloaded:ten4")
                    ++n;
            return n;
        };
        coord_->playFrom(ten1(), "downloaded:ten4");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->switchingCopy(), 3000);
        QCOMPARE(told(), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        QTRY_COMPARE_WITH_TIMEOUT(told(), 1, 3000);
        coord_->stop();
    }

    void aNewCopyThatFailsOnceHeardIsRetriedAtItsPlace() {
        fakeSet({{"offsets", QJsonObject{{"downloaded:webten2", -2.0}}}, {"httpBreakAfterMs", 1500}});
        playTen();
        coord_->seek(5.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 5.0, 5000);
        const qsizetype asked = [this] { qsizetype n = 0; for (const auto& r : requests()) n += r["p"].toObject()["fresh"].toBool(); return n; }();
        coord_->playFrom(ten1(), "downloaded:webten2");
        QTRY_VERIFY_WITH_TIMEOUT(state_.playingFrom() == QLatin1String("Downloaded") && engine_->fadeProgress() > 0, 8000);
        QTRY_VERIFY_WITH_TIMEOUT([&] { qsizetype n = 0; for (const auto& r : requests()) n += r["p"].toObject()["fresh"].toBool(); return n; }() > asked, 6000);
        const double at = state_.position();
        QVERIFY2(at > 2.5 && at < 5.5, qPrintable(QString::number(at)));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > at, 6000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    static float loudest(const std::vector<float>& m, size_t from = 0) {
        float most = 0;
        for (size_t i = from; i < m.size(); ++i) most = std::max(most, std::abs(m[i]));
        return most;
    }
    void playQuiet() {
        coord_->playQueue(rows({"quiet1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 1.0, 8000);
    }
    static QVariantMap quiet1() { return rows({"quiet1"})[0].toObject().toVariantMap(); }
    void missPlacement() {
        engine_->setSeekTimeoutMs(1);
        QElapsedTimer t;
        t.start();
        while (!engine_->switchingCopy() && t.elapsed() < 5000) QTest::qWait(2);
        while (engine_->switchingCopy() && t.elapsed() < 8000) QTest::qWait(2);
        engine_->setSeekTimeoutMs(10000);
    }

    void aLoadedCopyNeverPlaysItsOpening() {
        playQuiet();
        const auto tap = tapSink();
        coord_->playFrom(quiet1(), "downloaded:burst1");
        missPlacement();
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 1.5, 5000);
        QTest::qWait(500);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        QVERIFY2(loudest(tap->ch48) < 0.05f, qPrintable(QString::number(loudest(tap->ch48))));
        coord_->stop();
    }

    void aSeekInAPauseThatCannotBePlacedLoadsTheCopy() {
        playQuiet();
        coord_->playFrom(quiet1(), "downloaded:burst1");
        QElapsedTimer t;
        t.start();
        while (!engine_->copyPlaced() && state_.playingFrom() != "Downloaded" && t.elapsed() < 6000) QTest::qWait(2);
        if (!engine_->copyPlaced()) QSKIP("the new copy was heard before it could be caught placed");
        QSignalSpy dropped(engine_.get(), &AudioEngine::copySwitchDropped);
        coord_->togglePlay();
        coord_->seek(5.0);
        QTest::qWait(200);
        const auto tap = tapSink();
        coord_->togglePlay();
        missPlacement();
        QTRY_COMPARE_WITH_TIMEOUT(dropped.size(), 1, 3000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 5000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 5.2, 5000);
        QTest::qWait(300);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        QVERIFY2(loudest(tap->ch48) < 0.05f, qPrintable(QString::number(loudest(tap->ch48))));
        coord_->stop();
    }

    void aRetryNeverPlaysTheOpening() {
        fakeSet({{"httpBreakAfterMs", 1000}});
        coord_->playQueue(rows({"webburst1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 0.6, 8000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        const auto tap = tapSink();
        const auto fresh = [this] { qsizetype n = 0; for (const auto& r : requests()) n += r["p"].toObject()["fresh"].toBool(); return n; };
        const qsizetype before = fresh();
        QTRY_VERIFY_WITH_TIMEOUT(fresh() > before, 6000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 3.5, 6000);
        QTest::qWait(500);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        QVERIFY2(loudest(tap->ch48) < 0.05f, qPrintable(QString::number(loudest(tap->ch48))));
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aPickSurvivesAnErrorOfThePlayingCopy() {
        fakeSet({{"httpBreakAfterMs", 1000}, {"pickDelayMs", 3000}});
        coord_->playQueue(rows({"webten1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 0.6, 8000);
        coord_->seek(3.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() >= 3.0, 5000);
        coord_->playFrom(rows({"webten1"})[0].toObject().toVariantMap(), "downloaded:ten2");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && !state_.loading() && engine_->position() > 3.0, 6000);
        QVERIFY2(state_.failCause().isEmpty(), qPrintable(state_.failReason()));
        coord_->stop();
    }

    void aCopyPickedInAPauseStaysPaused() {
        playTen();
        coord_->togglePlay();
        QVERIFY(engine_->paused());
        const double at = engine_->position();
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTRY_VERIFY_WITH_TIMEOUT(state_.playingFrom() == "Downloaded" && !state_.loading(), 6000);
        QTest::qWait(500);
        QVERIFY(engine_->paused());
        QVERIFY(!state_.isPlaying());
        QVERIFY2(std::abs(state_.position() - at) < 0.3, qPrintable(QStringLiteral("%1 then %2").arg(at).arg(state_.position())));
        coord_->togglePlay();
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > at + 0.3, 5000);
        QVERIFY2(engine_->position() < at + 2.0, qPrintable(QString::number(engine_->position())));
        coord_->stop();
    }

    void aLateEndNeverEndsTheNextDeck() {
        const QString url = QString::fromLocal8Bit(qgetenv("MELO_FAKE_ALBUM_URL"));
        engine_->loadTrack(url, "late1");
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 1.5, 5000);
        QThread::msleep(qint64((2.0 - engine_->position()) * 1000) + 300);
        QSignalSpy ended(engine_.get(), &AudioEngine::trackEnded);
        engine_->loadTrack(url, "late2");
        QTest::qWait(400);
        QCOMPARE(ended.size(), 0);
        engine_->stop();
    }

    QList<QJsonObject> loudnessReports(bool ahead = false) const {
        QList<QJsonObject> out;
        for (const auto& r : requests())
            if (r["m"].toString() == "song/loudness" && r["p"].toObject()["ahead"].toBool() == ahead) out << r["p"].toObject();
        return out;
    }

    void aMeasuredLoudnessGoesToTheSidecar() {
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(loudnessReports().size(), before + 2, 10000);
        const QList<QJsonObject> got = loudnessReports().mid(before);
        for (int i = 0; i < 2; ++i) {
            const QString id = i == 0 ? "alb1" : "alb2";
            QCOMPARE(got[i]["track"].toObject()["id"].toString(), id);
            QCOMPARE(got[i]["copy"].toString(), "youtube:" + id);
            QCOMPARE(got[i]["rev"].toString(), "youtube:" + id + "@1");
            QVERIFY2(std::isfinite(got[i]["loudness"].toDouble()) && got[i]["loudness"].toDouble() < 0,
                     qPrintable(QString::number(got[i]["loudness"].toDouble())));
            QCOMPARE(got[i]["peak"].toDouble(), 0.5);
        }
    }

    void aCrossfadedTrackReportsItsOwnCopy() {
        setCrossfade(1);
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"lp1", "lp2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(loudnessReports().size(), before + 2, 20000);
        const QList<QJsonObject> got = loudnessReports().mid(before);
        QCOMPARE(got[0]["copy"].toString(), QString("youtube:lp1"));
        QCOMPARE(got[1]["copy"].toString(), QString("youtube:lp2"));
    }

    void aSkippedTrackReportsNothing() {
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"lp1", "alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 1, 6000);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb1" && !state_.isPlaying(), 10000);
        QTest::qWait(500);
        const QList<QJsonObject> got = loudnessReports().mid(before);
        QCOMPARE(got.size(), 1);
        QCOMPARE(got[0]["copy"].toString(), QString("youtube:alb1"));
    }

    void aTrackStartedPastItsSilenceReports() {
        setSilenceSkip(true);
        fakeSet({{"silence", QJsonObject{{"skipStart", 0.8}, {"skipEnd", 0}}}});
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"ten1", "ten2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(loudnessReports().size(), before + 2, 30000);
        const QList<QJsonObject> got = loudnessReports().mid(before);
        QCOMPARE(got[0]["copy"].toString(), QString("youtube:ten1"));
        QCOMPARE(got[1]["copy"].toString(), QString("youtube:ten2"));
    }

    void aUserSeekStopsTheMeter() {
        setSilenceSkip(true);
        fakeSet({{"silence", QJsonObject{{"skipStart", 0.8}, {"skipEnd", 0}}}});
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"lp1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 1.5, 6000);
        coord_->seek(1.0);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 10000);
        QTest::qWait(500);
        QCOMPARE(loudnessReports().size(), before);
    }

    void aFadedOutTrackReports() {
        setCrossfade(1);
        setSilenceSkip(true);
        fakeSet({{"silence", QJsonObject{{"skipStart", 0}, {"skipEnd", 9.2}}}});
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"ten1", "ten2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(loudnessReports().size() > before, 15000);
        QCOMPARE(loudnessReports()[before]["copy"].toString(), QString("youtube:ten1"));
    }

    void aTrackLeftAtItsMusicsEndReports() {
        setSilenceSkip(true);
        fakeSet({{"silence", QJsonObject{{"skipStart", 0}, {"skipEnd", 9.2}}}});
        const qsizetype before = loudnessReports().size();
        coord_->playQueue(rows({"ten1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(loudnessReports().size() > before, 15000);
        QCOMPARE(loudnessReports()[before]["copy"].toString(), QString("youtube:ten1"));
    }

    void albumEdgesKeepTheirSilence() {
        setSilenceSkip(true);
        fakeSet({{"silence", QJsonObject{{"skipStart", 0.5}, {"skipEnd", 1.5}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        const auto tap = tapSink();
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QCOMPARE(coord_->trackStart(), 0.0);
        QCOMPARE(coord_->bounds().start, 0.0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->position() > 1.0, 4000);
        tap->stop = true;
        fakeSet({{"silence", QJsonValue()}});
        std::lock_guard<std::mutex> lk(tap->m);
        const std::vector<float>& m = tap->ch48;
        const qint64 on1 = firstFrom(m, 0, true), off1 = firstFrom(m, on1, false);
        const qint64 on2 = firstFrom(m, off1, true);
        const QString where = QStringLiteral("tone at %1, silent from %2, tone again at %3").arg(on1).arg(off1).arg(on2);
        QVERIFY2(on1 >= 0 && off1 > on1 && on2 > off1, qPrintable(where));
        QVERIFY2(on2 - on1 >= qint64(1.95 * 48000), qPrintable(where));
        QVERIFY2(on2 - off1 >= qint64(0.95 * 48000), qPrintable(where));
    }

    void shuffleKeepsTheCrossfade() {
        setCrossfade(1);
        state_.setShuffle(true);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        FadeWatch fade(engine_.get());
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb2" && fade.most > 0, 8000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        QCOMPARE(joined.size(), 0);
    }

    void gaplessOffLeavesTheCut() {
        setGapless(false);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        QSignalSpy ended(engine_.get(), &AudioEngine::trackEnded);
        coord_->playQueue(rows({"alb1", "alb2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(!ended.isEmpty(), 8000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb2" && state_.isPlaying()
                                 && engine_->position() > 0.2, 5000);
        QCOMPARE(joined.size(), 0);
        QVERIFY(!engine_->nextArmed());
    }

    void aRateChangeCutsInsteadOfFading() {
        setCrossfade(1);
        QCOMPARE(engine_->targetRate(), 0);
        FadeWatch fade(engine_.get());
        const auto tap = tapSink();
        coord_->playQueue(rows({"alb1", "hr1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "hr1" && engine_->outputRate() == 96000
                                 && engine_->position() > 0.2, 8000);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        QVERIFY2(tap->frames[48000] >= qint64(1.9 * 48000),
                 qPrintable(QStringLiteral("alb1 gave %1 frames").arg(tap->frames[48000])));
        QCOMPARE(fade.most, 0.0);
        QCOMPARE(engine_->outputRate(), 96000);
    }

    void aSkipWhileArmedPlaysTheSkip() {
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(rows({"alb1", "alb2", "alb3"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 5000);
        coord_->next();
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb3" && state_.isPlaying()
                                 && engine_->position() > 0.2, 5000);
        QCOMPARE(queue_.currentIndex(), 2);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        QCOMPARE(state_.currentTrack().id, QString("alb3"));
        QCOMPARE(joined.size(), 0);
    }

    void theNextIsArmedInTheLastThirtySeconds() {
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        QJsonArray q{QJsonObject{{"id", "quiet1"}, {"title", "Quiet"}, {"duration", 100.0}}};
        q.append(rows({"alb2"})[0]);
        const int asked = streamRequests("alb2");
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("alb2"), asked + 1, 5000);
        QTest::qWait(1000);
        QVERIFY2(!engine_->nextArmed(), "armed 39 s before the end");
        coord_->seek(35);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 9000);
        QCOMPARE(state_.currentTrack().id, QString("alb2"));
    }

    void aSkipInTheJoinWindowCountsEachTrackOnce() {
        const qsizetype from = requests().size();
        coord_->playQueue(rows({"alb1", "alb2", "alb3"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed() && engine_->position() > 0.5, 5000);
        QThread::msleep(qint64((2.0 - engine_->position()) * 1000) + 400);
        coord_->next();
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QCOMPARE(state_.currentTrack().id, QString("alb2"));
        QCOMPARE(queue_.currentIndex(), 1);
        QTest::qWait(300);
        const QStringList told = trackEvents(from);
        QVERIFY2(told == QStringList({"alb1", "alb2"}), qPrintable(told.join(',')));
    }

    void aJoinIsToldOfOnce() {
        const qsizetype from = requests().size();
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("alb2"), 8000);
        QTest::qWait(300);
        const QStringList told = trackEvents(from);
        QVERIFY2(told == QStringList({"alb1", "alb2"}), qPrintable(told.join(',')));
        const QStringList events = playerEvents(from);
        QVERIFY2(events.indexOf("playing", events.indexOf("alb2")) > 0, qPrintable(events.join(',')));
    }

    void anAlbumRunWithALongCrossfadeJoins() {
        setCrossfade(4);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        FadeWatch fade(engine_.get());
        coord_->playQueue(rows({"lp1", "lp2"}, "ytm:L"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 10000);
        QCOMPARE(state_.currentTrack().id, QString("lp2"));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 9000);
        QCOMPARE(fade.most, 0.0);
    }
    void theSameRunShuffledFades() {
        setCrossfade(4);
        state_.setShuffle(true);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        FadeWatch fade(engine_.get());
        coord_->playQueue(rows({"lp1", "lp2"}, "ytm:L"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "lp2" && fade.most > 0.5, 10000);
        QCOMPARE(joined.size(), 0);
        coord_->stop();
    }

    void aSeekBackOrAStopDisarms() {
        QJsonArray q{QJsonObject{{"id", "quiet1"}, {"title", "Quiet"}, {"duration", 100.0}}};
        q.append(rows({"alb2"})[0]);
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        coord_->seek(35);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        coord_->seek(0);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->nextArmed(), 2000);
        coord_->seek(35);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        coord_->stop();
        QVERIFY(!engine_->nextArmed());
    }

    void anArmTheEngineDroppedIsArmedAgain() {
        QJsonArray q{QJsonObject{{"id", "quiet1"}, {"title", "Quiet"}, {"duration", 100.0}}};
        q.append(rows({"alb2"})[0]);
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        coord_->seek(35);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        engine_->setTargetRate(48000);
        QVERIFY(!engine_->nextArmed());
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 2000);
        coord_->stop();
    }

    void repeatOneOnASearchPlayRepeats() {
        state_.setRepeat(PlayerState::RepeatOne);
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        QSignalSpy ended(engine_.get(), &AudioEngine::trackEnded);
        coord_->playTrackData(rows({"alb1"})[0].toObject());
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QTest::qWait(300);
        suggestions_.set({}, Track::fromJson(rows({"alb2"})[0].toObject()));
        QTRY_VERIFY_WITH_TIMEOUT(!ended.isEmpty(), 5000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QCOMPARE(state_.currentTrack().id, QString("alb1"));
        QCOMPARE(joined.size(), 0);
        coord_->stop();
    }

    void aRadioRunDryArmsNoSuggestion() {
        fakeSet({{"radio", true}});
        coord_->playQueue(rows({"alb1"}), 0);
        state_.setRadioActive(true);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QTest::qWait(300);
        suggestions_.set({}, Track::fromJson(rows({"alb2"})[0].toObject()));
        QTest::qWait(800);
        const bool armed = engine_->nextArmed();
        coord_->stop();
        state_.setRadioActive(false);
        fakeSet({{"radio", false}});
        QVERIFY2(!armed, "the suggestion was armed with the radio's row still to come");
    }

    void aDroppedStreamIsNotArmed() {
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        const int asked = streamRequests("dropcopy1");
        coord_->playQueue(rows({"dropcopy1", "alb2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("alb2") > 0, true, 5000);
        QTest::qWait(1000);
        QVERIFY2(!engine_->nextArmed(), "armed after the relay gave up on the stream");
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("dropcopy1"), asked + 2, 10000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 5.5, 6000);
        QCOMPARE(state_.currentTrack().id, QString("dropcopy1"));
        QCOMPARE(joined.size(), 0);
        coord_->stop();
    }

    void aStreamCutShortFallsBackInsteadOfJoining() {
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        const int asked = streamRequests("cutcopy1");
        connect(engine_.get(), &AudioEngine::trackEnded, this, [this] {
            sidecar_->call("fake/drop", {{"url", qEnvironmentVariable("MELO_FAKE_CUT_URL")}, {"videoId", "cutcopy1"}});
        }, Qt::SingleShotConnection);
        coord_->playQueue(rows({"cutcopy1", "alb2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        coord_->seek(25);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        QTRY_COMPARE_WITH_TIMEOUT(streamRequests("cutcopy1"), asked + 2, 12000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 29, 6000);
        QCOMPARE(state_.currentTrack().id, QString("cutcopy1"));
        QCOMPARE(joined.size(), 0);
        coord_->stop();
    }

    void theDeckGainFollowsTheCopysLoudness() {
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        const auto tap = tapSink();
        coord_->playQueue(rows({"lp1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 1.0, 5000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        const auto b = bursts(tap->ch48);
        QCOMPARE(b.size(), 1);
        const float want = float(0.5 * dbToAmp(-5));
        QVERIFY2(std::abs(b[0].first - want) < 0.003 && std::abs(b[0].second - want) < 0.003,
                 qPrintable(QStringLiteral("the tone ran %1..%2, wanted %3").arg(b[0].first).arg(b[0].second).arg(want)));
        coord_->stop();
    }

    void aLevelingChangeReachesThePlayingDeck() {
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"lp1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && std::abs(engine_->currentGainDb() + 5) < 1e-6, 5000);
        setUi("leveling", "off");
        QCOMPARE(engine_->currentGainDb(), 0.0);
        QVERIFY(engine_->currentGainDb() == 0.0);
        setUi("leveling", "track");
        setUi("levelingTarget", "loud");
        QVERIFY2(std::abs(engine_->currentGainDb() + 2) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        QVERIFY2(std::abs(engine_->currentGainDb() + 2) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void levelingSettingsApplyToThePlayingTrack() {
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && std::abs(engine_->currentGainDb() + 5) < 1e-6, 5000);
        settings_->uiSet("levelingTarget", "quiet");
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() + 10) < 1e-6, 300);
        QVERIFY(state_.isPlaying());
        settings_->uiSet("leveling", "off");
        QTRY_COMPARE_WITH_TIMEOUT(engine_->currentGainDb(), 0.0, 300);
        QVERIFY(state_.isPlaying());
        coord_->stop();
    }

    void aRunPlaysAtItsFirstTracksGain() {
        setUi("leveling", "album");
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -9}}}, {"youtube:alb2", QJsonObject{{"loudness", -12}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        const auto tap = tapSink();
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() + 5) < 1e-6, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QCOMPARE(state_.currentTrack().id, QString("alb2"));
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        const auto b = bursts(tap->ch48);
        QCOMPARE(b.size(), 2);
        const float want = float(0.5 * dbToAmp(-5));
        for (const auto& [least, most] : b)
            QVERIFY2(std::abs(least - want) < 0.003 && std::abs(most - want) < 0.003,
                     qPrintable(QStringLiteral("a tone ran %1..%2, wanted %3").arg(least).arg(most).arg(want)));
    }

    void aJoinChangesTheGainAtTheJoin() {
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -9}}}, {"youtube:alb2", QJsonObject{{"loudness", -12}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        const auto tap = tapSink();
        coord_->playQueue(rows({"alb1", "alb2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() + 2) < 1e-6, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(!state_.isPlaying(), 5000);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        const auto b = bursts(tap->ch48);
        QCOMPARE(b.size(), 2);
        const float want[2] = {float(0.5 * dbToAmp(-5)), float(0.5 * dbToAmp(-2))};
        for (int i = 0; i < 2; ++i)
            QVERIFY2(std::abs(b[i].first - want[i]) < 0.003 && std::abs(b[i].second - want[i]) < 0.003,
                     qPrintable(QStringLiteral("tone %1 ran %2..%3, wanted %4").arg(i).arg(b[i].first).arg(b[i].second).arg(want[i])));
    }

    void aCrossfadeFadesEachDeckAtItsOwnGain() {
        setCrossfade(1);
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}, {"youtube:lp2", QJsonObject{{"loudness", -12}}}});
        FadeWatch fade(engine_.get());
        const auto tap = tapSink();
        coord_->playQueue(rows({"lp1", "lp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "lp2" && fade.most >= 1.0 && engine_->position() > 2.0, 12000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 2) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        const std::vector<float>& m = tap->ch48;
        QVERIFY2(m.size() > size_t(6 * 48000), qPrintable(QStringLiteral("%1 frames").arg(m.size())));
        const float a = float(0.5 * dbToAmp(-5)), b = float(0.5 * dbToAmp(-2));
        const auto level = [&m](size_t from, size_t to, float want) {
            for (size_t i = from; i < to; ++i)
                if (std::abs(std::abs(m[i]) - want) > 0.003f) return qint64(i);
            return qint64(-1);
        };
        const qint64 badA = level(0, 3 * 48000, a), badB = level(m.size() - 24000, m.size(), b);
        QVERIFY2(badA < 0, qPrintable(QStringLiteral("frame %1 reads %2, wanted %3").arg(badA).arg(badA < 0 ? 0 : m[size_t(badA)]).arg(a)));
        QVERIFY2(badB < 0, qPrintable(QStringLiteral("frame %1 reads %2, wanted %3").arg(badB).arg(badB < 0 ? 0 : m[size_t(badB)]).arg(b)));
        float most = 0;
        for (const float x : m) most = std::max(most, std::abs(x));
        QVERIFY2(most <= a + b + 0.003f, qPrintable(QStringLiteral("the fade reached %1").arg(most)));
        coord_->stop();
    }

    void autoUsesAlbumValuesInARun() {
        const QJsonObject alb1{{"loudness", -9}, {"peak", 1.0}, {"albumLoudness", -11}, {"albumPeak", 1.0}};
        setLevels({{"youtube:alb1", alb1}});
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && std::abs(engine_->currentGainDb() + 3) < 1e-6, 5000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 3) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
        freshPlayer();
        coord_->playQueue(rows({"alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && std::abs(engine_->currentGainDb() + 5) < 1e-6, 5000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void aShuffledRunPlaysEachTracksOwnGain() {
        setUi("leveling", "album");
        state_.setShuffle(true);
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -9}}}, {"youtube:alb2", QJsonObject{{"loudness", -12}}}});
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "alb2" && state_.isPlaying(), 8000);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() + 2) < 1e-6, 3000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 2) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void aRunTracksOwnPeakCapsTheRunsGain() {
        setUi("leveling", "album");
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -20}, {"peak", 0.5}}},
                   {"youtube:alb2", QJsonObject{{"loudness", -12}, {"peak", 1.0}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(rows({"alb1", "alb2"}, "ytm:A"), 0);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() - 5.0206) < 0.001, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
        QCOMPARE(state_.currentTrack().id, QString("alb2"));
        QCOMPARE(engine_->currentGainDb(), 0.0);
        QCOMPARE(engine_->currentGainDb(), 0.0);
        coord_->stop();
    }

    void aFallbackPlaysAtTheNewCopysGain() {
        setLevels({{"youtube:twocopy1", QJsonObject{{"loudness", -9}}},
                   {"downloaded:twocopy1", QJsonObject{{"loudness", -6}, {"peak", 1.0}}}});
        coord_->playQueue(rows({"twocopy1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.playingFrom() == "Downloaded" && state_.isPlaying(), 8000);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(engine_->currentGainDb() + 8) < 1e-6, 3000);
        QVERIFY2(std::abs(engine_->currentGainDb() + 8) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void aCopyWithNoLoudnessIsMeasuredAhead_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("source");
        QTest::addColumn<QString>("copy");
        QTest::newRow("a plugin's stream") << "pl1" << "soundcloud" << "soundcloud:pl1";
        QTest::newRow("a file") << "lp3" << "" << "downloaded:lp3";
    }
    void aCopyWithNoLoudnessIsMeasuredAhead() {
        QFETCH(QString, id);
        QFETCH(QString, source);
        QFETCH(QString, copy);
        fakeSet({{"copyAs", QJsonObject{{"lp3", "downloaded:lp3"}}}});
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        QJsonArray q = rows({"lp1", id});
        if (!source.isEmpty()) { QJsonObject o = q[1].toObject(); o["source"] = source; q[1] = o; }
        const qsizetype before = loudnessReports(true).size();
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == id && state_.isPlaying(), 12000);
        QCOMPARE(state_.playingFrom().isEmpty(), false);
        const QList<QJsonObject> ahead = loudnessReports(true).mid(before);
        QCOMPARE(ahead.size(), 1);
        QCOMPARE(ahead[0]["track"].toObject()["id"].toString(), id);
        QCOMPARE(ahead[0]["copy"].toString(), copy);
        QCOMPARE(ahead[0]["rev"].toString(), copy + "@1");
        QVERIFY2(std::abs(ahead[0]["loudness"].toDouble() - squareLufs(16384, 6)) < 0.1, qPrintable(QString::number(ahead[0]["loudness"].toDouble())));
        const double want = kTargetNormal - squareLufs(16384, 6);
        QVERIFY2(std::abs(engine_->currentGainDb() - want) < 1,
                 qPrintable(QStringLiteral("%1 plays at %2 dB, its loudness wants %3").arg(copy).arg(engine_->currentGainDb()).arg(want)));
        coord_->stop();
    }

    void aMeasureAfterArmingArmsAtItsGain() {
        fakeSet({{"httpDelayMs", 1500}, {"httpFirstOnly", false}});
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(rows({"ten1", "weblp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 16000);
        QCOMPARE(state_.currentTrack().id, QString("weblp2"));
        const double want = kTargetNormal - squareLufs(16384, 6);
        QVERIFY2(std::abs(engine_->currentGainDb() - want) < 1,
                 qPrintable(QStringLiteral("weblp2 plays at %1 dB, its loudness wants %2").arg(engine_->currentGainDb()).arg(want)));
        coord_->stop();
    }

    void aMeasureLateInTheTrackKeepsTheArmedGuess() {
        fakeSet({{"httpDelayMs", 7000}, {"httpFirstOnly", false}});
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}}});
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(rows({"ten1", "weblp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 5000);
        QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 16000);
        QCOMPARE(state_.currentTrack().id, QString("weblp2"));
        const double guess = kTargetNormal - kAssumedLufs;
        QVERIFY2(std::abs(engine_->currentGainDb() - guess) < 1e-6,
                 qPrintable(QStringLiteral("weblp2 plays at %1 dB, its guess %2").arg(engine_->currentGainDb()).arg(guess)));
        coord_->stop();
    }

    void theMeasureNamesItselfToTheRelay() {
        const qsizetype from = requests().size();
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"lp1", "weblp2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("weblp2"), 12000);
        QStringList agents;
        const QList<QJsonObject> all = requests();
        for (qsizetype i = from; i < all.size(); ++i)
            if (all[i]["m"].toString() == "http") agents << all[i]["p"].toObject()["userAgent"].toString();
        QVERIFY2(agents.contains("melo-measure"), qPrintable(agents.join('|')));
        coord_->stop();
    }

    int measureRequests(qsizetype from) const {
        int n = 0;
        const QList<QJsonObject> all = requests();
        for (qsizetype i = from; i < all.size(); ++i)
            if (all[i]["m"].toString() == "http" && all[i]["p"].toObject()["userAgent"].toString() == "melo-measure") ++n;
        return n;
    }

#ifdef Q_OS_LINUX
    static int idleThreads() {
        int n = 0;
        for (const QString& tid : QDir(QStringLiteral("/proc/self/task")).entryList(QDir::Dirs | QDir::NoDotAndDotDot)) {
            QFile f(QStringLiteral("/proc/self/task/%1/stat").arg(tid));
            if (!f.open(QIODevice::ReadOnly)) continue;
            const QByteArray stat = f.readAll();
            const QList<QByteArray> fields = stat.mid(stat.lastIndexOf(')') + 2).split(' ');
            if (fields.size() > 38 && fields[38].toInt() == 5) ++n;
        }
        return n;
    }

    void theMeasureRunsAtIdlePriority() {
        fakeSet({{"httpDelayMs", 3000}, {"httpFirstOnly", false}});
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        QCOMPARE(idleThreads(), 0);
        coord_->playQueue(rows({"lp1", "weblp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(idleThreads() > 0, 3000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("weblp2"), 12000);
        QTRY_COMPARE_WITH_TIMEOUT(idleThreads(), 0, 3000);
        QVERIFY(state_.isPlaying());
        coord_->stop();
    }
#endif

    void aMeteredNetworkMeasuresNothingAhead() {
        coord_->setNetworkHolds([] { return true; }, [] { return false; });
        const auto reset = qScopeGuard([this] { coord_->setNetworkHolds({}, {}); });
        const qsizetype from = requests().size();
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"lp1", "weblp2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("weblp2"), 12000);
        QCOMPARE(measureRequests(from), 0);
        coord_->stop();
    }

    void aDownloadHoldsTheMeasure() {
        bool downloading = true;
        coord_->setNetworkHolds([] { return false; }, [&downloading] { return downloading; });
        const auto reset = qScopeGuard([this] { coord_->setNetworkHolds({}, {}); });
        const qsizetype from = requests().size();
        fakeSet({{"silence", QJsonObject{{"skipStart", 0}, {"skipEnd", 0}}}});
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"ten1", "weblp2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 2, 6000);
        QCOMPARE(measureRequests(from), 0);
        downloading = false;
        QTRY_VERIFY_WITH_TIMEOUT(measureRequests(from) > 0, 5000);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("weblp2"), 12000);
        const double want = kTargetNormal - squareLufs(16384, 6);
        QVERIFY2(std::abs(engine_->currentGainDb() - want) < 1, qPrintable(QString::number(engine_->currentGainDb())));
        coord_->stop();
    }

    void aCopyNotReadAheadIsNotMeasured_data() {
        QTest::addColumn<QString>("id");
        QTest::newRow("no length") << "pw2";
        QTest::newRow("past 20 min") << "pwlong1";
        QTest::newRow("its picture") << "pwvid1";
    }
    void aCopyNotReadAheadIsNotMeasured() {
        QFETCH(QString, id);
        fakeSet({{"noDuration", QJsonArray{"pw2"}}});
        const qsizetype from = requests().size();
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}}});
        QJsonArray q = rows({"ten1", id});
        QJsonObject o = q[1].toObject();
        o["source"] = "soundcloud";
        q[1] = o;
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 3, 6000);
        QCOMPARE(state_.currentTrack().id, QString("ten1"));
        QCOMPARE(measureRequests(from), 0);
        coord_->stop();
    }

    void aFailedMeasureIsNotTriedAgain() {
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}}});
        QJsonArray q = rows({"ten1", "pwshort1"});
        QJsonObject o = q[1].toObject();
        o["source"] = "soundcloud";
        q[1] = o;
        const qsizetype first = requests().size();
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(measureRequests(first) > 0, 6000);
        QTest::qWait(500);
        coord_->stop();
        fakeSet({{"copyAs", QJsonObject{{"pwshort2", "soundcloud:pwshort1"}}}});
        o["id"] = "pwshort2";
        q[1] = o;
        const qsizetype again = requests().size();
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 2, 6000);
        QCOMPARE(measureRequests(again), 0);
        coord_->stop();
    }

    void levelingOffMeasuresNothingAhead() {
        setUi("leveling", "off");
        const qsizetype from = requests().size();
        coord_->playQueue(rows({"lp1", "weblp2"}), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("weblp2"), 12000);
        QCOMPARE(measureRequests(from), 0);
        coord_->stop();
    }

    void aQuietCopyWithNoPeakIsRaised() {
        const double soft = squareLufs(1638, 6);
        setLevels({{"youtube:lp1", QJsonObject{{"loudness", -9}}}, {"youtube:soft2", QJsonObject{{"loudness", soft}}}});
        coord_->playQueue(rows({"lp1", "soft2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "soft2" && state_.isPlaying(), 12000);
        const double want = kTargetNormal - soft;
        QVERIFY2(std::abs(engine_->currentGainDb() - want) < 1,
                 qPrintable(QStringLiteral("soft2 plays at %1 dB, its loudness wants %2").arg(engine_->currentGainDb()).arg(want)));
        coord_->stop();
    }

    void aCopySwitchPlaysAtThePickedCopysGain() {
        setLevels({{"youtube:ten1", QJsonObject{{"loudness", -9}}},
                   {"downloaded:ten2", QJsonObject{{"loudness", -20}, {"peak", 0.5}}}});
        playTen();
        QVERIFY2(std::abs(engine_->currentGainDb() + 5) < 1e-6, qPrintable(QString::number(engine_->currentGainDb())));
        SwitchWatch w(engine_.get(), &state_);
        coord_->playFrom(ten1(), "downloaded:ten2");
        QTRY_COMPARE_WITH_TIMEOUT(state_.playingFrom(), QString("Downloaded"), 6000);
        const double want = levelingCapped(6, 0.5);
        QTRY_VERIFY_WITH_TIMEOUT(w.fadeMost > 0.9 && engine_->fadeProgress() == 0, 5000);
        QVERIFY2(std::abs(engine_->currentGainDb() - want) < 1e-6,
                 qPrintable(QStringLiteral("%1 dB, wanted %2").arg(engine_->currentGainDb()).arg(want)));
        const auto tap = tapSink();
        const auto frames = [&tap] { std::lock_guard<std::mutex> l(tap->m); return tap->ch48.size(); };
        QTRY_VERIFY_WITH_TIMEOUT(frames() > 48000, 5000);
        tap->stop = true;
        std::lock_guard<std::mutex> lk(tap->m);
        const float level = float(0.5 * dbToAmp(want));
        float most = 0;
        for (const float x : tap->ch48) most = std::max(most, std::abs(x));
        QVERIFY2(std::abs(most - level) < 0.01, qPrintable(QStringLiteral("the tone reads %1, wanted %2").arg(most).arg(level)));
        coord_->stop();
    }

    void levelingOffPlaysAtZero() {
        setUi("leveling", "off");
        setLevels({{"youtube:alb1", QJsonObject{{"loudness", -9}}}});
        coord_->playQueue(rows({"alb1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        QCOMPARE(engine_->currentGainDb(), 0.0);
        QVERIFY(engine_->currentGainDb() == 0.0);
        coord_->stop();
    }

    void parametricAndCrossfeedReachTheEngine() {
        PeqPreset hd;
        hd.name = QStringLiteral("HD 600");
        hd.preampDb = -6;
        hd.bands = {PeqBand{PeqType::Peak, 1000, 6, 1}, PeqBand{PeqType::LowShelf, 105, 5.5, 0.7}};
        PeqPreset other = hd;
        other.name = QStringLiteral("Other");
        setUi("peqPresets", QVariantList{toVariant(other), toVariant(hd)});
        QCOMPARE(engine_->parametricName(), QString());
        setUi("peq", "HD 600");
        QCOMPARE(engine_->parametricName(), QStringLiteral("HD 600"));
        setUi("crossfeed", "medium");
        QCOMPARE(engine_->crossfeed(), 2);
        setUi("crossfeed", "strong");
        QCOMPARE(engine_->crossfeed(), 3);
        setUi("crossfeed", 2);
        QCOMPARE(engine_->crossfeed(), 0);
        setUi("crossfeed", "light");
        QCOMPARE(engine_->crossfeed(), 1);
        QVariantMap bad = toVariant(hd);
        QVariantList bands = bad["bands"].toList();
        QVariantMap band = bands[0].toMap();
        band["q"] = 50;
        bands[0] = band;
        bad["bands"] = bands;
        setUi("peqPresets", QVariantList{toVariant(other), bad});
        QCOMPARE(engine_->parametricName(), QString());
        setUi("peqPresets", QVariantList{toVariant(other), toVariant(hd)});
        QCOMPARE(engine_->parametricName(), QStringLiteral("HD 600"));
        freshPlayer();
        QCOMPARE(engine_->parametricName(), QStringLiteral("HD 600"));
        QCOMPARE(engine_->crossfeed(), 1);
        setUi("peq", "Missing");
        QCOMPARE(engine_->parametricName(), QString());
        setUi("peq", "");
        QCOMPARE(engine_->parametricName(), QString());
        QCOMPARE(audioSettingsOf({}).crossfeed, 0);
        QCOMPARE(audioSettingsOf({}).peq, QString());
        QCOMPARE(audioSettingsOf({{"crossfeed", "medium"}}).crossfeed, 2);
        QCOMPARE(audioSettingsOf({{"peq", 3}}).peq, QString());
    }

    void anAutoEqPresetReachesTheEngine() {
        const QList<AutoEqEntry> entries = AutoEqLibrary::entries();
        QVERIFY(!entries.isEmpty());
        const AutoEqEntry& first = entries.first();
        setUi("peq", QStringLiteral("autoeq:") + first.key);
        QCOMPARE(engine_->parametricName(), first.name);
        freshPlayer();
        QCOMPARE(engine_->parametricName(), first.name);
        setUi("peq", QStringLiteral("autoeq:nobody/over-ear/No Such Phone"));
        QCOMPARE(engine_->parametricName(), QString());
        setUi("peq", QStringLiteral("autoeq:"));
        QCOMPARE(engine_->parametricName(), QString());
        PeqPreset mine;
        mine.name = QStringLiteral("autoeq:") + first.key;
        mine.bands = {PeqBand{PeqType::Peak, 1000, 3, 1}};
        setUi("peqPresets", QVariantList{toVariant(mine)});
        setUi("peq", mine.name);
        QCOMPARE(engine_->parametricName(), mine.name);
        clearUi("peqPresets");
        setUi("peq", QString());
    }

    void aGoneHeadphoneSaysSo() {
        QSignalSpy changed(coord_.get(), &PlaybackCoordinator::parametricErrorChanged);
        setUi("peq", QStringLiteral("autoeq:nobody/over-ear/No Such Phone"));
        QCOMPARE(engine_->parametricName(), QString());
        QCOMPARE(coord_->parametricError(), QStringLiteral("No Such Phone (nobody) is no longer in AutoEQ. Pick another."));
        QCOMPARE(changed.size(), 1);
        setUi("peq", QStringLiteral("autoeq:") + AutoEqLibrary::entries().first().key);
        QCOMPARE(coord_->parametricError(), QString());
        setUi("peq", QStringLiteral("autoeq:nobody/over-ear/No Such Phone"));
        setUi("peq", QString());
        QCOMPARE(coord_->parametricError(), QString());
    }

    void aChosenHeadphoneStartsUnread() {
        const AutoEqEntry first = AutoEqLibrary::entries().first();
        const QString value = QStringLiteral("autoeq:") + first.key;
        setUi("peq", value);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("peqAutoEq").toMap().value("value").toString(), value, 3000);
        const QVariantMap kept = settings_->uiGet("peqAutoEq").toMap();
        QCOMPARE(kept["commit"].toString(), AutoEqLibrary::commit());
        QCOMPARE(presetFromVariant(kept["preset"].toMap()).name, first.name);
        QCOMPARE(presetFromVariant(kept["preset"].toMap()).bands.size(), AutoEqLibrary::preset(first.key)->bands.size());

        int was = AutoEqLibrary::reads();
        freshPlayer();
        QCOMPARE(engine_->parametricName(), first.name);
        QCOMPARE(AutoEqLibrary::reads(), was);

        QVariantMap old = kept;
        old["commit"] = QStringLiteral("0000000000000000000000000000000000000000");
        setUi("peqAutoEq", old);
        was = AutoEqLibrary::reads();
        freshPlayer();
        QCOMPARE(engine_->parametricName(), first.name);
        QCOMPARE(AutoEqLibrary::reads(), was + 1);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("peqAutoEq").toMap().value("commit").toString(), AutoEqLibrary::commit(), 3000);
        setUi("peq", QString());
        clearUi("peqAutoEq");
    }

    void movingOffAHeadphoneDropsItsBands() {
        const QString value = QStringLiteral("autoeq:") + AutoEqLibrary::entries().first().key;
        setUi("peq", value);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("peqAutoEq").toMap().value("value").toString(), value, 3000);
        setUi("peq", QString());
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->uiGet("peqAutoEq").isValid(), 3000);
        setUi("peq", value);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("peqAutoEq").toMap().value("value").toString(), value, 3000);
        PeqPreset mine;
        mine.name = QStringLiteral("HD 600");
        mine.bands = {PeqBand{PeqType::Peak, 1000, 3, 1}};
        setUi("peqPresets", QVariantList{toVariant(mine)});
        setUi("peq", mine.name);
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->uiGet("peqAutoEq").isValid(), 3000);
        clearUi("peqPresets");
        setUi("peq", QString());
    }

    void entriesAreNotReadAtStart() {
        setUi("peq", QString());
        const int was = AutoEqLibrary::reads();
        freshPlayer();
        QCOMPARE(AutoEqLibrary::reads(), was);
        setUi("peq", QStringLiteral("HD 600"));
        freshPlayer();
        QCOMPARE(AutoEqLibrary::reads(), was);
        const QList<AutoEqEntry> entries = AutoEqLibrary::entries();
        const QVariantMap copy = coord_->autoEqPreset(QStringLiteral("autoeq:") + entries.first().key);
        QCOMPARE(copy["name"].toString(), entries.first().name);
        QCOMPARE(presetFromVariant(copy).bands.size(), AutoEqLibrary::preset(entries.first().key)->bands.size());
        QVERIFY(coord_->autoEqPreset(QStringLiteral("HD 600")).isEmpty());
        setUi("peq", QString());
    }

    void importParametricReadsAPresetFile() {
        const auto write = [this](const QString& name, const QByteArray& bytes) {
            QFile f(dir_.filePath(name));
            if (!f.open(QIODevice::WriteOnly)) return QString();
            f.write(bytes);
            return f.fileName();
        };
        const QVariantMap ok = coord_->importParametric(
            write("HD 600.txt", "Preamp: -6.2 dB\nFilter 1: ON PK Fc 105 Hz Gain 5.5 dB Q 0.70\n"));
        QVERIFY2(!ok.contains("error"), qPrintable(ok.value("error").toString()));
        const PeqPreset p = presetFromVariant(ok["preset"].toMap());
        QCOMPARE(p.name, QStringLiteral("HD 600"));
        QCOMPARE(p.preampDb, -6.2);
        QCOMPARE(p.bands.size(), 1);
        QCOMPARE(p.bands[0].freq, 105.0);
        const QString line = QStringLiteral("Filter 1: ON PK Fc 105 Hz Gain 5.5 dB Q 0.70\n");
        const auto nameOf = [&](const QString& file) {
            return presetFromVariant(coord_->importParametric(write(file, line.toUtf8()))["preset"].toMap()).name;
        };
        QCOMPARE(nameOf("Sennheiser HD 600 ParametricEQ.txt"), QStringLiteral("Sennheiser HD 600"));
        QCOMPARE(nameOf("HD 650 GraphicEQ.txt"), QStringLiteral("HD 650"));
        QCOMPARE(nameOf("HD 800 FixedBandEQ.txt"), QStringLiteral("HD 800"));
        QCOMPARE(nameOf("My ParametricEQ tweak.txt"), QStringLiteral("My ParametricEQ tweak"));
        QCOMPARE(nameOf("HD 600 parametriceq.txt"), QStringLiteral("HD 600 parametriceq"));
        const QString apo = QStringLiteral("Preamp: -3 dB\r\nFilter 1: ON PK Fc 250 Hz Gain -2 dB Q 1.5\r\n");
        QByteArray utf16("\xFF\xFE", 2);
        utf16.append(reinterpret_cast<const char*>(apo.utf16()), apo.size() * 2);
        const QVariantMap wide = coord_->importParametric(write("Wide.txt", utf16));
        QVERIFY2(!wide.contains("error"), qPrintable(wide.value("error").toString()));
        const PeqPreset w = presetFromVariant(wide["preset"].toMap());
        QCOMPARE(w.name, QStringLiteral("Wide"));
        QCOMPARE(w.preampDb, -3.0);
        QCOMPARE(w.bands.size(), 1);
        QCOMPARE(w.bands[0].freq, 250.0);
        const QVariantMap bad = coord_->importParametric(write("bad.txt", "Filter 1: ON PK Fc 105 Hz Gain 5.5 dB Q 50\n"));
        QVERIFY(!bad.contains("preset"));
        QCOMPARE(bad["error"].toString(), QStringLiteral("Filter 1: Q is out of range in bad.txt."));
        QCOMPARE(coord_->importParametric(dir_.filePath("none.txt"))["error"].toString(),
                 QStringLiteral("Could not read none.txt."));
        const QVariantMap big = coord_->importParametric(write("big.txt", QByteArray(65 * 1024, ' ')));
        QCOMPARE(big["error"].toString(), QStringLiteral("big.txt is over 64 KB. Pick an EqualizerAPO preset."));
    }

    void audioSettingsReachTheEngine() {
        QCOMPARE(audioSettingsOf({}).gapless, true);
        QCOMPARE(audioSettingsOf({}).rate, 0);
        QCOMPARE(audioSettingsOf({}).exclusive, false);
        QCOMPARE(audioSettingsOf({{"gapless", false}}).gapless, false);
        QCOMPARE(audioSettingsOf({{"gapless", "garbage"}}).gapless, true);
        for (int rate : {44100, 48000, 88200, 96000, 176400, 192000})
            QCOMPARE(audioSettingsOf({{"sampleRate", QString::number(rate)}}).rate, rate);
        QCOMPARE(audioSettingsOf({{"sampleRate", 48000}}).rate, 0);
        QCOMPARE(audioSettingsOf({{"sampleRate", "source"}}).rate, 0);
        QCOMPARE(audioSettingsOf({{"sampleRate", "32000"}}).rate, 0);
#ifdef Q_OS_WIN
        QCOMPARE(audioSettingsOf({{"outputMode", "exclusive"}}).exclusive, true);
#else
        QCOMPARE(audioSettingsOf({{"outputMode", "exclusive"}}).exclusive, false);
#endif
        QCOMPARE(audioSettingsOf({{"outputMode", true}}).exclusive, false);
        QCOMPARE(audioSettingsOf({}).leveling, LevelMode::Auto);
        QCOMPARE(audioSettingsOf({}).targetLufs, kTargetNormal);
        QCOMPARE(audioSettingsOf({{"leveling", "off"}}).leveling, LevelMode::Off);
        QCOMPARE(audioSettingsOf({{"leveling", "garbage"}}).leveling, LevelMode::Auto);
        QCOMPARE(audioSettingsOf({{"levelingTarget", "quiet"}}).targetLufs, kTargetQuiet);
        QCOMPARE(audioSettingsOf({{"levelingTarget", -11}}).targetLufs, kTargetNormal);
        QCOMPARE(engine_->targetRate(), 0);
        for (int rate : {44100, 48000, 88200, 96000, 176400, 192000}) {
            setUi("sampleRate", QString::number(rate));
            QCOMPARE(engine_->targetRate(), rate);
            freshPlayer();
            QCOMPARE(engine_->targetRate(), rate);
        }
        setUi("sampleRate", "garbage");
        QCOMPARE(engine_->targetRate(), 0);
        setUi("sampleRate", "96000");
        QCOMPARE(engine_->targetRate(), 96000);
        setUi("sampleRate", "source");
        QCOMPARE(engine_->targetRate(), 0);
        freshPlayer();
        QCOMPARE(engine_->targetRate(), 0);
    }

    void storedAudioSettingsArriveWithTheLoad() {
        SettingsStore store(sidecar_.get());
        PcmQueue pcm;
        AudioEngine engine(pcm);
        {
            PlaybackCoordinator coord(&engine, sidecar_.get(), &state_, &queue_, &suggestions_, &store);
            QVERIFY(!store.loaded());
            QCOMPARE(engine.targetRate(), 0);
            store.apply({{"ui", QJsonObject{{"sampleRate", "48000"}, {"gapless", false}}}});
            QVERIFY(store.loaded());
            QCOMPARE(engine.targetRate(), 48000);
            QCOMPARE(coord.transitionTo(-1, 48000), Transition::Cut);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSettingsWriteReadsOnlyTheAudioKeys() {
        SettingsStore store(sidecar_.get());
        QJsonObject ui{{"sampleRate", "48000"}};
        for (int i = 0; i < 2000; ++i)
            ui.insert(QStringLiteral("key%1").arg(i), QStringLiteral("a value thirty characters long"));
        store.apply({{"ui", ui}});
        QElapsedTimer t;
        t.start();
        for (int i = 0; i < 200; ++i) QCOMPARE(audioSettingsOf(store).rate, 48000);
        const double each = t.nsecsElapsed() / 200.0 / 1000.0;
        QVERIFY2(each < 50, qPrintable(QStringLiteral("%1 µs a read").arg(each)));
    }

    void switchesUnderAnArmedNextTrack() {
        QJsonArray q{QJsonObject{{"id", "quiet1"}, {"title", "Quiet"}, {"duration", 100.0}}};
        q.append(rows({"alb2"})[0]);
        coord_->playQueue(q, 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.isPlaying() && engine_->position() > 0.2, 5000);
        coord_->seek(35);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 3000);
        for (const char* rate : {"48000", "source"}) {
            setUi("sampleRate", rate);
            QVERIFY(!engine_->nextArmed());
            QTRY_VERIFY_WITH_TIMEOUT(engine_->nextArmed(), 2000);
        }
        QCOMPARE(engine_->targetRate(), 0);
        setGapless(false);
        QTRY_VERIFY_WITH_TIMEOUT(!engine_->nextArmed(), 2000);
        coord_->stop();
    }

    void aRateModeChangeWaitsForTheNextTrack() {
        coord_->playQueue(rows({"hr1", "hr2"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "hr1" && engine_->outputRate() == 96000
                                 && engine_->position() > 0.2, 5000);
        setUi("sampleRate", "48000");
        QCOMPARE(engine_->targetRate(), 48000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "hr2" || engine_->outputRate() != 96000, 6000);
        QCOMPARE(state_.currentTrack().id, QString("hr2"));
        QTRY_COMPARE_WITH_TIMEOUT(engine_->outputRate(), 48000, 3000);
        coord_->stop();
    }

    void underAFixedRateARateChangeStillCrossfades() {
        setUi("sampleRate", "48000");
        setCrossfade(1);
        FadeWatch fade(engine_.get());
        coord_->playQueue(rows({"alb1", "hr1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(state_.currentTrack().id == "hr1" && fade.most > 0, 8000);
        QCOMPARE(engine_->outputRate(), 48000);
        QTRY_VERIFY_WITH_TIMEOUT(state_.signalPath().contains(QVariantMap{{"label", "Resample"}, {"value", "96 → 48 kHz"}}),
                                 3000);
        coord_->stop();
    }

    void underAFixedRateAnAlbumRunJoinsAcrossRates() {
        setUi("sampleRate", "96000");
        QSignalSpy joined(engine_.get(), &AudioEngine::joined);
        coord_->playQueue(rows({"alb1", "hr1"}, "ytm:A"), 0);
        QTRY_COMPARE_WITH_TIMEOUT(state_.currentTrack().id, QString("hr1"), 8000);
        QCOMPARE(joined.size(), 1);
        QCOMPARE(engine_->outputRate(), 96000);
        coord_->stop();
    }

    void anOlderRateChangeBecomesTheSampleRate_data() {
        QTest::addColumn<QVariant>("rateChange");
        QTest::addColumn<QVariant>("sampleRate");
        QTest::addColumn<QVariant>("after");
        QTest::newRow("resample") << QVariant("resample") << QVariant() << QVariant("48000");
        QTest::newRow("resample, source") << QVariant("resample") << QVariant("source") << QVariant("48000");
        QTest::newRow("resample, 48 kHz") << QVariant("resample") << QVariant("48000") << QVariant("48000");
        QTest::newRow("cut") << QVariant("cut") << QVariant() << QVariant();
        QTest::newRow("cut, 48 kHz") << QVariant("cut") << QVariant("48000") << QVariant("48000");
        QTest::newRow("garbage") << QVariant(true) << QVariant("source") << QVariant("source");
    }
    void anOlderRateChangeBecomesTheSampleRate() {
        QFETCH(QVariant, rateChange);
        QFETCH(QVariant, sampleRate);
        QFETCH(QVariant, after);
        SettingsStore store(sidecar_.get());
        store.setPatchTransport([](const QJsonObject&, const QStringList&, auto, auto) {});
        QJsonObject ui{{"rateChange", QJsonValue::fromVariant(rateChange)}};
        if (sampleRate.isValid()) ui["sampleRate"] = QJsonValue::fromVariant(sampleRate);
        PcmQueue pcm;
        AudioEngine engine(pcm);
        {
            PlaybackCoordinator coord(&engine, sidecar_.get(), &state_, &queue_, &suggestions_, &store);
            store.apply({{"ui", ui}});
            QVERIFY(!store.uiHas("rateChange"));
            QCOMPARE(store.uiGet("sampleRate"), after);
            QCOMPARE(engine.targetRate(), audioSettingsOf(store).rate);
            QCOMPARE(engine.targetRate(), after == QVariant("48000") ? 48000 : 0);
            PlaybackCoordinator again(&engine, sidecar_.get(), &state_, &queue_, &suggestions_, &store);
            QCOMPARE(store.uiGet("sampleRate"), after);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anOlderResampleKeepsTheRunningRate() {
        coord_->playQueue(rows({"hr1"}), 0);
        QTRY_VERIFY_WITH_TIMEOUT(engine_->outputRate() == 96000 && engine_->position() > 0.2, 5000);
        settings_->uiSet("rateChange", "resample");
        QTRY_VERIFY_WITH_TIMEOUT(!settings_->uiHas("rateChange"), 3000);
        QTRY_COMPARE_WITH_TIMEOUT(settings_->uiGet("sampleRate"), QVariant("96000"), 3000);
        QCOMPARE(engine_->targetRate(), 96000);
        coord_->stop();
    }
};

QTEST_MAIN(TestTransitions)
#include "tst_transitions.moc"
