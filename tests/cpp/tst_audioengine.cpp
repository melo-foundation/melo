#include <QtTest>
#include <QDataStream>
#include <QElapsedTimer>
#include <QFile>
#include <QRegularExpression>
#include <QScopeGuard>
#include <QSignalSpy>
#include <QProcess>
#include <QStandardPaths>
#include <QSemaphore>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>
#include <gst/gst.h>
#include <gst/audio/audio.h>
#include <gst/audio/gstaudiosink.h>
#include <gst/app/gstappsink.h>
#include <gst/base/gstbasesink.h>
#include <gst/base/gstbasetransform.h>
#include <atomic>
#include <chrono>
#include <cmath>
#include <limits>
#include <memory>
#include <mutex>
#include <thread>
#include "AudioEngine.h"
#include "AudioSettings.h"
#include "LibavRanks.h"
#include "PcmQueue.h"
#include "PlayerState.h"
#include "SourceDeck.h"
#include "StreamDemux.h"
#include "VideoDeck.h"
#include "VolumeRamp.h"
#include <gst/app/gstappsrc.h>

struct CountingSink {
    GstElement* el = nullptr;
    std::shared_ptr<std::atomic<int>> buffers = std::make_shared<std::atomic<int>>(0);
    explicit CountingSink(GstElement* e) : el(e) {
        gst_object_ref(el);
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

constexpr int kDeviceRate = 48000;
constexpr int kDeviceDelayFrames = kDeviceRate * 150 / 1000;
std::atomic<qint64> g_deviceHeardNs{-1};
qint64 g_deviceStartNs = -1, g_deviceFrames = 0;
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

struct ExclusiveDevice { GstBaseSink parent; gboolean exclusive; gchar* device; };
struct ExclusiveDeviceClass { GstBaseSinkClass parent_class; };
G_DEFINE_TYPE(ExclusiveDevice, exclusive_device, GST_TYPE_BASE_SINK)
static void exclusive_device_init(ExclusiveDevice* d) { gst_base_sink_set_sync(GST_BASE_SINK(d), TRUE); }
static void exclusive_device_class_init(ExclusiveDeviceClass* klass) {
    auto* obj = G_OBJECT_CLASS(klass);
    obj->set_property = [](GObject* o, guint id, const GValue* v, GParamSpec*) {
        auto* d = reinterpret_cast<ExclusiveDevice*>(o);
        if (id == 1) d->exclusive = g_value_get_boolean(v);
        else { g_free(d->device); d->device = g_value_dup_string(v); }
    };
    obj->get_property = [](GObject* o, guint id, GValue* v, GParamSpec*) {
        auto* d = reinterpret_cast<ExclusiveDevice*>(o);
        if (id == 1) g_value_set_boolean(v, d->exclusive);
        else g_value_set_string(v, d->device);
    };
    obj->finalize = [](GObject* o) {
        g_free(reinterpret_cast<ExclusiveDevice*>(o)->device);
        G_OBJECT_CLASS(exclusive_device_parent_class)->finalize(o);
    };
    g_object_class_install_property(obj, 1, g_param_spec_boolean("exclusive", "Exclusive", "exclusive mode", FALSE,
                                                                 G_PARAM_READWRITE));
    g_object_class_install_property(obj, 2, g_param_spec_string("device", "Device", "device id", nullptr,
                                                                G_PARAM_READWRITE));
    auto* el = GST_ELEMENT_CLASS(klass);
    gst_element_class_set_static_metadata(el, "Exclusive device", "Sink/Audio", "test device", "melo");
    gst_element_class_add_pad_template(el, gst_pad_template_new("sink", GST_PAD_SINK, GST_PAD_ALWAYS,
        gst_caps_from_string("audio/x-raw,format=S16LE,rate={44100,48000,96000},channels=2,layout=interleaved")));
    auto* bs = GST_BASE_SINK_CLASS(klass);
    bs->get_caps = [](GstBaseSink* s, GstCaps* filter) -> GstCaps* {
        GstCaps* caps = GST_STATE(s) >= GST_STATE_READY
            ? gst_caps_from_string("audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved")
            : gst_pad_get_pad_template_caps(GST_BASE_SINK_PAD(s));
        if (!filter) return caps;
        GstCaps* both = gst_caps_intersect_full(filter, caps, GST_CAPS_INTERSECT_FIRST);
        gst_caps_unref(caps);
        return both;
    };
    bs->render = [](GstBaseSink*, GstBuffer*) -> GstFlowReturn { return GST_FLOW_OK; };
}
struct ActiveDevice { ExclusiveDevice parent; };
struct ActiveDeviceClass { ExclusiveDeviceClass parent_class; };
G_DEFINE_TYPE(ActiveDevice, active_device, exclusive_device_get_type())
static void active_device_init(ActiveDevice*) {}
static void active_device_class_init(ActiveDeviceClass* klass) {
    auto* obj = G_OBJECT_CLASS(klass);
    const auto parentGet = obj->get_property;
    static decltype(parentGet) inherited = parentGet;
    obj->get_property = [](GObject* o, guint id, GValue* v, GParamSpec* ps) {
        auto* d = reinterpret_cast<ExclusiveDevice*>(o);
        if (id != 3) return inherited(o, id, v, ps);
        g_value_set_boolean(v, d->exclusive && GST_STATE(o) >= GST_STATE_READY && g_strcmp0(d->device, "busy") != 0);
    };
    g_object_class_install_property(obj, 3, g_param_spec_boolean("exclusive-active", "Exclusive active", "", FALSE,
                                                                 G_PARAM_READABLE));
}
static GstElement* makeExclusiveDevice(const char* id, bool reportsActive = true) {
    static const bool registered =
        gst_element_register(nullptr, "melostockexclusive", GST_RANK_NONE, exclusive_device_get_type())
        && gst_element_register(nullptr, "meloactiveexclusive", GST_RANK_NONE, active_device_get_type());
    GstElement* e = registered
        ? gst_element_factory_make(reportsActive ? "meloactiveexclusive" : "melostockexclusive", nullptr) : nullptr;
    if (e) g_object_set(e, "device", id, nullptr);
    return e;
}
static QByteArray deviceIdOf(GstElement* e) {
    gchar* id = nullptr;
    if (e && g_object_class_find_property(G_OBJECT_GET_CLASS(e), "device")) g_object_get(e, "device", &id, nullptr);
    const QByteArray out(id ? id : "");
    g_free(id);
    return out;
}

class StallingServer : public QThread {
public:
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
                    if (n == 1 || (holdAll_ && n > 1)) return;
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

class CutServer : public QThread {
public:
    CutServer(QByteArray body, qint64 cut, qint64 tail = -1, QByteArray type = "video/webm")
        : body_(std::move(body)), cut_(cut), tail_(tail < 0 ? body_.size() : tail), type_(std::move(type)) {}
    ~CutServer() override { quit(); wait(); }
    quint16 port() { ready_.acquire(); ready_.release(); return port_; }
    void drop() {
        ready_.acquire(); ready_.release();
        QMetaObject::invokeMethod(server_, [this] {
            dropped_ = true;
            for (QTcpSocket* s : server_->findChildren<QTcpSocket*>()) s->abort();
        }, Qt::BlockingQueuedConnection);
    }

protected:
    void run() override {
        QTcpServer server;
        server_ = &server;
        server.listen(QHostAddress::LocalHost);
        port_ = server.serverPort();
        QObject::connect(&server, &QTcpServer::newConnection, [&] {
            while (QTcpSocket* sock = server.nextPendingConnection()) {
                if (dropped_) { sock->abort(); sock->deleteLater(); continue; }
                auto buf = std::make_shared<QByteArray>();
                QObject::connect(sock, &QTcpSocket::disconnected, sock, [sock] { sock->deleteLater(); });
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
                                + "Accept-Ranges: bytes\r\nContent-Type: " + type_ + "\r\n"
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
    QByteArray type_;
    quint16 port_ = 0;
    QTcpServer* server_ = nullptr;
    bool dropped_ = false;
    QSemaphore ready_;
};

class HttpAudioServer : public QThread {
public:
    HttpAudioServer(QByteArray body, QByteArray contentType, bool seekable = true, int headerDelayMs = 0)
        : body_(std::move(body)), contentType_(std::move(contentType)), seekable_(seekable), delayMs_(headerDelayMs) {}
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
                        if (delayMs_) QThread::msleep(delayMs_);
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
    int delayMs_ = 0;
    quint16 port_ = 0;
    QSemaphore ready_;
};

struct PathLog {
    QList<SignalPath> seen;
    bool offThread = false;
    QMetaObject::Connection c;
    explicit PathLog(AudioEngine& e) {
        c = QObject::connect(&e, &AudioEngine::signalPathChanged, [this, &e] {
            offThread = offThread || QThread::currentThread() != qApp->thread();
            seen << e.signalPath();
        });
    }
    ~PathLog() { QObject::disconnect(c); }
};

class TestAudioEngine : public QObject {
    Q_OBJECT

    std::unique_ptr<AudioEngine> makeEngine() {
        return std::make_unique<AudioEngine>(queue_);
    }
    PcmQueue queue_;
    std::unique_ptr<QTemporaryDir> tempDir_;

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
    static bool autoplugs(const char* f) {
        GstPluginFeature* e = gst_registry_lookup_feature(gst_registry_get(), f);
        const bool ranked = e && gst_plugin_feature_get_rank(e) >= GST_RANK_MARGINAL;
        if (e) gst_object_unref(e);
        return ranked;
    }
    static QByteArray dsf() {
        const auto le = [](quint64 v, int n) {
            QByteArray b(n, 0);
            for (int i = 0; i < n; ++i) b[i] = char((v >> (8 * i)) & 0xff);
            return b;
        };
        const QByteArray data(4096 * 2 * 172, '\x69');
        const QByteArray fmt = "fmt " + le(52, 8) + le(1, 4) + le(0, 4) + le(2, 4) + le(2, 4) + le(2822400, 4)
            + le(1, 4) + le(quint64(data.size()) / 2 * 8, 8) + le(4096, 4) + le(0, 4);
        return "DSD " + le(28, 8) + le(28 + 52 + 12 + quint64(data.size()), 8) + le(0, 8) + fmt
            + "data" + le(12 + quint64(data.size()), 8) + data;
    }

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

    QString makeFlacFixture(int rate, int depth, double seconds, const char* wave, double volume = 0.5) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(QStringLiteral("%1-%2-%3-%4-%5.flac")
            .arg(wave).arg(rate).arg(depth).arg(seconds).arg(volume));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "audiotestsrc wave=%1 volume=%2 samplesperbuffer=%3 num-buffers=%4 ! audioconvert "
            "! audio/x-raw,format=%5,rate=%6,channels=2 ! flacenc ! filesink location=\"%7\"")
            .arg(wave).arg(volume).arg(rate / 100).arg(int(seconds * 100))
            .arg(depth == 24 ? "S24_32LE" : "S16LE").arg(rate).arg(path).toUtf8().constData(), &err);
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

    QString makeEncoded(const QString& name, const QString& launch) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(name);
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(launch.arg(path).toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 20 * GST_SECOND, GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return ok ? path : QString();
    }
    QString makeWithFfmpeg(const QString& name, const QStringList& args) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        const QString ffmpeg = QStandardPaths::findExecutable(QStringLiteral("ffmpeg"));
        if (ffmpeg.isEmpty() || !tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(name);
        if (QFile::exists(path)) return path;
        QProcess p;
        p.start(ffmpeg, QStringList{"-loglevel", "error", "-y"} + args + QStringList{path});
        return p.waitForFinished(60000) && p.exitCode() == 0 ? path : QString();
    }

    QString makeMp3(int rate, int channels, int kbps, int seconds) {
        const auto n = [](int v) { return QString::number(v); };
        return makeEncoded(QStringLiteral("noise-%1-%2-%3-%4.mp3").arg(rate).arg(channels).arg(kbps).arg(seconds),
            "audiotestsrc wave=white-noise volume=0.3 samplesperbuffer=" + n(rate / 10) + " num-buffers=" + n(seconds * 10)
            + " ! audioconvert ! audio/x-raw,rate=" + n(rate) + ",channels=" + n(channels)
            + " ! lamemp3enc target=bitrate bitrate=" + n(kbps) + " cbr=true ! filesink location=\"%1\"");
    }

    static constexpr double kTwoPi440 = 2 * 3.14159265358979323846 * 440;
    template <typename F>
    QString makeOpusFixture(const QString& name, int frames, F sample) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(name + QStringLiteral(".webm"));
        if (QFile::exists(path)) return path;
        const auto le = [](quint32 v, int n) {
            QByteArray b(n, 0);
            for (int i = 0; i < n; ++i) b[i] = char((v >> (8 * i)) & 0xff);
            return b;
        };
        QByteArray data;
        data.reserve(frames * 4);
        for (int i = 0; i < frames; ++i) {
            const QByteArray v = le(quint16(qint16(std::lround(std::clamp(double(sample(i)), -1.0, 1.0) * 32767))), 2);
            data += v + v;
        }
        const QString wav = tempDir_->filePath(name + QStringLiteral(".wav"));
        QFile f(wav);
        if (!f.open(QIODevice::WriteOnly)) return {};
        f.write("RIFF" + le(quint32(36 + data.size()), 4) + "WAVEfmt " + le(16, 4) + le(1, 2) + le(2, 2) + le(48000, 4)
                + le(48000 * 4, 4) + le(4, 2) + le(16, 2) + "data" + le(quint32(data.size()), 4) + data);
        f.close();
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "filesrc location=\"%1\" ! wavparse ! audioconvert ! opusenc ! webmmux ! filesink location=\"%2\"")
            .arg(wav, path).toUtf8().constData(), &err);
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
    QString makeHotOpusFixture() {
        return makeOpusFixture(QStringLiteral("hot"), 3 * 48000, [](int i) {
            const int t = i % 48000;
            return t < 96 ? ((t / 48) % 2 ? -1.0 : 1.0) : 0.03 * std::sin(kTwoPi440 * i / 48000.0);
        });
    }
    static bool haveFloatOpus() {
        GstPluginFeature* f = gst_registry_lookup_feature(gst_registry_get(), "avdec_opus");
        if (f) gst_object_unref(f);
        return f;
    }

    QString makeToneFlac(int rate, double seconds, int freq, double volume) {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        if (!tempDir_->isValid()) return {};
        const QString path = tempDir_->filePath(QStringLiteral("tone-%1-%2-%3-%4.flac").arg(rate).arg(seconds).arg(freq).arg(volume));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "audiotestsrc wave=sine freq=%1 volume=%2 samplesperbuffer=%3 num-buffers=%4 ! audioconvert "
            "! audio/x-raw,format=S16LE,rate=%5,channels=2 ! flacenc ! filesink location=\"%6\"")
            .arg(freq).arg(volume, 0, 'g', 12).arg(rate / 100).arg(int(seconds * 100)).arg(rate).arg(path)
            .toUtf8().constData(), &err);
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

    static int sinkRate(AudioEngine& e) {
        return padRate(e.audibleSink(), "sink");
    }
    static int padRate(GstElement* el, const char* padName) {
        int rate = 0;
        GstPad* pad = el ? gst_element_get_static_pad(el, padName) : nullptr;
        if (GstCaps* caps = pad ? gst_pad_get_current_caps(pad) : nullptr) {
            gst_structure_get_int(gst_caps_get_structure(caps, 0), "rate", &rate);
            gst_caps_unref(caps);
        }
        if (pad) gst_object_unref(pad);
        return rate;
    }
    static GstElement* vizSink(AudioEngine& e) {
        GstObject* parent = e.audibleSink() ? gst_element_get_parent(e.audibleSink()) : nullptr;
        GstElement* viz = parent ? gst_bin_get_by_name(GST_BIN(parent), "viz") : nullptr;
        if (parent) gst_object_unref(parent);
        return viz;
    }

    QVector<float> captureSink(AudioEngine& e, double seconds) {
        struct Capture {
            std::mutex m;
            QVector<float> pcm;
            double seconds = 0;
            std::atomic<bool> done{false};
        };
        auto cap = std::make_shared<Capture>();
        cap->seconds = seconds;
        GstPad* pad = gst_element_get_static_pad(e.audibleSink(), "sink");
        if (!pad) return {};
        using Ref = std::shared_ptr<Capture>;
        gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad* pad, GstPadProbeInfo* info, gpointer user) {
            Capture& c = **static_cast<Ref*>(user);
            if (c.done) return GST_PAD_PROBE_REMOVE;
            GstCaps* caps = gst_pad_get_current_caps(pad);
            GstAudioInfo ai;
            const bool known = caps && gst_audio_info_from_caps(&ai, caps);
            if (caps) gst_caps_unref(caps);
            if (!known) return GST_PAD_PROBE_OK;
            const GstAudioFormat f = GST_AUDIO_INFO_FORMAT(&ai);
            if (f != GST_AUDIO_FORMAT_F32LE && f != GST_AUDIO_FORMAT_S16LE && f != GST_AUDIO_FORMAT_S24LE
                && f != GST_AUDIO_FORMAT_S24_32LE)
                return GST_PAD_PROBE_OK;
            GstMapInfo map;
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            if (!gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
            const qsizetype want = qsizetype(c.seconds * ai.rate) * ai.channels;
            std::lock_guard<std::mutex> lk(c.m);
            if (f == GST_AUDIO_FORMAT_F32LE) {
                const auto* s = reinterpret_cast<const float*>(map.data);
                for (gsize i = 0; i < map.size / 4 && c.pcm.size() < want; ++i) c.pcm.append(s[i]);
            } else if (f == GST_AUDIO_FORMAT_S24LE || f == GST_AUDIO_FORMAT_S24_32LE) {
                const QVector<float> got = int24(map.data, map.size, f == GST_AUDIO_FORMAT_S24LE ? 3 : 4);
                for (qsizetype i = 0; i < got.size() && c.pcm.size() < want; ++i) c.pcm.append(got[i]);
            } else {
                const auto* s = reinterpret_cast<const gint16*>(map.data);
                for (gsize i = 0; i < map.size / 2 && c.pcm.size() < want; ++i) c.pcm.append(s[i] / 32768.0f);
            }
            gst_buffer_unmap(buf, &map);
            if (c.pcm.size() < want) return GST_PAD_PROBE_OK;
            c.done = true;
            return GST_PAD_PROBE_REMOVE;
        }, new Ref(cap), [](gpointer p) { delete static_cast<Ref*>(p); });
        gst_object_unref(pad);
        QElapsedTimer t;
        t.start();
        while (!cap->done && t.elapsed() < seconds * 1000 + 5000) QTest::qWait(10);
        std::lock_guard<std::mutex> lk(cap->m);
        return cap->done ? cap->pcm : QVector<float>();
    }

    struct Tap {
        std::mutex m;
        QVector<float> pcm;
        std::atomic<bool> stop{false};
    };
    std::shared_ptr<Tap> tapSink(AudioEngine& e) {
        auto tap = std::make_shared<Tap>();
        GstPad* pad = gst_element_get_static_pad(e.audibleSink(), "sink");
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
            std::lock_guard<std::mutex> lk(t.m);
            if (f == GST_AUDIO_FORMAT_F32LE) {
                const auto* s = reinterpret_cast<const float*>(map.data);
                for (gsize i = 0; i < map.size / 4; ++i) t.pcm.append(s[i]);
            } else {
                const auto* s = reinterpret_cast<const gint16*>(map.data);
                for (gsize i = 0; i < map.size / 2; ++i) t.pcm.append(s[i] / 32768.0f);
            }
            gst_buffer_unmap(buf, &map);
            return GST_PAD_PROBE_OK;
        }, new Ref(tap), [](gpointer p) { delete static_cast<Ref*>(p); });
        gst_object_unref(pad);
        return tap;
    }
    static QVector<float> untap(Tap& t) {
        QElapsedTimer total;
        total.start();
        qsizetype was = -1;
        while (total.elapsed() < 5000) {
            qsizetype now;
            { std::lock_guard<std::mutex> lk(t.m); now = t.pcm.size(); }
            if (now == was) break;
            was = now;
            QTest::qWait(300);
        }
        t.stop = true;
        std::lock_guard<std::mutex> lk(t.m);
        return t.pcm;
    }

    struct DeckOut {
        std::mutex m;
        std::vector<std::pair<float, float>> spans;
        std::atomic<int> count{0};
    };
    static void watchDeck(SourceDeck& deck, DeckOut& out) {
        GstPad* src = gst_element_get_static_pad(deck.bin(), "src");
        gst_pad_add_probe(src, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo* info, gpointer user) {
            auto* o = static_cast<DeckOut*>(user);
            GstMapInfo map;
            GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
            if (!gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
            const auto* x = reinterpret_cast<const float*>(map.data);
            float lo = 1e9f, hi = 0;
            for (gsize i = 0; i < map.size / 4; i += 2) { lo = std::min(lo, std::abs(x[i])); hi = std::max(hi, std::abs(x[i])); }
            gst_buffer_unmap(buf, &map);
            std::lock_guard<std::mutex> lk(o->m);
            o->spans.emplace_back(lo, hi);
            ++o->count;
            return GST_PAD_PROBE_OK;
        }, &out, nullptr);
        gst_object_unref(src);
    }

    struct Seam { qsizetype aFrames = 0, bFrames = 0, lastA = -1, firstB = -1; };

    struct Shift {
        int ms = 50;
        bool held = false;
        GstClockTime from = 0;
        int n = 0;
        bool beforeTrim = false;
    };
    static void shiftTimestamps(AudioEngine& e, const Shift& how) {
        GstObject* bin = gst_element_get_parent(e.audibleSink());
        GstElement* caps = nullptr;
        GstIterator* it = gst_bin_iterate_recurse(GST_BIN(bin));
        GValue v = G_VALUE_INIT;
        while (!caps && gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
            auto* el = GST_ELEMENT(g_value_get_object(&v));
            if (g_str_has_prefix(GST_OBJECT_NAME(el), "caps")) caps = GST_ELEMENT(gst_object_ref(el));
            g_value_reset(&v);
        }
        g_value_unset(&v);
        gst_iterator_free(it);
        gst_object_unref(bin);
        if (!caps) return;
        GstPad* src = gst_element_get_static_pad(caps, how.beforeTrim ? "sink" : "src");
        gst_pad_add_probe(src, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo* info, gpointer user) {
            Shift& s = *static_cast<Shift*>(user);
            GstBuffer* b = GST_PAD_PROBE_INFO_BUFFER(info);
            if (!GST_BUFFER_PTS_IS_VALID(b)) return GST_PAD_PROBE_OK;
            const GstClockTime pts = GST_BUFFER_PTS(b);
            const bool shift = s.held ? pts >= s.from : (++s.n % 4 == 0 || pts >= 2900 * GST_MSECOND);
            if (!shift) return GST_PAD_PROBE_OK;
            b = gst_buffer_make_writable(b);
            GST_BUFFER_PTS(b) = pts + GstClockTime(s.ms) * GST_MSECOND;
            GST_PAD_PROBE_INFO_DATA(info) = b;
            return GST_PAD_PROBE_OK;
        }, new Shift(how), [](gpointer p) { delete static_cast<Shift*>(p); });
        gst_object_unref(src);
        gst_object_unref(caps);
    }
    static std::vector<std::pair<size_t, size_t>> silences(const std::vector<float>& m, size_t least) {
        std::vector<std::pair<size_t, size_t>> runs;
        for (size_t i = 0; i < m.size();) {
            size_t j = i;
            while (j < m.size() && m[j] == 0.0f) ++j;
            if (j - i >= least) runs.emplace_back(i, j - i);
            i = j > i ? j : i + 1;
        }
        return runs;
    }

