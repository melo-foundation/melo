#include <QtTest>
#include <QDataStream>
#include <QElapsedTimer>
#include <QFile>
#include <QRegularExpression>
#include <QSignalSpy>
#include <QSemaphore>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>
#include <gst/gst.h>
#include <gst/audio/gstaudiosink.h>
#include <gst/app/gstappsink.h>
#include <atomic>
#include <chrono>
#include <cmath>
#include <memory>
#include <thread>
#include "AudioEngine.h"
#include "PcmQueue.h"
#include "PlayerState.h"
#include "SourceDeck.h"
#include "VideoDeck.h"

// A fakesink standing in for a device's sink, counting what reaches it.
struct CountingSink {
    GstElement* el = nullptr;
    std::shared_ptr<std::atomic<int>> buffers = std::make_shared<std::atomic<int>>(0);
    explicit CountingSink(GstElement* e) : el(e) {
        gst_object_ref(el);   // the test's own; the engine takes the floating one
        GstPad* pad = gst_element_get_static_pad(el, "sink");
        using Count = std::shared_ptr<std::atomic<int>>;
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo*, gpointer n) {
            (*static_cast<Count*>(n))->fetch_add(1);
            return GST_PAD_PROBE_OK;
        }, new Count(buffers), [](gpointer n) { delete static_cast<Count*>(n); });
        gst_object_unref(pad);
    }
    ~CountingSink() { gst_object_unref(el); }
    static GstElement* fake() {
        GstElement* e = gst_element_factory_make("fakesink", nullptr);
        g_object_set(e, "sync", TRUE, nullptr);
        return e;
    }
};

// A device sink that plays in real time and reports a fixed device delay. It plays
// against the clock from its first write, so a coarse sleep (Windows) does not slow it,
// and notes when the first loud sample is heard: its play time plus the delay.
constexpr int kDeviceRate = 48000;
constexpr int kDeviceDelayFrames = kDeviceRate * 150 / 1000;
std::atomic<qint64> g_deviceHeardNs{-1};
qint64 g_deviceStartNs = -1, g_deviceFrames = 0;   // the device's thread only, between prepares
qint64 steadyNs() {
    return std::chrono::duration_cast<std::chrono::nanoseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
}
struct DelayDevice { GstAudioSink parent; };
struct DelayDeviceClass { GstAudioSinkClass parent_class; };
G_DEFINE_TYPE(DelayDevice, delay_device, GST_TYPE_AUDIO_SINK)
static void delay_device_init(DelayDevice*) {}
static void delay_device_class_init(DelayDeviceClass* klass) {
    auto* el = GST_ELEMENT_CLASS(klass);
    gst_element_class_set_static_metadata(el, "Delay device", "Sink/Audio", "test device", "melo");
    gst_element_class_add_pad_template(el, gst_pad_template_new("sink", GST_PAD_SINK, GST_PAD_ALWAYS,
        gst_caps_from_string("audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved")));
    auto* as = GST_AUDIO_SINK_CLASS(klass);
    as->open = [](GstAudioSink*) -> gboolean { return TRUE; };
    as->prepare = [](GstAudioSink*, GstAudioRingBufferSpec*) -> gboolean { g_deviceStartNs = -1; return TRUE; };
    as->unprepare = [](GstAudioSink*) -> gboolean { return TRUE; };
    as->close = [](GstAudioSink*) -> gboolean { return TRUE; };
    as->delay = [](GstAudioSink*) -> guint { return kDeviceDelayFrames; };
    as->reset = [](GstAudioSink*) {};
    as->write = [](GstAudioSink*, gpointer data, guint length) -> gint {
        if (g_deviceStartNs < 0) { g_deviceStartNs = steadyNs(); g_deviceFrames = 0; }
        const auto at = [](qint64 frame) { return g_deviceStartNs + frame * 1000000000 / kDeviceRate; };
        const auto* pcm = static_cast<const gint16*>(data);
        const guint frames = length / 4;
        if (g_deviceHeardNs.load() < 0)
            for (guint i = 0; i < frames; ++i)
                if (std::abs(pcm[i * 2]) > 3000) {
                    g_deviceHeardNs = at(g_deviceFrames + i + kDeviceDelayFrames);
                    break;
                }
        g_deviceFrames += frames;
        if (const qint64 wait = at(g_deviceFrames) - steadyNs(); wait > 0) g_usleep(gulong(wait / 1000));
        return gint(length);
    };
}

// A stream whose second request (the first seek) is never answered; every
// other request gets its range. Own thread, since a seek may wait on the
// source from the calling thread.
class StallingServer : public QThread {
public:
    // holdAll: every request after the first goes unanswered, not only the second
    explicit StallingServer(QByteArray body, bool holdAll = false)
        : body_(std::move(body)), holdAll_(holdAll) {}
    ~StallingServer() override { quit(); wait(); }
    quint16 port() { ready_.acquire(); ready_.release(); return port_; }
    QAtomicInt requests;

protected:
    void run() override {
        QTcpServer server;
        server.listen(QHostAddress::LocalHost);
        port_ = server.serverPort();
        QObject::connect(&server, &QTcpServer::newConnection, [&] {
            while (QTcpSocket* sock = server.nextPendingConnection()) {
                auto* buf = new QByteArray;
                QObject::connect(sock, &QTcpSocket::disconnected, sock, [sock, buf] {
                    delete buf; sock->deleteLater();
                });
                QObject::connect(sock, &QTcpSocket::readyRead, sock, [this, sock, buf] {
                    buf->append(sock->readAll());
                    if (!buf->contains("\r\n\r\n")) return;
                    const QRegularExpressionMatch m =
                        QRegularExpression(QStringLiteral("Range: bytes=(\\d+)-"),
                                           QRegularExpression::CaseInsensitiveOption)
                            .match(QString::fromLatin1(*buf));
                    buf->clear();
                    const int n = requests.fetchAndAddRelaxed(1);
                    if (n == 1 || (holdAll_ && n > 1)) return;   // never answered
                    const qint64 from = m.hasMatch() ? m.captured(1).toLongLong() : 0;
                    const QByteArray part = body_.mid(from);
                    sock->write((from ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes "
                                        + QByteArray::number(from) + "-"
                                        + QByteArray::number(body_.size() - 1) + "/"
                                        + QByteArray::number(body_.size()) + "\r\n"
                                      : QByteArray("HTTP/1.1 200 OK\r\n"))
                                + "Accept-Ranges: bytes\r\nContent-Type: audio/webm\r\n"
                                  "Content-Length: " + QByteArray::number(part.size()) + "\r\n\r\n");
                    sock->write(part);
                });
            }
        });
        ready_.release();
        exec();
    }

private:
    QByteArray body_;
    bool holdAll_ = false;
    quint16 port_ = 0;
    QSemaphore ready_;
};

// Serves one body with its whole length announced, but the bytes from `cut`
// to `tail` (past it a demuxer finds its index) never come: the connection
// stays open and silent, as a dead upstream does. cut 0: no request is ever
// answered.
class CutServer : public QThread {
public:
    CutServer(QByteArray body, qint64 cut, qint64 tail = -1)
        : body_(std::move(body)), cut_(cut), tail_(tail < 0 ? body_.size() : tail) {}
    ~CutServer() override { quit(); wait(); }
    quint16 port() { ready_.acquire(); ready_.release(); return port_; }

protected:
    void run() override {
        QTcpServer server;
        server.listen(QHostAddress::LocalHost);
        port_ = server.serverPort();
        QObject::connect(&server, &QTcpServer::newConnection, [&] {
            while (QTcpSocket* sock = server.nextPendingConnection()) {
                auto* buf = new QByteArray;
                QObject::connect(sock, &QTcpSocket::disconnected, sock, [sock, buf] {
                    delete buf; sock->deleteLater();
                });
                QObject::connect(sock, &QTcpSocket::readyRead, sock, [this, sock, buf] {
                    buf->append(sock->readAll());
                    if (!buf->contains("\r\n\r\n") || cut_ == 0) return;
                    const QRegularExpressionMatch m =
                        QRegularExpression(QStringLiteral("Range: bytes=(\\d+)-"),
                                           QRegularExpression::CaseInsensitiveOption)
                            .match(QString::fromLatin1(*buf));
                    buf->clear();
                    const qint64 from = m.hasMatch() ? m.captured(1).toLongLong() : 0;
                    const qint64 size = body_.size();
                    sock->write((m.hasMatch() ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes "
                                        + QByteArray::number(from) + "-" + QByteArray::number(size - 1)
                                        + "/" + QByteArray::number(size) + "\r\n"
                                      : QByteArray("HTTP/1.1 200 OK\r\n"))
                                + "Accept-Ranges: bytes\r\nContent-Type: video/webm\r\n"
                                  "Content-Length: " + QByteArray::number(size - from) + "\r\n\r\n");
                    if (from >= tail_) sock->write(body_.mid(from));
                    else if (from < cut_) sock->write(body_.mid(from, cut_ - from));
                });
            }
        });
        ready_.release();
        exec();
    }

private:
    QByteArray body_;
    qint64 cut_, tail_;
    quint16 port_ = 0;
    QSemaphore ready_;
};

