#include <QtTest>
#include <QElapsedTimer>
#include <QFile>
#include <QSignalSpy>
#include <QRegularExpression>
#include <QSemaphore>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>
#include <gst/gst.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iterator>
#include <random>
#include <utility>
#include "AudioEngine.h"
#include "LogCapture.h"
#include "LogClock.h"
#include "LibavRanks.h"
#include "PcmQueue.h"
#include "SyncMap.h"
#include "VideoDeck.h"

namespace {

SyncMap mapOf(const char* json) { return SyncMap::fromJson(QJsonDocument::fromJson(json).array()); }

class FileServer : public QThread {
public:
    FileServer(QByteArray body, int delayMs) : body_(std::move(body)), delayMs_(delayMs) {}
    ~FileServer() override { quit(); wait(); }
    quint16 port() { ready_.acquire(); ready_.release(); return port_; }

protected:
    void run() override {
        QTcpServer server;
        server.listen(QHostAddress::LocalHost);
        port_ = server.serverPort();
        QObject::connect(&server, &QTcpServer::newConnection, [&] {
            while (QTcpSocket* sock = server.nextPendingConnection()) {
                auto buf = std::make_shared<QByteArray>();
                QObject::connect(sock, &QTcpSocket::disconnected, sock, [sock] { sock->deleteLater(); });
                QObject::connect(sock, &QTcpSocket::readyRead, sock, [this, sock, buf] {
                    buf->append(sock->readAll());
                    int end;
                    while ((end = buf->indexOf("\r\n\r\n")) >= 0) {
                        const QByteArray head = buf->left(end);
                        buf->remove(0, end + 4);
                        QThread::msleep(delayMs_);
                        const auto m = QRegularExpression(QStringLiteral("Range: bytes=(\\d+)-(\\d*)"),
                                                          QRegularExpression::CaseInsensitiveOption)
                                           .match(QString::fromLatin1(head));
                        const qint64 size = body_.size(), from = m.hasMatch() ? m.captured(1).toLongLong() : 0;
                        const qint64 to = m.hasMatch() && !m.captured(2).isEmpty()
                                              ? std::min(m.captured(2).toLongLong(), size - 1) : size - 1;
                        const QByteArray part = body_.mid(from, to - from + 1);
                        sock->write((m.hasMatch() ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes "
                                                        + QByteArray::number(from) + "-" + QByteArray::number(to) + "/"
                                                        + QByteArray::number(size) + "\r\n"
                                                  : QByteArray("HTTP/1.1 200 OK\r\n"))
                                    + "Accept-Ranges: bytes\r\nContent-Type: video/webm\r\nContent-Length: "
                                    + QByteArray::number(part.size()) + "\r\n\r\n");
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
    int delayMs_;
    quint16 port_ = 0;
    QSemaphore ready_;
};

int count(const QByteArray& text, const char* what) { return int(text.count(what)); }

struct Seen {
    double t = 0, pts = -1;
    double t0 = 0;
    bool main = false, behind = false, uncovered = false;
    bool inc = false;
    double ipts = -1, mix = 0, mixAt = -1;
    double ms = -1;
    QString deck;
    QByteArray log;
};

}

class TstVideoMap : public QObject {
    Q_OBJECT
    PcmQueue queue_;
    QTemporaryDir dir_;

    static bool have(const char* f) {
        GstElementFactory* e = gst_element_factory_find(f);
        if (e) gst_object_unref(e);
        return e != nullptr;
    }

    bool run(const QString& launch) {
        GError* err = nullptr;
        GstElement* p = gst_parse_launch(launch.toUtf8().constData(), &err);
        if (!p || err) { if (err) g_error_free(err); if (p) gst_object_unref(p); return false; }
        gst_element_set_state(p, GST_STATE_PLAYING);
        GstBus* bus = gst_element_get_bus(p);
        GstMessage* m = gst_bus_timed_pop_filtered(bus, 60 * GST_SECOND,
                                                   GstMessageType(GST_MESSAGE_EOS | GST_MESSAGE_ERROR));
        const bool ok = m && GST_MESSAGE_TYPE(m) == GST_MESSAGE_EOS;
        if (m) gst_message_unref(m);
        gst_object_unref(bus);
        gst_element_set_state(p, GST_STATE_NULL);
        gst_object_unref(p);
        return ok;
    }

    QString videoClip() {
        const QString path = dir_.filePath("ball.webm");
        if (QFile::exists(path)) return QUrl::fromLocalFile(path).toString();
        const QString overlay = have("timeoverlay") ? QStringLiteral("! timeoverlay ") : QString();
        const bool ok = run(QStringLiteral(
            "videotestsrc num-buffers=1500 pattern=ball ! video/x-raw,width=160,height=90,framerate=25/1 %2"
            "! vp8enc deadline=1 ! webmmux ! filesink location=\"%1\"").arg(path, overlay));
        return ok ? QUrl::fromLocalFile(path).toString() : QString();
    }

    QString audioClip(int seconds) {
        const QString path = dir_.filePath(QStringLiteral("sine-%1.webm").arg(seconds));
        if (QFile::exists(path)) return path;
        const bool ok = run(QStringLiteral(
            "audiotestsrc num-buffers=%2 wave=sine ! audio/x-raw,rate=48000,channels=2 ! opusenc ! webmmux "
            "! filesink location=\"%1\"").arg(path).arg(seconds * 50));
        return ok ? path : QString();
    }

    QString noiseWav(const QString& name, double seconds, double lead, int rate = 48000) {
        const QString path = dir_.filePath(name);
        std::mt19937 rng(7);
        std::uniform_int_distribution<int> d(-12000, 12000);
        const qint64 frames = qint64((seconds + lead) * rate), quiet = qint64(lead * rate);
        QByteArray pcm;
        pcm.reserve(int(frames * 4));
        for (qint64 i = 0; i < frames; ++i) {
            const int16_t v = i < quiet ? 0 : int16_t(d(rng));
            const char b[4] = {char(v & 0xff), char((v >> 8) & 0xff), char(v & 0xff), char((v >> 8) & 0xff)};
            pcm.append(b, 4);
        }
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return {};
        const auto u32 = [&f](quint32 x) { char b[4] = {char(x), char(x >> 8), char(x >> 16), char(x >> 24)}; f.write(b, 4); };
        const auto u16 = [&f](quint16 x) { char b[2] = {char(x), char(x >> 8)}; f.write(b, 2); };
        f.write("RIFF"); u32(quint32(36 + pcm.size())); f.write("WAVEfmt ");
        u32(16); u16(1); u16(2); u32(rate); u32(rate * 4); u16(4); u16(16);
        f.write("data"); u32(quint32(pcm.size())); f.write(pcm);
        return path;
    }

    static Seen look(AudioEngine& e, const LogCapture* log = nullptr) {
        Seen s;
        s.t0 = e.position() - e.videoLeadSeconds();
        const VideoView v = e.videoView();
        s.ms = meloLogMs();
        s.t = e.position() - e.videoLeadSeconds();
        s.main = v.main != nullptr;
        s.pts = v.main ? v.main->pts : -1;
        s.behind = v.behind;
        s.uncovered = v.uncovered;
        s.inc = v.incoming != nullptr;
        s.ipts = v.incoming ? v.incoming->pts : -1;
        s.mix = v.mix;
        s.mixAt = v.mixAt;
        s.deck = e.videoDeckName();
        if (log) s.log = log->text();
        return s;
    }

    static std::vector<Seen> watch(AudioEngine& e, double until, int timeoutMs, int everyMs = 4) {
        std::vector<Seen> out;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < timeoutMs) {
            out.push_back(look(e));
            if (out.back().t >= until) break;
            QTest::qWait(everyMs);
        }
        return out;
    }

    static QString dump(const std::vector<Seen>& seen, double from, double to) {
        QStringList l;
        for (const Seen& s : seen)
            if (s.t >= from && s.t <= to)
                l << QStringLiteral("%1:%2%3%4%5").arg(s.t, 0, 'f', 3).arg(s.main ? QString::number(s.pts, 'f', 2) : "-")
                         .arg(s.behind ? "b" : "").arg(s.uncovered ? "u" : "")
                         .arg(s.inc ? QStringLiteral("+%1@%2").arg(s.ipts, 0, 'f', 2).arg(s.mix, 0, 'f', 2) : QString());
        return l.join(' ');
    }

    static QString blendFrom(const std::vector<Seen>& seen, double cutAt, const QString& owner) {
        const double k = AudioEngine::kCutDissolve;
        const auto at = std::find_if(seen.begin(), seen.end(), [&](const Seen& s) { return s.t >= cutAt; });
        const QString all = dump(seen, cutAt - 0.1, cutAt + 1.5);
        if (at == seen.end()) return QStringLiteral("no view after the cut: ") + all;
        auto held = std::find_if(at, seen.end(), [](const Seen& s) { return s.main && s.behind; });
        if (held == seen.end()) return QStringLiteral("no picture held through the seek: ") + all;
        if (held->pts < cutAt - 0.1 || held->pts > cutAt + 0.1) return QStringLiteral("the held frame is not the old section's last: ") + all;
        auto fade = std::find_if(held, seen.end(), [](const Seen& s) { return s.inc; });
        if (fade == seen.end()) return QStringLiteral("the held picture never fades out: ") + all;
        for (auto i = held; i != fade; ++i)
            if (!i->behind || std::abs(i->pts - held->pts) > 1e-6)
                return QStringLiteral("another picture than the held one showed through the seek: ") + all;
        auto last = fade;
        for (auto i = fade; i != seen.end() && i->inc; ++i, last = i) {
            const Seen& s = *i;
            if (s.behind || !s.main) return QStringLiteral("the new place's frame is not under the fade: ") + all;
            if (std::abs(s.ipts - held->pts) > 1e-6) return QStringLiteral("another picture than the held one fades out: ") + all;
            if (std::abs(s.pts - (25 + s.t - cutAt)) > 0.15) return QStringLiteral("the frame under the fade is out of step: ") + all;
            if (i != fade && s.mix > std::prev(i)->mix + 0.0125) return QStringLiteral("the fade goes back up: ") + all;
            if (i->deck != owner) return QStringLiteral("the deck changed: ") + all;
        }
        if (fade->mix < 0.95) return QStringLiteral("the fade does not start whole: ") + all;
        const double span = last->t - fade->t;
        if (std::abs(span - k) > 0.05 || last->mix > 0.05)
            return QStringLiteral("the fade's span %1 s, ending at %2: ").arg(span, 0, 'f', 3).arg(last->mix, 0, 'f', 3) + all;
        for (auto i = std::next(last); i != seen.end(); ++i)
            if (i->inc || i->behind || !i->main || std::abs(i->pts - (25 + i->t - cutAt)) > 0.15)
                return QStringLiteral("after the fade: ") + all;
        return {};
    }

    bool startA(AudioEngine& e, const QString& audio, const QString& video, const SyncMap& map) {
        e.setVideoWanted(true);
        e.loadTrack(audio, QStringLiteral("A"));
        QElapsedTimer t;
        t.start();
        while (e.position() < 0.2 && t.elapsed() < 5000) QTest::qWait(10);
        e.attachVideo(video, false, QStringLiteral("A"), map);
        while (!e.videoView().main && t.elapsed() < 8000) QTest::qWait(10);
        return e.videoView().main != nullptr;
    }

private slots:
    void initTestCase() {
        qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        applyLibavRanks(gst_registry_get(), QString());
        if (GstPluginFeature* f = GST_PLUGIN_FEATURE(gst_element_factory_find("vp8dec"))) {
            gst_plugin_feature_set_rank(f, GST_RANK_PRIMARY + 1000);
            gst_object_unref(f);
        }
        if (!have("vp8enc") || !have("webmmux") || !have("vp8dec") || !have("opusenc"))
            QSKIP("vp8enc/webmmux/vp8dec/opusenc missing: cannot make the test clips");
        QVERIFY(!videoClip().isEmpty());
        QVERIFY(!audioClip(60).isEmpty());
    }

    void cleanup() { VideoDeck::joinAllTeardowns(); }

    void aOneSegmentMapPlaysAsTodaysOffset() {
        AudioEngine e(queue_);
        for (double a : {0.0, 0.05, 0.3, 4.0, 30.0})
            QCOMPARE(e.videoPositionFor(a, SyncMap::single(0.5)).value_or(-1), e.videoPositionFor(a, 0.5));
        QVERIFY(startA(e, audioClip(60), videoClip(), SyncMap::single(0.5)));
        const auto seen = watch(e, 3.0, 6000);
        int near = 0;
        for (const Seen& s : seen) {
            QVERIFY(!s.uncovered);
            if (s.main && !s.behind && std::abs(s.pts - e.videoPositionFor(s.t + e.videoLeadSeconds(), 0.5)) < 0.1) ++near;
        }
        QVERIFY2(near > 20, qPrintable(dump(seen, 0, 99)));
    }

    void aCutPlaysFromThePrerolledDeck_data() {
        QTest::addColumn<bool>("http");
        QTest::newRow("file") << false;
        QTest::newRow("http") << true;
    }

    void aCutPlaysFromThePrerolledDeck() {
        QFETCH(bool, http);
        if (http && !have("souphttpsrc")) QSKIP("souphttpsrc missing");
        QString video = videoClip();
        std::unique_ptr<FileServer> server;
        if (http) {
            QFile f(QUrl(video).toLocalFile());
            QVERIFY(f.open(QIODevice::ReadOnly));
            server = std::make_unique<FileServer>(f.readAll(), 80);
            server->start();
            video = QStringLiteral("http://127.0.0.1:%1/ball.webm").arg(server->port());
        }
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), video, mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":10,"to":30,"videoAt":25}])")));
        LogCapture log;
        e.seekTo(5.0);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 5.0 && e.position() < 6.0, 5000);
        const QString owner = e.videoDeckName();
        std::vector<Seen> seen;
        QElapsedTimer t;
        t.start();
        QByteArray atCut;
        bool reseeked = false;
        while (t.elapsed() < 20000) {
            seen.push_back(look(e));
            if (!reseeked && seen.back().t >= 6.5) {
                reseeked = true;
                e.seekTo(7.5);
                QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 7.5, 5000);
            }
            if (atCut.isEmpty() && seen.back().t >= 10.04) atCut = log.text();
            if (seen.back().t >= 11.5) break;
            QTest::qWait(4);
        }
        const QString all = dump(seen, 9.5, 11.5);
        QVERIFY2(count(atCut, "[video] cut deck") >= 1 && count(atCut, "prerolls") == 1, atCut.right(3000).constData());
        QVERIFY2(!atCut.contains("dropped"), atCut.right(3000).constData());
        const auto first = std::find_if(seen.begin(), seen.end(), [](const Seen& s) { return s.t >= 10.04; });
        QVERIFY(first != seen.end());
        QVERIFY2(first->main && first->pts >= 25 - 1e-3 && first->pts < 25.2, qPrintable(all));
        for (const Seen& s : seen) {
            if (s.t < 9.0) continue;
            QVERIFY2(s.main && !s.behind && !s.uncovered, qPrintable(all));
            if (s.t < 9.96) QVERIFY2(s.pts < 10.05, qPrintable(all));
            if (s.t >= 10.04) QVERIFY2(std::abs(s.pts - (25 + s.t - 10)) < 0.15, qPrintable(all));
        }
        const double k = AudioEngine::kCutDissolve, from = 10.0 - k;
        const QString window = dump(seen, from - 0.05, 10.05);
        const QString text = QString::fromUtf8(atCut);
        const QRegularExpressionMatch built = QRegularExpression(R"(\[video\] cut deck (\S+) built)").match(text);
        QVERIFY2(built.hasMatch(), atCut.right(3000).constData());
        const QRegularExpressionMatch landed = QRegularExpression(
            QStringLiteral(R"(\[\s*([\d.]+)\] \[%1\] seek landed)").arg(built.captured(1))).match(text, built.capturedEnd());
        QVERIFY2(landed.hasMatch(), atCut.right(3000).constData());
        const auto inWindow = std::find_if(seen.begin(), seen.end(), [&](const Seen& s) { return s.t >= from; });
        QVERIFY(inWindow != seen.begin() && inWindow != seen.end());
        QVERIFY2(landed.captured(1).toDouble() < std::prev(inWindow)->ms, atCut.right(3000).constData());
        int dissolved = 0;
        double lastMix = -1, lastMixAt = -1, still = -1, lastBefore = -1, start = -1, prevT0 = -1;
        for (const Seen& s : seen) {
            if (s.t0 >= from + 0.01 && s.t < 10.0) QVERIFY2(s.inc, qPrintable(window));
            else if (s.t < from || s.t0 >= 10.01) QVERIFY2(!s.inc, qPrintable(all));
            if (s.t < 10.0) QCOMPARE(s.deck, owner);
            else if (s.t0 >= 10.01) QVERIFY2(s.deck != owner, qPrintable(all));
            const double before = std::exchange(prevT0, s.t0);
            if (!s.inc) continue;
            QVERIFY2(std::abs(s.ipts - 25.0) < 0.02 && std::abs(s.pts - s.t) < 0.1, qPrintable(window));
            if (still < 0) still = s.ipts;
            QVERIFY2(s.ipts == still, qPrintable(window));
            if (start < 0) {
                start = s.mixAt;
                QVERIFY2(before < from + 0.01, qPrintable(window));
            }
            QVERIFY2(std::abs(s.mix - (s.mixAt - start) / (10.0 - start)) < 0.02, qPrintable(window));
            if (s.mixAt >= lastMixAt) QVERIFY2(s.mix >= lastMix, qPrintable(window));
            lastMix = s.mix;
            lastMixAt = s.mixAt;
            lastBefore = s.mixAt;
            ++dissolved;
        }
        QVERIFY2(dissolved >= 10 && lastMix > 0.9 && 10.0 - lastBefore < 0.05, qPrintable(window));
    }