private slots:
    void initTestCase() {
        if (!qEnvironmentVariableIsSet("MELO_TEST_DEVICE")) qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        applyLibavRanks(gst_registry_get(), QString());
        if (GstPluginFeature* f = GST_PLUGIN_FEATURE(gst_element_factory_find("vp8dec"))) {
            gst_plugin_feature_set_rank(f, GST_RANK_PRIMARY + 1000);
            gst_object_unref(f);
        }
    }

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

    void aTrackStartsAtItsFirstAudibleMoment() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(fixture, QStringLiteral("A"), 4.0);
        QElapsedTimer t;
        t.start();
        while (eng->position() < 4.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("played %1 s before the start").arg(eng->position())));
            QTest::qWait(10);
        }
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 4.3, 3000);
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

    void aFragmentedMp4SeeksOverHttpOnCrossfadeAndScrub() {
        if (!have("avenc_aac") || !have("aacparse") || !have("mp4mux")
            || !have("qtdemux") || !have("souphttpsrc"))
            QSKIP("avenc_aac/aacparse/mp4mux/qtdemux/souphttpsrc missing");
        const QString webm = makeSeekFixture();
        const QString mp4 = makeFragmentedMp4Fixture(12);
        QVERIFY2(!webm.isEmpty() && !mp4.isEmpty(), "could not create test fixtures");
        QFile f(mp4);
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/mp4"), true);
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

    void aMusepackStreamPlays() {
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        if (!autoplugs("musepackdec")) QSKIP("no musepackdec installed");
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/noise.mpc"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/x-musepack"), true);
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/noise.mpc").arg(server.port());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(url, QStringLiteral("M"));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0 || !errors.isEmpty(), 6000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
            QTRY_VERIFY_WITH_TIMEOUT(!ended.isEmpty(), 6000);
            QVERIFY(errors.isEmpty());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLibavDemuxerOverHttpStopsCleanly() {
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        if (!autoplugs("avdemux_dsf")) QSKIP("no avdemux_dsf installed");
        GstPlugin* libav = gst_registry_find_plugin(gst_registry_get(), "libav");
        QVERIFY(libav);
        const bool frees = libavFreesPipe(gst_plugin_get_version(libav));
        gst_object_unref(libav);
        HttpAudioServer server(dsf(), QByteArrayLiteral("audio/x-dsf"), true);
        server.start();
        const QString url = QStringLiteral("http://127.0.0.1:%1/silence.dsf").arg(server.port());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(url, QStringLiteral("D"));
            QTRY_VERIFY_WITH_TIMEOUT(!errors.isEmpty() || !ended.isEmpty(), 8000);
            QCOMPARE(!errors.isEmpty(), frees);
            bool measured = false;
            eng->measureAhead(url, 1.0, [&](double, double) { measured = true; });
            QTRY_VERIFY_WITH_TIMEOUT(measured, 8000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRefusedSeekDoesNotStallPlayback() {
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        const QString webm = makeSeekFixture();
        QVERIFY2(!webm.isEmpty(), "could not create the WebM/Opus fixture");
        QFile f(webm);
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/webm"), false);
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
        QVERIFY(!eng->raiseStart(6.0));

        eng->crossfadeTo(fixture, 1.0, QStringLiteral("B"));
        QVERIFY(eng->raiseStart(6.0));
        t.restart();
        while (eng->position() < 6.0 && t.elapsed() < 6000) {
            QVERIFY2(eng->position() < 0.5, qPrintable(QStringLiteral("faded in at %1 s").arg(eng->position())));
            QTest::qWait(10);
        }
        QVERIFY(eng->position() >= 6.0);
        QTRY_VERIFY_WITH_TIMEOUT(!eng->raiseStart(8.0), 3000);
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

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

        GstElement* s16 = gst_element_factory_make("appsink", nullptr);
        GstCaps* caps = gst_caps_from_string("audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
        g_object_set(s16, "caps", caps, "sync", TRUE, "max-buffers", 1u, "drop", TRUE, nullptr);
        gst_caps_unref(caps);
        CountingSink b(s16);
        const double mid = eng->position();
        QVERIFY(eng->useOutput(b.el));
        QTRY_VERIFY_WITH_TIMEOUT(b.buffers->load() > 20, 3000);
        QVERIFY(GST_OBJECT_PARENT(GST_OBJECT_PARENT(a.el)) == nullptr);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > mid + 0.5, 3000);

        QVERIFY(eng->useOutput(nullptr));
        QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
        QVERIFY(eng->outputDevice() != b.el);
        const double last = eng->position();
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > last + 0.5, 3000);
        QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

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
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
        SourceDeck::joinAllTeardowns();
        VideoDeck::joinAllTeardowns();
    }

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
            eng->seekTo(7.0);
            QTest::qWait(500);
            QVERIFY(eng->seekPending());

            QTRY_VERIFY_WITH_TIMEOUT(!eng->seekPending(), 6000);
            QVERIFY(server.requests.loadRelaxed() >= 3);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 6.9, 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aStalledReplacementReportsOnce() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus seek fixture");
        if (!have("souphttpsrc")) QSKIP("souphttpsrc missing");
        QFile f(fixture);
        QVERIFY(f.open(QIODevice::ReadOnly));
        StallingServer server(f.readAll(), true);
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
            QCOMPARE(server.requests.loadRelaxed(), 3);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSeekToTheEndEndsTheTrack() {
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
            QTRY_VERIFY_WITH_TIMEOUT(!eng->seekPending(), 3000);
            QTest::qWait(2500);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
            QCOMPARE(ended.count(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anErrorOnARetiringDeckIsNotTheCurrentTracks() {
        const QString fixture = makeSeekFixture();
        QVERIFY2(!fixture.isEmpty(), "could not create the WebM/Opus fixture");
        auto eng = makeEngine();
        QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
        eng->loadTrack(QStringLiteral("file:///nonexistent-retiring.opus"), QStringLiteral("A"));
        eng->crossfadeTo(fixture, 4.0, QStringLiteral("B"));
        eng->crossfadeTo(fixture, 4.0, QStringLiteral("C"));
        QTest::qWait(1000);
        QCOMPARE(errors.count(), 0);
        QVERIFY(eng->pipelinePlaying());

        eng->loadTrack(QStringLiteral("file:///nonexistent-current.opus"), QStringLiteral("D"));
        QTRY_VERIFY_WITH_TIMEOUT(errors.count() > 0, 3000);
        SourceDeck::joinAllTeardowns();
    }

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

    void aPauseInTheFadesLastSecondKeepsTheOutgoingDeck() {
        const QString fixture = makeSeekFixture();
        const QString shortOne = makeSeekFixture(1);
        QVERIFY(!fixture.isEmpty() && !shortOne.isEmpty());
        auto eng = makeEngine();
        eng->loadTrack(fixture);
        QTRY_VERIFY_WITH_TIMEOUT(eng->pipelinePlaying(), 5000);
        QTest::qWait(300);
        eng->crossfadeTo(shortOne, 4.0);
        QTRY_VERIFY_WITH_TIMEOUT(eng->fadeProgress() > 0.2, 5000);
        QTest::qWait(400);
        QVERIFY(eng->fadeProgress() > 0);
        eng->setPaused(true);
        QTest::qWait(1500);
        eng->setPaused(false);
        QTest::qWait(300);
        QVERIFY2(eng->fadeProgress() > 0, "the outgoing deck was retired at once");
    }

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

    void aHardCutPlaysNoneOfTheOldTrack() {
        const QString tone = makeSeekFixture(10, "sine");
        const QString silence = makeSeekFixture(10, "silence");
        QVERIFY2(!tone.isEmpty() && !silence.isEmpty(), "could not create the fixtures");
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
            seen.armed = true;
            QTRY_VERIFY_WITH_TIMEOUT(seen.buffers > 50, 5000);
            gst_pad_remove_probe(pad, probe);
            gst_object_unref(pad);
            QVERIFY2(seen.loud == 0, qPrintable(QStringLiteral("%1 of the old track's buffers played after a cut from %2")
                                                .arg(seen.loud.load()).arg(how)));
        }
    }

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
        QTest::qWait(4000);
        armed = true;
        eng->seekTo(0.2);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.8, 4000);
        QTest::qWait(1200);
        QCOMPARE(ended.count(), 1);
        QVERIFY2(loud > 20, qPrintable(QStringLiteral("%1 audible buffers").arg(loud.load())));
        gst_pad_remove_probe(pad, probe);
        gst_object_unref(pad);
    }

    void aPlayLongAfterTheEndStartsAtOnce() {
        const QString tone = makeSeekFixture(2, "sine");
        QVERIFY(!tone.isEmpty());
        auto eng = makeEngine();
        QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
        eng->loadTrack(tone);
        QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 6000);
        QTest::qWait(4000);
        QElapsedTimer t;
        t.start();
        eng->loadTrack(tone);
        QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 4000);
        QVERIFY2(t.elapsed() < 1500, qPrintable(QStringLiteral("0.5 s in after %1 ms").arg(t.elapsed())));
        QTest::qWait(800);
        QCOMPARE(ended.count(), 1);
    }

    void aWholePlayReportsItsLoudness_data() {
        QTest::addColumn<int>("rate");
        QTest::addColumn<bool>("fixed");
        QTest::newRow("48k") << 48000 << false;
        QTest::newRow("44.1k resampled to 48k") << 44100 << true;
    }
    void aWholePlayReportsItsLoudness() {
        QFETCH(int, rate);
        QFETCH(bool, fixed);
        const QString tone = makeToneFlac(rate, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            if (fixed) eng->setTargetRate(48000);
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, rate, -6, QStringLiteral("copy-1")});
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            QTRY_COMPARE_WITH_TIMEOUT(measured.count(), 1, 2000);
            const QList<QVariant> m = measured.first();
            QCOMPARE(m[0].toString(), QStringLiteral("t"));
            QVERIFY2(std::abs(m[1].toDouble() + 23) <= 0.2, qPrintable(QString::number(m[1].toDouble())));
            QVERIFY2(std::abs(m[2].toDouble() - std::pow(10.0, -23.0 / 20)) < 0.002, qPrintable(QString::number(m[2].toDouble())));
            QCOMPARE(m[3].toString(), QStringLiteral("copy-1"));
            QVERIFY(m[5].toBool());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSeekedPlayReportsNothing() {
        const QString tone = makeToneFlac(48000, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 48000, 0, QStringLiteral("copy-1")});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 5000);
            eng->seekTo(0.2);
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            QTest::qWait(500);
            QCOMPARE(measured.count(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLateStartReportsFromItsStart() {
        const QString tone = makeToneFlac(48000, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0.3, 48000, 0, QStringLiteral("copy-1")});
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            QTRY_COMPARE_WITH_TIMEOUT(measured.count(), 1, 2000);
            QVERIFY2(std::abs(measured.first()[1].toDouble() + 23) <= 0.2, qPrintable(QString::number(measured.first()[1].toDouble())));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aStartSeekResetsAndALaterOneStops_data() {
        QTest::addColumn<bool>("toStart");
        QTest::newRow("to the start") << true;
        QTest::newRow("past the start") << false;
    }
    void aStartSeekResetsAndALaterOneStops() {
        QFETCH(bool, toStart);
        const QString tone = makeToneFlac(48000, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 48000, 0, QStringLiteral("copy-1")});
            if (toStart) {
                QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.05, 5000);
                eng->seekToStart(0.4);
            } else {
                QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1, 5000);
                eng->seekTo(1.2, false);
            }
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            QTest::qWait(500);
            QCOMPARE(measured.count(), toStart ? 1 : 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aStopReportsNothing() {
        const QString tone = makeToneFlac(48000, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("u"), 0, 48000, 0, QStringLiteral("copy-2")});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 4, 6000);
            eng->stop();
            QTest::qWait(1500);
            QCOMPARE(measured.count(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aCutOrStopReportsAnEstimate_data() {
        QTest::addColumn<bool>("cut");
        QTest::addColumn<double>("reach");
        QTest::newRow("stopped") << false << 2.0;
        QTest::newRow("cut by the next load") << true << 2.0;
        QTest::newRow("short of the reach") << false << 10.0;
    }
    void aCutOrStopReportsAnEstimate() {
        QFETCH(bool, cut);
        QFETCH(double, reach);
        const QString tone = makeToneFlac(48000, 5, 1000, std::pow(10.0, -23.0 / 20));
        QVERIFY(!tone.isEmpty());
        SourceDeck::setEstimate(2, reach);
        const auto restore = qScopeGuard([] { SourceDeck::setEstimate(kEstimateSeconds, kEstimateReach); });
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            eng->loadTrack(DeckSpec{tone, QStringLiteral("u"), 0, 48000, 0, QStringLiteral("copy-2")});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 3, 6000);
            QCOMPARE(eng->currentLoudness().has_value(), reach < 3);
            if (reach > 3) {
                eng->stop();
                QTest::qWait(1500);
                QCOMPARE(measured.count(), 0);
                return;
            }
            if (cut) eng->loadTrack(DeckSpec{tone, QStringLiteral("v"), 0, 48000, 0, QStringLiteral("copy-3")});
            else eng->stop();
            QTRY_COMPARE_WITH_TIMEOUT(measured.count(), 1, 2000);
            const QList<QVariant> m = measured.first();
            QCOMPARE(m[3].toString(), QStringLiteral("copy-2"));
            QVERIFY2(std::abs(m[1].toDouble() + 23) <= 0.2, qPrintable(QString::number(m[1].toDouble())));
            QVERIFY2(m[4].toDouble() > 2.5 && m[4].toDouble() < 4.5, qPrintable(QString::number(m[4].toDouble())));
            QVERIFY(!m[5].toBool());
            if (cut) eng->stop();
        }
        SourceDeck::joinAllTeardowns();
    }

    void aHotOpusReachesTheMixerAboveFullScale() {
        if (!haveFloatOpus()) QSKIP("no avdec_opus installed");
        const QString hot = makeHotOpusFixture();
        QVERIFY(!hot.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{hot, QStringLiteral("hot"), 0, 48000, 0, QStringLiteral("copy-1")});
            QTRY_VERIFY_WITH_TIMEOUT(eng->currentSourceFormat().isFloat, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            const QVector<float> pcm = untap(*tap);
            QVERIFY(pcm.size() > 48000 * 2 * 2);
            float peak = 0;
            for (float v : pcm) peak = std::max(peak, std::abs(v));
            qInfo("hot Opus: %.4f at the sink", peak);
            QVERIFY2(peak > 1.05f, qPrintable(QString::number(peak)));
            QTRY_COMPARE_WITH_TIMEOUT(measured.count(), 1, 2000);
            QVERIFY2(measured.first()[2].toDouble() > 1.05, qPrintable(QString::number(measured.first()[2].toDouble())));
        }
        SourceDeck::joinAllTeardowns();
    }

    void levelingKeepsAHotOpusUnderFullScale() {
        if (!haveFloatOpus()) QSKIP("no avdec_opus installed");
        const QString hot = makeHotOpusFixture();
        QVERIFY(!hot.isEmpty());
        double lufs = NAN, peak = NAN;
        {
            auto eng = makeEngine();
            QSignalSpy measured(eng.get(), &AudioEngine::loudnessMeasured);
            eng->loadTrack(DeckSpec{hot, QStringLiteral("hot"), 0, 48000, 0, QStringLiteral("copy-1")});
            QTRY_COMPARE_WITH_TIMEOUT(measured.count(), 1, 9000);
            lufs = measured.first()[1].toDouble();
            peak = measured.first()[2].toDouble();
        }
        SourceDeck::joinAllTeardowns();
        QVERIFY2(peak > 1.05, qPrintable(QString::number(peak)));
        const AudioSettings defaults;
        const double gain = levelingGainDb(defaults.leveling, defaults.targetLufs, LevelInput{lufs, peak});
        qInfo("hot Opus: %.2f LUFS, peak %.4f, gain %.2f dB", lufs, peak, gain);
        QVERIFY2(defaults.targetLufs - lufs > 0, "the fixture is loud enough that leveling would cut it anyway");
        QVERIFY2(std::abs(gain + 20 * std::log10(peak)) < 1e-9, qPrintable(QString::number(gain)));
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=F32LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{hot, QStringLiteral("hot"), 0, 48000, gain, QStringLiteral("copy-1")});
            QTRY_COMPARE_WITH_TIMEOUT(ended.count(), 1, 9000);
            const QVector<float> pcm = untap(*tap);
            QVERIFY(pcm.size() > 48000 * 2 * 2);
            float out = 0;
            for (float v : pcm) out = std::max(out, std::abs(v));
            qInfo("hot Opus levelled: %.6f at the sink", out);
            QVERIFY2(out <= 1.0f + 1e-6f, qPrintable(QString::number(out, 'g', 9)));
            QVERIFY2(out > 0.98f, qPrintable(QString::number(out, 'g', 9)));
        }
        SourceDeck::joinAllTeardowns();
    }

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
        QCOMPARE(s.balance(), 0.0);
        s.setBalance(0.5);
        QCOMPARE(s.balance(), 0.5);
        QCOMPARE(spy.count(), 1);
        s.setBalance(0.5);
        QCOMPARE(spy.count(), 1);
        s.setBalance(-3.0);
        QCOMPARE(s.balance(), -1.0);
        s.setBalance(3.0);
        QCOMPARE(s.balance(), 1.0);
        const int before = spy.count();
        s.setBalance(qQNaN());
        QCOMPARE(s.balance(), 1.0);
        QCOMPARE(spy.count(), before);
        s.setBalance(-qInf());
        QCOMPARE(s.balance(), 1.0);
        QCOMPARE(spy.count(), before);
    }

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
        QCOMPARE(curve[5], 0.0);

        const auto onTheElement = eng->eqBandGains();
        for (int i = 0; i < 10; ++i)
            QVERIFY2(std::fabs(onTheElement[i] - curve[i]) < 1e-9,
                     qPrintable(QStringLiteral("band%1: element %2, reported %3")
                                .arg(i).arg(onTheElement[i]).arg(curve[i])));
    }

    void eqBandClampsAndRejectsNonFinite() {
        auto eng = makeEngine();
        eng->setEqBand(1, 99.0);
        QCOMPARE(eng->eqBands()[1], 12.0);
        eng->setEqBand(2, -99.0);
        QCOMPARE(eng->eqBands()[2], -24.0);

        eng->setEqBand(4, 3.0);
        eng->setEqBand(4, qQNaN());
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

    void preampStoresDbClampsAndRejectsNonFinite() {
        auto eng = makeEngine();
        QCOMPARE(eng->preamp(), 0.0);
        eng->setPreamp(6.0);
        QCOMPARE(eng->preamp(), 6.0);
        eng->setPreamp(30.0);
        QCOMPARE(eng->preamp(), 12.0);
        eng->setPreamp(-30.0);
        QCOMPARE(eng->preamp(), -12.0);
        eng->setPreamp(qQNaN());
        QCOMPARE(eng->preamp(), -12.0);
        eng->setPreamp(-qInf());
        QCOMPARE(eng->preamp(), -12.0);
    }

    void preampReachesItsVolumeElement() {
        auto eng = makeEngine();
        QVERIFY2(eng->preampLinearGain() >= 0, "no volume(preamp) stage in the pipeline");
        QCOMPARE(eng->preampLinearGain(), 1.0);
        eng->setPreamp(6.0);
        QVERIFY(std::fabs(eng->preampLinearGain() - 1.99526231) < 1e-6);
        eng->setPreamp(-12.0);
        QVERIFY(std::fabs(eng->preampLinearGain() - 0.25118864) < 1e-6);
        eng->setPreamp(99.0);
        QVERIFY(std::fabs(eng->preampLinearGain() - 3.98107171) < 1e-6);
    }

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
            QCOMPARE(ps->value_type, G_TYPE_DOUBLE);
        }
        gst_object_unref(eq);
    }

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
        QVERIFY(dbToLinearGain(12.0) <= G_PARAM_SPEC_DOUBLE(ps)->maximum);
        gst_object_unref(vol);
    }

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

    void theAudioDelayShiftsTheVideoClock() {
        AudioEngine e(queue_);
        const double out = e.outputLatencySeconds();
        QVERIFY(std::abs(e.videoPositionFor(10.0, 2.5) - (10.0 - out + 2.5)) < 1e-9);
        QVERIFY(std::abs(e.videoPositionFor(10.0, -2.5) - (10.0 - out - 2.5)) < 1e-9);
        QCOMPARE(e.videoPositionFor(1.0, -5.0), 0.0);
    }

    void theSinkLeadIsWrittenLessHeard() {
        QCOMPARE(sinkLeadSeconds(48000, 500000000, 48000).value(), 0.5);
        QCOMPARE(sinkLeadSeconds(48000, 1000000000, 48000).value(), 0.0);
        QCOMPARE(sinkLeadSeconds(48000, 1020000000, 48000).value(), 0.0);
        QVERIFY(!sinkLeadSeconds(48000, 2000000000, 48000));
        QVERIFY(!sinkLeadSeconds(48000 * 10, 0, 48000));
        QVERIFY(!sinkLeadSeconds(UINT64_MAX, 0, 48000));
        QVERIFY(!sinkLeadSeconds(48000, UINT64_MAX, 48000));
        QVERIFY(!sinkLeadSeconds(48000, 0, 0));
        OutputLead l;
        l.deck = 0.01; l.mix = 0.04; l.sink = 0.45; l.device = 0.1;
        QVERIFY(std::abs(l.total() - 0.5) < 1e-9);
    }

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
        QTest::qWait(1500);
        const double lead = eng->outputLatencySeconds();
        const OutputLead parts = eng->measureOutputLead();
        const QString why = QStringLiteral("heard %1 ms after the position, lead %2 ms (deck %3, mix %4, sink %5, device %6)")
            .arg(truth * 1000, 0, 'f', 0).arg(lead * 1000, 0, 'f', 0).arg(parts.deck * 1000, 0, 'f', 0)
            .arg(parts.mix * 1000, 0, 'f', 0).arg(parts.sink * 1000, 0, 'f', 0).arg(parts.device * 1000, 0, 'f', 0);
        qInfo().noquote() << why;
        QVERIFY2(parts.measured, qPrintable(why));
        QVERIFY2(std::abs(parts.device - 0.15) < 1e-3, qPrintable(why));
        QVERIFY2(truth > 0.3, qPrintable(why));
        QVERIFY2(std::abs(lead - truth) < 0.05, qPrintable(why));
        eng.reset();
        SourceDeck::joinAllTeardowns();
    }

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
        gst_pipeline_use_clock(GST_PIPELINE(cap), gst_system_clock_obtain());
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
            e.setVideoOffset(QStringLiteral("B"), 4.0);
            QVERIFY(shownNear(0.5));
        }
        VideoDeck::joinAllTeardowns();
    }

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

    void videoDecksFollowWantedAndTheFade() {
        AudioEngine e(queue_);
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///nonexistent.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), false);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-audio.opus"));
        e.attachVideo(QStringLiteral("file:///nonexistent.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), true);
        e.attachVideo(QStringLiteral("file:///nonexistent-next.webm"), true, QString());
        e.crossfadeTo(QStringLiteral("file:///nonexistent-next.opus"), 4.0);
        QCOMPARE(e.hasVideoDeck(), true);
        e.dropVideoDecksIfUnwanted();
        QCOMPARE(e.hasVideoDeck(), true);
        e.setVideoWanted(false);
        QCOMPARE(e.hasVideoDeck(), true);
        e.dropVideoDecksIfUnwanted();
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///x.webm"), false, QString());
        QCOMPARE(e.hasVideoDeck(), false);
        VideoDeck::joinAllTeardowns();
    }

    void aPendingDeckForAnotherTrackIsDropped() {
        AudioEngine e(queue_);
        e.setVideoWanted(true);
        e.loadTrack(QStringLiteral("file:///nonexistent-a.opus"), QStringLiteral("A"));
        e.attachVideo(QStringLiteral("file:///nonexistent-b.webm"), true, QStringLiteral("B"));
        e.loadTrack(QStringLiteral("file:///nonexistent-c.opus"), QStringLiteral("C"));
        QCOMPARE(e.hasVideoDeck(), false);
        e.attachVideo(QStringLiteral("file:///nonexistent-d.webm"), true, QStringLiteral("D"));
        e.loadTrack(QStringLiteral("file:///nonexistent-d.opus"), QStringLiteral("D"));
        QCOMPARE(e.hasVideoDeck(), true);
        VideoDeck::joinAllTeardowns();
    }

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
        QCOMPARE(e.hasVideoDeck(), true);
        e.attachVideo(url, true, QStringLiteral("C"));
        QTest::qWait(500);
        e.crossfadeTo(QStringLiteral("file:///nonexistent-c.opus"), 2.0, QStringLiteral("C"));
        QCOMPARE(e.hasVideoDeck(), false);
        VideoDeck::joinAllTeardowns();
    }

    void aStarvedPictureIsReportedOnce() {
        if (!have("souphttpsrc") || !have("vp8enc")) QSKIP("souphttpsrc or vp8enc missing");
        const QString audio = makeSeekFixture(20);
        const QString video = makeVideoFixture(true);
        QVERIFY(!audio.isEmpty() && !video.isEmpty());
        QFile f(video);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray body = f.readAll();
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
            QVERIFY(e.videoView().main != nullptr);
            const double at = e.position();
            for (int i = 0; i < 60; ++i) { e.videoView(); QTest::qWait(16); }
            QVERIFY(e.position() > at);
            QCOMPARE(lost.count(), 1);
        }
        VideoDeck::joinAllTeardowns();
    }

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
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 0.5, 15000);
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 15000);
        int seeks = 0;
        QSignalSpy seeked(&e, &AudioEngine::seeked);
        for (int n = -1; n != seeked.count(); ) { n = seeked.count(); QTest::qWait(1000); }
        seeked.clear();
        QElapsedTimer t; t.start();
        while (e.position() < 9.7 && t.elapsed() < 20000) { e.videoView(); QTest::qWait(16); }
        QVERIFY2(e.position() >= 9.7, "did not play into the video's tail");
        seeks = seeked.count();
        QCOMPARE(seeks, 0);
        QCOMPARE(lost.count(), 0);
        VideoDeck::joinAllTeardowns();
    }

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
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != before, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(e.position() - 7.0) < 0.5, 3000);
        VideoDeck::joinAllTeardowns();
    }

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

        e.attachVideo(video, true, QStringLiteral("B"));
        QTest::qWait(500);
        e.crossfadeTo(audio, 4.0, QStringLiteral("B"));
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().incoming != nullptr, 5000);
        VideoView v = e.videoView();
        QVERIFY(v.main != nullptr);
        QCOMPARE(v.trackId, QStringLiteral("B"));
        e.finishFadeNow();
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().main != nullptr, 5000);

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
        QVERIFY(px->format != VideoFormat::RGBA);
        QVERIFY(px->planeCount >= 2);
        QCOMPARE(px->planes[1].width, (px->width + 1) / 2);
        const auto twin = rgbaOf(px);
        QVERIFY(twin && twin->planes[0].stride == 640);
        e.attachVideo(video, false, QStringLiteral("A"));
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

    void aNewEngineMatchesTheSource() {
        auto eng = makeEngine();
        QCOMPARE(eng->targetRate(), 0);
        QCOMPARE(eng->outputRate(), 48000);
    }

    void matchSourcePlaysA96kFileAt96k() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        QVERIFY(!f96.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 96000, 6000);
            QCOMPARE(eng->outputRate(), 96000);
            const QVector<float> pcm = captureSink(*eng, 0.2);
            QCOMPARE(pcm.size(), qsizetype(0.2 * 96000) * 2);
            QVERIFY(*std::max_element(pcm.cbegin(), pcm.cend()) > 0.1f);
        }
        SourceDeck::joinAllTeardowns();
    }

    void fixedRatePlaysItAt48k() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        QVERIFY(!f96.isEmpty());
        {
            auto eng = makeEngine();
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 48000, 6000);
            QCOMPARE(eng->outputRate(), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anUnknownRateKeepsTheOutputRate() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f96.isEmpty() && !f44.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 96000, 6000);
            eng->loadTrack(DeckSpec{f44, QStringLiteral("u"), 0, 0});
            QCOMPARE(eng->outputRate(), 96000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QCOMPARE(sinkRate(*eng), 96000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRateChangeIsAHardCutNotAFade() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f96.isEmpty() && !f44.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QVERIFY(eng->rateChangeFor(44100));
            QVERIFY(!eng->rateChangeFor(96000));
            eng->crossfadeTo(DeckSpec{f44, QStringLiteral("u"), 0, 44100}, 2);
            QElapsedTimer t;
            t.start();
            while (t.elapsed() < 1000) {
                QCOMPARE(eng->fadeProgress(), 0.0);
                QTest::qWait(20);
            }
            QCOMPARE(eng->outputRate(), 44100);
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 44100, 6000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aFixedRatePlaysEverySongAtIt_data() {
        QTest::addColumn<int>("rate");
        QTest::addColumn<int>("source");
        QTest::newRow("44.1 kHz") << 44100 << 96000;
        QTest::newRow("48 kHz") << 48000 << 44100;
        QTest::newRow("88.2 kHz") << 88200 << 44100;
        QTest::newRow("96 kHz") << 96000 << 44100;
        QTest::newRow("176.4 kHz") << 176400 << 96000;
        QTest::newRow("192 kHz") << 192000 << 44100;
    }
    void aFixedRatePlaysEverySongAtIt() {
        QFETCH(int, rate);
        QFETCH(int, source);
        const QString f = makeFlacFixture(source, 24, 4, "sine");
        QVERIFY(!f.isEmpty());
        {
            auto eng = makeEngine();
            eng->setTargetRate(rate);
            QCOMPARE(eng->targetRate(), rate);
            QCOMPARE(eng->rateFor(source), rate);
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, source});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), rate, 6000);
            QCOMPARE(eng->outputRate(), rate);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, source, 3000);
            QCOMPARE(eng->signalPath().outputRate, rate);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aFixedRateNeverCutsAcrossRates() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f96.isEmpty() && !f44.isEmpty());
        {
            auto eng = makeEngine();
            eng->setTargetRate(88200);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QVERIFY(!eng->rateChangeFor(44100));
            QVERIFY(!eng->rateChangeFor(96000));
            QVERIFY(!eng->rateChangeFor(0));
            QVERIFY(!eng->rateMayChange());
            eng->crossfadeTo(DeckSpec{f44, QStringLiteral("u"), 0, 44100}, 1);
            QTRY_VERIFY_WITH_TIMEOUT(eng->fadeProgress() > 0, 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->fadeProgress() == 0, 6000);
            QCOMPARE(eng->outputRate(), 88200);
            QCOMPARE(sinkRate(*eng), 88200);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, 44100, 3000);
            QCOMPARE(eng->signalPath().outputRate, 88200);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aFixedRateJoinsAcrossRates() {
        const QString f96 = makeFlacFixture(96000, 24, 2, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 4, "sine");
        QVERIFY(!f96.isEmpty() && !f44.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QVERIFY(eng->armNext(DeckSpec{f44, QStringLiteral("u"), 0, 44100}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QTest::qWait(300);
            QCOMPARE(ended.size(), 0);
            QCOMPARE(eng->outputRate(), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aFixedRateTheSystemRefusesPlaysAtItsRate() {
        const QString f44 = makeFlacFixture(44100, 16, 4, "sine");
        QVERIFY(!f44.isEmpty());
        ServerReading s;
        s.present = true;
        s.graphRate = s.deviceRate = s.defaultRate = 48000;
        s.allowedRates = {48000};
        s.deviceFormat = QStringLiteral("S32LE");
        s.deviceDepth = 32;
        s.api = QStringLiteral("alsa");
        unsigned n = 0;
        {
            auto eng = makeEngine();
            eng->setServerReader([&s, &n] { ServerReading r = s; r.readings = ++n; return r; });
            eng->setTargetRate(96000);
            QCOMPARE(eng->rateFor(44100), 48000);
            QCOMPARE(eng->rateFor(96000), 48000);
            eng->loadTrack(DeckSpec{f44, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            QCOMPARE(eng->outputRate(), 48000);
            QVERIFY(!eng->rateChangeFor(96000));
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, 44100, 3000);
            QCOMPARE(eng->signalPath().outputRate, 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aNewFixedRateTakesTheNextSong() {
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f44.isEmpty());
        {
            auto eng = makeEngine();
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{f44, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            eng->setTargetRate(96000);
            QCOMPARE(eng->outputRate(), 48000);
            QVERIFY(eng->rateChangeFor(44100));
            QVERIFY(eng->rateMayChange());
            eng->crossfadeTo(DeckSpec{f44, QStringLiteral("u"), 0, 44100}, 1);
            QCOMPARE(eng->outputRate(), 96000);
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 96000, 6000);
            QVERIFY(!eng->rateChangeFor(48000));
        }
        SourceDeck::joinAllTeardowns();
    }

    void theVisualizerStaysAt48k() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        QVERIFY(!f96.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 96000, 6000);
            GstElement* viz = vizSink(*eng);
            QVERIFY(viz);
            QTRY_COMPARE_WITH_TIMEOUT(padRate(viz, "sink"), 48000, 3000);
            gst_object_unref(viz);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTrackThatEndsBeforeARateChangePlaysItsTail() {
        const QString tone = makeFlacFixture(96000, 24, 1, "sine");
        const QString silence = makeFlacFixture(44100, 16, 10, "silence");
        QVERIFY(!tone.isEmpty() && !silence.isEmpty());
        {
            std::atomic<guint64> end96{0};
            auto eng = makeEngine();
            g_object_set(eng->audibleSink(), "signal-handoffs", TRUE, nullptr);
            g_signal_connect(eng->audibleSink(), "handoff", G_CALLBACK(+[](GstElement*, GstBuffer* b, GstPad* p, gpointer user) {
                int rate = 0;
                if (GstCaps* c = gst_pad_get_current_caps(p)) {
                    gst_structure_get_int(gst_caps_get_structure(c, 0), "rate", &rate);
                    gst_caps_unref(c);
                }
                if (rate != 96000 || !GST_BUFFER_PTS_IS_VALID(b) || !GST_BUFFER_DURATION_IS_VALID(b)) return;
                auto* end = static_cast<std::atomic<guint64>*>(user);
                const guint64 e = GST_BUFFER_PTS(b) + GST_BUFFER_DURATION(b);
                for (guint64 was = *end; e > was && !end->compare_exchange_weak(was, e);) {}
            }), &end96);
            bool ended = false;
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                ended = true;
                eng->loadTrack(DeckSpec{silence, QStringLiteral("u"), 0, 44100});
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 44100, 4000);
            QCOMPARE(eng->outputRate(), 44100);
            g_signal_handlers_disconnect_by_data(eng->audibleSink(), &end96);
            QVERIFY2(end96 >= guint64(0.9995 * GST_SECOND),
                     qPrintable(QStringLiteral("the 1 s track ended at %1 s at the sink").arg(end96 / double(GST_SECOND))));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aResetAfterAnErrorPlaysTheFirstBuffer() {
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        {
            struct Seen {
                std::atomic<bool> armed{false};
                std::atomic<guint64> first{GST_CLOCK_TIME_NONE};
                std::mutex m;
                std::vector<guint64> rendered;
            } seen;
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(tempDir_->filePath(QStringLiteral("missing.webm")));
            QTRY_VERIFY_WITH_TIMEOUT(!errors.isEmpty(), 5000);
            GstObject* bin = gst_element_get_parent(eng->audibleSink());
            GstElement* mix = gst_bin_get_by_name(GST_BIN(bin), "mix");
            gst_object_unref(bin);
            GstPad* mixSrc = gst_element_get_static_pad(mix, "src");
            gst_pad_add_probe(mixSrc, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo* info, gpointer user) {
                auto* s = static_cast<Seen*>(user);
                guint64 none = GST_CLOCK_TIME_NONE;
                if (s->armed) s->first.compare_exchange_strong(none, GST_BUFFER_PTS(GST_PAD_PROBE_INFO_BUFFER(info)));
                return GST_PAD_PROBE_OK;
            }, &seen, nullptr);
            g_object_set(eng->audibleSink(), "signal-handoffs", TRUE, nullptr);
            g_signal_connect(eng->audibleSink(), "handoff", G_CALLBACK(+[](GstElement*, GstBuffer* b, GstPad*, gpointer user) {
                auto* s = static_cast<Seen*>(user);
                std::lock_guard<std::mutex> lk(s->m);
                s->rendered.push_back(GST_BUFFER_PTS(b));
            }), &seen);
            seen.armed = true;
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 5000);
            g_signal_handlers_disconnect_by_data(eng->audibleSink(), &seen);
            gst_object_unref(mixSrc);
            gst_object_unref(mix);
            const guint64 first = seen.first;
            QVERIFY(first != GST_CLOCK_TIME_NONE);
            std::lock_guard<std::mutex> lk(seen.m);
            QVERIFY2(std::find(seen.rendered.begin(), seen.rendered.end(), first) != seen.rendered.end(),
                     "the mixer's first buffer after the reset never reached the sink");
        }
        SourceDeck::joinAllTeardowns();
    }

    void theWaitingTrackGetsItsPicture() {
        if (!have("vp8enc") || !have("webmmux") || !have("vp8dec") || !have("videotestsrc"))
            QSKIP("vp8enc/webmmux/vp8dec missing: cannot make a test clip");
        const QString tone = makeFlacFixture(96000, 24, 1, "sine");
        const QString silence = makeFlacFixture(44100, 16, 10, "silence");
        const QString video = makeVideoFixture();
        QVERIFY(!tone.isEmpty() && !silence.isEmpty() && !video.isEmpty());
        {
            auto eng = makeEngine();
            eng->setVideoWanted(true);
            bool ended = false, oldDeck = true;
            int rateAtLoad = 0;
            SourceFormat waiting{1, 1, 1, true};
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                ended = true;
                eng->loadTrack(DeckSpec{silence, QStringLiteral("B"), 0, 44100});
                rateAtLoad = eng->outputRate();
                oldDeck = eng->hasVideoDeck();
                waiting = eng->currentSourceFormat();
                if (!oldDeck) eng->attachVideo(video, false, QStringLiteral("B"));
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("A"), 0, 96000});
            eng->attachVideo(video, false, QStringLiteral("A"));
            QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
            QCOMPARE(rateAtLoad, 96000);
            QVERIFY2(!oldDeck, "the ended track's picture answered for the waiting one");
            QCOMPARE(waiting.rate, 0);
            QTRY_COMPARE_WITH_TIMEOUT(eng->outputRate(), 44100, 3000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->hasVideoDeck() && eng->videoView().main != nullptr, 5000);
        }
        VideoDeck::joinAllTeardowns();
        SourceDeck::joinAllTeardowns();
    }

    void aDeckReportsItsSourceFormat() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        QVERIFY(!f96.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(eng->currentSourceFormat().rate, 96000, 6000);
            const SourceFormat f = eng->currentSourceFormat();
            QCOMPARE(f.channels, 2);
            QCOMPARE(f.depth, 24);
            QCOMPARE(f.isFloat, false);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aMixerMoveShowsWhenLooked() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        {
            auto eng = makeEngine();
            std::mutex m;
            QString whereNow = QStringLiteral("speakers");
            eng->setDeviceReader([&m, &whereNow](GstElement*) { std::lock_guard<std::mutex> l(m); return whereNow; });
            const auto where = [&m, &whereNow](const char* s) { std::lock_guard<std::mutex> l(m); whereNow = QString::fromLatin1(s); };
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000, 0, QStringLiteral("c1")});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("speakers"), 6000);
            eng->setPaused(true);
            QTest::qWait(500);
            where("usb-dac");
            QTest::qWait(700);
            QCOMPARE(eng->signalPath().device, QStringLiteral("speakers"));
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("usb-dac"), 3000);
            where("hdmi");
            eng->setPaused(false);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("hdmi"), 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void theSignalPathNamesWhatPlays() {
        const QString f96 = makeFlacFixture(96000, 24, 10, "sine");
        QVERIFY(!f96.isEmpty());
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000, 0, QStringLiteral("c1")});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, 96000, 6000);
            SignalPath p = eng->signalPath();
            QCOMPARE(p.outputRate, 48000);
            QCOMPARE(p.sourceChannels, 2);
            QCOMPARE(p.sourceDepth, 24);
            QVERIFY(!p.sourceFloat);
            QCOMPARE(p.codec, QStringLiteral("flac"));
            QCOMPARE(p.trackId, QStringLiteral("t"));
            QCOMPARE(p.copy, QStringLiteral("c1"));
            QVERIFY(!p.bitPerfect);
            QVERIFY(!p.eq);
            QCOMPARE(p.crossfeed, 0);
            QCOMPARE(p.volume, 1.0);
            QVERIFY(!p.outputFormat.isEmpty());
            QVERIFY(!log.seen.isEmpty());
            QCOMPARE(log.seen.last(), p);
            eng->setPreamp(-2);
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().eq, 2000);
            eng->setCrossfeed(1);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().crossfeed, 1, 2000);
            eng->setBalance(0.5);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().balance, 0.5, 2000);
            eng->setCurrentGainDb(-3);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().gainDb, -3.0, 2000);
            PeqPreset hp;
            hp.name = QStringLiteral("HD 600");
            hp.bands = {PeqBand{PeqType::Peak, 1000, 3, 1}};
            eng->setParametric(hp, true);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().parametric, QStringLiteral("HD 600"), 2000);
            eng->setMasterVolume(0.5);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().volume, 0.5, 2000);
            QVERIFY(!log.offThread);
            const qsizetype was = log.seen.size();
            QElapsedTimer t;
            t.start();
            for (int i = 0; i < 200; ++i) { eng->setPreamp(-(i % 12)); QTest::qWait(2); }
            QTest::qWait(400);
            const double seconds = t.elapsed() / 1000.0;
            QVERIFY2(log.seen.size() - was <= qsizetype(std::ceil(seconds * 5)) + 1,
                     qPrintable(QStringLiteral("%1 signals in %2 s").arg(log.seen.size() - was).arg(seconds)));
            const qsizetype quiet = log.seen.size();
            QTest::qWait(1200);
            QCOMPARE(log.seen.size(), quiet);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aWrongRateHintShowsTheResample() {
        const QString f48 = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f48.isEmpty());
        {
            auto eng = makeEngine();
            QCOMPARE(eng->targetRate(), 0);
            eng->loadTrack(DeckSpec{f48, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, 48000, 3000);
            const SignalPath p = eng->signalPath();
            QCOMPARE(p.outputRate, 44100);
            QVERIFY(!p.bitPerfect);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aJoinedTrackNamesItsFormat() {
        const QString a = makeFlacFixture(48000, 24, 2, "sine");
        const QString b = makeFlacFixture(48000, 16, 2, "sine");
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceDepth, 24, 6000);
            QCOMPARE(eng->signalPath().trackId, QStringLiteral("A"));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().trackId, QStringLiteral("B"), 2000);
            QCOMPARE(eng->signalPath().sourceDepth, 16);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRateChangeHoldsTheSettledPath() {
        const QString f96 = makeFlacFixture(96000, 16, 10, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f96.isEmpty() && !f44.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitPerfect, 6000);
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{f44, QStringLiteral("u"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().sourceRate == 44100 && eng->signalPath().bitPerfect, 6000);
            for (const SignalPath& p : log.seen) QVERIFY(p.bitPerfect);
            QCOMPARE(eng->signalPath().outputRate, 44100);
            QTcpServer silent;
            QVERIFY(silent.listen(QHostAddress::LocalHost));
            QList<QTcpSocket*> held;
            QObject::connect(&silent, &QTcpServer::newConnection, [&] {
                while (QTcpSocket* sock = silent.nextPendingConnection()) held << sock;
            });
            log.seen.clear();
            QElapsedTimer t;
            t.start();
            eng->loadTrack(DeckSpec{QStringLiteral("http://127.0.0.1:%1/never.flac").arg(silent.serverPort()),
                                    QStringLiteral("v"), 0, 0});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().trackId, QStringLiteral("v"), 2000);
            QCOMPARE(eng->signalPath().sourceRate, 0);
            QVERIFY(eng->signalPath().bitPerfect);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->signalPath().bitPerfect, 4000);
            QVERIFY2(t.elapsed() >= 1900, qPrintable(QString::number(t.elapsed())));
            eng->stop();
            qDeleteAll(held);
        }
        SourceDeck::joinAllTeardowns();
    }

    void a24BitAlacIsTwentyFourBits() {
        if (!have("avenc_alac") || !have("mp4mux") || !have("qtdemux") || !autoplugs("avdec_alac"))
            QSKIP("avenc_alac/mp4mux/qtdemux/avdec_alac missing (gst-libav)");
        const QString alac = makeEncoded(QStringLiteral("sine-24.m4a"), QStringLiteral(
            "audiotestsrc wave=sine volume=0.5 samplesperbuffer=480 num-buffers=300 ! audioconvert "
            "! audio/x-raw,format=S32LE,rate=48000,channels=2 ! avenc_alac ! mp4mux ! filesink location=\"%1\""));
        QVERIFY(!alac.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S32LE,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{alac, QStringLiteral("t"), 0, 48000});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().codec, QStringLiteral("alac"), 6000);
            QCOMPARE(eng->signalPath().sourceDepth, 24);
            QCOMPARE(eng->currentSourceFormat().depth, 24);
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLossyCopyNamesItsBitrate() {
        const QString mp3 = makeMp3(44100, 2, 192, 6);
        const QString opus = makeEncoded(QStringLiteral("noise-96.webm"), QStringLiteral(
            "audiotestsrc wave=white-noise volume=0.3 samplesperbuffer=480 num-buffers=600 ! audioconvert "
            "! audio/x-raw,rate=48000,channels=2 ! opusenc bitrate=96000 ! webmmux ! filesink location=\"%1\""));
        QVERIFY(!mp3.isEmpty() && !opus.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{mp3, QStringLiteral("m"), 0, 44100});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().bitrate, 192, 6000);
            QVERIFY(!eng->signalPath().bitrateAverage);
            QCOMPARE(eng->signalPath().codec, QStringLiteral("mp3"));
            eng->loadTrack(DeckSpec{opus, QStringLiteral("o"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().trackId == QStringLiteral("o") && eng->signalPath().bitrate > 0, 8000);
            const SignalPath p = eng->signalPath();
            QVERIFY2(p.bitrate >= 80 && p.bitrate <= 112, qPrintable(QString::number(p.bitrate)));
            QVERIFY(p.bitrateAverage);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aFormatChangeMidStreamIsRead() {
        const QString a = makeMp3(44100, 2, 128, 2), b = makeMp3(48000, 1, 64, 4);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        const QString both = tempDir_->filePath(QStringLiteral("two-formats.mp3"));
        {
            QFile out(both), fa(a), fb(b);
            QVERIFY(out.open(QIODevice::WriteOnly) && fa.open(QIODevice::ReadOnly) && fb.open(QIODevice::ReadOnly));
            out.write(fa.readAll());
            out.write(fb.readAll());
        }
        {
            auto eng = makeEngine();
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{both, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().sourceRate == 44100 && eng->signalPath().sourceChannels == 2, 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().sourceRate == 48000 && eng->signalPath().sourceChannels == 1, 8000);
            QCOMPARE(eng->signalPath().trackId, QStringLiteral("t"));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aStageChangeShowsAtOnce() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitPerfect, 6000);
            QElapsedTimer t;
            t.start();
            eng->setPreamp(-2);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->signalPath().bitPerfect, 2000);
            QVERIFY2(t.elapsed() < 500, qPrintable(QString::number(t.elapsed())));
            QVERIFY(eng->signalPath().eq);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aVbrCopyShowsItsWholeAverage() {
        const QString ogg = makeWithFfmpeg(QStringLiteral("tone-then-noise.ogg"), {
            "-f", "lavfi", "-i", "sine=frequency=440:duration=4:sample_rate=48000",
            "-f", "lavfi", "-i", "anoisesrc=duration=6:sample_rate=48000:amplitude=0.3",
            "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-ac", "2", "-c:a", "libopus", "-b:a", "128k"});
        if (ogg.isEmpty()) QSKIP("no ffmpeg");
        const int whole = int(QFileInfo(ogg).size() * 8 / 10.0 / 1000 + 0.5);
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{ogg, QStringLiteral("v"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitrate > 0, 3000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 7, 12000);
            QSet<int> figures;
            for (const SignalPath& p : log.seen)
                if (p.trackId == QStringLiteral("v") && p.bitrate > 0) figures << p.bitrate;
            QCOMPARE(figures.size(), 1);
            const int shown = *figures.cbegin();
            QVERIFY2(std::abs(shown - whole) <= 2, qPrintable(QStringLiteral("%1 shown, %2 whole").arg(shown).arg(whole)));
            QVERIFY(eng->signalPath().bitrateAverage);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLateStreamShowsItsWholeAverage() {
        const QString webm = makeWithFfmpeg(QStringLiteral("tone-then-noise.webm"), {
            "-f", "lavfi", "-i", "sine=frequency=440:duration=4:sample_rate=48000",
            "-f", "lavfi", "-i", "anoisesrc=duration=6:sample_rate=48000:amplitude=0.3",
            "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-ac", "2", "-c:a", "libopus", "-b:a", "128k"});
        if (webm.isEmpty()) QSKIP("no ffmpeg");
        QFile f(webm);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray body = f.readAll();
        const int whole = int(body.size() * 8 / 10.0 / 1000 + 0.5);
        HttpAudioServer server(body, QByteArrayLiteral("audio/webm"), true, 600);
        server.start();
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{QStringLiteral("http://127.0.0.1:%1/a.webm").arg(server.port()), QStringLiteral("l"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitrate > 0, 5000);
            QVERIFY2(std::abs(eng->signalPath().bitrate - whole) <= 2,
                     qPrintable(QStringLiteral("%1 shown, %2 whole").arg(eng->signalPath().bitrate).arg(whole)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTaggedAverageBeatsALargeCover() {
        const QString mp3 = makeWithFfmpeg(QStringLiteral("vbr.mp3"), {
            "-f", "lavfi", "-i", "sine=frequency=440:duration=4:sample_rate=44100",
            "-f", "lavfi", "-i", "anoisesrc=duration=6:sample_rate=44100:amplitude=0.3",
            "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-ac", "2", "-c:a", "libmp3lame", "-q:a", "4"});
        const QString cover = makeWithFfmpeg(QStringLiteral("cover.png"), {
            "-f", "lavfi", "-i", "color=c=gray:s=1200x1200,noise=alls=100:allf=t", "-frames:v", "1"});
        if (mp3.isEmpty() || cover.isEmpty()) QSKIP("no ffmpeg");
        const QString covered = makeWithFfmpeg(QStringLiteral("vbr-cover.mp3"), {
            "-i", mp3, "-i", cover, "-map", "0", "-map", "1", "-c", "copy", "-id3v2_version", "3",
            "-disposition:v", "attached_pic"});
        QVERIFY(!covered.isEmpty());
        QVERIFY(QFileInfo(covered).size() > 1000000);
        const int audio = int(QFileInfo(mp3).size() * 8 / 10.0 / 1000 + 0.5);
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{covered, QStringLiteral("c"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitrate > 0, 5000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 2, 6000);
            QSet<int> figures;
            for (const SignalPath& p : log.seen)
                if (p.trackId == QStringLiteral("c") && p.bitrate > 0) figures << p.bitrate;
            QCOMPARE(figures.size(), 1);
            QVERIFY2(std::abs(eng->signalPath().bitrate - audio) <= 3,
                     qPrintable(QStringLiteral("%1 shown, %2 audio").arg(eng->signalPath().bitrate).arg(audio)));
            QVERIFY(eng->signalPath().bitrateAverage);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRunningTagIsNotAHeaderAverage() {
        const QString mp3 = makeWithFfmpeg(QStringLiteral("vbr-noxing.mp3"), {
            "-f", "lavfi", "-i", "sine=frequency=440:duration=12:sample_rate=44100",
            "-f", "lavfi", "-i", "anoisesrc=duration=18:sample_rate=44100:amplitude=0.3",
            "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-ac", "2", "-c:a", "libmp3lame", "-q:a", "2",
            "-write_xing", "0"});
        if (mp3.isEmpty()) QSKIP("no ffmpeg");
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{mp3, QStringLiteral("x"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 16, 21000);
            QList<int> figures;
            for (const SignalPath& p : log.seen)
                if (p.trackId == QStringLiteral("x") && p.bitrate > 0 && (figures.isEmpty() || figures.last() != p.bitrate))
                    figures << p.bitrate;
            QVERIFY2(!figures.isEmpty() && figures.size() <= 2, qPrintable(QString::number(figures.size())));
            QVERIFY(eng->signalPath().bitrateAverage);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anUnsizedStreamShowsItsRunningAverageOnce() {
        const QString webm = makeWithFfmpeg(QStringLiteral("noise-96-ffmpeg.webm"), {
            "-f", "lavfi", "-i", "anoisesrc=duration=14:sample_rate=48000:amplitude=0.3", "-ac", "2",
            "-c:a", "libopus", "-b:a", "96k"});
        if (webm.isEmpty()) QSKIP("no ffmpeg");
        QFile f(webm);
        QVERIFY(f.open(QIODevice::ReadOnly));
        HttpAudioServer server(f.readAll(), QByteArrayLiteral("audio/webm"), false);
        server.start();
        {
            auto eng = makeEngine();
            PathLog log(*eng);
            eng->loadTrack(DeckSpec{QStringLiteral("http://127.0.0.1:%1/a.webm").arg(server.port()), QStringLiteral("w"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitrate > 0, 14000);
            QVERIFY2(eng->position() >= 9.5, qPrintable(QString::number(eng->position())));
            const int shown = eng->signalPath().bitrate, whole = int(f.size() * 8 / 14.0 / 1000 + 0.5);
            QVERIFY2(std::abs(shown - whole) * 10 <= whole, qPrintable(QStringLiteral("%1 shown, %2 whole").arg(shown).arg(whole)));
            QVERIFY(eng->signalPath().bitrateAverage);
            QTest::qWait(1500);
            QCOMPARE(eng->signalPath().bitrate, shown);
        }
        SourceDeck::joinAllTeardowns();
    }

    void thePathWaitsForItsReadings() {
        using R = AudioEngine::PathReadings;
        R r;
        QVERIFY(!AudioEngine::pathPending(r));
        r.playing = true;
        r.sourceRate = 44100;
        r.sinkCaps = true;
        r.sinkRate = r.outputRate = 44100;
        QVERIFY(!AudioEngine::pathPending(r));
        r.sinkRate = 48000;
        QVERIFY(!AudioEngine::pathPending(r));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.exactSink = true; return x; }()));
        QVERIFY(!AudioEngine::pathPending([&] { R x = r; x.exactSink = true; x.sinkRate = 44100; return x; }()));
        r.sinkRate = 44100;
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.sourceRate = 0; return x; }()));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.sinkCaps = false; return x; }()));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.waiting = true; return x; }()));
        r.pipeWire = true;
        r.graphRate = r.deviceRate = 44100;
        QVERIFY(!AudioEngine::pathPending(r));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.graphRate = 48000; return x; }()));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.deviceRate = 48000; return x; }()));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.graphRate = 0; return x; }()));
        QVERIFY(AudioEngine::pathPending([&] { R x = r; x.freshReading = false; return x; }()));
    }

    static std::vector<float> magnitudes(const QVector<float>& pcm) {
        std::vector<float> m;
        m.reserve(pcm.size() / 2);
        for (qsizetype i = 0; i + 1 < pcm.size(); i += 2) m.push_back(std::abs(pcm[i]));
        return m;
    }
    static float largestStep(const std::vector<float>& m) {
        float worst = 0;
        for (size_t i = 1; i < m.size(); ++i) worst = std::max(worst, std::abs(m[i] - m[i - 1]));
        return worst;
    }
    static float meanOf(const std::vector<float>& m, size_t from, size_t count) {
        double sum = 0;
        const size_t end = std::min(m.size(), from + count);
        for (size_t i = from; i < end; ++i) sum += m[i];
        return end > from ? float(sum / double(end - from)) : 0.0f;
    }
    static float peakOf(const std::vector<float>& m, size_t from, size_t count) {
        float peak = 0;
        for (size_t i = from; i < std::min(m.size(), from + count); ++i) peak = std::max(peak, m[i]);
        return peak;
    }

    void aCrossfadeRampsEverySample() {
        const QString a = makeFlacFixture(48000, 16, 6, "square");
        const QString b = makeFlacFixture(48000, 16, 6, "silence");
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() >= 2.0, 6000);
            eng->crossfadeTo(DeckSpec{b, QStringLiteral("B"), 0, 48000}, 1.0);
            const std::vector<float> m = magnitudes(captureSink(*eng, 2.5));
            QVERIFY(!m.empty());
            const float step = largestStep(m);
            QVERIFY2(step < 0.002f, qPrintable(QStringLiteral("a step of %1 in the fade").arg(step)));
            QVERIFY2(meanOf(m, 0, 480) > 0.45f, qPrintable(QStringLiteral("starts at %1").arg(meanOf(m, 0, 480))));
            QVERIFY2(peakOf(m, m.size() - 4800, 4800) < 0.01f,
                     qPrintable(QStringLiteral("ends at %1").arg(peakOf(m, m.size() - 4800, 4800))));
            QTRY_COMPARE_WITH_TIMEOUT(eng->fadeProgress(), 0.0, 2000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aPausedFadeResumesWhereItStopped() {
        const QString a = makeFlacFixture(48000, 16, 6, "square");
        const QString b = makeFlacFixture(48000, 16, 6, "silence");
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            bool paused = false, resumed = false;
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() >= 1.0, 6000);
            eng->crossfadeTo(DeckSpec{b, QStringLiteral("B"), 0, 48000}, 2.0);
            QTimer poll;
            poll.setInterval(5);
            connect(&poll, &QTimer::timeout, eng.get(), [&] {
                if (paused || eng->fadeProgress() < 0.5) return;
                paused = true;
                eng->setPaused(true);
                QTimer::singleShot(1000, eng.get(), [&] { eng->setPaused(false); resumed = true; });
            });
            poll.start();
            const std::vector<float> m = magnitudes(captureSink(*eng, 3.0));
            poll.stop();
            QVERIFY(paused && resumed);
            QVERIFY(!m.empty());
            const float step = largestStep(m);
            QVERIFY2(step < 0.002f, qPrintable(QStringLiteral("a step of %1 across the pause").arg(step)));
            QVERIFY2(peakOf(m, m.size() - 4800, 4800) < 0.01f,
                     qPrintable(QStringLiteral("ends at %1").arg(peakOf(m, m.size() - 4800, 4800))));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSeekMidFadeKeepsTheCurve() {
        const QString a = makeFlacFixture(48000, 16, 6, "square");
        const QString b = makeFlacFixture(48000, 16, 8, "silence");
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            double before = -1, after = -1;
            bool seeked = false;
            QElapsedTimer since;
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() >= 1.0, 6000);
            eng->crossfadeTo(DeckSpec{b, QStringLiteral("B"), 0, 48000}, 2.0);
            QTimer poll;
            poll.setInterval(5);
            connect(&poll, &QTimer::timeout, eng.get(), [&] {
                if (!seeked && eng->fadeProgress() >= 0.3) {
                    before = eng->fadeProgress();
                    eng->seekTo(4.0, false);
                    seeked = true;
                    since.start();
                } else if (seeked && after < 0 && since.elapsed() > 150 && !eng->seekPending()) {
                    after = eng->fadeProgress();
                }
            });
            poll.start();
            const std::vector<float> m = magnitudes(captureSink(*eng, 3.0));
            poll.stop();
            QVERIFY(seeked && after >= 0);
            QVERIFY2(after >= before - 0.05 && after < 0.9,
                     qPrintable(QStringLiteral("progress %1 before the seek, %2 after").arg(before).arg(after)));
            QVERIFY2(eng->position() > 4.0, qPrintable(QStringLiteral("at %1").arg(eng->position())));
            QVERIFY(!m.empty());
            const float step = largestStep(m);
            QVERIFY2(step < 0.002f, qPrintable(QStringLiteral("a step of %1 across the seek").arg(step)));
            QVERIFY2(peakOf(m, m.size() - 4800, 4800) < 0.01f,
                     qPrintable(QStringLiteral("ends at %1").arg(peakOf(m, m.size() - 4800, 4800))));
        }
        SourceDeck::joinAllTeardowns();
    }

    void anEndFadeTakesEffectOnTheNextBuffer() {
        const QString a = makeFlacFixture(48000, 16, 10, "square");
        QVERIFY(!a.isEmpty());
        DeckOut out;
        GstElement* pipeline = gst_parse_launch("audiomixer name=m ! fakesink sync=true", nullptr);
        GstElement* mixer = gst_bin_get_by_name(GST_BIN(pipeline), "m");
        {
            SourceDeck deck(pipeline, mixer, QUrl::fromLocalFile(a).toString().toStdString(), 48000);
            watchDeck(deck, out);
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= 3, 5000);
            deck.startFade(false, 2.0);
            QTRY_VERIFY_WITH_TIMEOUT(deck.fadeProgress() >= 0.2, 5000);
            const int from = out.count;
            deck.endFade(0.25);
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= from + 4, 5000);
            std::lock_guard<std::mutex> lk(out.m);
            for (int i = from + 1; i < from + 4; ++i)
                QVERIFY2(out.spans[i].first > 0.1245f && out.spans[i].second < 0.1255f,
                         qPrintable(QStringLiteral("buffer %1 after the call spans %2..%3")
                                        .arg(i - from).arg(out.spans[i].first).arg(out.spans[i].second)));
        }
        gst_element_set_state(pipeline, GST_STATE_NULL);
        SourceDeck::joinAllTeardowns();
        gst_object_unref(mixer);
        gst_object_unref(pipeline);
    }

    void levelChangesRaceNoBuffer() {
        const QString a = makeFlacFixture(48000, 16, 10, "square");
        QVERIFY(!a.isEmpty());
        DeckOut out;
        GstElement* pipeline = gst_parse_launch("audiomixer name=m ! fakesink sync=true", nullptr);
        GstElement* mixer = gst_bin_get_by_name(GST_BIN(pipeline), "m");
        {
            SourceDeck deck(pipeline, mixer, QUrl::fromLocalFile(a).toString().toStdString(), 48000);
            watchDeck(deck, out);
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= 1, 5000);
            QElapsedTimer t;
            t.start();
            for (int i = 0; t.elapsed() < 1500; ++i) {
                deck.startFade(i % 2 == 0, 0.05);
                if (i % 3 == 0) deck.holdFade();
                deck.rampGain(i % 2 ? 0.5 : 1.0, 0.01);
                if (i % 5 == 0) deck.setGain(0.75);
                deck.endFade(i % 7 == 0 ? 0.0 : 1.0);
                std::this_thread::yield();
            }
            deck.setGain(1.0);
            deck.endFade(0.5);
            const int from = out.count;
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= from + 4, 5000);
            std::lock_guard<std::mutex> lk(out.m);
            QVERIFY2(out.spans[from + 3].first > 0.2495f && out.spans[from + 3].second < 0.2505f,
                     qPrintable(QStringLiteral("spans %1..%2").arg(out.spans[from + 3].first).arg(out.spans[from + 3].second)));
        }
        gst_element_set_state(pipeline, GST_STATE_NULL);
        SourceDeck::joinAllTeardowns();
        gst_object_unref(mixer);
        gst_object_unref(pipeline);
    }

    void aGainStageScalesTheDeck() {
        const QString a = makeFlacFixture(48000, 16, 10, "square");
        QVERIFY(!a.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{a, QStringLiteral("t"), 0, 0, -6.0});
            QCOMPARE(eng->currentGainDb(), -6.0);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            const std::vector<float> before = magnitudes(captureSink(*eng, 0.2));
            QVERIFY(!before.empty());
            const float scaled = meanOf(before, 0, before.size());
            QVERIFY2(std::abs(scaled - 0.5f * 0.501f) <= 0.001f, qPrintable(QStringLiteral("amplitude %1").arg(scaled)));

            struct Rise { float above = 0; std::atomic<qint64> ns{-1}; };
            auto rise = std::make_shared<Rise>();
            rise->above = scaled + 0.005f;
            GstObject* bin = gst_element_get_parent(eng->audibleSink());
            GstElement* gain = nullptr;
            GstIterator* it = gst_bin_iterate_recurse(GST_BIN(bin));
            GValue v = G_VALUE_INIT;
            while (!gain && gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
                auto* el = GST_ELEMENT(g_value_get_object(&v));
                if (g_str_has_prefix(GST_OBJECT_NAME(el), "gain")) gain = GST_ELEMENT(gst_object_ref(el));
                g_value_reset(&v);
            }
            g_value_unset(&v);
            gst_iterator_free(it);
            gst_object_unref(bin);
            QVERIFY(gain);
            GstPad* gainSrc = gst_element_get_static_pad(gain, "src");
            using RiseRef = std::shared_ptr<Rise>;
            const gulong riseProbe = gst_pad_add_probe(gainSrc, GST_PAD_PROBE_TYPE_BUFFER, [](GstPad*, GstPadProbeInfo* info, gpointer user) {
                Rise* r = static_cast<RiseRef*>(user)->get();
                GstMapInfo map;
                GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
                if (r->ns >= 0 || !gst_buffer_map(buf, &map, GST_MAP_READ)) return GST_PAD_PROBE_OK;
                const auto* x = reinterpret_cast<const float*>(map.data);
                for (gsize i = 0; i < map.size / 4; i += 2)
                    if (std::abs(x[i]) > r->above) {
                        r->ns = std::chrono::duration_cast<std::chrono::nanoseconds>(
                            std::chrono::steady_clock::now().time_since_epoch()).count();
                        break;
                    }
                gst_buffer_unmap(buf, &map);
                return GST_PAD_PROBE_OK;
            }, new RiseRef(rise), [](gpointer p) { delete static_cast<RiseRef*>(p); });
            const auto removeProbe = qScopeGuard([&] {
                gst_pad_remove_probe(gainSrc, riseProbe);
                gst_object_unref(gainSrc);
                gst_object_unref(gain);
            });
            const qint64 calledNs = std::chrono::duration_cast<std::chrono::nanoseconds>(
                std::chrono::steady_clock::now().time_since_epoch()).count();
            eng->setCurrentGainDb(0);
            QCOMPARE(eng->currentGainDb(), 0.0);
            const std::vector<float> m = magnitudes(captureSink(*eng, 0.6));
            const qint64 riseNs = rise->ns;
            QVERIFY2(riseNs >= 0, "the gain stage never rose");
            QVERIFY2(riseNs - calledNs <= 300'000'000,
                     qPrintable(QStringLiteral("the gain stage rose %1 ms after the call").arg((riseNs - calledNs) / 1e6)));
            QVERIFY(!m.empty());
            const float step = largestStep(m);
            QVERIFY2(step < 0.01f, qPrintable(QStringLiteral("a step of %1 in the ramp").arg(step)));
            size_t rampFrom = m.size(), full = m.size();
            for (size_t i = 0; i < m.size(); ++i) {
                if (rampFrom == m.size() && m[i] > scaled + 0.005f) rampFrom = i;
                if (std::abs(m[i] - 0.5f) > 0.002f) full = m.size();
                else if (full == m.size()) full = i;
            }
            QVERIFY2(rampFrom < m.size(), "the gain never rose");
            QVERIFY2(full < m.size(), "the gain never came back to unity");
            QVERIFY2(full - rampFrom <= size_t(0.150 * 48000),
                     qPrintable(QStringLiteral("unity %1 ms after the ramp began").arg((full - rampFrom) / 48.0)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void decksResampleAtTheChosenQuality() {
        const QString f44 = makeFlacFixture(44100, 16, 2, "sine");
        QVERIFY(!f44.isEmpty());
        GstElement* pipeline = gst_parse_launch("audiomixer name=m ! fakesink", nullptr);
        QVERIFY(pipeline);
        GstElement* mixer = gst_bin_get_by_name(GST_BIN(pipeline), "m");
        {
            SourceDeck deck(pipeline, mixer, QUrl::fromLocalFile(f44).toString().toStdString(), 48000);
            QCOMPARE(deck.resampleQuality(), kResampleQuality);
        }
        SourceDeck::joinAllTeardowns();
        gst_object_unref(mixer);
        gst_element_set_state(pipeline, GST_STATE_NULL);
        gst_object_unref(pipeline);
    }

    void aRampWaitingAtASeekStartsWhereTheRunningOneGot() {
        const QString a = makeFlacFixture(48000, 16, 10, "square");
        QVERIFY(!a.isEmpty());
        DeckOut out;
        GstElement* pipeline = gst_parse_launch("audiomixer name=m ! fakesink sync=true", nullptr);
        GstElement* mixer = gst_bin_get_by_name(GST_BIN(pipeline), "m");
        {
            SourceDeck deck(pipeline, mixer, QUrl::fromLocalFile(a).toString().toStdString(), 48000);
            watchDeck(deck, out);
            deck.setGain(0.2);
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= 2, 5000);
            deck.rampGain(1.0, 2.0);
            const auto lastHi = [&] { std::lock_guard<std::mutex> lk(out.m); return out.spans.back().second; };
            QTRY_VERIFY_WITH_TIMEOUT(lastHi() >= 0.2f, 5000);
            gst_element_set_state(pipeline, GST_STATE_PAUSED);
            QVERIFY(gst_element_get_state(pipeline, nullptr, nullptr, 5 * GST_SECOND) != GST_STATE_CHANGE_FAILURE);
            const int from = out.count;
            const float reached = lastHi();
            QVERIFY2(reached < 0.45f, qPrintable(QStringLiteral("the first ramp is at %1 already").arg(reached)));
            deck.rampGain(0.1, 2.0);
            QVERIFY(deck.seekTo(1.0));
            gst_element_set_state(pipeline, GST_STATE_PLAYING);
            QTRY_VERIFY_WITH_TIMEOUT(out.count >= from + 3, 5000);
            std::lock_guard<std::mutex> lk(out.m);
            QVERIFY2(std::abs(out.spans[from].second - reached) < 0.005f,
                     qPrintable(QStringLiteral("the first ramp reached %1; after the seek the deck starts at %2")
                                    .arg(reached).arg(out.spans[from].second)));
            QVERIFY2(out.spans[from + 2].second < out.spans[from].second,
                     qPrintable(QStringLiteral("not falling: %1 then %2").arg(out.spans[from].second).arg(out.spans[from + 2].second)));
        }
        gst_element_set_state(pipeline, GST_STATE_NULL);
        SourceDeck::joinAllTeardowns();
        gst_object_unref(mixer);
        gst_object_unref(pipeline);
    }

    static Seam seamOf(const std::vector<float>& m) {
        Seam s;
        for (size_t i = 0; i < m.size(); ++i) {
            if (m[i] > 0.4f) { ++s.aFrames; s.lastA = qsizetype(i); }
            else if (m[i] > 0.2f && m[i] < 0.3f) { ++s.bFrames; if (s.firstB < 0) s.firstB = qsizetype(i); }
        }
        return s;
    }
    static QString seamText(const Seam& s) {
        return QStringLiteral("A %1 frames, last at %2; B %3 frames, first at %4")
            .arg(s.aFrames).arg(s.lastA).arg(s.bFrames).arg(s.firstB);
    }

    void gaplessJoinIsSampleContiguous() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QVERIFY(eng->nextArmed());
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QCOMPARE(joined.at(0).at(0).toString(), QStringLiteral("B"));
            QCOMPARE(ended.size(), 0);
            QVERIFY(!eng->nextArmed());
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(s.lastA >= 0 && s.firstB == s.lastA + 1, qPrintable(seamText(s)));
            QCOMPARE(joined.size(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anOpusJoinIsContiguous() {
        const QString a = makeOpusFixture(QStringLiteral("join-a"), 2 * 48000, [](int i) {
            return 0.5 * std::sin(kTwoPi440 * i / 48000.0); });
        const QString b = makeOpusFixture(QStringLiteral("join-b"), 2 * 48000, [](int i) {
            return 0.25 * std::sin(kTwoPi440 * i / 48000.0); });
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QCOMPARE(ended.size(), 0);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            const std::vector<float> m = magnitudes(untap(*tap));
            qsizetype first = -1, last = -1, quiet = 0, longestQuiet = 0;
            for (size_t i = 0; i < m.size(); ++i)
                if (m[i] > 0.05f) { if (first < 0) first = qsizetype(i); last = qsizetype(i); }
            for (qsizetype i = first; first >= 0 && i <= last; ++i) {
                quiet = m[size_t(i)] < 0.02f ? quiet + 1 : 0;
                longestQuiet = std::max(longestQuiet, quiet);
            }
            const QString seen = QStringLiteral("sound over %1 frames, longest quiet run %2").arg(last - first + 1).arg(longestQuiet);
            qInfo("Opus join: %s", qPrintable(seen));
            QVERIFY2(first >= 0 && std::abs(last - first + 1 - 4 * 48000) <= 16, qPrintable(seen));
            QVERIFY2(longestQuiet <= 6, qPrintable(seen));
        }
        SourceDeck::joinAllTeardowns();
    }

    void anEndTrimIsSampleAccurate() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        QVERIFY(!a.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            eng->setCurrentEndAt(1.0);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 5000);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(std::abs(s.aFrames - 48000) <= 1, qPrintable(seamText(s)));
            QCOMPARE(ended.size(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTrimmedEndJoinsTheNextStart() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            connect(eng.get(), &AudioEngine::joined, this, [&] { eng->setCurrentEndAt(1.5); });
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            eng->setCurrentEndAt(1.0);
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0.5, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 5000);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 5000);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(std::abs(s.aFrames - 48000) <= 1, qPrintable(seamText(s)));
            QVERIFY2(s.firstB == s.lastA + 1, qPrintable(seamText(s)));
            QVERIFY2(std::abs(s.bFrames - 48000) <= 1, qPrintable(seamText(s)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRateChangeIsNeverArmedUnderCut() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString hires96 = makeFlacFixture(96000, 24, 2, "square");
        QVERIFY(!a.isEmpty() && !hires96.isEmpty());
        {
            auto eng = makeEngine();
            QCOMPARE(eng->targetRate(), 0);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QCOMPARE(eng->outputRate(), 48000);
            QVERIFY(!eng->armNext(DeckSpec{hires96, QStringLiteral("H"), 0, 96000}));
            QVERIFY(!eng->nextArmed());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLoadDropsTheArmedDeck() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        const QString c = makeFlacFixture(48000, 16, 6, "sine");
        QVERIFY(!a.isEmpty() && !b.isEmpty() && !c.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.2, 5000);
            eng->loadTrack(DeckSpec{c, QStringLiteral("C"), 0, 48000});
            QVERIFY(!eng->nextArmed());
            QTest::qWait(2500);
            QCOMPARE(joined.size(), 0);
            QVERIFY2(eng->position() > 1.5, qPrintable(QStringLiteral("C at %1").arg(eng->position())));
        }
        SourceDeck::joinAllTeardowns();
    }

    void anArmedDeckThatFailsLeavesTheEnd() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        QVERIFY(!a.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{QStringLiteral("file:///nonexistent/melo.flac"), QStringLiteral("X"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            QTest::qWait(500);
            QCOMPARE(ended.size(), 1);
            QCOMPARE(joined.size(), 0);
            QCOMPARE(errors.size(), 0);
            QVERIFY(!eng->nextArmed());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSeekAfterArmingStillJoins() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 5000);
            const auto tap = tapSink(*eng);
            eng->seekTo(1.8);
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 5000);
            QTest::qWait(300);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(s.lastA >= 0 && s.firstB == s.lastA + 1, qPrintable(seamText(s)));
            QCOMPARE(joined.size(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    static void blockAcrossTheEnd(AudioEngine& eng) {
        QTRY_VERIFY_WITH_TIMEOUT(eng.position() > 1.2, 5000);
        QThread::msleep(1500);
    }

    void anArmWhileAJoinWaitsFollowsTheJoinedTrack() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            blockAcrossTheEnd(*eng);
            QVERIFY(eng->nextArmed());
            QVERIFY(eng->armNext(DeckSpec{a, QStringLiteral("C"), 0, 48000}));
            QCOMPARE(joined.size(), 1);
            QCOMPARE(joined.at(0).at(0).toString(), QStringLiteral("B"));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 2, 5000);
            QCOMPARE(joined.at(1).at(0).toString(), QStringLiteral("C"));
            QCOMPARE(ended.size(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSeekWhileAJoinWaitsSeeksTheJoinedTrack() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            const auto tap = tapSink(*eng);
            blockAcrossTheEnd(*eng);
            qsizetype mark;
            { std::lock_guard<std::mutex> lk(tap->m); mark = tap->pcm.size() / 2; }
            eng->seekTo(1.4);
            QCOMPARE(joined.size(), 1);
            QCOMPARE(ended.size(), 0);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 5000);
            const std::vector<float> m = magnitudes(untap(*tap));
            const auto both = std::count_if(m.begin(), m.end(), [](float x) { return x > 0.6f; });
            QVERIFY2(both == 0, qPrintable(QStringLiteral("%1 frames carry A and B at once").arg(both)));
            const auto bAfter = std::count_if(m.begin() + std::min<qsizetype>(mark, qsizetype(m.size())), m.end(),
                                              [](float x) { return x > 0.2f && x < 0.3f; });
            QVERIFY2(bAfter >= 0.55 * 48000 && bAfter <= 0.95 * 48000,
                     qPrintable(QStringLiteral("%1 s of B after the seek").arg(bAfter / 48000.0)));
            QCOMPARE(ended.size(), 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aCrossfadeWhileAJoinWaitsFadesFromTheJoinedTrack() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        const QString c = makeFlacFixture(48000, 16, 6, "silence");
        QVERIFY(!a.isEmpty() && !b.isEmpty() && !c.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            blockAcrossTheEnd(*eng);
            const auto tap = tapSink(*eng);
            eng->crossfadeTo(DeckSpec{c, QStringLiteral("C"), 0, 48000}, 0.5);
            QCOMPARE(joined.size(), 1);
            QTRY_COMPARE_WITH_TIMEOUT(eng->fadeProgress(), 0.0, 3000);
            QTest::qWait(300);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(s.bFrames > 4800, qPrintable(seamText(s)));
            QCOMPARE(ended.size(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTrimJustBeforeAStallEndsTheTrack() {
        const QString a = makeFlacFixture(48000, 16, 6, "sine");
        QFile f(a);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray body = f.readAll();
        double stopAt = -1;
        {
            CutServer server(body, body.size() / 2, -1, "audio/flac");
            server.start();
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{QStringLiteral("http://127.0.0.1:%1/a.flac").arg(server.port()), QStringLiteral("A"), 0, 48000});
            double was = -2;
            for (int i = 0; i < 40 && stopAt < 0; ++i) {
                QTest::qWait(250);
                const double p = eng->position();
                if (p > 0.5 && std::abs(p - was) < 1e-6) stopAt = p;
                was = p;
            }
            eng.reset();
            SourceDeck::joinAllTeardowns();
        }
        QVERIFY2(stopAt > 0.5, "the source never stalled");
        for (const double back : {0.02, 0.08, 0.0}) {
            CutServer server(body, body.size() / 2, -1, "audio/flac");
            server.start();
            auto eng = makeEngine();
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{QStringLiteral("http://127.0.0.1:%1/a.flac").arg(server.port()), QStringLiteral("A"), 0, 48000});
            eng->setCurrentEndAt(stopAt - back);
            QTRY_VERIFY2_WITH_TIMEOUT(ended.size() == 1, qPrintable(QStringLiteral("no end at %1, stalled at %2, position %3")
                                          .arg(stopAt - back).arg(stopAt).arg(eng->position())), int(stopAt * 1000) + 3000);
            eng.reset();
            SourceDeck::joinAllTeardowns();
        }
    }

    void anArmedDeckWhoseConnectionDropsIsSkipped() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 6, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        QFile f(b);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray body = f.readAll();
        CutServer server(body, body.size() / 2, body.size() - 16384, "audio/flac");
        server.start();
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{QStringLiteral("http://127.0.0.1:%1/b.flac").arg(server.port()), QStringLiteral("B"), 0, 48000}));
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 5000);
            server.drop();
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            QTest::qWait(1500);
            QCOMPARE(joined.size(), 0);
            QCOMPARE(errors.size(), 0);
            QCOMPARE(ended.size(), 1);
            QVERIFY(!eng->nextArmed());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLateBufferLeavesNoGapAndTheJoinHolds() {
        const QString a = makeFlacFixture(48000, 16, 3, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            shiftTimestamps(*eng, Shift{});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            const std::vector<float> m = magnitudes(untap(*tap));
            const Seam s = seamOf(m);
            QVERIFY2(s.aFrames == 144000, qPrintable(seamText(s)));
            QVERIFY2(s.firstB == s.lastA + 1, qPrintable(seamText(s)));
            const auto gaps = silences(m, 1);
            const size_t gapAt = gaps.empty() ? m.size() : gaps.front().first;
            QVERIFY2(gapAt > size_t(s.lastA), qPrintable(QStringLiteral("silence at frame %1").arg(gapAt)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aHeldJumpMovesTheDeckAndTheJoinFollows() {
        const QString a = makeFlacFixture(48000, 16, 3, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            shiftTimestamps(*eng, Shift{50, true, GST_SECOND / 2});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 6000);
            const std::vector<float> m = magnitudes(untap(*tap));
            const Seam s = seamOf(m);
            QVERIFY2(s.firstB == s.lastA + 1, qPrintable(seamText(s)));
            const auto gaps = silences(m, 1);
            QVERIFY2(gaps.size() == 1, qPrintable(QStringLiteral("%1 silences").arg(gaps.size())));
            QVERIFY2(std::abs(qsizetype(gaps[0].second) - 2400) <= 1,
                     qPrintable(QStringLiteral("a silence of %1 frames").arg(gaps[0].second)));
            QVERIFY2(gaps[0].first >= size_t(1.4 * 48000), qPrintable(QStringLiteral("moved at frame %1").arg(gaps[0].first)));
            QVERIFY2(s.aFrames == 144000, qPrintable(seamText(s)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTrimAfterLateBuffersCutsAtTheSample() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        QVERIFY(!a.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            Shift late{50, true, GST_SECOND / 2};
            late.beforeTrim = true;
            shiftTimestamps(*eng, late);
            eng->setCurrentEndAt(1.0);
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 5000);
            const Seam s = seamOf(magnitudes(untap(*tap)));
            QVERIFY2(std::abs(s.aFrames - 48000) <= 1, qPrintable(seamText(s)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void anEndShortOfTheTrackIsNotAJoin() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            eng->setCurrentEndAt(40.0);
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 5000);
            QCOMPARE(joined.size(), 0);
            QVERIFY(!eng->nextArmed());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSmallLengthMismatchStillJoins() {
        const QString a = makeFlacFixture(48000, 16, 32, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 30, 48000});
            eng->setCurrentEndAt(34.0);
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
            QCOMPARE(ended.size(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void anEndForTheReplacedTrackLeavesTheJoinedOne() {
        const QString a = makeFlacFixture(48000, 16, 2, "square");
        const QString b = makeFlacFixture(48000, 16, 2, "square", 0.25);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy ended(eng.get(), &AudioEngine::trackEnded);
            QElapsedTimer sinceJoin;
            connect(eng.get(), &AudioEngine::joined, this, [&] {
                sinceJoin.start();
                eng->setCurrentEndAt(0.5, QStringLiteral("A"));
            });
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(ended.size(), 1, 8000);
            QVERIFY2(sinceJoin.elapsed() > 1200, qPrintable(QStringLiteral("B ended %1 ms after joining").arg(sinceJoin.elapsed())));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aTrackThatEndsPlaysItsTailBeforeTheNext_data() {
        QTest::addColumn<bool>("stopFirst");
        QTest::newRow("load later") << false;
        QTest::newRow("stop, load later") << true;
    }
    void aTrackThatEndsPlaysItsTailBeforeTheNext() {
        QFETCH(bool, stopFirst);
        const QString tone = makeFlacFixture(48000, 16, 1, "square");
        const QString silence = makeFlacFixture(48000, 16, 10, "silence");
        QVERIFY(!tone.isEmpty() && !silence.isEmpty());
        {
            std::atomic<guint64> toneEnd{0};
            auto eng = makeEngine();
            g_object_set(eng->audibleSink(), "signal-handoffs", TRUE, nullptr);
            g_signal_connect(eng->audibleSink(), "handoff", G_CALLBACK(+[](GstElement*, GstBuffer* b, GstPad*, gpointer user) {
                if (!GST_BUFFER_PTS_IS_VALID(b) || !GST_BUFFER_DURATION_IS_VALID(b)) return;
                GstMapInfo map;
                if (!gst_buffer_map(b, &map, GST_MAP_READ)) return;
                bool sound = false;
                for (gsize i = 0; i < map.size && !sound; ++i) sound = map.data[i] != 0;
                gst_buffer_unmap(b, &map);
                if (!sound) return;
                auto* end = static_cast<std::atomic<guint64>*>(user);
                const guint64 e = GST_BUFFER_PTS(b) + GST_BUFFER_DURATION(b);
                for (guint64 was = *end; e > was && !end->compare_exchange_weak(was, e);) {}
            }), &toneEnd);
            bool ended = false, loaded = false;
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                if (ended) return;
                ended = true;
                if (stopFirst) eng->stop();
                QTimer::singleShot(50, this, [&] {
                    eng->loadTrack(DeckSpec{silence, QStringLiteral("B"), 0, 48000});
                    loaded = true;
                });
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("A"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(loaded, 5000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 4000);
            g_signal_handlers_disconnect_by_data(eng->audibleSink(), &toneEnd);
            QVERIFY2(toneEnd >= guint64(0.9995 * GST_SECOND),
                     qPrintable(QStringLiteral("the 1 s track ended at %1 s at the sink").arg(toneEnd / double(GST_SECOND))));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aNextPictureDuringTheWaitKeepsTheWaitingOne() {
        if (!have("vp8enc") || !have("webmmux") || !have("vp8dec") || !have("videotestsrc"))
            QSKIP("vp8enc/webmmux/vp8dec missing: cannot make a test clip");
        const QString tone = makeFlacFixture(96000, 24, 1, "sine");
        const QString silence = makeFlacFixture(44100, 16, 10, "silence");
        const QString video = makeVideoFixture();
        QVERIFY(!tone.isEmpty() && !silence.isEmpty() && !video.isEmpty());
        {
            auto eng = makeEngine();
            eng->setVideoWanted(true);
            bool ended = false;
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                ended = true;
                eng->loadTrack(DeckSpec{silence, QStringLiteral("B"), 0, 44100});
                eng->attachVideo(video, false, QStringLiteral("B"));
                eng->attachVideo(video, true, QStringLiteral("C"));
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("A"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
            QTRY_COMPARE_WITH_TIMEOUT(eng->outputRate(), 44100, 3000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->hasVideoDeck() && eng->videoView().main != nullptr, 5000);
        }
        VideoDeck::joinAllTeardowns();
        SourceDeck::joinAllTeardowns();
    }

    void aStalePreparedPictureDoesNotAnswerForTheWaitingTrack() {
        const QString tone = makeFlacFixture(96000, 24, 1, "sine");
        const QString silence = makeFlacFixture(44100, 16, 10, "silence");
        QVERIFY(!tone.isEmpty() && !silence.isEmpty());
        {
            auto eng = makeEngine();
            eng->setVideoWanted(true);
            eng->setPreparedVideoTimeoutMs(0);
            bool ended = false, answered = true;
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                ended = true;
                eng->loadTrack(DeckSpec{silence, QStringLiteral("B"), 0, 44100});
                eng->attachVideo(QUrl::fromLocalFile(tempDir_->filePath(QStringLiteral("missing.webm"))).toString(),
                                 false, QStringLiteral("B"));
                answered = eng->hasVideoDeck();
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("A"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
            QVERIFY2(!answered, "a prepared deck past its time answered for the waiting track");
            QTRY_COMPARE_WITH_TIMEOUT(eng->outputRate(), 44100, 3000);
        }
        VideoDeck::joinAllTeardowns();
        SourceDeck::joinAllTeardowns();
    }
    static QVector<float> int24(const guint8* data, gsize size, int width) {
        QVector<float> pcm;
        for (gsize i = 0; i + width <= size; i += width) {
            const guint32 u = data[i] | guint32(data[i + 1]) << 8 | guint32(data[i + 2]) << 16;
            pcm.append(float(gint32(u << 8) >> 8) / 8388608.0f);
        }
        return pcm;
    }
    static QVector<float> decodeFile(const QString& path, const char* format, int rate, const QString& via = {}) {
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "uridecodebin uri=\"%1\" ! audioconvert ! %4audioconvert dithering=none dithering-threshold=32 "
            "! audio/x-raw,format=%2,rate=%3,channels=2 ! appsink name=out sync=false")
            .arg(QUrl::fromLocalFile(path).toString(), QLatin1String(format)).arg(rate)
            .arg(via.isEmpty() ? QString() : via + QStringLiteral(" ! ")).toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); return {}; }
        GstElement* out = gst_bin_get_by_name(GST_BIN(p), "out");
        gst_element_set_state(p, GST_STATE_PLAYING);
        QVector<float> pcm;
        const int width = qstrcmp(format, "S24_32LE") == 0 ? 4 : qstrcmp(format, "S24LE") == 0 ? 3 : 2;
        while (GstSample* s = gst_app_sink_try_pull_sample(GST_APP_SINK(out), 10 * GST_SECOND)) {
            GstBuffer* buf = gst_sample_get_buffer(s);
            GstMapInfo map;
            if (buf && gst_buffer_map(buf, &map, GST_MAP_READ)) {
                if (width > 2) {
                    pcm += int24(map.data, map.size, width);
                } else {
                    const auto* x = reinterpret_cast<const gint16*>(map.data);
                    for (gsize i = 0; i < map.size / 2; ++i) pcm.append(x[i] / 32768.0f);
                }
                gst_buffer_unmap(buf, &map);
            }
            gst_sample_unref(s);
        }
        gst_object_unref(out);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return pcm;
    }
    static qsizetype differing(const QVector<float>& got, const QVector<float>& ref, qsizetype frames) {
        qsizetype g = 0;
        while (g + 1 < got.size() && got[g] == 0.0f && got[g + 1] == 0.0f) g += 2;
        constexpr qsizetype kKey = 32;
        if (got.size() < g + frames * 2) return -1;
        for (qsizetype r = 0; r + frames * 2 <= ref.size(); r += 2) {
            if (!std::equal(got.cbegin() + g, got.cbegin() + g + kKey, ref.cbegin() + r)) continue;
            qsizetype n = 0;
            for (qsizetype i = 0; i < frames * 2; ++i) n += got[g + i] != ref[r + i];
            return n;
        }
        return -1;
    }
    static GstElement* pipelineElement(AudioEngine& e, const char* name) {
        GstObject* parent = e.audibleSink() ? gst_element_get_parent(e.audibleSink()) : nullptr;
        GstElement* el = parent ? gst_bin_get_by_name(GST_BIN(parent), name) : nullptr;
        if (parent) gst_object_unref(parent);
        return el;
    }
    static QString ditherOf(GstElement* conv) {
        if (!conv) return QStringLiteral("no element");
        int method = -1;
        g_object_get(conv, "dithering", &method, nullptr);
        int shaping = -1;
        g_object_get(conv, "noise-shaping", &shaping, nullptr);
        if (shaping != GST_AUDIO_NOISE_SHAPING_NONE) return QStringLiteral("noise shaping %1").arg(shaping);
        return method == GST_AUDIO_DITHER_NONE ? QStringLiteral("none")
             : method == GST_AUDIO_DITHER_TPDF ? QStringLiteral("tpdf") : QString::number(method);
    }
    static QString ditherOf(AudioEngine& e, const char* name) {
        GstElement* conv = pipelineElement(e, name);
        const QString d = ditherOf(conv);
        if (conv) gst_object_unref(conv);
        return d;
    }

    void aNeutralPathLeavesSamplesUntouched_data() {
        QTest::addColumn<int>("rate");
        QTest::addColumn<int>("depth");
        QTest::addColumn<QString>("caps");
        QTest::newRow("96 kHz 24-bit") << 96000 << 24 << QString();
        QTest::newRow("44.1 kHz 16-bit to a 16-bit device") << 44100 << 16 << QStringLiteral(
            "audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
        QTest::newRow("96 kHz 24-bit to an S24 device") << 96000 << 24 << QStringLiteral(
            "audio/x-raw,format=S24LE,rate=96000,channels=2,layout=interleaved");
        QTest::newRow("96 kHz 24-bit to an S24_32 device") << 96000 << 24 << QStringLiteral(
            "audio/x-raw,format=S24_32LE,rate=96000,channels=2,layout=interleaved");
    }
    void aNeutralPathLeavesSamplesUntouched() {
        QFETCH(int, rate);
        QFETCH(int, depth);
        QFETCH(QString, caps);
        const QString noise = makeFlacFixture(rate, depth, 4, "white-noise");
        QVERIFY(!noise.isEmpty());
        const QVector<float> ref = decodeFile(noise, depth == 24 ? "S24_32LE" : "S16LE", rate);
        QVERIFY(ref.size() > rate * 2 * 3);
        {
            if (!caps.isEmpty()) qputenv("MELO_FAKE_SINK_CAPS", caps.toUtf8());
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QCOMPARE(eng->targetRate(), 0);
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, rate});
            const QVector<float> got = captureSink(*eng, 2.0);
            QCOMPARE(differing(got, ref, rate), qsizetype(0));
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 3000);
            QVERIFY(eng->neutral());
        }
        SourceDeck::joinAllTeardowns();
    }

    void anyProcessingEndsBitPerfect_data() {
        QTest::addColumn<QString>("change");
        QTest::addColumn<bool>("neutral");
        QTest::newRow("preamp -1 dB") << QStringLiteral("preamp") << false;
        QTest::newRow("band 3 +1 dB") << QStringLiteral("band") << false;
        QTest::newRow("balance 0.1") << QStringLiteral("balance") << false;
        QTest::newRow("master volume 0.9") << QStringLiteral("master") << true;
        QTest::newRow("gain -2 dB") << QStringLiteral("gain") << false;
        QTest::newRow("fixed rate") << QStringLiteral("fixed") << true;
        QTest::newRow("parametric EQ") << QStringLiteral("parametric") << false;
        QTest::newRow("crossfeed") << QStringLiteral("crossfeed") << false;
    }
    void anyProcessingEndsBitPerfect() {
        QFETCH(QString, change);
        QFETCH(bool, neutral);
        const QString noise = makeFlacFixture(96000, 24, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            auto eng = makeEngine();
            const DeckSpec spec{noise, QStringLiteral("t"), 0, 96000};
            eng->loadTrack(spec);
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 6000);
            if (change == QLatin1String("preamp")) eng->setPreamp(-1);
            else if (change == QLatin1String("band")) eng->setEqBand(3, 1);
            else if (change == QLatin1String("balance")) eng->setBalance(0.1);
            else if (change == QLatin1String("master")) eng->setMasterVolume(0.9);
            else if (change == QLatin1String("gain")) eng->setCurrentGainDb(-2);
            else if (change == QLatin1String("parametric")) eng->setParametric(peakPreset(), true);
            else if (change == QLatin1String("crossfeed")) eng->setCrossfeed(1);
            else {
                eng->setTargetRate(48000);
                eng->loadTrack(spec);
                QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 48000, 6000);
                QTRY_COMPARE_WITH_TIMEOUT(eng->currentSourceFormat().rate, 96000, 3000);
            }
            QVERIFY(!eng->bitPerfect());
            QCOMPARE(eng->neutral(), neutral);
        }
        SourceDeck::joinAllTeardowns();
    }

    static PeqPreset peakPreset(double preampDb = 0) {
        PeqPreset p;
        p.name = QStringLiteral("HD 600");
        p.preampDb = preampDb;
        p.bands = {PeqBand{PeqType::Peak, 1000, 6, 1}};
        return p;
    }
    static double rmsDb(const QVector<float>& v) {
        double sum = 0;
        for (float x : v) sum += double(x) * x;
        return v.isEmpty() ? -999 : 10 * std::log10(sum / double(v.size()));
    }
    static bool passthrough(AudioEngine& e) {
        GstElement* peq = pipelineElement(e, "peq");
        const bool through = peq && gst_base_transform_is_passthrough(GST_BASE_TRANSFORM(peq));
        if (peq) gst_object_unref(peq);
        return through;
    }

    void parametricPeakBoostsItsFrequency_data() {
        QTest::addColumn<int>("rate");
        QTest::newRow("48 kHz") << 48000;
        QTest::newRow("96 kHz") << 96000;
    }
    void parametricPeakBoostsItsFrequency() {
        QFETCH(int, rate);
        for (int freq : {1000, 100}) {
            const QString tone = makeToneFlac(rate, 4, freq, 0.25);
            QVERIFY(!tone.isEmpty());
            {
                auto eng = makeEngine();
                QCOMPARE(eng->targetRate(), 0);
                eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, rate});
                QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), rate, 6000);
                QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
                const double off = rmsDb(captureSink(*eng, 0.5));
                eng->setParametric(peakPreset(), true);
                QCOMPARE(eng->parametricName(), QStringLiteral("HD 600"));
                QTest::qWait(300);
                const double on = rmsDb(captureSink(*eng, 0.5));
                const double want = freq == 1000 ? 6 : 0;
                QVERIFY2(std::abs(on - off - want) <= 0.5,
                         qPrintable(QStringLiteral("%1 Hz: %2 dB").arg(freq).arg(on - off)));
            }
            SourceDeck::joinAllTeardowns();
        }
    }

    void aFixedRateAtTheSourceRateIsBitPerfect() {
        const QString f48 = makeFlacFixture(48000, 16, 10, "white-noise");
        QVERIFY(!f48.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{f48, QStringLiteral("t"), 0, 48000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 48000, 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void parametricOffIsPassthrough() {
        const QString noise = makeFlacFixture(96000, 24, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S24LE,rate=96000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 6000);
            QVERIFY(passthrough(*eng));
            eng->setParametric(peakPreset(), false);
            QCOMPARE(eng->parametricName(), QString());
            QVERIFY(eng->neutral());
            QVERIFY(eng->bitPerfect());
            QTest::qWait(200);
            QVERIFY(passthrough(*eng));
            QCOMPARE(ditherOf(*eng, "fconv"), QStringLiteral("none"));

            eng->setParametric(peakPreset(), true);
            QVERIFY(!eng->neutral());
            QVERIFY(!eng->bitPerfect());
            QTRY_VERIFY_WITH_TIMEOUT(!passthrough(*eng), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"), 2000);

            eng->setParametric(peakPreset(), false);
            QCOMPARE(eng->parametricName(), QString());
            QVERIFY(!eng->neutral());
            QVERIFY(!eng->bitPerfect());
            QTRY_VERIFY_WITH_TIMEOUT(passthrough(*eng), 2000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->neutral(), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
            QVERIFY(eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aNonFiniteParametricIsRefused() {
        auto eng = makeEngine();
        const double nan = std::nan("");
        for (int field = 0; field < 4; ++field) {
            PeqPreset p = peakPreset();
            if (field == 0) p.bands[0].freq = nan;
            else if (field == 1) p.bands[0].q = nan;
            else if (field == 2) p.bands[0].gainDb = std::numeric_limits<double>::infinity();
            else p.preampDb = nan;
            eng->setParametric(p, true);
            QCOMPARE(eng->parametricName(), QString());
            QVERIFY(eng->neutral());
        }
        eng->setParametric(peakPreset(), true);
        eng->setParametric(PeqPreset{QStringLiteral("bad"), std::nan(""), {}}, true);
        QCOMPARE(eng->parametricName(), QStringLiteral("HD 600"));
        eng->setParametric(PeqPreset{QStringLiteral("bad"), std::nan(""), {}}, false);
        QCOMPARE(eng->parametricName(), QString());
        QTRY_VERIFY_WITH_TIMEOUT(eng->neutral(), 2000);
    }

    static int crossfeedLevel(AudioEngine& e) {
        GstElement* x = pipelineElement(e, "xfeed");
        int level = -1;
        if (x) g_object_get(x, "level", &level, nullptr);
        if (x) gst_object_unref(x);
        return level;
    }
    static bool crossfeedThrough(AudioEngine& e) {
        GstElement* x = pipelineElement(e, "xfeed");
        const bool through = x && gst_base_transform_is_passthrough(GST_BASE_TRANSFORM(x));
        if (x) gst_object_unref(x);
        return through;
    }

    void crossfeedFollowsTheParametricEq() {
        auto eng = makeEngine();
        GstElement* x = pipelineElement(*eng, "xfeed");
        QVERIFY(x);
        GstPad* in = gst_element_get_static_pad(x, "sink");
        GstPad* peer = in ? gst_pad_get_peer(in) : nullptr;
        GstElement* up = peer ? gst_pad_get_parent_element(peer) : nullptr;
        const QString upName = up ? QString::fromUtf8(GST_OBJECT_NAME(up)) : QString();
        for (GstObject* o : {GST_OBJECT(up), GST_OBJECT(peer), GST_OBJECT(in), GST_OBJECT(x)})
            if (o) gst_object_unref(o);
        QCOMPARE(upName, QStringLiteral("peq"));
        QCOMPARE(eng->crossfeed(), 0);
        QCOMPARE(crossfeedLevel(*eng), 0);
        eng->setCrossfeed(2);
        QCOMPARE(eng->crossfeed(), 2);
        QCOMPARE(crossfeedLevel(*eng), 2);
        QVERIFY(!eng->neutral());
        eng->setCrossfeed(9);
        QCOMPARE(eng->crossfeed(), 3);
        eng->setCrossfeed(-1);
        QCOMPARE(eng->crossfeed(), 0);
        QCOMPARE(crossfeedLevel(*eng), 0);
    }

    void crossfeedOffIsPassthrough() {
        const QString noise = makeFlacFixture(96000, 24, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S24LE,rate=96000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 6000);
            QVERIFY(crossfeedThrough(*eng));
            eng->setCrossfeed(3);
            QVERIFY(!eng->neutral());
            QVERIFY(!eng->bitPerfect());
            QTRY_VERIFY_WITH_TIMEOUT(!crossfeedThrough(*eng), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"), 2000);
            eng->setCrossfeed(0);
            QVERIFY(!eng->neutral());
            QVERIFY(!eng->bitPerfect());
            QTRY_VERIFY_WITH_TIMEOUT(crossfeedThrough(*eng), 2000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->neutral(), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
            QVERIFY(eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void crossfeedKeepsACentredTone() {
        const QString tone = makeToneFlac(48000, 4, 100, 0.25);
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            const double off = rmsDb(captureSink(*eng, 0.5));
            eng->setCrossfeed(3);
            QTRY_VERIFY_WITH_TIMEOUT(!crossfeedThrough(*eng), 2000);
            QTest::qWait(300);
            const double on = rmsDb(captureSink(*eng, 0.5));
            QVERIFY2(std::abs(on - off) <= 0.1, qPrintable(QString::number(on - off)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void thePreampOfAPresetApplies() {
        const QString tone = makeToneFlac(48000, 4, 100, 0.25);
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            const double off = rmsDb(captureSink(*eng, 0.5));
            PeqPreset p = peakPreset(-6);
            p.bands = {PeqBand{PeqType::Peak, 8000, 3, 1}};
            eng->setParametric(p, true);
            QTest::qWait(300);
            const double on = rmsDb(captureSink(*eng, 0.5));
            QVERIFY2(std::abs(on - off + 6) <= 0.1, qPrintable(QString::number(on - off)));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aShallowerDeviceIsNotBitPerfect() {
        const QString noise = makeFlacFixture(96000, 24, 4, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=96000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 96000, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(eng->currentSourceFormat().depth, 24, 3000);
            QVERIFY(eng->neutral());
            QVERIFY(eng->outputExact());
            QVERIFY(!eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void ditherFollowsTheNeutralPath() {
        const QString first = makeFlacFixture(48000, 16, 10, "white-noise");
        const QString noise = makeFlacFixture(44100, 16, 10, "white-noise");
        QVERIFY(!first.isEmpty() && !noise.isEmpty());
        const QVector<float> ref = decodeFile(noise, "S16LE", 44100);
        QVERIFY(ref.size() > 44100 * 2 * 9);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QCOMPARE(ditherOf(*eng, "outconv"), QStringLiteral("none"));
            QCOMPARE(ditherOf(*eng, "fconv"), QStringLiteral("none"));
            eng->setPreamp(-1);
            eng->loadTrack(DeckSpec{first, QStringLiteral("a"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "outconv"), QStringLiteral("tpdf"), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"), 2000);
            eng->loadTrack(DeckSpec{noise, QStringLiteral("b"), 0, 44100});
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 44100, 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            eng->setPreamp(0);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "outconv"), QStringLiteral("none"), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
            QTest::qWait(300);
            const QVector<float> got = captureSink(*eng, 1.0);
            QCOMPARE(differing(got, ref, 22050), qsizetype(0));
            QVERIFY(eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void ditherFollowsTheDeviceDepth_data() {
        QTest::addColumn<int>("depth");
        QTest::addColumn<QString>("dither");
        QTest::newRow("24-bit source to a 16-bit device") << 24 << QStringLiteral("tpdf");
        QTest::newRow("16-bit source to a 16-bit device") << 16 << QStringLiteral("none");
    }
    void ditherFollowsTheDeviceDepth() {
        QFETCH(int, depth);
        QFETCH(QString, dither);
        const QString noise = makeFlacFixture(44100, depth, 4, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QVERIFY(eng->neutral());
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "outconv"), dither, 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), dither, 2000);
            QCOMPARE(eng->bitPerfect(), depth == 16);
            const QVector<float> plain = decodeFile(noise, "S16LE", 44100);
            const QVector<float> got = captureSink(*eng, 1.0);
            QVERIFY(got.size() >= 44100);
            QCOMPARE(differing(got, plain, 22050), depth == 16 ? qsizetype(0) : qsizetype(-1));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aProcessedPathIsDitheredOnA24BitDevice() {
        const QString noise = makeFlacFixture(96000, 24, 4, "white-noise");
        QVERIFY(!noise.isEmpty());
        const QVector<float> plain = decodeFile(noise, "S24LE", 96000, QStringLiteral(
            "audio/x-raw,format=F32LE ! volume volume=%1").arg(dbToLinearGain(-1), 0, 'g', 17));
        QVERIFY(plain.size() > 96000 * 2 * 3);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S24LE,rate=96000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->setPreamp(-1);
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            const QVector<float> got = captureSink(*eng, 2.0);
            QVERIFY(got.size() >= 96000 * 2);
            QCOMPARE(differing(got, plain, 48000), qsizetype(-1));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aResampledSourceIsDithered() {
        const QString noise = makeFlacFixture(44100, 16, 4, "white-noise");
        QVERIFY(!noise.isEmpty());
        const QVector<float> plain = decodeFile(noise, "S16LE", 48000, QStringLiteral(
            "audioresample quality=%1 ! audio/x-raw,format=F32LE,rate=48000,channels=2").arg(kResampleQuality));
        QVERIFY(plain.size() > 48000 * 2 * 3);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->setTargetRate(48000);
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 44100});
            const QVector<float> got = captureSink(*eng, 2.0);
            QVERIFY(got.size() >= 48000 * 2);
            QCOMPARE(differing(got, plain, 24000), qsizetype(-1));
            QVERIFY(eng->neutral());
            QCOMPARE(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"));
        }
        SourceDeck::joinAllTeardowns();
    }

    QString makeFloatWavFixture() {
        if (!tempDir_) tempDir_ = std::make_unique<QTemporaryDir>();
        const QString path = tempDir_->filePath(QStringLiteral("float.wav"));
        if (QFile::exists(path)) return path;
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(QStringLiteral(
            "audiotestsrc wave=white-noise volume=0.5 samplesperbuffer=480 num-buffers=400 "
            "! audio/x-raw,format=F32LE,rate=48000,channels=2 ! wavenc ! filesink location=\"%1\"")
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

    void aFloatSourceIsNeverBitPerfect() {
        const QString wav = makeFloatWavFixture();
        QVERIFY(!wav.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{wav, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->currentSourceFormat().isFloat, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(sinkRate(*eng), 48000, 3000);
            QVERIFY(eng->neutral());
            QVERIFY(eng->outputExact());
            QVERIFY(!eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aJoinChangesTheDitherAtTheJoinedTrack() {
        const QString a = makeFlacFixture(48000, 16, 2, "white-noise");
        const QString b = makeFlacFixture(48000, 24, 2, "white-noise");
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        const QVector<float> ref = decodeFile(a, "S16LE", 48000);
        QVERIFY(ref.size() >= 48000 * 2 * 2);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QSignalSpy joined(eng.get(), &AudioEngine::joined);
            const auto tap = tapSink(*eng);
            eng->loadTrack(DeckSpec{a, QStringLiteral("A"), 0, 48000});
            QVERIFY(eng->armNext(DeckSpec{b, QStringLiteral("B"), 0, 48000}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 3000);
            const QVector<float> got = untap(*tap);
            QCOMPARE(differing(got, ref, ref.size() / 2 - 960 - 16), qsizetype(0));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSwapToAShallowerDeviceDithersFromItsFirstBuffer() {
        const QString noise = makeFlacFixture(96000, 24, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        const QVector<float> plain = decodeFile(noise, "S16LE", 96000);
        QVERIFY(plain.size() > 96000 * 2 * 9);
        {
            auto eng = makeEngine();
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
            GstElement* s16 = gst_element_factory_make("appsink", nullptr);
            GstCaps* caps = gst_caps_from_string("audio/x-raw,format=S16LE,rate=96000,channels=2,layout=interleaved");
            g_object_set(s16, "caps", caps, "sync", TRUE, nullptr);
            gst_caps_unref(caps);
            gst_object_ref(s16);
            QVERIFY(eng->useOutput(s16));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            GstSample* first = gst_app_sink_try_pull_sample(GST_APP_SINK(s16), 3 * GST_SECOND);
            QVERIFY(first);
            GstMapInfo map;
            GstBuffer* buf = gst_sample_get_buffer(first);
            QVERIFY(gst_buffer_map(buf, &map, GST_MAP_READ));
            QVector<float> got;
            const auto* x = reinterpret_cast<const gint16*>(map.data);
            for (gsize i = 0; i < map.size / 2; ++i) got.append(x[i] / 32768.0f);
            gst_buffer_unmap(buf, &map);
            gst_sample_unref(first);
            gst_object_unref(s16);
            QVERIFY(got.size() >= 64);
            QCOMPARE(differing(got, plain, got.size() / 2 - 8), qsizetype(-1));
        }
        SourceDeck::joinAllTeardowns();
    }

    static GstElement* newestDeck(AudioEngine& e) {
        GstObject* parent = e.audibleSink() ? gst_element_get_parent(e.audibleSink()) : nullptr;
        if (!parent) return nullptr;
        GstElement* newest = nullptr;
        int best = -1;
        GstIterator* it = gst_bin_iterate_elements(GST_BIN(parent));
        GValue v = G_VALUE_INIT;
        while (gst_iterator_next(it, &v) == GST_ITERATOR_OK) {
            auto* el = GST_ELEMENT(g_value_get_object(&v));
            const char* name = GST_OBJECT_NAME(el);
            if (g_str_has_prefix(name, "deck") && std::atoi(name + 4) > best) {
                best = std::atoi(name + 4);
                if (newest) gst_object_unref(newest);
                newest = GST_ELEMENT(gst_object_ref(el));
            }
            g_value_reset(&v);
        }
        g_value_unset(&v);
        gst_iterator_free(it);
        gst_object_unref(parent);
        return newest;
    }

    void aDroppedIncomingDeckLeavesTheCurrentTracksDither() {
        const QString deep = makeFlacFixture(48000, 24, 10, "white-noise");
        const QString shallow = makeFlacFixture(48000, 16, 10, "white-noise");
        QVERIFY(!deep.isEmpty() && !shallow.isEmpty());
        const QVector<float> plain = decodeFile(deep, "S16LE", 48000);
        QVERIFY(plain.size() > 48000 * 2 * 9);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{deep, QStringLiteral("A"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
            eng->crossfadeTo(DeckSpec{shallow, QStringLiteral("B"), 0, 48000}, 4.0);
            QTRY_VERIFY_WITH_TIMEOUT(eng->fadeProgress() > 0, 4000);
            GstElement* b = newestDeck(*eng);
            QVERIFY(b);
            GError* err = g_error_new_literal(GST_STREAM_ERROR, GST_STREAM_ERROR_FAILED, "test failure");
            gst_element_post_message(b, gst_message_new_error(GST_OBJECT(b), err, "a deck that fails"));
            g_error_free(err);
            gst_object_unref(b);
            QTRY_VERIFY_WITH_TIMEOUT(eng->neutral(), 3000);
            QTest::qWait(300);
            const QVector<float> got = captureSink(*eng, 1.0);
            QVERIFY(got.size() >= 48000);
            QCOMPARE(differing(got, plain, 24000), qsizetype(-1));
            QCOMPARE(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"));
        }
        SourceDeck::joinAllTeardowns();
    }

    void aGainWithNoDeckLeavesTheEngineNeutral() {
        {
            auto eng = makeEngine();
            QVERIFY(eng->neutral());
            eng->setCurrentGainDb(-3);
            QCOMPARE(eng->currentGainDb(), 0.0);
            QVERIFY(eng->neutral());
            const QString f = makeFlacFixture(44100, 16, 2, "sine");
            QVERIFY(!f.isEmpty());
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 44100, -2});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.2, 6000);
            eng->stop();
            eng->setCurrentGainDb(-3);
            QCOMPARE(eng->currentGainDb(), 0.0);
            QVERIFY(eng->neutral());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aGainRampBackToUnityIsBitExact() {
        const QString noise = makeFlacFixture(44100, 16, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        const QVector<float> ref = decodeFile(noise, "S16LE", 44100);
        QVERIFY(ref.size() > 44100 * 2 * 9);
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            eng->setCurrentGainDb(-2);
            QTest::qWait(500);
            eng->setCurrentGainDb(0);
            QTest::qWait(500);
            const QVector<float> got = captureSink(*eng, 1.0);
            QCOMPARE(differing(got, ref, 22050), qsizetype(0));
            QVERIFY(eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aDeviceSwapKeepsTheRateAndTheDither() {
        const QString noise = makeFlacFixture(96000, 24, 10, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
            QVERIFY(eng->neutral());
            QVERIFY(eng->useOutput(nullptr));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            const double at = eng->position();
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
            QCOMPARE(eng->outputRate(), 96000);
            QCOMPARE(sinkRate(*eng), 96000);
            GstElement* conv = gst_bin_get_by_name(GST_BIN(eng->audibleSink()), "swapconv");
            QCOMPARE(ditherOf(conv), QStringLiteral("none"));
            if (conv) gst_object_unref(conv);
            QVERIFY(eng->bitPerfect());
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        }
        SourceDeck::joinAllTeardowns();
    }

    void exclusiveOnAFakeSinkKeepsPlaying() {
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            eng->setExclusive(true);
            QVERIFY(!eng->exclusive());
            QVERIFY(!eng->outputSwapPending());
            const double at = eng->position();
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void exclusiveReopensTheSameDevice() {
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            QSignalSpy errors(eng.get(), &AudioEngine::pipelineError);
            GstElement* dev = makeExclusiveDevice("dev-7");
            QVERIFY(dev);
            QVERIFY(eng->useOutput(dev));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QVERIFY(!eng->exclusive());
            QVERIFY(!eng->outputExact());
            GstElement* shared = GST_ELEMENT(gst_object_ref(eng->outputDevice()));
            double at = eng->position();
            eng->setExclusive(true);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            QVERIFY2(std::abs(eng->position() - at) < 0.3, qPrintable(QString::number(eng->position() - at)));
            QTRY_VERIFY_WITH_TIMEOUT(eng->exclusive(), 2000);
            QVERIFY(eng->outputDevice() != shared);
            gst_object_unref(shared);
            QCOMPARE(deviceIdOf(eng->outputDevice()), QByteArray("dev-7"));
            QTRY_VERIFY_WITH_TIMEOUT(eng->outputExact(), 3000);
            at = eng->position();
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
            at = eng->position();
            eng->setExclusive(false);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            QVERIFY2(std::abs(eng->position() - at) < 0.3, qPrintable(QString::number(eng->position() - at)));
            QVERIFY(!eng->exclusive());
            QVERIFY(!eng->outputExact());
            QCOMPARE(deviceIdOf(eng->outputDevice()), QByteArray("dev-7"));
            at = eng->position();
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
            QVERIFY2(errors.isEmpty(), errors.isEmpty() ? "" : qPrintable(errors.first().first().toString()));
        }
        SourceDeck::joinAllTeardowns();
    }

    void anExclusiveRequestAloneIsNotExact_data() {
        QTest::addColumn<bool>("reportsActive");
        QTest::addColumn<QString>("device");
        QTest::addColumn<bool>("exclusive");
        QTest::newRow("stock sink") << false << QStringLiteral("dev-2") << true;
        QTest::newRow("fell back to shared") << true << QStringLiteral("busy") << false;
    }
    void anExclusiveRequestAloneIsNotExact() {
        QFETCH(bool, reportsActive);
        QFETCH(QString, device);
        QFETCH(bool, exclusive);
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            GstElement* dev = makeExclusiveDevice(device.toUtf8().constData(), reportsActive);
            QVERIFY(dev);
            QVERIFY(eng->useOutput(dev));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            eng->setExclusive(true);
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            const double at = eng->position();
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > at + 0.5, 3000);
            QCOMPARE(sinkRate(*eng), 48000);
            QCOMPARE(eng->outputRate(), 48000);
            QCOMPARE(eng->exclusive(), exclusive);
            QVERIFY(!eng->outputExact());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSoftMasterVolumeIsDithered() {
        const QString noise = makeFlacFixture(48000, 16, 6, "white-noise");
        QVERIFY(!noise.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{noise, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
            eng->setMasterVolume(0.9);
            QVERIFY(eng->neutral());
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"), 2000);
            eng->setMasterVolume(1.0);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aPinnedDeviceDecidesTheRate() {
        const QString f96 = makeFlacFixture(96000, 24, 4, "sine");
        QVERIFY(!f96.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QCOMPARE(eng->rateFor(96000), 48000);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("t"), 0, 96000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            QCOMPARE(eng->outputRate(), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aChosenDeviceDecidesTheRate() {
        {
            auto eng = makeEngine();
            GstElement* s48 = gst_element_factory_make("appsink", nullptr);
            GstCaps* caps = gst_caps_from_string("audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
            g_object_set(s48, "caps", caps, "sync", TRUE, "drop", TRUE, "max-buffers", 1, nullptr);
            gst_caps_unref(caps);
            QVERIFY(eng->useOutput(s48));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            QCOMPARE(eng->rateFor(96000), 48000);
            QCOMPARE(eng->rateFor(48000), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRateAskedBeforeTheDeviceOpensIsAskedAgain() {
        const QString tone = makeSeekFixture(10, "sine");
        QVERIFY(!tone.isEmpty());
        {
            auto eng = makeEngine();
            GstElement* dev = makeExclusiveDevice("dev-1");
            QVERIFY(dev);
            QVERIFY(eng->useOutput(dev));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            QCOMPARE(eng->rateFor(96000), 96000);
            eng->loadTrack(tone);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            QCOMPARE(eng->rateFor(96000), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aLoadWaitingOnItsTailTakesTheNewDevicesRate() {
        const QString tone = makeFlacFixture(44100, 16, 1, "sine");
        const QString f96 = makeFlacFixture(96000, 24, 4, "sine");
        QVERIFY(!tone.isEmpty() && !f96.isEmpty());
        {
            auto eng = makeEngine();
            bool ended = false, waited = false;
            connect(eng.get(), &AudioEngine::trackEnded, this, [&] {
                ended = true;
                eng->loadTrack(DeckSpec{f96, QStringLiteral("u"), 0, 96000});
                waited = eng->outputRate() == 44100;
                GstElement* s48 = gst_element_factory_make("appsink", nullptr);
                GstCaps* caps = gst_caps_from_string("audio/x-raw,format=S16LE,rate=48000,channels=2,layout=interleaved");
                g_object_set(s48, "caps", caps, "sync", TRUE, "drop", TRUE, "max-buffers", 1, nullptr);
                gst_caps_unref(caps);
                eng->useOutput(s48);
            });
            eng->loadTrack(DeckSpec{tone, QStringLiteral("t"), 0, 44100});
            QTRY_VERIFY_WITH_TIMEOUT(ended, 5000);
            QVERIFY(waited);
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.3, 6000);
            QCOMPARE(eng->outputRate(), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void theDeviceIsNeverReadOnTheGuiThread() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        std::atomic<int> onGui{0}, reads{0};
        {
            auto eng = makeEngine();
            QThread* gui = QThread::currentThread();
            eng->setDeviceReader([&onGui, &reads, gui](GstElement*) {
                if (QThread::currentThread() == gui) ++onGui;
                ++reads;
                QThread::msleep(150);
                return QStringLiteral("slow");
            });
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("slow"), 6000);
            QTest::qWait(1000);
            eng->readPathNow();
            eng->setPaused(true);
            QTest::qWait(300);
            eng->setPaused(false);
            QTest::qWait(500);
            QCOMPARE(onGui.load(), 0);
            QVERIFY(reads.load() >= 1);
        }
        SourceDeck::joinAllTeardowns();
    }

    void onPipeWireTheDeviceIsTheDriversName() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        ServerReading s;
        s.present = true;
        s.graphRate = s.deviceRate = 48000;
        s.deviceName = QStringLiteral("alsa_output.usb-dac");
        std::atomic<int> reads{0};
        unsigned n = 0;
        {
            auto eng = makeEngine();
            eng->setServerReader([&s, &n] { ServerReading r = s; r.readings = ++n; return r; });
            eng->setDeviceReader([&reads](GstElement*) { ++reads; return QStringLiteral("pulse-said"); });
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("alsa_output.usb-dac"), 6000);
            eng->readPathNow();
            QTest::qWait(500);
            QCOMPARE(reads.load(), 0);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aSettlingPipeWireSwitchKeepsTheDeviceName() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        ServerReading s;
        unsigned n = 0;
        {
            auto eng = makeEngine();
            eng->setServerReader([&s, &n] { ServerReading r = s; r.readings = ++n; return r; });
            eng->setDeviceReader([](GstElement*) { return QStringLiteral("pulse-said"); });
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("pulse-said"), 6000);
            s.present = true;
            s.graphRate = s.deviceRate = 48000;
            s.volume = 0.5;
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().mixerVolume, 0.5, 3000);
            QCOMPARE(eng->signalPath().device, QStringLiteral("pulse-said"));
            s.deviceName = QStringLiteral("alsa_output.usb-dac");
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().device, QStringLiteral("alsa_output.usb-dac"), 3000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aDeviceReadingEndsBeforeTheOutputCloses() {
        const QString f48 = makeFlacFixture(48000, 16, 10, "sine");
        const QString f96 = makeFlacFixture(96000, 16, 10, "sine");
        QVERIFY(!f48.isEmpty() && !f96.isEmpty());
        std::atomic<bool> inRead{false};
        std::atomic<int> reads{0};
        {
            auto eng = makeEngine();
            eng->setDeviceReader([&](GstElement*) {
                inRead = true;
                QThread::msleep(400);
                ++reads;
                inRead = false;
                return QStringLiteral("dev");
            });
            eng->loadTrack(DeckSpec{f48, QStringLiteral("a"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(inRead.load(), 6000);
            eng->loadTrack(DeckSpec{f96, QStringLiteral("b"), 0, 96000});
            QVERIFY(reads.load() >= 1);
            QTRY_COMPARE_WITH_TIMEOUT(eng->outputRate(), 96000, 6000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aGraphThatCannotChangeRateKeepsTheFade() {
        const QString f48 = makeFlacFixture(48000, 16, 10, "sine");
        const QString f44 = makeFlacFixture(44100, 16, 10, "sine");
        QVERIFY(!f48.isEmpty() && !f44.isEmpty());
        ServerReading s;
        s.present = true;
        s.graphRate = s.deviceRate = s.defaultRate = 48000;
        s.allowedRates = {48000};
        s.deviceFormat = QStringLiteral("S32LE");
        s.deviceDepth = 32;
        s.api = QStringLiteral("alsa");
        unsigned n = 0;
        {
            auto eng = makeEngine();
            eng->setServerReader([&s, &n] { ServerReading r = s; r.readings = ++n; return r; });
            QCOMPARE(eng->targetRate(), 0);
            QCOMPARE(eng->rateFor(44100), 48000);
            QVERIFY(!eng->rateChangeFor(44100));
            eng->loadTrack(DeckSpec{f48, QStringLiteral("a"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 1.0, 6000);
            eng->crossfadeTo(DeckSpec{f44, QStringLiteral("b"), 0, 44100}, 2);
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().fading, 3000);
            QCOMPARE(eng->outputRate(), 48000);
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().sourceRate, 44100, 3000);
            s.allowedRates = {44100, 48000};
            QCOMPARE(eng->rateFor(44100), 44100);
            QVERIFY(eng->rateChangeFor(44100));
            s.allowedRates.clear();
            QCOMPARE(eng->rateFor(96000), 48000);
            QCOMPARE(eng->rateFor(48000), 48000);
        }
        SourceDeck::joinAllTeardowns();
    }

    void theSoundServersDeviceDecidesBitPerfect() {
        const QString f = makeFlacFixture(48000, 24, 10, "white-noise");
        QVERIFY(!f.isEmpty());
        ServerReading s;
        s.present = true;
        s.graphRate = s.deviceRate = s.defaultRate = 48000;
        s.allowedRates = {48000};
        s.deviceFormat = QStringLiteral("S32LE");
        s.deviceDepth = 32;
        s.api = QStringLiteral("alsa");
        unsigned n = 0;
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S24LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->setServerReader([&s, &n] { ServerReading r = s; r.readings = ++n; return r; });
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 6000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->signalPath().bitPerfect, 3000);
            QCOMPARE(eng->signalPath().mixerFormat, QString());

            s.deviceFormat = QStringLiteral("S16LE");
            s.deviceDepth = 16;
            QVERIFY(!eng->bitPerfect());
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().mixerFormat, QStringLiteral("S16LE"), 3000);
            QVERIFY(!eng->signalPath().bitPerfect);

            s.deviceFormat = QStringLiteral("F32LE");
            s.deviceDepth = 0;
            QVERIFY(!eng->bitPerfect());

            s.deviceFormat = QStringLiteral("S24_32LE");
            s.deviceDepth = 24;
            QVERIFY(eng->bitPerfect());

            s.api = QStringLiteral("bluez5");
            s.codec = QStringLiteral("ldac");
            QVERIFY(!eng->bitPerfect());
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().mixerBluetooth, QStringLiteral("LDAC"), 3000);
            s.codec.clear();
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().mixerBluetooth, QStringLiteral("Bluetooth"), 3000);

            s.api = QStringLiteral("alsa");
            s.volume = 0.5;
            QVERIFY(!eng->bitPerfect());
            eng->readPathNow();
            QTRY_COMPARE_WITH_TIMEOUT(eng->signalPath().mixerVolume, 0.5, 3000);
            s.volume = 1;
            s.muted = true;
            QVERIFY(!eng->bitPerfect());
            s.muted = false;
            QVERIFY(eng->bitPerfect());
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRefusedRateFallsBackToTheDevicesRate() {
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S16LE,rate=44100,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            QCOMPARE(eng->rateFor(44100), 44100);
            QCOMPARE(eng->rateFor(96000), 44100);
        }
        SourceDeck::joinAllTeardowns();
    }

    void theOutputResamplesAtTheDecksQuality() {
        const QString f = makeFlacFixture(48000, 16, 10, "sine");
        QVERIFY(!f.isEmpty());
        {
            auto eng = makeEngine();
            GstElement* out = pipelineElement(*eng, "outres");
            QVERIFY(out);
            gint q = -1;
            g_object_get(out, "quality", &q, nullptr);
            gst_object_unref(out);
            QCOMPARE(q, kResampleQuality);
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            CountingSink a(CountingSink::fake());
            QVERIFY(eng->useOutput(a.el));
            QTRY_VERIFY_WITH_TIMEOUT(!eng->outputSwapPending(), 2000);
            GstElement* res = GST_IS_BIN(eng->audibleSink()) ? gst_bin_get_by_name(GST_BIN(eng->audibleSink()), "swapres") : nullptr;
            QVERIFY(res);
            q = -1;
            g_object_get(res, "quality", &q, nullptr);
            gst_object_unref(res);
            QCOMPARE(q, kResampleQuality);
        }
        SourceDeck::joinAllTeardowns();
    }

    void aRampedVolumeHasNoStep() {
        GstElement* p = gst_parse_launch(
            "appsrc name=src format=time caps=audio/x-raw,format=F32LE,rate=48000,channels=1,layout=interleaved "
            "! volume name=v ! appsink name=out sync=false", nullptr);
        QVERIFY(p);
        GstElement* src = gst_bin_get_by_name(GST_BIN(p), "src");
        GstElement* v = gst_bin_get_by_name(GST_BIN(p), "v");
        GstElement* out = gst_bin_get_by_name(GST_BIN(p), "out");
        auto ramp = std::make_unique<VolumeRamp>(v, 20);
        gst_element_set_state(p, GST_STATE_PLAYING);
        const int frames = 480;
        int between = 0, total = 0;
        for (int i = 0; i < 20; ++i) {
            if (i == 5) ramp->set(0.0);
            GstBuffer* b = gst_buffer_new_allocate(nullptr, frames * sizeof(float), nullptr);
            GstMapInfo m;
            gst_buffer_map(b, &m, GST_MAP_WRITE);
            for (int k = 0; k < frames; ++k) reinterpret_cast<float*>(m.data)[k] = 0.5f;
            gst_buffer_unmap(b, &m);
            GST_BUFFER_PTS(b) = GstClockTime(i) * 10 * GST_MSECOND;
            GST_BUFFER_DURATION(b) = 10 * GST_MSECOND;
            QCOMPARE(gst_app_src_push_buffer(GST_APP_SRC(src), b), GST_FLOW_OK);
            GstSample* smp = gst_app_sink_try_pull_sample(GST_APP_SINK(out), GST_SECOND);
            QVERIFY(smp);
            GstBuffer* ob = gst_sample_get_buffer(smp);
            gst_buffer_map(ob, &m, GST_MAP_READ);
            for (gsize k = 0; k < m.size / sizeof(float); ++k) {
                const float x = reinterpret_cast<const float*>(m.data)[k];
                if (x > 0.01f && x < 0.49f) ++between;
                ++total;
            }
            gst_buffer_unmap(ob, &m);
            gst_sample_unref(smp);
        }
        QCOMPARE(total, 20 * frames);
        QVERIFY2(between >= 800, qPrintable(QStringLiteral("%1 samples on the way down").arg(between)));
        gst_element_set_state(p, GST_STATE_NULL);
        ramp.reset();
        for (GstElement* e : {src, v, out, p}) gst_object_unref(e);
    }

    void aRampEndsWhenTheStreamGoesBack() {
        GstElement* p = gst_parse_launch(
            "appsrc name=src format=time caps=audio/x-raw,format=F32LE,rate=48000,channels=1,layout=interleaved "
            "! volume name=v ! appsink name=out sync=false", nullptr);
        QVERIFY(p);
        GstElement* src = gst_bin_get_by_name(GST_BIN(p), "src");
        GstElement* v = gst_bin_get_by_name(GST_BIN(p), "v");
        GstElement* out = gst_bin_get_by_name(GST_BIN(p), "out");
        auto ramp = std::make_unique<VolumeRamp>(v, 20);
        gst_element_set_state(p, GST_STATE_PLAYING);
        const int frames = 480;
        const auto push = [&](int ms) {
            GstBuffer* b = gst_buffer_new_allocate(nullptr, frames * sizeof(float), nullptr);
            GstMapInfo m;
            gst_buffer_map(b, &m, GST_MAP_WRITE);
            for (int k = 0; k < frames; ++k) reinterpret_cast<float*>(m.data)[k] = 0.5f;
            gst_buffer_unmap(b, &m);
            GST_BUFFER_PTS(b) = GstClockTime(ms) * GST_MSECOND;
            GST_BUFFER_DURATION(b) = 10 * GST_MSECOND;
            gst_app_src_push_buffer(GST_APP_SRC(src), b);
            GstSample* smp = gst_app_sink_try_pull_sample(GST_APP_SINK(out), GST_SECOND);
            float last = -1;
            if (smp) {
                gst_buffer_map(gst_sample_get_buffer(smp), &m, GST_MAP_READ);
                last = reinterpret_cast<const float*>(m.data)[m.size / sizeof(float) - 1];
                gst_buffer_unmap(gst_sample_get_buffer(smp), &m);
                gst_sample_unref(smp);
            }
            return last;
        };
        for (int ms = 0; ms < 50; ms += 10) push(ms);
        ramp->set(0.0);
        push(50);
        const float back = push(0);
        QVERIFY2(back < 0.01f, qPrintable(QString::number(back)));
        gst_element_set_state(p, GST_STATE_NULL);
        ramp.reset();
        for (GstElement* e : {src, v, out, p}) gst_object_unref(e);
    }

    void aLevelingRampIsProcessingUntilItEnds() {
        const QString f = makeFlacFixture(48000, 24, 10, "white-noise");
        QVERIFY(!f.isEmpty());
        {
            qputenv("MELO_FAKE_SINK_CAPS", "audio/x-raw,format=S24LE,rate=48000,channels=2,layout=interleaved");
            auto eng = makeEngine();
            qunsetenv("MELO_FAKE_SINK_CAPS");
            eng->loadTrack(DeckSpec{f, QStringLiteral("t"), 0, 48000, -6});
            QTRY_VERIFY_WITH_TIMEOUT(eng->position() > 0.5, 6000);
            QVERIFY(!eng->neutral());
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"), 2000);
            eng->setCurrentGainDb(0);
            QVERIFY(!eng->neutral());
            QVERIFY(!eng->bitPerfect());
            QCOMPARE(ditherOf(*eng, "fconv"), QStringLiteral("tpdf"));
            QTRY_VERIFY_WITH_TIMEOUT(eng->neutral(), 2000);
            QTRY_COMPARE_WITH_TIMEOUT(ditherOf(*eng, "fconv"), QStringLiteral("none"), 2000);
            QTRY_VERIFY_WITH_TIMEOUT(eng->bitPerfect(), 2000);
        }
        SourceDeck::joinAllTeardowns();
    }
};
QTEST_MAIN(TestAudioEngine)
#include "tst_audioengine.moc"