// Serves one body over HTTP/1.1, either range-capable (seekable=true) or as a
// live unseekable stream with no Content-Length or Accept-Ranges.
class HttpAudioServer : public QThread {
public:
    HttpAudioServer(QByteArray body, QByteArray contentType, bool seekable = true)
        : body_(std::move(body)), contentType_(std::move(contentType)), seekable_(seekable) {}
    ~HttpAudioServer() override { quit(); wait(); }
    quint16 port() { ready_.acquire(); ready_.release(); return port_; }

protected:
    void run() override {
        QTcpServer server;
        server.listen(QHostAddress::LocalHost);
        port_ = server.serverPort();
        QObject::connect(&server, &QTcpServer::newConnection, [&] {
            while (QTcpSocket* sock = server.nextPendingConnection()) {
                auto* buf = new QByteArray;
                QObject::connect(sock, &QTcpSocket::disconnected, sock, [sock, buf] {
                    delete buf; sock->deleteLater();
                });
                QObject::connect(sock, &QTcpSocket::readyRead, sock, [this, sock, buf] {
                    buf->append(sock->readAll());
                    int end;
                    while ((end = buf->indexOf("\r\n\r\n")) >= 0) {
                        const QByteArray head = buf->left(end);
                        buf->remove(0, end + 4);
                        if (!seekable_) {
                            sock->write("HTTP/1.1 200 OK\r\nContent-Type: " + contentType_
                                        + "\r\nConnection: close\r\n\r\n");
                            sock->write(body_);
                            sock->disconnectFromHost();
                            return;
                        }
                        const QRegularExpressionMatch m =
                            QRegularExpression(QStringLiteral("Range: bytes=(\\d+)-(\\d*)"),
                                               QRegularExpression::CaseInsensitiveOption)
                                .match(QString::fromLatin1(head));
                        const qint64 size = body_.size();
                        const qint64 from = m.hasMatch() ? m.captured(1).toLongLong() : 0;
                        const qint64 to = (m.hasMatch() && !m.captured(2).isEmpty())
                            ? qMin(m.captured(2).toLongLong(), size - 1) : (size - 1);
                        if (m.hasMatch() && from >= size) {
                            sock->write("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */"
                                        + QByteArray::number(size) + "\r\nContent-Length: 0\r\n\r\n");
                            continue;
                        }
                        const QByteArray part = body_.mid(from, to - from + 1);
                        sock->write((m.hasMatch()
                                        ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes "
                                            + QByteArray::number(from) + "-" + QByteArray::number(to)
                                            + "/" + QByteArray::number(size) + "\r\n"
                                        : QByteArray("HTTP/1.1 200 OK\r\n"))
                                    + "Accept-Ranges: bytes\r\nContent-Type: " + contentType_
                                    + "\r\nContent-Length: " + QByteArray::number(part.size()) + "\r\n\r\n");
                        sock->write(part);
                    }
                });
            }
        });
        ready_.release();
        exec();
    }

private:
    QByteArray body_;
    QByteArray contentType_;
    bool seekable_ = true;
    quint16 port_ = 0;
    QSemaphore ready_;
};

// AudioEngine builds a real GStreamer pipeline. MELO_FAKE_SINK swaps the audio
// sink for a fakesink, so the engine IS constructible headlessly and its EQ
// state is tested on the real object. Balance stays at the PlayerState seam —
// the state the engine and the UI both read.
class TestAudioEngine : public QObject {
    Q_OBJECT

    // Fresh engine per test: EQ state is sticky by design, so sharing one would
    // let an earlier case's curve decide a later case's assertions.
    std::unique_ptr<AudioEngine> makeEngine() {
        return std::make_unique<AudioEngine>(queue_);
    }
    PcmQueue queue_;
    std::unique_ptr<QTemporaryDir> tempDir_;

    // a sine, 10 s unless asked for longer
    QString makeSeekFixture(int seconds = 10, const char* wave = "sine") {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(QStringLiteral("%1-%2.webm").arg(wave).arg(seconds));

        GError* error = nullptr;
        GstElement* writer = gst_parse_launch(qPrintable(QStringLiteral(
            "audiotestsrc num-buffers=%1 wave=%2 ! ").arg(seconds * 50).arg(wave) + QStringLiteral(
            "audio/x-raw,rate=48000,channels=2 ! opusenc ! webmmux ! "
            "filesink name=fixtureout")), &error);
        if (!writer) {
            if (error) g_error_free(error);
            return {};
        }
        GstElement* out = gst_bin_get_by_name(GST_BIN(writer), "fixtureout");
        g_object_set(out, "location", path.toUtf8().constData(), nullptr);
        gst_object_unref(out);
        gst_element_set_state(writer, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(writer);
        GstMessage* message = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND,
            (GstMessageType)(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = message && GST_MESSAGE_TYPE(message) == GST_MESSAGE_EOS;
        if (message) gst_message_unref(message);
        gst_object_unref(bus);
        gst_element_set_state(writer, GST_STATE_NULL);
        gst_object_unref(writer);
        if (error) g_error_free(error);
        return ok ? path : QString();
    }

    // Fragmented MP4/AAC (YouTube itag 140 layout), 12 s by default.
    QString makeFragmentedMp4Fixture(int seconds = 12) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(QStringLiteral("frag-%1.m4a").arg(seconds));
        if (QFile::exists(path)) return path;

        GError* error = nullptr;
        GstElement* writer = gst_parse_launch(qPrintable(QStringLiteral(
            "audiotestsrc num-buffers=%1 wave=sine ! audio/x-raw,rate=48000,channels=2 "
            "! avenc_aac ! aacparse ! mp4mux fragment-duration=1000 ! filesink name=fixtureout")
            .arg(seconds * 50)), &error);
        if (!writer) {
            if (error) g_error_free(error);
            return {};
        }
        GstElement* out = gst_bin_get_by_name(GST_BIN(writer), "fixtureout");
        g_object_set(out, "location", path.toUtf8().constData(), nullptr);
        gst_object_unref(out);
        gst_element_set_state(writer, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(writer);
        GstMessage* message = gst_bus_timed_pop_filtered(bus, 15 * GST_SECOND,
            (GstMessageType)(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = message && GST_MESSAGE_TYPE(message) == GST_MESSAGE_EOS;
        if (message) gst_message_unref(message);
        gst_object_unref(bus);
        gst_element_set_state(writer, GST_STATE_NULL);
        gst_object_unref(writer);
        if (error) g_error_free(error);
        return ok ? path : QString();
    }

    static bool have(const char* f) {
        GstElementFactory* e = gst_element_factory_find(f);
        if (e) gst_object_unref(e);
        return e != nullptr;
    }

    // 10 s at 25 fps: the moving ball, or noise (10 MB, so a cut lands far from the index)
    QString makeVideoFixture(bool noise = false) {
        if (!videoDir_) videoDir_ = std::make_unique<QTemporaryDir>();
        const QString path = videoDir_->filePath(noise ? QStringLiteral("noise.webm") : QStringLiteral("clip.webm"));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "videotestsrc num-buffers=250 pattern=%2 ! video/x-raw,width=160,height=90,framerate=25/1 "
            "! vp8enc deadline=1 %3 ! webmmux ! filesink location=\"%1\"")
            .arg(path, noise ? "snow" : "ball", noise ? "target-bitrate=8000000" : "")
            .toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);
        return ok ? path : QString();
    }

    // One MPEG-TS with H.264 and AAC muxed together: the single-pipeline video
    // path (SourceDeck::enableMuxedVideo). 10 s each.
    QString makeMuxedTsFixture() {
        if (!videoDir_) videoDir_ = std::make_unique<QTemporaryDir>();
        const QString path = videoDir_->filePath(QStringLiteral("muxed.ts"));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "mpegtsmux name=mux ! filesink location=\"%1\" "
            "videotestsrc num-buffers=250 pattern=ball ! video/x-raw,width=320,height=180,framerate=25/1 "
            "  ! openh264enc ! h264parse ! queue ! mux. "
            "audiotestsrc num-buffers=470 wave=sine ! audio/x-raw,rate=48000,channels=2 "
            "  ! avenc_aac ! aacparse ! queue ! mux.").arg(path).toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);
        return ok ? path : QString();
    }
    std::unique_ptr<QTemporaryDir> videoDir_;

    // 2 s of silence, then 4 s of a sine: the moment the sound starts is easy to find
    QString makeOnsetFixture() {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        const QString path = tempDir_->filePath(QStringLiteral("onset.wav"));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "concat name=c ! wavenc ! filesink location=\"%1\" "
            "audiotestsrc wave=silence num-buffers=100 samplesperbuffer=960 ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! c. "
            "audiotestsrc wave=sine num-buffers=200 samplesperbuffer=960 ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! c.")
            .arg(path).toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 10 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return ok ? path : QString();
    }