    void aFailedCutDeckIsNotRetried() {
#ifdef _WIN32
        QSKIP("the cut deck fails by its file being deleted while the playing deck holds it open, which Windows refuses");
#endif
        const QString copy = dir_.filePath("gone.webm");
        QFile::remove(copy);
        QVERIFY(QFile::copy(QUrl(videoClip()).toLocalFile(), copy));
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), QUrl::fromLocalFile(copy).toString(),
                       mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":10,"to":30,"videoAt":25}])")));
        QVERIFY(QFile::remove(copy));
        const QString owner = e.videoDeckName();
        LogCapture log;
        e.seekTo(7.0);
        watch(e, 9.9, 10000);
        const auto seen = watch(e, 11.5, 10000, 2);
        const QByteArray text = log.text();

        QVERIFY2(text.contains("failed"), text.right(3000).constData());
        QVERIFY2(count(text, "prerolls") == 1, text.right(3000).constData());
        QVERIFY2(text.contains("passed the cut at 10.00 s with no deck, seeking"), text.right(3000).constData());
        QVERIFY2(!text.contains("takes over"), text.right(3000).constData());
        const QString miss = blendFrom(seen, 10.0, owner);
        QVERIFY2(miss.isEmpty(), qPrintable(miss));
    }

    void aGapShowsNoPicture() {
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":20,"to":30,"videoAt":20}])")));
        LogCapture log;
        e.seekTo(8.0);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 8.0 && e.position() < 9.0, 5000);
        std::vector<Seen> seen;
        QElapsedTimer clock;
        clock.start();
        QByteArray beforeEnd;
        while (clock.elapsed() < 20000) {
            seen.push_back(look(e));
            if (beforeEnd.isEmpty() && seen.back().t >= 19.9) beforeEnd = log.text();
            if (seen.back().t >= 20.6) break;
            QTest::qWait(4);
        }
        QVERIFY2(beforeEnd.contains("for the cut at 20.00"), beforeEnd.right(3000).constData());
        const QString gap = dump(seen, 9.9, 12.2), after = dump(seen, 19.8, 20.6);
        bool at12 = false;
        for (const Seen& s : seen) {
            if (s.t >= 10.1 && s.t < 19.9) QVERIFY2(s.uncovered && !s.main, qPrintable(gap));
            if (s.t >= 12.0 && s.t < 12.5) at12 = true;
            if (s.t >= 20.04) QVERIFY2(s.main && !s.uncovered && !s.behind && std::abs(s.pts - s.t) < 0.15, qPrintable(after));
        }
        QVERIFY(at12);
        const auto first = std::find_if(seen.begin(), seen.end(), [](const Seen& s) { return s.t >= 20.04; });
        QVERIFY2(first != seen.end() && first->main && !first->behind && first->pts >= 20 - 1e-3, qPrintable(after));
        QVERIFY2(seen.back().t >= 20.2 && seen.back().main && std::abs(seen.back().pts - seen.back().t) < 0.15, qPrintable(after));
    }

    void aPausedSeekIntoAGapAndOutFollowsTheMap() {
        const SyncMap map = mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":20,"to":30,"videoAt":20}])");
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), map));
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 1.0, 5000);
        e.setPaused(true);
        QTest::qWait(300);
        e.seekTo(14.0);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(e.position() - 14.0) < 0.3, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(e.videoView().uncovered && !e.videoView().main, 3000);
        for (int i = 0; i < 20; ++i) {
            const VideoView v = e.videoView();
            QVERIFY(v.uncovered && !v.main);
            QTest::qWait(10);
        }
        e.seekTo(25.0);
        std::vector<Seen> seen;
        QElapsedTimer t;
        t.start();
        bool landed = false;
        while (!landed && t.elapsed() < 5000) {
            seen.push_back(look(e));
            const Seen& s = seen.back();
            const auto want = e.videoPositionFor(e.position(), map);
            landed = s.main && want && std::abs(s.pts - *want) < 0.1 && std::abs(e.position() - 25.0) < 0.3;
            QTest::qWait(4);
        }
        const QString all = dump(seen, 0, 99);
        QVERIFY2(landed, qPrintable(all));
        for (const Seen& s : seen) if (s.main) QVERIFY2(s.pts >= 24.5, qPrintable(all));
        QVERIFY(e.paused());
    }

    void aPausedSeekBeforeAHeadAtTheVideosStartShowsItsFirstFrame() {
        const SyncMap map = mapOf(R"([{"from":2,"to":0,"videoAt":0}])");
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), map));
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 4.0, 8000);
        e.setPaused(true);
        QTest::qWait(300);
        e.seekTo(0.5);
        QTRY_VERIFY_WITH_TIMEOUT(std::abs(e.position() - 0.5) < 0.3, 5000);
        std::vector<Seen> seen;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 1500) { seen.push_back(look(e)); QTest::qWait(10); }
        const QString all = dump(seen, -1, 99);
        for (const Seen& x : seen) QVERIFY2(!x.uncovered, qPrintable(all));
        QVERIFY2(seen.back().main && seen.back().pts < 0.15, qPrintable(all));
        QVERIFY(e.paused());
    }

    void aCopySwitchShiftsTheMap() {
        const QString a = noiseWav("copy-a.wav", 30, 0), b = noiseWav("copy-b.wav", 30, 1.3);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        const SyncMap map = mapOf(R"([{"from":0,"to":20,"videoAt":0},{"from":20,"to":40,"videoAt":30}])");
        AudioEngine e(queue_);
        QVERIFY(startA(e, a, videoClip(), map));
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 2.0, 5000);
        const QString deck = e.videoDeckName();
        QSignalSpy heard(&e, &AudioEngine::copyAudible);
        QVERIFY(e.switchCopy(DeckSpec{b, QStringLiteral("A"), 0, 48000, 0, QStringLiteral("b")}, 1.3, 0.5));
        QTRY_COMPARE_WITH_TIMEOUT(heard.size(), 1, 10000);
        QCOMPARE(e.videoDeckName(), deck);
        const SyncMap now = e.videoMap();
        for (double t : {3.0, 10.0, 19.0, 21.0, 30.0})
            QVERIFY2(std::abs(now.videoAt(t + 1.3).value_or(-99) - *map.videoAt(t)) < 0.05,
                     qPrintable(QJsonDocument(now.toJson()).toJson(QJsonDocument::Compact)));
        QVERIFY(e.videoPositionFor(e.videoLeadSeconds() + 0.5, now).has_value());
        QTRY_VERIFY_WITH_TIMEOUT(e.fadeProgress() == 0, 5000);
        QCOMPARE(e.videoDeckName(), deck);
    }

    void aCrossfadeAndAGaplessJoinTakeThePreparedDecksMap() {
        const SyncMap mapB = mapOf(R"([{"from":1,"to":0,"videoAt":5}])");
        const QString video = videoClip(), long60 = audioClip(60), short3 = audioClip(3);
        QVERIFY(!short3.isEmpty());
        const auto followsB = [&](AudioEngine& e) {
            QElapsedTimer t;
            t.start();
            while (e.position() - e.videoLeadSeconds() < 2.0 && t.elapsed() < 10000) QTest::qWait(10);
            int near = 0;
            QStringList got;
            for (int i = 0; i < 30; ++i) {
                const Seen s = look(e);
                got << QStringLiteral("%1:%2").arg(s.t, 0, 'f', 2).arg(s.pts, 0, 'f', 2);
                if (s.main && std::abs(s.pts - (4 + s.t)) < 0.2) ++near;
                QTest::qWait(20);
            }
            return near >= 20 ? QString() : got.join(' ');
        };
        {
            AudioEngine e(queue_);
            QVERIFY(startA(e, long60, video, SyncMap::single(0)));
            e.attachVideo(video, true, QStringLiteral("B"), mapB);
            QTest::qWait(500);
            e.crossfadeTo(long60, 1.0, QStringLiteral("B"));
            const QString miss = followsB(e);
            QVERIFY2(miss.isEmpty(), qPrintable(miss));
        }
        VideoDeck::joinAllTeardowns();
        {
            AudioEngine e(queue_);
            QSignalSpy joined(&e, &AudioEngine::joined);
            QVERIFY(startA(e, short3, video, SyncMap::single(0)));
            e.attachVideo(video, true, QStringLiteral("B"), mapB);
            QVERIFY(e.armNext(DeckSpec{long60, QStringLiteral("B"), 0, 48000, 0, {}}));
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
            const QString miss = followsB(e);
            QVERIFY2(miss.isEmpty(), qPrintable(miss));
        }
    }

    void aTrackStartIsNoCut() {
        const QString video = videoClip(), long60 = audioClip(60), short3 = audioClip(3);
        const auto watchStart = [&](AudioEngine& e, LogCapture& log, bool fade) {
            QString deck;
            QStringList bad;
            bool sawDissolve = false, sawMain = false, sawAlone = false;
            QElapsedTimer t;
            t.start();
            while (t.elapsed() < 2500) {
                const VideoView v = e.videoView();
                const QString name = e.videoDeckName();
                if (deck.isEmpty()) deck = name;
                if (name != deck) bad << QStringLiteral("deck %1 -> %2").arg(deck, name);
                const double f = e.fadeProgress();
                if (v.incoming) sawDissolve = true;
                if (v.main) sawMain = true;
                if (fade && !sawDissolve && v.main && !v.incoming && v.trackId == QLatin1String("A")) sawAlone = true;
                if (fade && !sawDissolve && v.main && v.trackId != QLatin1String("A"))
                    bad << QStringLiteral("outgoing picture as %1 at %2").arg(v.trackId).arg(e.position(), 0, 'f', 2);
                if (sawMain && !v.main) bad << QStringLiteral("no picture at %1").arg(e.position(), 0, 'f', 2);
                if (fade && sawDissolve && f > 0 && f < 0.95 && !v.incoming)
                    bad << QStringLiteral("dissolve ended at %1, fade %2").arg(e.position(), 0, 'f', 2).arg(f, 0, 'f', 2);
                QTest::qWait(4);
            }
            if (!sawMain) bad.prepend(QStringLiteral("no picture"));
            if (fade && !sawDissolve) bad.prepend(QStringLiteral("no dissolve"));
            if (fade && !sawAlone) bad.prepend(QStringLiteral("the outgoing picture never showed alone"));
            const QByteArray text = log.text();
            if (text.contains("cut deck")) bad << QString::fromLatin1(text.right(2000));
            return bad.join('\n');
        };
        {
            AudioEngine e(queue_);
            QVERIFY(startA(e, long60, video, SyncMap::single(0)));
            e.attachVideo(video, true, QStringLiteral("B"), SyncMap::single(0.5));
            QTest::qWait(500);
            LogCapture log;
            e.crossfadeTo(long60, 2.0, QStringLiteral("B"));
            const QString bad = watchStart(e, log, true);
            QVERIFY2(bad.isEmpty(), qPrintable(bad));
        }
        VideoDeck::joinAllTeardowns();
        {
            AudioEngine e(queue_);
            QSignalSpy joined(&e, &AudioEngine::joined);
            QVERIFY(startA(e, short3, video, SyncMap::single(0)));
            e.attachVideo(video, true, QStringLiteral("B"), SyncMap::single(0.5));
            QVERIFY(e.armNext(DeckSpec{long60, QStringLiteral("B"), 0, 48000, 0, {}}));
            QTRY_VERIFY_WITH_TIMEOUT(e.position() > 2.5, 5000);
            LogCapture log;
            QTRY_COMPARE_WITH_TIMEOUT(joined.size(), 1, 8000);
            const QString bad = watchStart(e, log, false);
            QVERIFY2(bad.isEmpty(), qPrintable(bad));
        }
    }

    void aLateIncomingPictureRampsFromWhereItShows() {
        const QString video = videoClip(), long60 = audioClip(60);
        AudioEngine e(queue_);
        QVERIFY(startA(e, long60, video, SyncMap::single(0)));
        e.attachVideo(video, true, QStringLiteral("B"), SyncMap::single(0));
        QTest::qWait(500);
        e.crossfadeTo(long60, 2.0, QStringLiteral("B"));
        QTRY_VERIFY_WITH_TIMEOUT(e.fadeProgress() >= 0.4, 5000);
        e.attachVideo(video, false, QStringLiteral("B"), SyncMap::single(0));
        QStringList got;
        double first = -1, last = -1;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 4000 && e.fadeProgress() < 1) {
            const VideoView v = e.videoView();
            if (v.incoming) {
                if (first < 0) first = v.mix;
                last = v.mix;
                if (got.size() < 12) got << QStringLiteral("%1:%2").arg(e.fadeProgress(), 0, 'f', 2).arg(v.mix, 0, 'f', 2);
            }
            QTest::qWait(4);
        }
        QVERIFY2(first >= 0 && first < 0.1, qPrintable(got.join(' ')));
        QVERIFY2(last > 0.9, qPrintable(got.join(' ')));
    }

    void anOutgoingDeckWithoutAFrameYetStillDissolves() {
        const QString video = videoClip(), long60 = audioClip(60);
        AudioEngine e(queue_);
        QVERIFY(startA(e, long60, video, SyncMap::single(0)));
        e.attachVideo(video, true, QStringLiteral("B"), SyncMap::single(0));
        QTest::qWait(500);
        e.attachVideo(video, false, QStringLiteral("A"), SyncMap::single(0));
        e.crossfadeTo(long60, 2.0, QStringLiteral("B"));
        e.attachVideo(video, false, QStringLiteral("B"), SyncMap::single(0));
        bool emptyFirst = false, dissolved = false;
        int views = 0;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 4000 && e.fadeProgress() < 1) {
            const VideoView v = e.videoView();
            if (views++ == 0) emptyFirst = !v.main && !v.incoming;
            if (v.incoming && v.mix > 0) dissolved = true;
            QTest::qWait(4);
        }
        QVERIFY(emptyFirst);
        QVERIFY(dissolved);
    }

    void aHeadFromTheVideosStartHoldsItsFirstFrame() {
        const QString video = videoClip(), long60 = audioClip(60);
        AudioEngine e(queue_);
        QVERIFY(startA(e, long60, video, SyncMap::single(0)));
        e.attachVideo(video, true, QStringLiteral("B"), mapOf(R"([{"from":1,"to":0,"videoAt":0}])"));
        QTest::qWait(500);
        LogCapture log;
        e.crossfadeTo(long60, 3.0, QStringLiteral("B"));
        std::vector<Seen> seen;
        QElapsedTimer t;
        t.start();
        while (t.elapsed() < 6000) {
            const VideoView v = e.videoView();
            Seen s;
            s.t = e.position() - e.videoLeadSeconds();
            const auto& px = v.incoming ? v.incoming : v.main;
            s.main = px != nullptr;
            s.pts = px ? px->pts : -1;
            s.behind = v.behind;
            s.uncovered = v.uncovered;
            seen.push_back(s);
            if (s.t >= 2.0) break;
            QTest::qWait(4);
        }
        const QString all = dump(seen, -1, 3);
        bool sawHold = false, sawRun = false;
        for (const Seen& s : seen) {
            if (s.t >= 0.3 && s.t < 0.96) { QVERIFY2(s.main && !s.uncovered && s.pts < 0.15, qPrintable(all)); sawHold = true; }
            if (s.t >= 1.3) { QVERIFY2(s.main && !s.uncovered && std::abs(s.pts - (s.t - 1)) < 0.15, qPrintable(all)); sawRun = true; }
        }
        QVERIFY2(sawHold && sawRun, qPrintable(all));
        QVERIFY2(!log.text().contains("cut deck"), log.text().right(2000).constData());
    }

    void aHardCutCopySwitchShiftsTheMap() {
        const QString a = noiseWav("cut-a.wav", 30, 0, 48000), b = noiseWav("cut-b.wav", 30, 1.3, 96000);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        const SyncMap map = mapOf(R"([{"from":0,"to":20,"videoAt":0},{"from":20,"to":40,"videoAt":30}])");
        AudioEngine e(queue_);
        if (!e.rateChangeFor(96000)) QSKIP("the output cannot change rate here");
        QVERIFY(startA(e, a, videoClip(), map));
        QTRY_VERIFY_WITH_TIMEOUT(e.position() > 2.0, 5000);
        const QString deck = e.videoDeckName();
        QSignalSpy heard(&e, &AudioEngine::copyAudible);
        QVERIFY(e.switchCopy(DeckSpec{b, QStringLiteral("A"), 0, 96000, 0, QStringLiteral("b")}, 1.3, 0.5));
        QTRY_COMPARE_WITH_TIMEOUT(heard.size(), 1, 10000);
        QCOMPARE(e.outputRate(), 96000);
        QCOMPARE(e.videoDeckName(), deck);
        const SyncMap now = e.videoMap();
        for (double t : {3.0, 10.0, 19.0, 21.0, 30.0})
            QVERIFY2(std::abs(now.videoAt(t + 1.3).value_or(-99) - *map.videoAt(t)) < 0.05,
                     qPrintable(QJsonDocument(now.toJson()).toJson(QJsonDocument::Compact)));
        int near = 0;
        QStringList got;
        for (int i = 0; i < 60; ++i) {
            const Seen s = look(e);
            const auto want = e.videoPositionFor(e.position(), now);
            got << QStringLiteral("%1:%2").arg(s.t, 0, 'f', 2).arg(s.pts, 0, 'f', 2);
            if (s.main && want && std::abs(s.pts - *want) < 0.15) ++near;
            QTest::qWait(20);
        }
        QVERIFY2(near > 40, qPrintable(got.join(' ')));
    }

    void aCutJustBeforeACopySwitchIsNotPassedAgain_data() {
        QTest::addColumn<int>("rate");
        QTest::newRow("fade") << 48000;
        QTest::newRow("hard cut") << 96000;
    }

    void aCutJustBeforeACopySwitchIsNotPassedAgain() {
        QFETCH(int, rate);
        const QString a = noiseWav(QStringLiteral("near-a-%1.wav").arg(rate), 30, 0),
                      b = noiseWav(QStringLiteral("near-b-%1.wav").arg(rate), 30, 1.3, rate);
        QVERIFY(!a.isEmpty() && !b.isEmpty());
        AudioEngine e(queue_);
        if (rate != 48000 && !e.rateChangeFor(rate)) QSKIP("the output cannot change rate here");
        QVERIFY(startA(e, a, videoClip(), mapOf(R"([{"from":0,"to":1.8,"videoAt":0},{"from":1.8,"to":40,"videoAt":10}])")));
        LogCapture log;
        watch(e, 1.9, 5000);
        QVERIFY2(log.text().contains("takes over"), log.text().right(3000).constData());
        QSignalSpy heard(&e, &AudioEngine::copyAudible);
        QVERIFY(e.switchCopy(DeckSpec{b, QStringLiteral("A"), 0, rate, 0, QStringLiteral("b")}, 1.3, 0.5));
        QElapsedTimer t;
        t.start();
        while (heard.isEmpty() && t.elapsed() < 10000) { e.videoView(); QTest::qWait(4); }
        QCOMPARE(heard.size(), 1);
        const QByteArray text0 = log.text();
        static const QRegularExpression joined(R"(\[copy\] (?:new copy from|\S+ cuts to its loaded copy at) ([\d.]+) s)");
        double from = -1;
        for (auto m = joined.globalMatch(QString::fromUtf8(text0)); m.hasNext();) from = m.next().captured(1).toDouble();
        QVERIFY2(from >= 0 && from < 1.8 + 1.3 + 1.3, text0.right(3000).constData());
        const auto seen = watch(e, 5.0, 5000);
        const QByteArray text = log.text();
        QVERIFY2(!text.contains("passed the cut"), text.right(3000).constData());
        QVERIFY2(seen.back().main && std::abs(seen.back().pts - (10 + seen.back().t - 1.3 - 1.8)) < 0.15,
                 qPrintable(dump(seen, 0, 99)));
    }

    void aSeekFarBeforeACutDropsItsDeck() {
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":10,"to":30,"videoAt":25}])")));
        LogCapture log;
        e.seekTo(7.0);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 7.0 && e.position() < 8.0, 5000);
        watch(e, 7.3, 3000);
        QVERIFY2(log.text().contains("prerolls"), log.text().right(3000).constData());
        e.seekTo(1.0);
        const QByteArray text = log.text();
        QVERIFY2(text.contains("dropped"), text.right(3000).constData());
    }

    void aCutPassedWhileHiddenSeeksThere() {
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), mapOf(R"([{"from":0,"to":10,"videoAt":20},{"from":10,"to":30,"videoAt":5}])")));
        e.seekTo(5.0);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 5.0 && e.position() < 6.0, 5000);
        LogCapture log;
        watch(e, 5.5, 3000);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() - e.videoLeadSeconds() >= 10.5, 8000);
        QElapsedTimer t;
        t.start();
        std::vector<Seen> seen;
        bool landed = false;
        while (!landed && t.elapsed() < 3000) {
            seen.push_back(look(e));
            const Seen& s = seen.back();
            landed = s.main && !s.behind && std::abs(s.pts - (5 + s.t - 10)) < 0.15;
            QTest::qWait(4);
        }
        const QByteArray text = log.text();
        QVERIFY2(text.contains("passed the cut at 10.00 s with no deck, seeking"), text.right(3000).constData());
        QVERIFY2(landed && t.elapsed() < 600, qPrintable(dump(seen, 0, 99)));
        for (const Seen& s : seen) {
            QVERIFY2(!s.inc, qPrintable(dump(seen, 0, 99)));
            if (s.main && !s.behind && s.pts < 20) QVERIFY2(s.pts >= 4.9, qPrintable(dump(seen, 0, 99)));
        }
    }

    void aHiddenSurfacesStalePictureIsNotBlended() {
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":10,"to":30,"videoAt":25}])")));
        e.seekTo(5.0);
        QTRY_VERIFY_WITH_TIMEOUT(e.position() >= 5.0 && e.position() < 6.0, 5000);
        LogCapture log;
        watch(e, 5.5, 3000);
        QElapsedTimer t;
        t.start();
        while (e.position() - e.videoLeadSeconds() < 10.0 && t.elapsed() < 8000) QTest::qWait(2);
        const auto seen = watch(e, 11.5, 5000, 2);
        const QByteArray text = log.text();
        QVERIFY2(text.contains("passed the cut at 10.00 s with no deck, seeking"), text.right(3000).constData());
        QVERIFY2(!text.contains("cut deck"), text.right(3000).constData());
        const QString all = dump(seen, 0, 99);
        QVERIFY2(seen.front().main && seen.front().behind && seen.front().pts < 9.0, qPrintable(all));
        for (const Seen& s : seen) {
            QVERIFY2(!s.inc, qPrintable(all));
            if (s.main && !s.behind) QVERIFY2(std::abs(s.pts - (25 + s.t - 10)) < 0.15, qPrintable(all));
        }
        QVERIFY2(seen.back().main && !seen.back().behind, qPrintable(all));
    }

    void anAudioDelayChangeShiftsAMapInSegments() {
        const SyncMap map = mapOf(R"([{"from":0,"to":10,"videoAt":0},{"from":10,"to":30,"videoAt":25}])");
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), map));
        const QString deck = e.videoDeckName();
        QCOMPARE(e.videoMapOf(QStringLiteral("A")).toJson(), map.toJson());
        QVERIFY(e.videoMapOf(QStringLiteral("B")).empty());
        e.shiftVideoMap(QStringLiteral("B"), 1.3);
        QCOMPARE(e.videoMap().toJson(), map.toJson());
        e.shiftVideoMap(QStringLiteral("A"), 1.3);
        const SyncMap now = e.videoMap();
        QCOMPARE(int(now.segments().size()), 2);
        for (size_t i = 0; i < 2; ++i) {
            QCOMPARE(now.segments()[i].from, map.segments()[i].from);
            QCOMPARE(now.segments()[i].to, map.segments()[i].to);
            QVERIFY(std::abs(now.segments()[i].videoAt - (map.segments()[i].videoAt + 1.3)) < 1e-9);
        }
        QCOMPARE(e.videoDeckName(), deck);
    }

    void anAudioDelayNudgeKeepsTheLead() {
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), mapOf(R"([{"from":0,"to":0,"videoAt":1.3}])")));
        e.changeVideoDelay(QStringLiteral("A"), 50, 0);
        const SyncMap now = e.videoMap();
        QCOMPARE(int(now.segments().size()), 1);
        QVERIFY2(std::abs(now.segments()[0].videoAt - 1.35) < 1e-9, qPrintable(QString::number(now.segments()[0].videoAt)));
        QVERIFY(now.segments()[0].to <= now.segments()[0].from);
        e.changeVideoDelay(QStringLiteral("A"), -20, 50);
        QVERIFY(std::abs(e.videoMap().segments()[0].videoAt - 1.28) < 1e-9);
    }

    void videoViewWithATwelveSegmentMap() {
        QJsonArray twelve;
        for (int i = 0; i < 12; ++i)
            twelve.append(QJsonObject{{"from", i * 5}, {"to", i == 11 ? 0 : (i + 1) * 5}, {"videoAt", i * 5}});
        const SyncMap one = SyncMap::single(0), many = SyncMap::fromJson(twelve);
        QCOMPARE(int(many.segments().size()), 12);
        AudioEngine e(queue_);
        QVERIFY(startA(e, audioClip(60), videoClip(), one));
        const auto perCall = [&e](const SyncMap& m) {
            e.setVideoMap(QStringLiteral("A"), m);
            QElapsedTimer t;
            t.start();
            for (int i = 0; i < 500; ++i) e.videoView();
            return double(t.nsecsElapsed()) / 500 / 1e6;
        };
        double bestOne = 1e9, bestMany = 1e9;
        for (int round = 0; round < 5; ++round) {
            bestOne = std::min(bestOne, perCall(one));
            bestMany = std::min(bestMany, perCall(many));
            QTest::qWait(20);
        }
        qInfo("videoView: %.4f ms one segment, %.4f ms twelve", bestOne, bestMany);
        QVERIFY2(bestMany - bestOne <= 0.02, qPrintable(QStringLiteral("%1 vs %2 ms").arg(bestMany).arg(bestOne)));
        e.setVideoMap(QStringLiteral("A"), many);
        QBENCHMARK_ONCE { for (int i = 0; i < 1000; ++i) e.videoView(); }
    }
};

QTEST_MAIN(TstVideoMap)
#include "tst_videomap.moc"