private slots:
    void initTestCase() {
        // no audio device in a unit test; MELO_TEST_DEVICE=1 plays to the default output instead
        if (!qEnvironmentVariableIsSet("MELO_TEST_DEVICE")) qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        // vp8dec over hardware decoders: NVDEC's exit handler waits for a decoder a dead stream still holds
        if (GstPluginFeature* f = GST_PLUGIN_FEATURE(gst_element_factory_find("vp8dec"))) {
            gst_plugin_feature_set_rank(f, GST_RANK_PRIMARY + 1000);
            gst_object_unref(f);
        }
    }

    // A Windows shared-mode device takes only its mix format; SteelSeries
    // Sonar's virtual devices run 8 channels at 96 kHz.
    void aDeviceThatTakesOnlyItsOwnFormatPlays_data() {
        QTest::addColumn<QString>("caps");
        QTest::newRow("7.1 at 96 kHz") << QStringLiteral(
            "audio/x-raw,format=F32LE,rate=96000,channels=8,channel-mask=(bitmask)0xc3f,layout=interleaved");
        QTest::newRow("stereo at 44.1 kHz") << QStringLiteral(
            "audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
        QTest::newRow("7.1, 24 bits in 32, at 96 kHz") << QStringLiteral(
            "audio/x-raw,format=S24_32LE,rate=96000,channels=8,channel-mask=(bitmask)0xc3f,layout=interleaved");
        QTest::newRow("7.1 at 48 kHz") << QStringLiteral(
            "audio/x-raw,format=S32LE,rate=48000,channels=8,channel-mask=(bitmask)0xc3f,layout=interleaved");
        QTest::newRow("mono at 48 kHz") << QStringLiteral(
            "audio/x-raw,format=F32LE,rate=48000,channels=1,layout=interleaved");
    }
    void aDeviceThatTakesOnlyItsOwnFormatPlays() {
        QFETCH(QString, caps);
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        qputenv("MELO_FAKE_SINK_CAPS", caps.toUtf8());
        auto eng = makeEngine();
        qunsetenv("MELO_FAKE_SINK_CAPS");
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0 || !errors.isEmpty(), 6000);
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // A track that starts past silence or a SponsorBlock range starts there, hard cut or crossfade.
    void aTrackStartsAtItsFirstAudibleMoment() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture, QStringLiteral("A"), 4.0);
        // the deck plays from 4 s: no position between its first buffer and 4 s is ever played
        QElapsedTimer t;
        t.start();
        while (eng->position() < 4.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("played %1 s before the start").arg(eng->position())));
            QTest::qWait(10);
        }
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 4.3, 3000);
        // the incoming deck fades in from 6 s; its position is what the engine reports
        eng->crossfadeTo(fixture, 1.0, QStringLiteral("B"), 6.0);
        t.restart();
        while (eng->position() < 6.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("faded in at %1 s").arg(eng->position())));
            QTest::qWait(10);
        }
        QVERIFY(eng->position() >= 6.0);
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // Fragmented MP4 (YouTube itag 140) over HTTP: a crossfade with skipStart > 0
    // and later user scrubs must seek via pull mode instead of refusing and stalling.
    void aFragmentedMp4SeeksOverHttpOnCrossfadeAndScrub() {
        if (!have("avenc_aac") || !have("aacparse") || !have("mp4mux")
            || !have("qtdemux") || !have("souphttpsrc"))
            QSKIP("avenc_aac/aacparse/mp4mux/qtdemux/souphttpsrc missing");
        const QString webm = makeSeekFixture();
        const QString mp4 = makeFragmentedMp4Fixture(12);
        QVERIFY2(!webm.isEmpty() && !mp4.isEmpty(), "could not create test fixtures");
        QFile f(mp4);
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/mp4"), /*seekable=*/true);
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/itag140.m4a").arg(server.port());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(webm, QStringLiteral("A"));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 5000);

            eng->crossfadeTo(url, 1.0, QStringLiteral("B"), 2.0);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() >= 2.0 || !errors.isEmpty(), 6000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
            // Must keep advancing past the 1 s fade rather than stalling on the first buffer.
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 3.2 || !errors.isEmpty(), 5000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));

            eng->seekTo(7.0);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 7.3 || !errors.isEmpty(), 5000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));

            eng->seekTo(3.0);
            QTRY_VERIFY_WITH_TIMEOUT((eng->position() >= 3.3 && eng->position() < 5.0) || !errors.isEmpty(), 5000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        }
        SourceDeck::joinAllTeardowns();
    }

    // A seek on an unseekable stream (live radio) must leave playback moving
    // with no pipeline error and no mixer stall.
    void aRefusedSeekDoesNotStallPlayback() {
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        const QString webm = makeSeekFixture();
        QVERIFY2(!webm.isEmpty(), "could not create the WebM/Opus fixture");
        QFile f(webm);
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/webm"), /*seekable=*/false);
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/live.webm").arg(server.port());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(url, QStringLiteral("L"));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.6, 5000);
            const double before = eng->position();
            eng->seekTo(5.0);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > before + 0.5 || !errors.isEmpty(), 4000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        }
        SourceDeck::joinAllTeardowns();
    }

    // A start found after the load but before the first audio: the deck starts there, nothing before it plays.
    void aStartRaisedBeforeTheFirstAudioIsWhereItStarts() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture, QStringLiteral("A"));
        QVERIFY(eng->raiseStart(4.0));
        QElapsedTimer t;
        t.start();
        while (eng->position() < 4.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("played %1 s before the start").arg(eng->position())));
            QTest::qWait(10);
        }
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 4.3, 3000);
        // once it has played, the start is the coordinator's seek to make
        QVERIFY(!eng->raiseStart(6.0));

        eng->crossfadeTo(fixture, 1.0, QStringLiteral("B"));
        QVERIFY(eng->raiseStart(6.0));
        t.restart();
        while (eng->position() < 6.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("faded in at %1 s").arg(eng->position())));
            QTest::qWait(10);
        }
        QVERIFY(eng->position() >= 6.0);
        QTRY_VERIFY_WITH_TIMEOUT(!eng->raiseStart(8.0), 3000);   // fading in: too late
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // A sink that will not start gives way to the next one on the following track.
    void aSinkThatWillNotStartIsReplaced() {
        if (!have("fakeaudiosink")) QSKIP("fakeaudiosink missing");
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        qputenv("MELO_FAKE_SINK_FAILS", "1");
        qputenv("MELO_SINK_FALLBACKS", "fakesink,fakeaudiosink");
        auto eng = makeEngine();
        qunsetenv("MELO_FAKE_SINK_FAILS");
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(!errors.isEmpty(), 5000);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        QCOMPARE(errors.size(), 1);
        qunsetenv("MELO_SINK_FALLBACKS");
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // A new device mid-track: the track plays on from where it was, on the new sink.
    void aDeviceChosenMidTrackTakesOverWithoutLosingThePlace() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.5, 6000);
        const double before = eng->position();
        GstElement* old = eng->audibleSink();

        CountingSink a(CountingSink::fake());
        QVERIFY(eng->useOutput(a.el));
        QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
        QCOMPARE(eng->outputDevice(), a.el);
        QVERIFY(GST_OBJECT_PARENT(eng->audibleSink()) != nullptr);
        QTRY_VERIFY_WITH_TIMEOUT(a.buffers->load() > 20, 3000);
        QVERIFY(eng->position() >= before);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > before + 0.5, 3000);
        QVERIFY(eng->audibleSink() != old);

        // a device that takes one format only: the branch converts for it
        GstElement* s16 = gst_element_factory_make("appsink", nullptr);
        GstCaps* caps = gst_caps_from_string("audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
        g_object_set(s16, "caps", caps, "sync", TRUE, "max-buffers", 1u, "drop", TRUE, nullptr);
        gst_caps_unref(caps);
        CountingSink b(s16);
        const double mid = eng->position();
        QVERIFY(eng->useOutput(b.el));
        QTRY_VERIFY_WITH_TIMEOUT(b.buffers->load() > 20, 3000);
        QVERIFY(GST_OBJECT_PARENT(GST_OBJECT_PARENT(a.el)) == nullptr);   // the old sink left the pipeline
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > mid + 0.5, 3000);

        // back to the system default
        QVERIFY(eng->useOutput(nullptr));
        QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
        QVERIFY(eng->outputDevice() != b.el);
        const double last = eng->position();
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > last + 0.5, 3000);
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // Paused, the device changes at once in the setting and on the next buffer in the sink.
    void aDeviceChosenWhilePausedPlaysOnResume() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        eng->setPaused(true);
        QTest::qWait(200);
        const double held = eng->position();
        CountingSink a(CountingSink::fake());
        QVERIFY(eng->useOutput(a.el));
        QTest::qWait(200);
        QVERIFY(std::abs(eng->position() - held) < 0.25);
        eng->setPaused(false);
        QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
        QCOMPARE(eng->outputDevice(), a.el);
        QTRY_VERIFY_WITH_TIMEOUT(a.buffers->load() > 20, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > held + 0.5, 3000);
        QVERIFY(errors.isEmpty());
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // Chosen before anything plays: the first track starts on it.
    void aDeviceChosenBeforePlayingIsWhereTheFirstTrackPlays() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        CountingSink a(CountingSink::fake());
        QVERIFY(eng->useOutput(a.el));
        QVERIFY(!eng->outputSwapPending());
        QCOMPARE(eng->outputDevice(), a.el);
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        QVERIFY(a.buffers->load() > 0);
        QVERIFY(errors.isEmpty());
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // A device that will not open leaves the output where it was.
    void aDeviceThatWillNotOpenKeepsTheCurrentOutput() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        GstElement* before = eng->audibleSink();
        GstElement* bad = CountingSink::fake();
        gst_util_set_object_arg(G_OBJECT(bad), "state-error", "null-to-ready");
        QVERIFY(!eng->useOutput(bad));
        QVERIFY(!eng->outputSwapPending());
        QCOMPARE(eng->audibleSink(), before);
        const double at = eng->position();
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    void seekCannotDeadlockTheMixerBranch() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->duration() > 5.0, 5000);

        // A flushing seek can leave the decoder's multiqueue task blocked
        // inside audiomixer while the GUI thread waits for that same task to
        // pause. Repeated seeks against WebM/Opus exercise that demuxer,
        // decoder and multiqueue stack.
        for (int i = 0; i < 20; ++i) {
            QElapsedTimer elapsed;
            elapsed.start();
            eng->seekTo(0.25 + (i % 8));
            QVERIFY2(elapsed.elapsed() < 1000,
                     qPrintable(QStringLiteral("seek %1 blocked for %2 ms")
                                .arg(i).arg(elapsed.elapsed())));
            QTest::qWait(10);
        }
    }

    // A muxed stream whose picture is not wanted drops the compressed video at
    // the gate, so its branch decoder never prerolls. The branch must not hold
    // the deck's async state change, or the audio sink waits in preroll forever
    // and no audio plays at all.
    void aMuxedStreamPlaysAudioWithVideoOff() {
        if (!have("mpegtsmux") || !have("openh264enc") || !have("avenc_aac")
            || !have("h264parse") || !have("aacparse") || !have("tsdemux"))
            QSKIP("mpegtsmux/openh264enc/avenc_aac/h264parse/aacparse/tsdemux missing");
        const QString fixture = makeMuxedTsFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the muxed H.264/AAC TS fixture");
        const QString url = QUrl::fromLocalFile(fixture).toString();
        auto eng = makeEngine();
        eng->setVideoWanted(false);
        eng->setMuxedVideo(url);
        eng->loadTrack(url);
        // Steady audio progress past a second: a stalled branch freezes it at
        // the first buffer (~0.1 s).
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        SourceDeck::joinAllTeardowns();
        VideoDeck::joinAllTeardowns();
    }

    // A seek whose request is never answered is asked again after the limit,
    // for the newest target, instead of waiting forever.
    void aSeekIntoADeadStreamIsAskedAgain() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        QFile f(fixture);
        QVERIFY(f.open(QIODevice::ReadOnly));
        StallingServer server(f.readAll());
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/seek.webm").arg(server.port());
        {
            auto eng = makeEngine();
            eng->setSeekTimeoutMs(1500);
            eng->loadTrack(url);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.0, 5000);

            eng->seekTo(6.0);
            QVERIFY(eng->seekPending());
            eng->seekTo(7.0);   // coalesced behind the first
            QTest::qWait(500);
            QVERIFY(eng->seekPending());

            QTRY_VERIFY_WITH_TIMEOUT(!eng->seekPending(), 6000);
            QVERIFY(server.requests.loadRelaxed() >= 3);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 6.9, 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    // A replacement deck that gets no data either reports the track once,
    // instead of being replaced again.
    void aStalledReplacementReportsOnce() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        QFile f(fixture);
        QVERIFY(f.open(QIODevice::ReadOnly));
        StallingServer server(f.readAll(), /*holdAll=*/true);
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/seek.webm").arg(server.port());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->setSeekTimeoutMs(1000);
            eng->loadTrack(url);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.0, 5000);
            eng->seekTo(6.0);
            QTRY_COMPARE_WITH_TIMEOUT(errors.count(), 1, 5000);
            QCOMPARE(errors.at(0).at(0).toString(), QStringLiteral("stream stalled"));
            QTest::qWait(2500);
            QCOMPARE(errors.count(), 1);
            QCOMPARE(server.requests.loadRelaxed(), 3);   // one replacement, no loop
        }
        SourceDeck::joinAllTeardowns();
    }

    // A seek to the end lands on the end: the track ends once, and the seek is
    // not taken for a stalled stream.
    void aSeekToTheEndEndsTheTrack() {
        // 5 s of 16-bit mono silence at 22.05 kHz: a WAV ends a seek to its length without a buffer
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        const QString fixture = tempDir_->filePath(QStringLiteral("five.wav"));
        {
            QFile f(fixture);
            QVERIFY(f.open(QIODevice::WriteOnly));
            const quint32 rate = 22050, bytes = rate * 2 * 5;
            QDataStream d(&f);
            d.setByteOrder(QDataStream::LittleEndian);
            f.write("RIFF"); d << quint32(36 + bytes); f.write("WAVEfmt ");
            d << quint32(16) << quint16(1) << quint16(1) << rate << quint32(rate * 2) << quint16(2) << quint16(16);
            f.write("data"); d << bytes;
            f.write(QByteArray(int(bytes), '\0'));
        }
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->setSeekTimeoutMs(1000);
            eng->loadTrack(fixture);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 5000);
            eng->seekTo(5.0);
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 3000);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->seekPending(), 1000);
            QTest::qWait(2500);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
            QCOMPARE(ended.count(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    // An error from a deck that is fading out belongs to the track that ended,
    // not to the one now playing.
    void anErrorOnARetiringDeckIsNotTheCurrentTracks() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        // The broken deck posts its error now; it is dispatched only once the
        // two fades below have made it a retiring deck.
        eng->loadTrack(QStringLiteral("file:///nonexistent-retiring.opus"), QStringLiteral("A"));
        eng->crossfadeTo(fixture, 4.0, QStringLiteral("B"));
        eng->crossfadeTo(fixture, 4.0, QStringLiteral("C"));
        QTest::qWait(1000);
        QCOMPARE(errors.count(), 0);
        QVERIFY(eng->pipelinePlaying());

        // control: the same error on the current deck does report
        eng->loadTrack(QStringLiteral("file:///nonexistent-current.opus"), QStringLiteral("D"));
        QTRY_VERIFY_WITH_TIMEOUT(errors.count() > 0, 3000);
        SourceDeck::joinAllTeardowns();
    }

    // Picking a track while paused, with crossfade on, must start the
    // pipeline. Marking the engine playing over a paused pipeline gives
    // silence with the play button lit, and play then does nothing.
    void crossfadeFromPauseStartsThePipeline() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->duration() > 5.0, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        eng->setPaused(true);
        QTRY_VERIFY_WITH_TIMEOUT(!eng->pipelinePlaying(), 5000);

        eng->crossfadeTo(fixture, 2.0);
        QVERIFY(!eng->paused());
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
    }

    // A pause before the incoming deck's first buffer holds the fade; it runs once playing again
    void aFadeWaitsOutAPause() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->duration() > 5.0, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        eng->crossfadeTo(fixture, 4.0);
        eng->setPaused(true);
        QTest::qWait(1000);
        QCOMPARE(eng->fadeProgress(), 0.0);
        eng->setPaused(false);
        QTRY_VERIFY_WITH_TIMEOUT(eng->fadeProgress() > 0.05, 5000);
    }

    // A fade held by a pause, then a hard cut: the new track never fades out on a later pause and play
    void aHardCutDropsAHeldFade() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        eng->crossfadeTo(fixture, 4.0);
        eng->setPaused(true);
        QTest::qWait(1000);
        eng->loadTrack(fixture, QStringLiteral("C"));
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        eng->setPaused(true);
        eng->setPaused(false);
        QTest::qWait(500);
        QCOMPARE(eng->fadeProgress(), 0.0);
        QVERIFY(eng->hasDeck());
    }

    // Pause right as a crossfade's deck joins: the audio holds, it does not play on under a paused button
    void pauseHoldsAJoiningCrossfade() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->duration() > 5.0 && eng->position() > 0.5, 5000);
        eng->crossfadeTo(fixture, 4.0, QStringLiteral("B"));
        eng->setPaused(true);
        QTest::qWait(300);
        const double at = eng->position();
        QTest::qWait(1000);
        QVERIFY2(qAbs(eng->position() - at) < 0.1, qPrintable(QString("moved %1 s").arg(eng->position() - at)));
        QVERIFY(!eng->pipelinePlaying());
        eng->setPaused(false);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.3, 5000);
        SourceDeck::joinAllTeardowns();
    }

    // A hard cut, from pause or from playing, starts from silence: none of the
    // old track's buffered audio reaches the sink. B is digital silence, so any
    // loud sample after the switch is A's.
    void aHardCutPlaysNoneOfTheOldTrack() {
        const QString tone = makeSeekFixture(10, "sine");
        const QString silence = makeSeekFixture(10, "silence");
        QVERIFY2(!tone.isEmpty() && !silence.isEmpty(), "could not create the fixtures");
        // MELO_HARDCUT_REPEAT=N cuts from playing N times, for the race between a cut and the mixer
        QList<const char*> hows{"paused", "paused via stop"};
        for (int i = qMax(1, qEnvironmentVariableIntValue("MELO_HARDCUT_REPEAT")); i > 0; --i) hows << "playing";
        for (const char* how : hows) {
            const bool fromPause = qstrcmp(how, "playing") != 0;
            auto eng = makeEngine();
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
            QTest::qWait(500);
            if (fromPause) {
                eng->setPaused(true);
                QTRY_VERIFY_WITH_TIMEOUT(!eng->pipelinePlaying(), 5000);
                QTest::qWait(200);
            }

            struct Seen { bool isFloat = true; std::atomic<bool> armed{false}; std::atomic<int> loud{0}, buffers{0}; } seen;
            GstPad* pad = gst_element_get_static_pad(eng->audibleSink(), "sink");
            QVERIFY(pad);
            if (GstCaps* caps = gst_pad_get_current_caps(pad)) {
                const gchar* fmt = gst_structure_get_string(gst_caps_get_structure(caps, 0), "format");
                seen.isFloat = !fmt || g_str_has_prefix(fmt, "F32");
                gst_caps_unref(caps);
            }
            const gulong probe = gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER,
                [](GstPad*, GstPadProbeInfo* info, gpointer user) {
                    auto* s = static_cast<Seen*>(user);
                    if (!s->armed) return GST_PAD_PROBE_OK;
                    GstMapInfo m;
                    GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
                    if (gst_buffer_map(b, &m, GST_MAP_READ)) {
                        bool loud = false;
                        if (s->isFloat) {
                            const float* f = reinterpret_cast<const float*>(m.data);
                            for (gsize i = 0; i < m.size / sizeof(float) && !loud; ++i) loud = std::fabs(f[i]) > 0.01f;
                        } else {
                            const gint16* p = reinterpret_cast<const gint16*>(m.data);
                            for (gsize i = 0; i < m.size / sizeof(gint16) && !loud; ++i) loud = std::abs(p[i]) > 327;
                        }
                        if (loud) s->loud++;
                        gst_buffer_unmap(b, &m);
                    }
                    s->buffers++;
                    return GST_PAD_PROBE_OK;
                }, &seen, nullptr);
            if (qstrcmp(how, "paused via stop") == 0) eng->stop();
            eng->loadTrack(silence);
            // armed once the cut has returned: a buffer before it is still A playing
            seen.armed = true;
            QTRY_VERIFY_WITH_TIMEOUT(seen.buffers > 50, 5000);
            gst_pad_remove_probe(pad, probe);
            gst_object_unref(pad);
            QVERIFY2(seen.loud == 0, qPrintable(QStringLiteral("%1 of the old track's buffers played after a cut from %2")
                                                .arg(seen.loud.load()).arg(how)));
        }
    }

    // A mixer app (pavucontrol, a desktop's per-app volume) sets the sink
    // stream itself: the engine takes that volume and a cut keeps it. Its own
    // sets are not reported back.
    void aVolumeSetOutsideMeloSurvivesACut() {
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        auto eng = makeEngine();
        QSignalSpy outside(eng.get(), &AudioEngine::volumeChangedOutside);
        eng->setMasterVolume(0.8);
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        GstObject* bin = gst_element_get_parent(eng->audibleSink());
        GstElement* stream = gst_bin_get_by_name(GST_BIN(bin), "fbvol");
        gst_object_unref(bin);
        QVERIFY(stream);
        QTest::qWait(100);
        QCOMPARE(outside.count(), 0);

        // the sound server reports on its own thread
        std::thread([stream] { g_object_set(stream, "volume", 0.125, nullptr); }).join();
        QTRY_COMPARE_WITH_TIMEOUT(outside.count(), 1, 2000);
        QVERIFY(std::abs(outside.at(0).at(0).toDouble() - 0.5) < 0.002);
        QVERIFY(std::abs(eng->masterVolume() - 0.5) < 0.002);

        eng->setPaused(true);
        QTRY_VERIFY_WITH_TIMEOUT(!eng->pipelinePlaying(), 5000);
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        gdouble gain = 0;
        g_object_get(stream, "volume", &gain, nullptr);
        QVERIFY2(std::abs(gain - 0.125) < 1e-6, qPrintable(QStringLiteral("the cut set the stream to %1").arg(gain)));

        eng->setMasterVolume(0.3);
        QTest::qWait(100);
        QCOMPARE(outside.count(), 1);
        gst_object_unref(stream);
    }

    // A track that ends on its own plays its last buffers before the next one:
    // only a cut drops them.
    void aTrackThatEndsPlaysItsTail() {
        const QString tone = makeSeekFixture(1, "sine");
        const QString silence = makeSeekFixture(10, "silence");
        QVERIFY(!tone.isEmpty() && !silence.isEmpty());
        auto eng = makeEngine();
        std::atomic<int> loud{0};
        std::atomic<bool> armed{false};
        GstPad* pad = gst_element_get_static_pad(eng->audibleSink(), "sink");
        struct Ctx { std::atomic<int>* loud; std::atomic<bool>* armed; } ctx{&loud, &armed};
        const gulong probe = gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad* p, GstPadProbeInfo* info, gpointer user) {
                auto* c = static_cast<Ctx*>(user);
                if (!*c->armed) return GST_PAD_PROBE_OK;
                bool isFloat = true;
                if (GstCaps* caps = gst_pad_get_current_caps(p)) {
                    const gchar* fmt = gst_structure_get_string(gst_caps_get_structure(caps, 0), "format");
                    isFloat = !fmt || g_str_has_prefix(fmt, "F32");
                    gst_caps_unref(caps);
                }
                GstMapInfo m;
                GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
                if (gst_buffer_map(b, &m, GST_MAP_READ)) {
                    bool hit = false;
                    if (isFloat) {
                        const float* f = reinterpret_cast<const float*>(m.data);
                        for (gsize i = 0; i < m.size / sizeof(float) && !hit; ++i) hit = std::fabs(f[i]) > 0.01f;
                    } else {
                        const gint16* q = reinterpret_cast<const gint16*>(m.data);
                        for (gsize i = 0; i < m.size / sizeof(gint16) && !hit; ++i) hit = std::abs(q[i]) > 327;
                    }
                    gst_buffer_unmap(b, &m);
                    if (hit) (*c->loud)++;
                }
                return GST_PAD_PROBE_OK;
            }, &ctx, nullptr);
        connect(eng.get(), &AudioEngine::trackEnded, this, [&] { armed = true; eng->loadTrack(silence); });
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(armed, 5000);
        QTest::qWait(500);
        gst_pad_remove_probe(pad, probe);
        gst_object_unref(pad);
        QVERIFY2(loud > 0, "the ended track's last buffers were dropped");
    }

    // A track that ended with nothing after it, left there, plays again from a
    // seek back: the mixer's position froze at the end while the clock ran on
    void aSeekBackLongAfterTheEndPlaysAgain() {
        const QString tone = makeSeekFixture(2, "sine");
        QVERIFY(!tone.isEmpty());
        auto eng = makeEngine();
        std::atomic<int> loud{0};
        std::atomic<bool> armed{false};
        GstPad* pad = gst_element_get_static_pad(eng->audibleSink(), "sink");
        struct Ctx { std::atomic<int>* loud; std::atomic<bool>* armed; } ctx{&loud, &armed};
        const gulong probe = gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER,
            [](GstPad* p, GstPadProbeInfo* info, gpointer user) {
                auto* c = static_cast<Ctx*>(user);
                if (!*c->armed) return GST_PAD_PROBE_OK;
                bool isFloat = true;
                if (GstCaps* caps = gst_pad_get_current_caps(p)) {
                    const gchar* fmt = gst_structure_get_string(gst_caps_get_structure(caps, 0), "format");
                    isFloat = !fmt || g_str_has_prefix(fmt, "F32");
                    gst_caps_unref(caps);
                }
                GstMapInfo m;
                GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
                if (gst_buffer_map(b, &m, GST_MAP_READ)) {
                    bool hit = false;
                    if (isFloat) {
                        const float* f = reinterpret_cast<const float*>(m.data);
                        for (gsize i = 0; i < m.size / sizeof(float) && !hit; ++i) hit = std::fabs(f[i]) > 0.01f;
                    } else {
                        const gint16* q = reinterpret_cast<const gint16*>(m.data);
                        for (gsize i = 0; i < m.size / sizeof(gint16) && !hit; ++i) hit = std::abs(q[i]) > 327;
                    }
                    gst_buffer_unmap(b, &m);
                    if (hit) (*c->loud)++;
                }
                return GST_PAD_PROBE_OK;
            }, &ctx, nullptr);
        QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
        eng->loadTrack(tone);
        QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 6000);
        QTest::qWait(4000);   // sitting at the end
        armed = true;
        eng->seekTo(0.2);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.8, 4000);
        // 1.8 s were left: none of it dropped as late, so it is still playing 1.2 s on
        QTest::qWait(1200);
        QCOMPARE(ended.count(), 1);
        QVERIFY2(loud > 20, qPrintable(QStringLiteral("%1 audible buffers").arg(loud.load())));
        gst_pad_remove_probe(pad, probe);
        gst_object_unref(pad);
    }

    // Play pressed on a track that ended and was left there starts at once
    void aPlayLongAfterTheEndStartsAtOnce() {
        const QString tone = makeSeekFixture(2, "sine");
        QVERIFY(!tone.isEmpty());
        auto eng = makeEngine();
        QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
        eng->loadTrack(tone);
        QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 6000);
        QTest::qWait(4000);   // sitting at the end
        QElapsedTimer t;
        t.start();
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 4000);
        QVERIFY2(t.elapsed() < 1500, qPrintable(QStringLiteral("0.5 s in after %1 ms").arg(t.elapsed())));
        QTest::qWait(800);
        QCOMPARE(ended.count(), 1);
    }

    // The stream's mute is the user's: one set in a mixer app during play is
    // still set after the track ends into the next.
    void aMixerMuteSurvivesATrackChange() {
        const QString tone = makeSeekFixture(1, "sine");
        QVERIFY(!tone.isEmpty());
        auto eng = makeEngine();
        GstObject* bin = gst_element_get_parent(eng->audibleSink());
        GstElement* stream = gst_bin_get_by_name(GST_BIN(bin), "fbvol");
        gst_object_unref(bin);
        QVERIFY(stream);
        bool ended = false;
        connect(eng.get(), &AudioEngine::trackEnded, this, [&] { ended = true; eng->loadTrack(tone); });
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        std::thread([stream] { g_object_set(stream, "mute", TRUE, nullptr); }).join();
        QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
        QTest::qWait(500);
        gboolean mute = FALSE;
        g_object_get(stream, "mute", &mute, nullptr);
        QVERIFY2(mute, "the track change unmuted the stream");
        gst_object_unref(stream);
    }

    void balanceClampsAndNotifies() {
        PlayerState s;
        QSignalSpy spy(&s, &PlayerState::balanceChanged);
        QCOMPARE(s.balance(), 0.0);          // centre by default
        s.setBalance(0.5);
        QCOMPARE(s.balance(), 0.5);
        QCOMPARE(spy.count(), 1);
        s.setBalance(0.5);                    // idempotent: no second signal
        QCOMPARE(spy.count(), 1);
        s.setBalance(-3.0);                   // clamped, not stored raw
        QCOMPARE(s.balance(), -1.0);
        s.setBalance(3.0);
        QCOMPARE(s.balance(), 1.0);
        // A range clamp alone does not filter non-finite input — qBound(-1, NaN,
        // 1) silently yields -1 — so balance must hold its prior 1.0 and stay
        // quiet: non-finite is rejected, not clamped.
        const int before = spy.count();
        s.setBalance(qQNaN());
        QCOMPARE(s.balance(), 1.0);
        QCOMPARE(spy.count(), before);
        s.setBalance(-qInf());
        QCOMPARE(s.balance(), 1.0);
        QCOMPARE(spy.count(), before);
    }

    // setEqBand (EqWindow.qml, applyEqConfig) and eqBands() (MeloUi.eq.bands)
    // share only the engine's state, so a reader with a private shadow array
    // fails.
    void eqBandsReadBackWritesFromAnotherPath() {
        auto eng = makeEngine();
        const auto flat = eng->eqBands();
        QCOMPARE(flat.size(), size_t(10));
        for (double db : flat) QCOMPARE(db, 0.0);

        eng->setEqBand(0, -6.0);
        eng->setEqBand(3, 6.5);
        eng->setEqBand(9, 12.0);

        const auto curve = eng->eqBands();
        QCOMPARE(curve[0], -6.0);
        QCOMPARE(curve[3], 6.5);
        QCOMPARE(curve[9], 12.0);
        QCOMPARE(curve[5], 0.0);     // untouched bands stay flat

        // ...and what it reports is what the audio is doing. Read the same ten
        // values back off equalizer-10bands itself: a setter that stored the dB
        // but never reached the element would pass every assertion above.
        const auto onTheElement = eng->eqBandGains();
        for (int i = 0; i < 10; ++i)
            QVERIFY2(std::fabs(onTheElement[i] - curve[i]) < 1e-9,
                     qPrintable(QStringLiteral("band%1: element %2, reported %3")
                                .arg(i).arg(onTheElement[i]).arg(curve[i])));
    }

    // Catches a clamp-only guard: std::clamp(NaN, -24.0, 12.0) returns NaN, so
    // without an isfinite() check first NaN lands in the reported curve AND in
    // the equalizer's filter coefficients, which silences the output.
    void eqBandClampsAndRejectsNonFinite() {
        auto eng = makeEngine();
        eng->setEqBand(1, 99.0);
        QCOMPARE(eng->eqBands()[1], 12.0);
        eng->setEqBand(2, -99.0);
        QCOMPARE(eng->eqBands()[2], -24.0);

        eng->setEqBand(4, 3.0);
        eng->setEqBand(4, qQNaN());          // rejected, not clamped
        QCOMPARE(eng->eqBands()[4], 3.0);
        eng->setEqBand(4, qInf());
        QCOMPARE(eng->eqBands()[4], 3.0);
    }

    void eqBandIgnoresOutOfRangeIndex() {
        auto eng = makeEngine();
        eng->setEqBand(-1, 9.0);
        eng->setEqBand(10, 9.0);
        for (double db : eng->eqBands()) QCOMPARE(db, 0.0);
    }

    // Preamp is stored and reported in dB — what a Winamp UI shows, and the same
    // unit setEqBand already takes. Winamp's slider is +-12 dB.
    void preampStoresDbClampsAndRejectsNonFinite() {
        auto eng = makeEngine();
        QCOMPARE(eng->preamp(), 0.0);        // unity by default
        eng->setPreamp(6.0);
        QCOMPARE(eng->preamp(), 6.0);
        eng->setPreamp(30.0);
        QCOMPARE(eng->preamp(), 12.0);
        eng->setPreamp(-30.0);
        QCOMPARE(eng->preamp(), -12.0);
        eng->setPreamp(qQNaN());             // rejected, not clamped
        QCOMPARE(eng->preamp(), -12.0);
        eng->setPreamp(-qInf());
        QCOMPARE(eng->preamp(), -12.0);
    }

    // The preamp stage is discovered by name out of the parse-launch string, so
    // a name that does not match leaves it null and setPreamp() silently does
    // nothing while preamp() keeps reporting dB. -1 here means no stage. This
    // also pins the dB -> linear conversion to the RIGHT element.
    void preampReachesItsVolumeElement() {
        auto eng = makeEngine();
        QVERIFY2(eng->preampLinearGain() >= 0, "no volume(preamp) stage in the pipeline");
        QCOMPARE(eng->preampLinearGain(), 1.0);          // 0 dB is unity, not 0
        eng->setPreamp(6.0);
        QVERIFY(std::fabs(eng->preampLinearGain() - 1.99526231) < 1e-6);
        eng->setPreamp(-12.0);
        QVERIFY(std::fabs(eng->preampLinearGain() - 0.25118864) < 1e-6);
        eng->setPreamp(99.0);                            // clamp reaches the audio
        QVERIFY(std::fabs(eng->preampLinearGain() - 3.98107171) < 1e-6);
    }

    // Why the preamp needs its OWN element. equalizer-10bands exposes
    // band0..band9 and nothing else that is a gain — there is no overall level
    // to ride. If a future GStreamer adds one, this fails and the extra `volume`
    // element gets reconsidered deliberately rather than by accident.
    void equalizerHasNoOverallGainProperty() {
        GstElement* eq = gst_element_factory_make("equalizer-10bands", nullptr);
        if (!eq) QSKIP("equalizer-10bands unavailable (gst-plugins-good)");
        GObjectClass* k = G_OBJECT_GET_CLASS(eq);
        for (const char* name : { "gain", "volume", "preamp", "level", "master" })
            QVERIFY2(g_object_class_find_property(k, name) == nullptr, name);
        for (int i = 0; i < 10; ++i) {
            const QByteArray p = QByteArrayLiteral("band") + QByteArray::number(i);
            GParamSpec* ps = g_object_class_find_property(k, p.constData());
            QVERIFY2(ps, p.constData());
            // Double, so g_object_set collects a double: an integer LITERAL
            // (band0, 0 instead of 0.0) would corrupt the value.
            QCOMPARE(ps->value_type, G_TYPE_DOUBLE);
        }
        gst_object_unref(eq);
    }

    // `volume` takes a linear multiplier (1.0 = unity): dB written in would
    // make 0 dB silence, and db/10 (power) doubles every boost. A real element
    // checks the unit and the varargs spelling.
    void preampDbBecomesLinearGainOnARealVolumeElement() {
        GstElement* vol = gst_element_factory_make("volume", nullptr);
        if (!vol) QSKIP("volume element unavailable (gst-plugins-base)");
        GParamSpec* ps = g_object_class_find_property(G_OBJECT_GET_CLASS(vol), "volume");
        QVERIFY(ps);
        QCOMPARE(ps->value_type, G_TYPE_DOUBLE);

        const struct { double db, linear; } cases[] = {
            {   0.0, 1.0        },
            {   6.0, 1.99526231 },
            {  12.0, 3.98107171 },
            { -12.0, 0.25118864 },
        };
        for (const auto& c : cases) {
            const double lin = dbToLinearGain(c.db);
            QVERIFY2(std::fabs(lin - c.linear) < 1e-6, qPrintable(QString::number(c.db)));
            g_object_set(vol, "volume", lin, nullptr);
            gdouble back = -1;
            g_object_get(vol, "volume", &back, nullptr);
            QVERIFY2(std::fabs(back - c.linear) < 1e-6, qPrintable(QString::number(c.db)));
        }
        // +12 dB must stay inside the element's 0..10 range, or the property
        // silently clamps and the top of the slider does nothing.
        QVERIFY(dbToLinearGain(12.0) <= G_PARAM_SPEC_DOUBLE(ps)->maximum);
        gst_object_unref(vol);
    }

    // Frames are picked for what is heard: the mixer position less the output lead.
    void theVideoTrailsTheMixerByTheOutputLead() {
        AudioEngine e(queue_);
        const double out = e.outputLatencySeconds();
        QVERIFY2(out >= 0.04 - 1e-9 && out <= 0.3, qPrintable(QString::number(out)));
        QCOMPARE(e.videoLeadSeconds(), out);
        e.setVideoSyncMs(100);
        QVERIFY(std::abs(e.videoLeadSeconds() - (out + 0.1)) < 1e-9);
        QVERIFY(std::abs(e.videoPositionFor(10.0) - (10.0 - out - 0.1)) < 1e-9);
        QCOMPARE(e.videoPositionFor(0.05), 0.0);
        e.setVideoSyncMs(-500);
        QVERIFY(e.videoLeadSeconds() < 0);
        QVERIFY(e.videoPositionFor(0.0) >= 0.0);
        QVERIFY(std::abs(e.videoPositionFor(10.0) - (10.0 - out + 0.5)) < 1e-9);
    }

    // A linked video's audio delay: positive shows the picture that much further on.
    void theAudioDelayShiftsTheVideoClock() {
        AudioEngine e(queue_);
        const double out = e.outputLatencySeconds();
        QVERIFY(std::abs(e.videoPositionFor(10.0, 2.5) - (10.0 - out + 2.5)) < 1e-9);
        QVERIFY(std::abs(e.videoPositionFor(10.0, -2.5) - (10.0 - out - 2.5)) < 1e-9);
        QCOMPARE(e.videoPositionFor(1.0, -5.0), 0.0);
    }

    // A sink's lead is what it was handed less what its clock heard; nonsense readings are dropped.
    void theSinkLeadIsWrittenLessHeard() {
        QCOMPARE(sinkLeadSeconds(48000, 500000000, 48000).value(), 0.5);
        QCOMPARE(sinkLeadSeconds(48000, 1000000000, 48000).value(), 0.0);
        QCOMPARE(sinkLeadSeconds(48000, 1020000000, 48000).value(), 0.0);   // the clock a little ahead
        QVERIFY(!sinkLeadSeconds(48000, 2000000000, 48000));                // a ring that restarted
        QVERIFY(!sinkLeadSeconds(48000 * 10, 0, 48000));
        QVERIFY(!sinkLeadSeconds(UINT64_MAX, 0, 48000));                    // nothing written yet
        QVERIFY(!sinkLeadSeconds(48000, UINT64_MAX, 48000));
        QVERIFY(!sinkLeadSeconds(48000, 0, 0));
        OutputLead l;
        l.deck = 0.01; l.mix = 0.04; l.sink = 0.45; l.device = 0.1;
        QVERIFY(std::abs(l.total() - 0.5) < 1e-9);   // the device is inside the sink's part
    }

    // The lead moves a quarter of the way to each reading; the first reading is taken whole.
    void theLeadIsSmoothed() {
        LeadSmoother s;
        QVERIFY(!s.value());
        s.add(0.5);
        QCOMPARE(*s.value(), 0.5);
        s.add(0.1);
        QVERIFY(std::abs(*s.value() - 0.4) < 1e-9);
        for (int i = 0; i < 40; ++i) s.add(0.1);
        QVERIFY(std::abs(*s.value() - 0.1) < 1e-3);
        s.reset();
        QVERIFY(!s.value());
    }

    // On a device with a 200 ms ring and 150 ms of its own delay, the measured lead is
    // the time from the position reaching a sound to that sound being heard.
    void theLeadIsMeasuredAtTheDevice() {
        const QString path = makeOnsetFixture();
        QVERIFY(!path.isEmpty());
        auto eng = makeEngine();
        GstElement* device = GST_ELEMENT(g_object_new(delay_device_get_type(), nullptr));
        g_object_set(device, "buffer-time", gint64(200000), "latency-time", gint64(10000), nullptr);
        QVERIFY(eng->useOutput(device));
        g_deviceHeardNs = -1;
        eng->loadTrack(path);
        qint64 reachedNs = -1;
        QElapsedTimer t; t.start();
        while (t.elapsed() < 8000 && reachedNs < 0) {
            if (eng->position() >= 2.0) reachedNs = steadyNs();
            else QTest::qWait(1);
        }
        QVERIFY(reachedNs > 0);
        QTRY_VERIFY_WITH_TIMEOUT(g_deviceHeardNs.load() > 0, 3000);
        const double truth = double(g_deviceHeardNs.load() - reachedNs) / 1e9;
        QTest::qWait(1500);   // the smoothing settles
        const double lead = eng->outputLatencySeconds();
        const OutputLead parts = eng->measureOutputLead();
        const QString why = QStringLiteral("heard %1 ms after the position, lead %2 ms (deck %3, mix %4, sink %5, device %6)")
            .arg(truth * 1000, 0, 'f', 0).arg(lead * 1000, 0, 'f', 0).arg(parts.deck * 1000, 0, 'f', 0)
            .arg(parts.mix * 1000, 0, 'f', 0).arg(parts.sink * 1000, 0, 'f', 0).arg(parts.device * 1000, 0, 'f', 0);
        qInfo().noquote() << why;
        QVERIFY2(parts.measured, qPrintable(why));
        QVERIFY2(std::abs(parts.device - 0.15) < 1e-3, qPrintable(why));
        QVERIFY2(truth > 0.3, qPrintable(why));   // the ring and the device both count
        QVERIFY2(std::abs(lead - truth) < 0.05, qPrintable(why));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // The sound server's lead, on a null sink named by MELO_LEAD_SINK:
    // its monitor tells when the sound reached the sink.
    void theLeadOnTheSoundServer() {
        const QByteArray name = qgetenv("MELO_LEAD_SINK");
        if (name.isEmpty()) QSKIP("MELO_LEAD_SINK names no null sink");
        const QString path = makeOnsetFixture();
        QVERIFY(!path.isEmpty());
        GstElement* cap = gst_parse_launch(QStringLiteral(
            "pulsesrc device=%1.monitor ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! appsink name=cap sync=false")
            .arg(QString::fromUtf8(name)).toUtf8().constData(), nullptr);
        QVERIFY(cap);
        GstElement* appsink = gst_bin_get_by_name(GST_BIN(cap), "cap");
        gst_pipeline_use_clock(GST_PIPELINE(cap), gst_system_clock_obtain());   // steady_clock's timeline
        gst_element_set_state(cap, GST_STATE_PLAYING);
        std::atomic<bool> stop{false};
        std::atomic<qint64> heardNs{-1};
        std::thread reader([&] {
            while (!stop && heardNs < 0) {
                GstSample* smp = gst_app_sink_try_pull_sample(GST_APP_SINK(appsink), 50 * GST_MSECOND);
                if (!smp) continue;
                GstBuffer* buf = gst_sample_get_buffer(smp);
                GstMapInfo map;
                if (GST_BUFFER_PTS_IS_VALID(buf) && gst_buffer_map(buf, &map, GST_MAP_READ)) {
                    const auto* pcm = reinterpret_cast<const gint16*>(map.data);
                    const GstClockTime rt = gst_segment_to_running_time(gst_sample_get_segment(smp), GST_FORMAT_TIME, GST_BUFFER_PTS(buf));
                    for (gsize i = 0; i < map.size / 4; ++i)
                        if (std::abs(pcm[i * 2]) > 3000) {
                            heardNs = qint64(gst_element_get_base_time(cap) + rt) + qint64(i) * 1000000000 / 48000;
                            break;
                        }
                    gst_buffer_unmap(buf, &map);
                }
                gst_sample_unref(smp);
            }
        });
        auto eng = makeEngine();
        GstElement* pulse = gst_element_factory_make("pulsesink", nullptr);
        QVERIFY(pulse);
        g_object_set(pulse, "device", name.constData(), nullptr);
        QVERIFY(eng->useOutput(pulse));
        const double fixed = eng->outputLatencySeconds();
        eng->loadTrack(path);
        qint64 reachedNs = -1;
        QElapsedTimer t; t.start();
        while (t.elapsed() < 8000 && reachedNs < 0) {
            if (eng->position() >= 2.0) reachedNs = steadyNs();
            else QTest::qWait(1);
        }
        QTRY_VERIFY_WITH_TIMEOUT(heardNs.load() > 0, 3000);
        const double truth = double(heardNs.load() - reachedNs) / 1e9;
        for (int i = 0; i < 3; ++i) {
            QTest::qWait(1000);
            const OutputLead l = eng->measureOutputLead();
            qInfo().noquote() << QStringLiteral("pulsesink: heard %1 ms after the position; fixed %2 ms, measured %3 ms (deck %4 + mix %5 + sink %6, device %7)")
                .arg(truth * 1000, 0, 'f', 0).arg(fixed * 1000, 0, 'f', 0).arg(eng->outputLatencySeconds() * 1000, 0, 'f', 0)
                .arg(l.deck * 1000, 0, 'f', 0).arg(l.mix * 1000, 0, 'f', 0).arg(l.sink * 1000, 0, 'f', 0)
                .arg(l.device * 1000, 0, 'f', 0);
            QVERIFY(l.measured);
        }
        stop = true;
        reader.join();
        gst_element_set_state(cap, GST_STATE_NULL);
        gst_object_unref(appsink);
        gst_object_unref(cap);
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

    // The picture a playing deck shows follows its delay, set at attach and changed while it plays.
    void theAudioDelayAppliesWhilePlaying() {
        if (!have("vp8enc")) QSKIP("vp8enc missing");
        const QString audio = makeSeekFixture(10);
        const QString video = makeVideoFixture();
        QVERIFY(!audio.isEmpty() && !video.isEmpty());
        {
            AudioEngine e(queue_);
            e.setVideoWanted(true);
            e.loadTrack(audio, QStringLiteral("A"));
            QTRY_VERIFY_WITH_TIMEOUT(e.position() > 0.5, 5000);
            e.attachVideo(video, false, QStringLiteral("A"), 3.0);
            const auto shownNear = [&e](double offset) {
                QElapsedTimer t; t.start();
                while (t.elapsed() < 6000) {
                    const VideoView v = e.videoView();
                    const double want = e.videoPositionFor(e.position(), offset);
                    if (v.main && std::abs(v.main->pts - want) < 0.2) return true;
                    QTest::qWait(16);
                }
                return false;
            };
            QVERIFY(shownNear(3.0));
            e.setVideoOffset(QStringLiteral("A"), 0.5);
            QVERIFY(shownNear(0.5));
            e.setVideoOffset(QStringLiteral("B"), 4.0);   // another track's: no change
            QVERIFY(shownNear(0.5));
        }
        VideoDeck::joinAllTeardowns();
    }

    // The deck prepared for the next track starts at its delay, not at frame zero.
    void aPreparedDeckStartsAtItsDelay() {
        if (!have("vp8enc")) QSKIP("vp8enc missing");
        const QString audio = makeSeekFixture(10);
        const QString video = makeVideoFixture();
        QVERIFY(!audio.isEmpty() && !video.isEmpty());
        {
            AudioEngine e(queue_);
            e.setVideoWanted(true);
            e.loadTrack(audio, QStringLiteral("A"));
            e.attachVideo(video, true, QStringLiteral("B"), 4.0);
            QTest::qWait(300);
            e.loadTrack(audio, QStringLiteral("B"));
            QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
            QVERIFY2(e.videoView().main->pts > 3.5, qPrintable(QString::number(e.videoView().main->pts)));
        }
        VideoDeck::joinAllTeardowns();
    }

    // Video decks are made only while wanted, outlive "unwanted" until dropped,
    // and bind to the deck that owns the position: the incoming one during a fade.
    void videoDecksFollowWantedAndTheFade() {
        AudioEngine e(queue_);
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///nonexistent.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), false);          // nothing to bind to: no current deck
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-audio.opus"));
        e.attachVideo(QStringLiteral("file:///nonexistent.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), true);
        e.attachVideo(QStringLiteral("file:///nonexistent-next.webm"), true, QString());   // prerolled, pending
        e.crossfadeTo(QStringLiteral("file:///nonexistent-next.opus"), 4.0);    // a fade: the pending deck becomes incoming
        QCOMPARE(e.hasVideoDeck(), true);
        e.dropVideoDecksIfUnwanted();
        QCOMPARE(e.hasVideoDeck(), true);           // still wanted: kept
        e.setVideoWanted(false);
        QCOMPARE(e.hasVideoDeck(), true);           // kept through the grace period
        e.dropVideoDecksIfUnwanted();
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///x.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), false);          // not wanted: ignored
        VideoDeck::joinAllTeardowns();
    }

    // A prerolled deck for one track must never become another track's picture.
    void aPendingDeckForAnotherTrackIsDropped() {
        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-a.opus"), QStringLiteral("A"));
        e.attachVideo(QStringLiteral("file:///nonexistent-b.webm"), true, QStringLiteral("B"));
        e.loadTrack(QStringLiteral("file:///nonexistent-c.opus"), QStringLiteral("C"));
        QCOMPARE(e.hasVideoDeck(), false);          // B's deck did not bind to C
        e.attachVideo(QStringLiteral("file:///nonexistent-d.webm"), true, QStringLiteral("D"));
        e.loadTrack(QStringLiteral("file:///nonexistent-d.opus"), QStringLiteral("D"));
        QCOMPARE(e.hasVideoDeck(), true);           // the matching one does
        VideoDeck::joinAllTeardowns();
    }

    // A current-track attach for a track that is not playing is refused.
    void anAttachForAnotherTrackIsRefused() {
        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-a.opus"), QStringLiteral("A"));
        e.attachVideo(QStringLiteral("file:///nonexistent-b.webm"), false, QStringLiteral("B"));
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///nonexistent-a.webm"), false, QStringLiteral("A"));
        QCOMPARE(e.hasVideoDeck(), true);
        QCOMPARE(e.videoView().trackId, QStringLiteral("A"));
        VideoDeck::joinAllTeardowns();
    }

    // A prepared picture that never prerolled is not bound at the switch, so
    // the track asks for its picture at once.
    void aPreparedDeckWithNoPictureIsNotBound() {
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        CutServer silent(QByteArray(1000, 'x'), 0);
        silent.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/b.webm").arg(silent.port());
        AudioEngine e(queue_);
        e.setPreparedVideoTimeoutMs(300);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-a.opus"), QStringLiteral("A"));
        e.attachVideo(url, true, QStringLiteral("B"));
        e.loadTrack(QStringLiteral("file:///nonexistent-b.opus"), QStringLiteral("B"));
        QCOMPARE(e.hasVideoDeck(), true);           // young: still prerolling, kept
        e.attachVideo(url, true, QStringLiteral("C"));
        QTest::qWait(500);
        e.crossfadeTo(QStringLiteral("file:///nonexistent-c.opus"), 2.0, QStringLiteral("C"));
        QCOMPARE(e.hasVideoDeck(), false);          // no picture after the limit: dropped
        VideoDeck::joinAllTeardowns();
    }

    // A picture whose stream stops mid-track is reported once, with its track,
    // while the audio plays on and the last picture stays.
    void aStarvedPictureIsReportedOnce() {
        if (!have("souphttpsrc") || !have("vp8enc")) QSKIP("souphttpsrc or vp8enc missing");
        const QString audio = makeSeekFixture(20);
        const QString video = makeVideoFixture(/*noise=*/true);
        QVERIFY(!audio.isEmpty() && !video.isEmpty());
        QFile f(video);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray body = f.readAll();
        // the demuxer reads the middle and the end as it opens: about 6 s of picture
        CutServer server(body, body.size() * 6 / 10, body.size() - 16384);
        server.start();
        {
            AudioEngine e(queue_);
            QSignalSpy lost(&e, &AudioEngine::videoLost);
            e.setVideoWanted(true);
            e.loadTrack(audio, QStringLiteral("A"));
            e.attachVideo(QStringLiteral("http://127.0.0.1:%1/clip.webm").arg(server.port()), false,
                          QStringLiteral("A"));
            QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
            QElapsedTimer t; t.start();
            while (lost.isEmpty() && t.elapsed() < 18000) { e.videoView(); QTest::qWait(16); }
            QCOMPARE(lost.count(), 1);
            QCOMPARE(lost.first().first().toString(), QStringLiteral("A"));
            QVERIFY(e.videoView().main != nullptr);   // the last picture holds
            const double at = e.position();
            for (int i = 0; i < 60; ++i) { e.videoView(); QTest::qWait(16); }
            QVERIFY(e.position() > at);               // the audio was never held
            QCOMPARE(lost.count(), 1);
        }
        VideoDeck::joinAllTeardowns();
    }

    // A still stretch encoded as one frame every 2 s is not the video falling
    // behind: the picture follows the audio with no catch-up jumps.
    void aSparseVideoNeedsNoCatchUp() {
        const QString audio = makeSeekFixture();
        QVERIFY(!audio.isEmpty());
        const QString video = videoDir_ ? videoDir_->filePath(QStringLiteral("sparse.webm"))
                                        : (videoDir_ = std::make_unique<QTemporaryDir>(),
                                           videoDir_->filePath(QStringLiteral("sparse.webm")));
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "videotestsrc num-buffers=5 pattern=ball ! video/x-raw,width=160,height=90,framerate=1/2 "
            "! vp8enc deadline=1 keyframe-max-dist=1 ! webmmux ! filesink location=\"%1\"").arg(video).toUtf8().constData(), &err);
        QVERIFY(p && !err);
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND,
            GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        QVERIFY(m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS);
        gst_message_unref(m); gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL); gst_object_unref(p);

        AudioEngine e(queue_);
        QSignalSpy lost(&e, &AudioEngine::videoLost);
        e.setVideoWanted(true);
        e.loadTrack(audio, QStringLiteral("A"));
        e.attachVideo(video, false, QStringLiteral("A"));
        // start-up is slow on a loaded machine (7 s seen with eight runs at once)
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 0.5, 15000);
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 15000);
        // the surface asks every 16 ms
        int seeks = 0;
        QSignalSpy seeked(&e, &AudioEngine::seeked);
        // the attach's own seek to the audio's place lands late under load: a quiet second first
        for (int n = -1; n != seeked.count(); ) { n = seeked.count(); QTest::qWait(1000); }
        seeked.clear();
        // into the tail: the last frame is at 8 s and the audio runs to 10
        QElapsedTimer t; t.start();
        while (e.position() < 9.7 && t.elapsed() < 20000) { e.videoView(); QTest::qWait(16); }
        QVERIFY2(e.position() >= 9.7, "did not play into the video's tail");
        seeks = seeked.count();
        QCOMPARE(seeks, 0);
        QCOMPARE(lost.count(), 0);
        VideoDeck::joinAllTeardowns();
    }

    // Scrubbing while paused shows the picture at the new place.
    void aPausedSeekShowsTheNewPicture() {
        const QString audio = makeSeekFixture();
        const QString video = makeVideoFixture();
        QVERIFY2(!audio.isEmpty() && !video.isEmpty(), "could not create the fixtures");
        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(audio, QStringLiteral("A"));
        e.attachVideo(video, false, QStringLiteral("A"));
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 1.0, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
        e.setPaused(true);
        QTest::qWait(300);
        const auto before = e.videoView().main;
        e.seekTo(7.0);
        // the surface asks every frame; the picture must change without play
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != before, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(e.position() - 7.0) < 0.5, 3000);
        VideoDeck::joinAllTeardowns();
    }

    // Mid-fade the outgoing video never plays on its own under the next track.
    void theOutgoingVideoNeverPlaysUnderTheNextTrack() {
        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-a.opus"), QStringLiteral("A"));
        e.attachVideo(QStringLiteral("file:///nonexistent-x.webm"), false, QStringLiteral("A"));
        e.crossfadeTo(QStringLiteral("file:///nonexistent-b.opus"), 4.0, QStringLiteral("B"));
        const VideoView v = e.videoView();
        QVERIFY(v.main == nullptr);
        QCOMPARE(v.trackId, QStringLiteral("B"));
        e.finishFadeNow();
        QCOMPARE(e.hasVideoDeck(), false);
        VideoDeck::joinAllTeardowns();
    }

    // With real frames: a prerolled deck dissolves from the outgoing picture;
    // a deck attached mid-fade shows alone, never over the outgoing one.
    void theOutgoingPictureShowsOnlyUnderAPrerolledDeck() {
        if (!have("vp8enc") || !have("webmmux") || !have("vp8dec") || !have("videotestsrc"))
            QSKIP("vp8enc/webmmux/vp8dec missing: cannot make a test clip");
        const QString audio = makeSeekFixture();
        const QString video = QUrl::fromLocalFile(makeVideoFixture()).toString();
        QVERIFY(!audio.isEmpty() && !video.isEmpty());

        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(audio, QStringLiteral("A"));
        e.attachVideo(video, false, QStringLiteral("A"));
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
        QCOMPARE(e.videoView().trackId, QStringLiteral("A"));

        // prerolled for B: the dissolve carries both pictures
        e.attachVideo(video, true, QStringLiteral("B"));
        QTest::qWait(500);
        e.crossfadeTo(audio, 4.0, QStringLiteral("B"));
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().incoming != nullptr, 5000);
        VideoView v = e.videoView();
        QVERIFY(v.main != nullptr);
        QCOMPARE(v.trackId, QStringLiteral("B"));
        e.finishFadeNow();
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);

        // nothing prerolled for C: empty, then C's own picture alone
        e.crossfadeTo(audio, 4.0, QStringLiteral("C"));
        v = e.videoView();
        QVERIFY(v.main == nullptr);
        QCOMPARE(v.trackId, QStringLiteral("C"));
        e.attachVideo(video, false, QStringLiteral("C"));
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
        for (int i = 0; i < 10; ++i) {
            v = e.videoView();
            QVERIFY(v.incoming == nullptr);
            QCOMPARE(v.mix, 0.0);
            QTest::qWait(50);
        }
        VideoDeck::joinAllTeardowns();
    }

    // The view carries the decoder's planes; the hold keeps one across a
    // re-attach; a build without the planar material asks for RGBA instead.
    void theViewCarriesPlanarFramesAndTheRgbaSwitchWorks() {
        if (!have("vp8enc") || !have("webmmux") || !have("vp8dec") || !have("videotestsrc"))
            QSKIP("vp8enc/webmmux/vp8dec missing: cannot make a test clip");
        const QString audio = makeSeekFixture();
        const QString video = QUrl::fromLocalFile(makeVideoFixture()).toString();
        QVERIFY(!audio.isEmpty() && !video.isEmpty());

        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(audio, QStringLiteral("A"));
        e.attachVideo(video, false, QStringLiteral("A"));
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);
        const auto px = e.videoView().main;
        QVERIFY(px->format != VideoFormat::RGBA);   // NV12 or I420, as the decoder hands it over
        QVERIFY(px->planeCount >= 2);
        QCOMPARE(px->planes[1].width, (px->width + 1) / 2);
        const auto twin = rgbaOf(px);
        QVERIFY(twin && twin->planes[0].stride == 640);
        e.attachVideo(video, false, QStringLiteral("A"));   // same track again: the held frame shows meanwhile
        QVERIFY(e.videoView().main != nullptr);

        AudioEngine r(queue_);
        r.setVideoPlanar(false);
        r.setVideoWanted(true);
        r.loadTrack(audio, QStringLiteral("B"));
        r.attachVideo(video, false, QStringLiteral("B"));
        QTRY_VERIFY_WITH_TIMEOUT(r.videoView().main != nullptr, 5000);
        QVERIFY(r.videoView().main->format == VideoFormat::RGBA);
        VideoDeck::joinAllTeardowns();
    }
};
QTEST_MAIN(TestAudioEngine)
#include "tst_audioengine.moc"
