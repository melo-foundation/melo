#include <QtTest>
#include <QCryptographicHash>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRandomGenerator>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>
#include <QDateTime>
#include <QTimeZone>
#include <QRegularExpression>
#include <QDir>
#include <QElapsedTimer>
#include <memory>
#include <QtEndian>
#include <unistd.h>

#include "AppImageInfo.h"
#include "AppImageUpdater.h"
#include "Zsync.h"
#include "ZsyncJob.h"
#include "paths.h"
#include "FollowTracer.h"
#include <poll.h>
#include <sys/ptrace.h>
#include <sys/wait.h>

namespace {

QByteArray makeZsync(const QByteArray& data, int bs, int seq, int rsumBytes, int checksumBytes,
                     const QByteArray& url, const QByteArray& filename, const QByteArray& mtime = "Thu, 01 Jan 2026 00:00:00 +0000") {
    QByteArray out;
    out += "zsync: 0.6.2\n";
    out += "Filename: " + filename + "\n";
    out += "MTime: " + mtime + "\n";
    out += "Blocksize: " + QByteArray::number(bs) + "\n";
    out += "Length: " + QByteArray::number(data.size()) + "\n";
    out += "Hash-Lengths: " + QByteArray::number(seq) + "," + QByteArray::number(rsumBytes) + "," + QByteArray::number(checksumBytes) + "\n";
    out += "URL: " + url + "\n";
    out += "SHA-1: " + QCryptographicHash::hash(data, QCryptographicHash::Sha1).toHex() + "\n\n";
    for (qsizetype off = 0; off < data.size(); off += bs) {
        QByteArray block = data.mid(off, bs);
        block.append(QByteArray(bs - block.size(), '\0'));
        const zsync::Rsum r = zsync::rsumBlock(reinterpret_cast<const uchar*>(block.constData()), bs);
        uchar be[4];
        qToBigEndian<quint16>(r.a, be);
        qToBigEndian<quint16>(r.b, be + 2);
        out.append(reinterpret_cast<const char*>(be) + 4 - rsumBytes, rsumBytes);
        out += QCryptographicHash::hash(block, QCryptographicHash::Md4).left(checksumBytes);
    }
    return out;
}

QByteArray xorshift(qsizetype n, quint32 x = 0x12345678) {
    QByteArray out(n, '\0');
    for (qsizetype i = 0; i < n; ++i) {
        x ^= x << 13; x ^= x >> 17; x ^= x << 5;
        out[i] = char(x & 0xff);
    }
    return out;
}

QByteArray randomBytes(qsizetype n, quint32 seed) {
    QRandomGenerator g(seed);
    QByteArray out(n, '\0');
    for (qsizetype i = 0; i < n; ++i) out[i] = char(g.bounded(256));
    return out;
}

struct Pair { QByteArray oldData, newData; };
Pair makePair(int bs) {
    const QByteArray a = randomBytes(bs * 200 + 13, 1), b = randomBytes(bs * 10, 2), c = randomBytes(bs * 150 + 501, 3),
                     d = randomBytes(bs * 125, 4), e = randomBytes(bs * 100 + 99, 5);
    Pair p;
    p.oldData = a + b + c + d + e;
    p.newData = a + randomBytes(bs * 10, 6) + c + randomBytes(777, 7) + d + e.left(e.size() - 1234);
    return p;
}

class Server : public QObject {
public:
    QTcpServer tcp;
    QHash<QByteArray, QByteArray> files;
    QByteArray redirectTo;
    bool honourRange = true;
    qint64 stallAfter = -1;
    bool emptyOk = false;
    qint64 bodyBytes = 0;
    int requests = 0, rangeRequests = 0, redirects = 0;
    QList<QByteArray> asked;
    QHash<QByteArray, QByteArray> corrupt;

    Server() {
        tcp.listen(QHostAddress::LocalHost);
        connect(&tcp, &QTcpServer::newConnection, this, [this] {
            while (QTcpSocket* s = tcp.nextPendingConnection()) {
                auto* buf = new QByteArray;
                connect(s, &QTcpSocket::disconnected, s, [s, buf] { delete buf; s->deleteLater(); });
                connect(s, &QTcpSocket::readyRead, s, [this, s, buf] {
                    *buf += s->readAll();
                    if (!buf->contains("\r\n\r\n")) return;
                    answer(s, *buf);
                    buf->clear();
                });
            }
        });
    }
    QByteArray base() const { return "http://127.0.0.1:" + QByteArray::number(tcp.serverPort()); }

    void answer(QTcpSocket* s, const QByteArray& req) {
        ++requests;
        const QList<QByteArray> lines = req.left(req.indexOf("\r\n\r\n")).split('\n');
        const QByteArray path = lines.value(0).split(' ').value(1);
        asked << path;
        QByteArray range;
        for (const QByteArray& l : lines)
            if (l.toLower().startsWith("range:")) range = l.mid(6).trimmed();
        auto send = [s](const QByteArray& head, const QByteArray& body) {
            s->write(head + "Content-Length: " + QByteArray::number(body.size()) + "\r\nConnection: close\r\n\r\n" + body);
            s->disconnectFromHost();
        };
        if (path.startsWith("/r/")) {
            ++redirects;
            return send("HTTP/1.1 302 Found\r\nLocation: " + redirectTo + "/f/" + path.mid(3) + "\r\n", {});
        }
        const QByteArray name = path.startsWith("/f/") ? path.mid(3) : path.mid(1);
        if (!files.contains(name)) return send("HTTP/1.1 404 Not Found\r\n", {});
        const QByteArray data = corrupt.value(name, files.value(name));
        if (!range.isEmpty() && emptyOk) return send("HTTP/1.1 200 OK\r\n", {});
        if (!range.isEmpty() && honourRange) {
            ++rangeRequests;
            const QList<QByteArray> ab = range.mid(6).split('-');
            const qint64 from = ab.value(0).toLongLong(), to = qMin<qint64>(ab.value(1).toLongLong(), data.size() - 1);
            const QByteArray body = data.mid(from, to - from + 1);
            if (stallAfter >= 0) {
                s->write("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes " + QByteArray::number(from) + "-"
                         + QByteArray::number(to) + "/" + QByteArray::number(data.size()) + "\r\nContent-Length: "
                         + QByteArray::number(body.size()) + "\r\n\r\n" + body.left(stallAfter));
                return;
            }
            bodyBytes += body.size();
            return send("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes " + QByteArray::number(from) + "-"
                        + QByteArray::number(to) + "/" + QByteArray::number(data.size()) + "\r\n", body);
        }
        bodyBytes += data.size();
        send("HTTP/1.1 200 OK\r\n", data);
    }
};

QByteArray sha1Of(const QString& path) {
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return {};
    return QCryptographicHash::hash(f.readAll(), QCryptographicHash::Sha1).toHex();
}
bool writeFile(const QString& path, const QByteArray& data) {
    QFile f(path);
    return f.open(QIODevice::WriteOnly | QIODevice::Truncate) && f.write(data) == data.size();
}
QByteArray readFile(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}

QByteArray makeElf(const QList<QPair<QByteArray, QByteArray>>& sections, const QByteArray& payload = {}) {
    QByteArray strtab("\0", 1);
    QList<quint32> nameAt;
    for (const auto& s : sections) { nameAt << quint32(strtab.size()); strtab += s.first + '\0'; }
    const quint32 shstrName = quint32(strtab.size());
    strtab += QByteArray(".shstrtab") + '\0';

    QByteArray body;
    QList<quint64> offs;
    for (const auto& s : sections) { offs << quint64(64 + body.size()); body += s.second; }
    const quint64 strOff = 64 + body.size();
    body += strtab;
    while (body.size() % 8) body += '\0';
    const quint64 shoff = 64 + body.size();
    const int shnum = int(sections.size()) + 2;

    QByteArray h(64, '\0');
    h[0] = 0x7f; h[1] = 'E'; h[2] = 'L'; h[3] = 'F'; h[4] = 2; h[5] = 1; h[6] = 1;
    uchar* p = reinterpret_cast<uchar*>(h.data());
    qToLittleEndian<quint16>(2, p + 0x10);
    qToLittleEndian<quint16>(62, p + 0x12);
    qToLittleEndian<quint32>(1, p + 0x14);
    qToLittleEndian<quint64>(shoff, p + 0x28);
    qToLittleEndian<quint16>(64, p + 0x34);
    qToLittleEndian<quint16>(64, p + 0x3A);
    qToLittleEndian<quint16>(quint16(shnum), p + 0x3C);
    qToLittleEndian<quint16>(quint16(shnum - 1), p + 0x3E);

    QByteArray sh(64 * shnum, '\0');
    auto entry = [&](int i, quint32 name, quint64 off, quint64 size) {
        uchar* e = reinterpret_cast<uchar*>(sh.data()) + 64 * i;
        qToLittleEndian<quint32>(name, e);
        qToLittleEndian<quint32>(i == shnum - 1 ? 3 : 1, e + 4);
        qToLittleEndian<quint64>(off, e + 0x18);
        qToLittleEndian<quint64>(size, e + 0x20);
    };
    for (int i = 0; i < sections.size(); ++i) entry(i + 1, nameAt[i], offs[i], quint64(sections[i].second.size()));
    entry(shnum - 1, shstrName, strOff, quint64(strtab.size()));
    return h + body + sh + payload;
}

QByteArray updInfo(const QByteArray& s) {
    QByteArray b = s;
    b.append(QByteArray(1024 - b.size(), '\0'));
    return b;
}

struct Release {
    QByteArray oldFile, newFile;
    QString app;
    Server gh;
    Release(const QString& dir, const QString& tag = "alpha-5", const QString& name = "m.AppImage") {
        const QByteArray info = updInfo("gh-releases-zsync|o|r|latest|m.zsync");
        oldFile = makeElf({ { ".upd_info", info } }, makePair(2048).oldData);
        newFile = makeElf({ { ".upd_info", info } }, makePair(2048).newData);
        app = dir + "/" + name;
        writeFile(app, oldFile);
        gh.files["m.AppImage"] = newFile;
        gh.files["m.zsync"] = makeZsync(newFile, 2048, 2, 2, 5, "m.AppImage", "m.AppImage");
        setLatest(tag);
    }
    void setLatest(const QString& tag) {
        QJsonObject r = entry(tag, "2026-11-02", "- notes of " + tag);
        r["assets"] = QJsonArray { QJsonObject { { "name", "m.zsync" }, { "browser_download_url", QString(gh.base() + "/m.zsync") } } };
        gh.files["latest"] = QJsonDocument(r).toJson();
        setCommit(tag, "2026-11-02T12:00:00Z");
    }
    void setCommit(const QString& tag, const QString& date) {
        gh.files["commits/" + tag.toUtf8()] = QJsonDocument(QJsonObject { { "sha", "abc" },
            { "commit", QJsonObject { { "committer", QJsonObject { { "date", date } } } } } }).toJson();
    }
    static QJsonObject entry(const QString& tag, const QString& date, const QString& body,
                             bool draft = false, bool pre = false) {
        static const QRegularExpression a("^alpha-(.*)$");
        const auto m = a.match(tag);
        return QJsonObject { { "tag_name", tag }, { "name", m.hasMatch() ? "Alpha " + m.captured(1) : QString("Nightly") },
                             { "published_at", date + "T12:00:00Z" }, { "body", body },
                             { "draft", draft }, { "prerelease", pre },
                             { "html_url", "https://example.org/releases/" + tag } };
    }
    QUrl api() const { return QUrl(gh.base() + "/latest"); }
};

QString checkAndUpdate(AppImageUpdater& u, const QUrl& api) {
    u.setApiUrl(api);
    u.setQuit([] {});
    QSignalSpy checked(&u, &AppImageUpdater::checkDone);
    u.check();
    if (!checked.wait(10000)) return "no check";
    if (u.state() != "available") return u.state();
    u.update();
    QElapsedTimer t; t.start();
    while (u.state() == "downloading" && t.elapsed() < 30000) QTest::qWait(20);
    return u.state();
}

QStringList updateFiles(const QString& dir) {
    return QDir(dir).entryList({ "*.update-*" }, QDir::Files | QDir::Hidden);
}

constexpr qint64 kBuilt = 1765400000;
struct PreviewRelease {
    QByteArray oldFile, newFile;
    QString app;
    Server gh;
    explicit PreviewRelease(const QString& dir) {
        const QByteArray info = updInfo("gh-releases-zsync|o|r|preview|m.zsync");
        oldFile = makeElf({ { ".upd_info", info } }, makePair(2048).oldData);
        newFile = makeElf({ { ".upd_info", info } }, makePair(2048).newData);
        app = dir + "/m.AppImage";
        writeFile(app, oldFile);
        gh.files["m.AppImage"] = newFile;
        gh.files["m.zsync"] = makeZsync(newFile, 2048, 2, 2, 5, "m.AppImage", "m.AppImage");
        setPreview("0.6.0-preview", kBuilt + 86400);
    }
    QJsonArray assets() const {
        return { QJsonObject { { "name", "m.zsync" }, { "browser_download_url", QString(gh.base() + "/m.zsync") } } };
    }
    void setPreview(const QString& version, qint64 commitEpoch) {
        QJsonObject r { { "tag_name", "preview" }, { "name", "melo " + version }, { "prerelease", true },
                        { "published_at", "2026-12-11T12:00:00Z" }, { "body", "notes" },
                        { "html_url", "https://example.org/releases/preview" }, { "assets", assets() } };
        gh.files["preview"] = QJsonDocument(r).toJson();
        const QString date = QDateTime::fromSecsSinceEpoch(commitEpoch, QTimeZone::UTC).toString(Qt::ISODate);
        gh.files["commits/preview"] = QJsonDocument(QJsonObject { { "sha", "abc" },
            { "commit", QJsonObject { { "committer", QJsonObject { { "date", date } } } } } }).toJson();
    }
    void setStable(const QString& tag) {
        QJsonObject r = Release::entry(tag, "2026-12-20", "- notes of " + tag);
        r["assets"] = assets();
        gh.files["latest"] = QJsonDocument(r).toJson();
    }
    QUrl api() const { return QUrl(gh.base() + "/preview"); }
};

template <typename Rel>
QString checkPreview(AppImageUpdater& u, const Rel& rel, const QString& version = "0.6.0-preview", qint64 built = kBuilt) {
    u.setApiUrl(rel.api());
    u.setCurrentVersion(version);
    u.setBuildEpoch(built);
    u.setQuit([] {});
    QSignalSpy checked(&u, &AppImageUpdater::checkDone);
    u.check();
    if (!checked.wait(10000)) return "no check";
    return u.state().isEmpty() ? u.checkResult() : u.state();
}

QByteArray recorded(const QString& name) {
    QFile f(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/github-preview/") + name);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}
qint64 recordedPreviewEpoch() {
    return QDateTime::fromString(QJsonDocument::fromJson(recorded("commit-preview.json")).object()
        .value("commit").toObject().value("committer").toObject().value("date").toString(), Qt::ISODate).toSecsSinceEpoch();
}

struct RecordedPreview {
    QByteArray oldFile, newFile;
    QString app;
    Server gh;
    static constexpr const char* kZsync = "melo-lite-x86_64.AppImage.zsync";
    explicit RecordedPreview(const QString& dir) {
        const QByteArray info = updInfo(QByteArray("gh-releases-zsync|melo-foundation|melo|preview|") + kZsync);
        oldFile = makeElf({ { ".upd_info", info } }, makePair(2048).oldData);
        newFile = makeElf({ { ".upd_info", info } }, makePair(2048).newData);
        app = dir + "/melo-lite-x86_64.AppImage";
        writeFile(app, oldFile);
        gh.files["melo-lite-x86_64.AppImage"] = newFile;
        gh.files[kZsync] = makeZsync(newFile, 2048, 2, 2, 5, "melo-lite-x86_64.AppImage", "melo-lite-x86_64.AppImage");
        gh.files["preview"] = served(recorded("preview.json"));
        gh.files["latest"] = served(recorded("latest.json"));
        setCommit(recordedPreviewEpoch());
    }
    QByteArray served(const QByteArray& json) const {
        QJsonObject r = QJsonDocument::fromJson(json).object();
        QJsonArray assets;
        for (const QJsonValue& v : r.value("assets").toArray()) {
            QJsonObject a = v.toObject();
            a["browser_download_url"] = QString(gh.base() + "/" + a.value("name").toString().toUtf8());
            assets.append(a);
        }
        r["assets"] = assets;
        return QJsonDocument(r).toJson();
    }
    void setCommit(qint64 epoch) {
        QJsonObject c = QJsonDocument::fromJson(recorded("commit-preview.json")).object();
        c["commit"] = QJsonObject { { "committer", QJsonObject {
            { "date", QDateTime::fromSecsSinceEpoch(epoch, QTimeZone::UTC).toString(Qt::ISODate) } } } };
        gh.files["commits/preview"] = QJsonDocument(c).toJson();
    }
    void setTitle(const QString& title) {
        QJsonObject r = QJsonDocument::fromJson(gh.files["preview"]).object();
        r["name"] = title;
        gh.files["preview"] = QJsonDocument(r).toJson();
    }
    void setStable(const QString& tag) {
        QJsonObject r = QJsonDocument::fromJson(gh.files["latest"]).object();
        r["tag_name"] = tag;
        gh.files["latest"] = QJsonDocument(r).toJson();
    }
    QUrl api() const { return QUrl(gh.base() + "/preview"); }
};

}

class TstAppImageUpdate : public QObject {
    Q_OBJECT

    struct Run {
        bool ok = false;
        ZsyncJob::Failure why = ZsyncJob::Network;
        QString detail;
        qint64 fetched = 0, have = 0, blocks = 0;
    };
    Run runJob(const zsync::Control& c, const QUrl& controlUrl, const QString& source, const QString& out) {
        Run r;
        QThread t;
        auto* job = new ZsyncJob(c, controlUrl, source, out);
        job->moveToThread(&t);
        bool done = false;
        connect(&t, &QThread::started, job, &ZsyncJob::start);
        connect(job, &ZsyncJob::scanned, this, [&](qint64 h, qint64 n) { r.have = h; r.blocks = n; });
        connect(job, &ZsyncJob::finished, this, [&](const QString&, qint64 f) { r.ok = true; r.fetched = f; done = true; });
        connect(job, &ZsyncJob::failed, this, [&](ZsyncJob::Failure w, const QString& d) { r.why = w; r.detail = d; done = true; });
        t.start();
        [&] { QTRY_VERIFY_WITH_TIMEOUT(done, 30000); }();
        QMetaObject::invokeMethod(job, "deleteLater");
        t.quit();
        t.wait();
        return r;
    }

private slots:
    void rsumRollsLikeTheBlockSum() {
        const QByteArray d = randomBytes(9000, 11);
        const uchar* p = reinterpret_cast<const uchar*>(d.constData());
        const int bs = 1024, shift = 10;
        zsync::Rsum r = zsync::rsumBlock(p, bs);
        for (int x = 0; x + bs < d.size(); ++x) {
            zsync::rsumRoll(r, p[x], p[x + bs], shift);
            const zsync::Rsum want = zsync::rsumBlock(p + x + 1, bs);
            QCOMPARE(r.a, want.a);
            QCOMPARE(r.b, want.b);
        }
        const uchar three[3] = { 1, 2, 3 };
        const zsync::Rsum s = zsync::rsumBlock(three, 3);
        QCOMPARE(int(s.a), 6);
        QCOMPARE(int(s.b), 3 * 1 + 2 * 2 + 1 * 3);
    }

    void matchesRealZsyncmake() {
        const QByteArray real = readFile(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/zsync/xorshift-70001.zsync"));
        QVERIFY(!real.isEmpty());
        const QByteArray data = xorshift(70001);
        QString err;
        const auto c = zsync::parse(real, &err);
        QVERIFY2(c, qPrintable(err));
        QCOMPARE(c->filename, QString("fixture.bin"));
        QCOMPARE(c->url, QString("fixture.bin"));
        QCOMPARE(c->length, qint64(70001));
        QCOMPARE(c->blocksize, 2048);
        QCOMPARE(c->seqMatches, 2);
        QCOMPARE(c->rsumBytes, 2);
        QCOMPARE(c->checksumBytes, 4);
        QCOMPARE(c->sha1, QCryptographicHash::hash(data, QCryptographicHash::Sha1).toHex());
        QCOMPARE(c->blockCount(), qint64(35));
        const QByteArray mine = makeZsync(data, 2048, 2, 2, 4, "fixture.bin", "fixture.bin",
                                          c->mtime.toUtf8());
        QCOMPARE(mine, real);
        for (qint64 id = 0; id < c->blockCount(); ++id) {
            QByteArray block = data.mid(id * 2048, 2048);
            block.append(QByteArray(2048 - block.size(), '\0'));
            const zsync::Rsum r = zsync::rsumBlock(reinterpret_cast<const uchar*>(block.constData()), 2048);
            QVERIFY(c->weakMatches(id, r));
            QVERIFY(c->strongMatches(id, reinterpret_cast<const uchar*>(block.constData())));
        }
    }

    void rejectsWhatZsyncRejects() {
        QVERIFY(!zsync::parse("not a zsync file\n\n"));
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 1000\nLength: 10\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\n"));
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 1024\nLength: 4000\nHash-Lengths: 3,2,4\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\n"));
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 1024\nLength: 4000\nHash-Lengths: 2,2,4\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\nshort"));
    }

    void scanFindsSharedBlocksAcrossAShift() {
        const Pair p = makePair(1024);
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old.bin");
        QVERIFY(writeFile(oldPath, p.oldData));
        const auto c = zsync::parse(makeZsync(p.newData, 1024, 2, 3, 5, "new.bin", "new.bin"));
        QVERIFY(c);
        QFile out(dir.filePath("out.bin"));
        QVERIFY(out.open(QIODevice::ReadWrite));
        std::vector<char> have;
        QVERIFY(zsync::scan(*c, oldPath, out, have));
        qint64 got = 0;
        for (char h : have) got += h;
        QVERIFY2(got > c->blockCount() * 8 / 10, qPrintable(QString("%1 of %2").arg(got).arg(c->blockCount())));
        QVERIFY(got < c->blockCount());
        out.flush();
        const QByteArray built = readFile(out.fileName());
        for (qint64 id = 0; id < c->blockCount(); ++id)
            if (have[size_t(id)])
                QCOMPARE(built.mid(c->blockStart(id), c->blockLen(id)), p.newData.mid(c->blockStart(id), c->blockLen(id)));
    }

    void missingRangesMergeSmallGaps() {
        const std::vector<char> have { 1, 0, 0, 1, 0, 1, 1, 1, 0 };
        auto r = zsync::missingRanges(have, 0);
        QCOMPARE(int(r.size()), 3);
        QCOMPARE(r[0], (std::pair<qint64, qint64>(1, 2)));
        QCOMPARE(r[1], (std::pair<qint64, qint64>(4, 4)));
        QCOMPARE(r[2], (std::pair<qint64, qint64>(8, 8)));
        r = zsync::missingRanges(have, 1);
        QCOMPARE(int(r.size()), 2);
        QCOMPARE(r[0], (std::pair<qint64, qint64>(1, 4)));
    }

    void deltaDownloadRebuildsTheNewFile_data() {
        QTest::addColumn<int>("bs");
        QTest::addColumn<int>("seq");
        QTest::addColumn<int>("rsumBytes");
        QTest::addColumn<int>("checksumBytes");
        QTest::newRow("appimagetool's 2048, 2,2,5") << 2048 << 2 << 2 << 5;
        QTest::newRow("1024, 2,3,4") << 1024 << 2 << 3 << 4;
        QTest::newRow("4096, one match, full sums") << 4096 << 1 << 4 << 16;
    }
    void deltaDownloadRebuildsTheNewFile() {
        QFETCH(int, bs); QFETCH(int, seq); QFETCH(int, rsumBytes); QFETCH(int, checksumBytes);
        const Pair p = makePair(bs);
        Server front, cdn;
        front.redirectTo = cdn.base();
        cdn.files["new.bin"] = p.newData;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("melo.AppImage"), out = dir.filePath(".melo.AppImage.update");
        QVERIFY(writeFile(oldPath, p.oldData));
        const auto c = zsync::parse(makeZsync(p.newData, bs, seq, rsumBytes, checksumBytes, "new.bin", "new.bin"));
        QVERIFY(c);
        const Run r = runJob(*c, QUrl(front.base() + "/r/new.bin.zsync"), oldPath, out);
        QVERIFY2(r.ok, qPrintable(r.detail));
        QCOMPARE(readFile(out), p.newData);
        QCOMPARE(readFile(oldPath), p.oldData);
        QVERIFY(front.redirects > 0);
        QCOMPARE(cdn.rangeRequests, cdn.requests);
        QVERIFY2(cdn.bodyBytes < p.newData.size() / 4,
                 qPrintable(QString("fetched %1 of %2").arg(cdn.bodyBytes).arg(p.newData.size())));
        QCOMPARE(r.fetched, cdn.bodyBytes);
    }

    void serverIgnoringRangeStillBuildsIt() {
        const Pair p = makePair(2048);
        Server s;
        s.honourRange = false;
        s.files["new.bin"] = p.newData;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old"), out = dir.filePath("out");
        QVERIFY(writeFile(oldPath, p.oldData));
        const auto c = zsync::parse(makeZsync(p.newData, 2048, 2, 2, 5, "new.bin", "new.bin"));
        const Run r = runJob(*c, QUrl(s.base() + "/new.bin.zsync"), oldPath, out);
        QVERIFY2(r.ok, qPrintable(r.detail));
        QCOMPARE(readFile(out), p.newData);
    }

    void damagedDownloadLeavesNothingBehind() {
        const Pair p = makePair(2048);
        Server s;
        s.files["new.bin"] = p.newData;
        QByteArray bad = p.newData;
        for (int i = 0; i < 4096; ++i) bad[2048 * 205 + i] = char(~bad[2048 * 205 + i]);
        s.corrupt["new.bin"] = bad;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old"), out = dir.filePath("out");
        QVERIFY(writeFile(oldPath, p.oldData));
        const QByteArray before = sha1Of(oldPath);
        const auto c = zsync::parse(makeZsync(p.newData, 2048, 2, 2, 5, "new.bin", "new.bin"));
        const Run r = runJob(*c, QUrl(s.base() + "/new.bin.zsync"), oldPath, out);
        QVERIFY(!r.ok);
        QCOMPARE(r.why, ZsyncJob::Damaged);
        QVERIFY(!QFile::exists(out));
        QCOMPARE(sha1Of(oldPath), before);
    }

    void checksumMismatchLeavesTheOriginal() {
        const Pair p = makePair(2048);
        Server s;
        s.files["new.bin"] = p.newData;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old"), out = dir.filePath("out");
        QVERIFY(writeFile(oldPath, p.oldData));
        QByteArray z = makeZsync(p.newData, 2048, 2, 2, 5, "new.bin", "new.bin");
        const qsizetype at = z.indexOf("SHA-1: ") + 7;
        z.replace(at, 40, QByteArray(40, '0'));
        const auto c = zsync::parse(z);
        QVERIFY(c);
        const Run r = runJob(*c, QUrl(s.base() + "/new.bin.zsync"), oldPath, out);
        QVERIFY(!r.ok);
        QCOMPARE(r.why, ZsyncJob::Damaged);
        QVERIFY(r.detail.contains("SHA-1"));
        QVERIFY(!QFile::exists(out));
        QCOMPARE(readFile(oldPath), p.oldData);
    }

    void networkFailureLeavesNothingBehind() {
        const Pair p = makePair(2048);
        Server s;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old"), out = dir.filePath("out");
        QVERIFY(writeFile(oldPath, p.oldData));
        const auto c = zsync::parse(makeZsync(p.newData, 2048, 2, 2, 5, "new.bin", "new.bin"));
        const Run r = runJob(*c, QUrl(s.base() + "/new.bin.zsync"), oldPath, out);
        QVERIFY(!r.ok);
        QCOMPARE(r.why, ZsyncJob::Network);
        QVERIFY(!QFile::exists(out));
    }

    void realReleasesWhenGiven() {
        const QString dirEnv = qEnvironmentVariable("MELO_ZSYNC_REAL");
        if (dirEnv.isEmpty()) QSKIP("MELO_ZSYNC_REAL not set");
        const QString name = qEnvironmentVariable("MELO_ZSYNC_NAME", "melo-lite-x86_64.AppImage");
        const QByteArray control = readFile(dirEnv + "/new/" + name + ".zsync");
        const auto c = zsync::parse(control);
        QVERIFY(c);
        Server s;
        s.files[name.toUtf8()] = readFile(dirEnv + "/new/" + name);
        const QString remote = qEnvironmentVariable("MELO_ZSYNC_URL");
        QTemporaryDir dir;
        const QString out = dir.filePath("out");
        QElapsedTimer t; t.start();
        const Run r = runJob(*c, QUrl(remote.isEmpty() ? s.base() + "/" + name + ".zsync" : remote.toUtf8()),
                             dirEnv + "/old/" + name, out);
        QVERIFY2(r.ok, qPrintable(r.detail));
        qInfo("real: had %lld of %lld blocks, fetched %lld of %lld bytes in %lld requests, %lld ms",
              r.have, r.blocks, r.fetched, c->length, qint64(s.requests), t.elapsed());
        QCOMPARE(sha1Of(out), c->sha1);
    }

    void realUpdaterWhenGiven() {
        const QString app = qEnvironmentVariable("MELO_UPDATER_REAL");
        if (app.isEmpty()) QSKIP("MELO_UPDATER_REAL not set");
        const QString version = qEnvironmentVariable("MELO_UPDATER_VERSION");
        const qint64 epoch = qEnvironmentVariable("MELO_UPDATER_EPOCH").toLongLong();
        auto asBuilt = [&](AppImageUpdater& x) {
            if (!version.isEmpty()) x.setCurrentVersion(version);
            if (epoch) x.setBuildEpoch(epoch);
        };
        AppImageUpdater u(app);
        QVERIFY(u.supported());
        asBuilt(u);
        u.setQuit([] {});
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(30000));
        QCOMPARE(u.state(), QString("available"));
        qInfo("real: %s, notes %s", qPrintable(u.version()), qPrintable(u.notesUrl()));
        if (!AppImageUpdater::tagVersion(u.offeredTag()).isNull()) QTRY_VERIFY_WITH_TIMEOUT(u.notes().size() > 1, 15000);
        QStringList labels;
        for (const QVariant& n : u.notes()) labels << n.toMap().value("label").toString() + " " + n.toMap().value("date").toString();
        qInfo("real: What's new: %s", qPrintable(labels.join(", ")));
        u.update();
        QTRY_VERIFY_WITH_TIMEOUT(u.state() != QString("downloading"), 120000);
        QCOMPARE(u.state(), QString("ready"));
        qInfo("real: fetched %lld of %lld bytes", u.fetched(), u.total());
        u.restart();
        QVERIFY(u.relaunchPending());
        AppImageUpdater after(app);
        asBuilt(after);
        QSignalSpy again(&after, &AppImageUpdater::checkDone);
        after.check();
        QVERIFY(again.wait(30000));
        QCOMPARE(after.state(), QString());
    }

    void readsTheElfUpdateInformation() {
        QTemporaryDir dir;
        const QString path = dir.filePath("melo-x86_64.AppImage");
        QVERIFY(writeFile(path, makeElf({ { ".note", "abc" },
            { ".upd_info", updInfo("gh-releases-zsync|melo-foundation|melo|latest|melo-x86_64.AppImage.zsync") },
            { ".sha256_sig", QByteArray(1024, '\0') } }, randomBytes(5000, 9))));
        const QByteArray raw = appimage::elfSection(path, ".upd_info");
        QCOMPARE(raw.size(), 1024);
        const appimage::UpdateInfo u = appimage::parseUpdateInfo(raw);
        QVERIFY(u.valid());
        QCOMPARE(u.owner, QString("melo-foundation"));
        QCOMPARE(u.repo, QString("melo"));
        QCOMPARE(u.channel, QString("latest"));
        QCOMPARE(u.zsyncName, QString("melo-x86_64.AppImage.zsync"));
        QCOMPARE(u.apiUrl(), QString("https://api.github.com/repos/melo-foundation/melo/releases/latest"));
        QVERIFY(appimage::elfSection(path, ".nope").isEmpty());
        QVERIFY(appimage::elfSection(dir.filePath("missing"), ".upd_info").isEmpty());
        QVERIFY(writeFile(dir.filePath("text"), QByteArray(200, 'x')));
        QVERIFY(appimage::elfSection(dir.filePath("text"), ".upd_info").isEmpty());
    }

    void parsesUpdateInformationStrings() {
        appimage::UpdateInfo n = appimage::parseUpdateInfo("gh-releases-zsync|o|r|nightly|melo-*-x86_64.AppImage.zsync");
        QVERIFY(n.valid());
        QCOMPARE(n.apiUrl(), QString("https://api.github.com/repos/o/r/releases/tags/nightly"));
        QVERIFY(n.matchesAsset("melo-lite-x86_64.AppImage.zsync"));
        QVERIFY(!n.matchesAsset("melo-lite-x86_64.AppImage"));
        QVERIFY(!n.matchesAsset("xmelo-lite-x86_64.AppImage.zsync"));
        QVERIFY(!appimage::parseUpdateInfo("zsync|https://example.org/x.zsync").valid());
        QVERIFY(!appimage::parseUpdateInfo("gh-releases-zsync|o|r|latest").valid());
        QVERIFY(!appimage::parseUpdateInfo(QByteArray(1024, '\0')).valid());
        QCOMPARE(appimage::versionLabel("alpha-5", "Alpha 5"), QString("Alpha 5"));
        QCOMPARE(appimage::versionLabel("alpha-3.1", "Alpha 3.1 (hotfix)"), QString("Alpha 3.1"));
        QCOMPARE(appimage::versionLabel("v1.2.3", ""), QString("melo 1.2.3"));
        QCOMPARE(appimage::versionLabel("nightly", "Nightly"), QString("melo Nightly"));
    }

    void notAnAppImageIsNotSupported() {
        AppImageUpdater none(QString{});
        QVERIFY(!none.supported());
        QTemporaryDir dir;
        const QString plain = dir.filePath("melo");
        QVERIFY(writeFile(plain, makeElf({ { ".text", "x" } })));
        AppImageUpdater noInfo(plain);
        QVERIFY(!noInfo.supported());
        qputenv("APPIMAGE", dir.filePath("gone.AppImage").toUtf8());
        QVERIFY(AppImageUpdater::runningAppImage().isEmpty());
        qputenv("APPIMAGE", plain.toUtf8());
        QCOMPARE(AppImageUpdater::runningAppImage(), plain);
        qunsetenv("APPIMAGE");
        QVERIFY(AppImageUpdater::runningAppImage().isEmpty());
    }

    void updateIsADifferentFile() {
        QVERIFY(AppImageUpdater::differs("aa", "bb"));
        QVERIFY(!AppImageUpdater::differs("AbC", "abc"));
        QVERIFY(!AppImageUpdater::differs("aa", ""));
    }

    void updaterChecksDownloadsAndSwaps() {
        QTemporaryDir dir;
        const QByteArray info = updInfo("gh-releases-zsync|o|r|latest|melo-*.AppImage.zsync");
        const QByteArray oldFile = makeElf({ { ".upd_info", info } }, makePair(2048).oldData);
        const QByteArray newFile = makeElf({ { ".upd_info", info } }, makePair(2048).newData);
        const QString app = dir.filePath("melo-x86_64.AppImage");
        QVERIFY(writeFile(app, oldFile));
        QFile::setPermissions(app, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);

        Server gh;
        gh.files["melo-x86_64.AppImage"] = newFile;
        gh.files["melo-x86_64.AppImage.zsync"] = makeZsync(newFile, 2048, 2, 2, 5, "melo-x86_64.AppImage", "melo-x86_64.AppImage");
        auto release = [&](const QByteArray& zsyncName) {
            return QJsonDocument(QJsonObject {
                { "tag_name", "alpha-5" }, { "name", "Alpha 5" },
                { "html_url", "https://example.org/releases/alpha-5" },
                { "assets", QJsonArray {
                    QJsonObject { { "name", "melo-x86_64.AppImage" }, { "browser_download_url", QString(gh.base() + "/melo-x86_64.AppImage") } },
                    QJsonObject { { "name", QString(zsyncName) }, { "browser_download_url", QString(gh.base() + "/melo-x86_64.AppImage.zsync") } } } } })
                .toJson();
        };
        gh.files["latest"] = release("melo-x86_64.AppImage.zsync");

        AppImageUpdater u(app);
        QVERIFY(u.supported());
        QVERIFY(u.canUpdate());
        u.setApiUrl(QUrl(gh.base() + "/latest"));
        u.setQuit([] {});
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        QCOMPARE(u.version(), QString("Alpha 5"));
        QCOMPARE(u.notesUrl(), QString("https://example.org/releases/alpha-5"));

        u.update();
        QCOMPARE(u.state(), QString("downloading"));
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        QVERIFY(u.fetched() > 0 && u.fetched() < newFile.size() / 4);
        QCOMPARE(readFile(u.stagedPath()), newFile);
        QCOMPARE(readFile(app), oldFile);
        QVERIFY(QFileInfo(u.stagedPath()).permissions() & QFileDevice::ExeOwner);

        u.restart();
        QVERIFY(u.relaunchPending());
        QCOMPARE(readFile(app), newFile);
        QVERIFY(!QFile::exists(u.stagedPath()));

        AppImageUpdater after(app);
        after.setApiUrl(QUrl(gh.base() + "/latest"));
        QSignalSpy again(&after, &AppImageUpdater::checkDone);
        after.check();
        QVERIFY(again.wait(10000));
        QCOMPARE(after.state(), QString());
    }

    void sameFileIsNoUpdate() {
        QTemporaryDir dir;
        const QByteArray file = makeElf({ { ".upd_info", updInfo("gh-releases-zsync|o|r|latest|m.zsync") } }, randomBytes(20000, 3));
        const QString app = dir.filePath("m.AppImage");
        QVERIFY(writeFile(app, file));
        Server gh;
        gh.files["m.zsync"] = makeZsync(file, 2048, 2, 2, 5, "m.AppImage", "m.AppImage");
        gh.files["latest"] = QJsonDocument(QJsonObject { { "tag_name", "alpha-4" }, { "assets", QJsonArray {
            QJsonObject { { "name", "m.zsync" }, { "browser_download_url", QString(gh.base() + "/m.zsync") } } } } }).toJson();
        AppImageUpdater u(app);
        u.setApiUrl(QUrl(gh.base() + "/latest"));
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString());
    }

    void updaterFailureKeepsTheAppImage() {
        QTemporaryDir dir;
        const QByteArray info = updInfo("gh-releases-zsync|o|r|latest|m.zsync");
        const QByteArray oldFile = makeElf({ { ".upd_info", info } }, makePair(2048).oldData);
        const QByteArray newFile = makeElf({ { ".upd_info", info } }, makePair(2048).newData);
        const QString app = dir.filePath("m.AppImage");
        QVERIFY(writeFile(app, oldFile));
        Server gh;
        gh.files["m.AppImage"] = newFile;
        QByteArray bad = newFile;
        for (int i = 0; i < 3000; ++i) bad[2048 * 205 + i] = char(~bad[2048 * 205 + i]);
        gh.corrupt["m.AppImage"] = bad;
        gh.files["m.zsync"] = makeZsync(newFile, 2048, 2, 2, 5, "m.AppImage", "m.AppImage");
        gh.files["latest"] = QJsonDocument(QJsonObject { { "tag_name", "alpha-5" }, { "assets", QJsonArray {
            QJsonObject { { "name", "m.zsync" }, { "browser_download_url", QString(gh.base() + "/m.zsync") } } } } }).toJson();
        AppImageUpdater u(app);
        u.setApiUrl(QUrl(gh.base() + "/latest"));
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("failed"), 30000);
        QCOMPARE(u.errorKind(), QString("damaged"));
        QVERIFY(!u.error().isEmpty());
        QVERIFY(!QFile::exists(u.stagedPath()));
        QCOMPARE(readFile(app), oldFile);
        gh.corrupt.clear();
        u.retry();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
    }

    void relaunchStartsTheNewFileClean() {
        QTemporaryDir dir;
        const QString app = dir.filePath("m.AppImage"), seen = dir.filePath("seen");
        QVERIFY(writeFile(app, "#!/bin/sh\n{ echo \"args:$*\"; env; } > '" + seen.toUtf8() + "'\n"));
        QFile::setPermissions(app, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);
        qputenv("APPDIR", "/tmp/.mount_old");
        qputenv("APPIMAGE", app.toUtf8());
        qputenv("GST_PLUGIN_PATH_1_0", "/tmp/.mount_old/usr/lib/gstreamer-1.0");
        const QByteArray path = qgetenv("PATH");
        qputenv("PATH", "/tmp/.mount_old/bin:/tmp/.mount_old/bin:" + path);
        qputenv("MELO_TEST_LIST", "/tmp/.mount_old/share:/tmp/.mount_old/lib");
        auto restore = qScopeGuard([path] {
            qunsetenv("APPDIR"); qunsetenv("APPIMAGE"); qunsetenv("GST_PLUGIN_PATH_1_0");
            qunsetenv("MELO_TEST_LIST"); qputenv("PATH", path);
        });
        AppImageUpdater u(app);
        QVERIFY(u.relaunch());
        QTRY_VERIFY(QFileInfo(seen).size() > 0);
        QTest::qWait(100);
        const QString out = QString::fromUtf8(readFile(seen));
        QVERIFY(out.contains("MELO_UPDATE_RELAUNCH=1"));
        QVERIFY(!out.contains("APPDIR="));
        QVERIFY(!out.contains("APPIMAGE="));
        QVERIFY(!out.contains(".mount_old"));
        QVERIFY(out.contains("\nPATH=" + QString::fromLocal8Bit(path) + "\n"));
        QVERIFY(!out.contains("MELO_TEST_LIST="));
        QVERIFY(out.startsWith("args:" + QCoreApplication::arguments().mid(1).join(' ')));
    }

    void twoMelosShareOneAppImage() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater a(rel.app);
        QCOMPARE(checkAndUpdate(a, rel.api()), QString("ready"));
        const QString aFile = a.stagedPath();
        {
            AppImageUpdater b(rel.app);
            QVERIFY(QFile::exists(aFile));
            QCOMPARE(checkAndUpdate(b, rel.api()), QString("ready"));
            QVERIFY(b.stagedPath() != aFile);
            QCOMPARE(readFile(aFile), rel.newFile);
            QCOMPARE(readFile(b.stagedPath()), rel.newFile);
        }
        QVERIFY(QFile::exists(aFile));
        QCOMPARE(updateFiles(dir.path()), QStringList { QFileInfo(aFile).fileName() });
        a.restart();
        QVERIFY(a.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.newFile);
        QVERIFY(updateFiles(dir.path()).isEmpty());
    }

    void anUnlockedUpdateFileIsKeptUntilOld() {
        QTemporaryDir dir;
        Release rel(dir.path());
        const QString fresh = dir.filePath(".m.AppImage.update-nolock-aaaaaa"),
                      old = dir.filePath(".m.AppImage.update-nolock-bbbbbb"),
                      stale = dir.filePath(".m.AppImage.update-cccccc");
        for (const QString& p : { fresh, old, stale }) QVERIFY(writeFile(p, "x"));
        QFile f(old);
        QVERIFY(f.open(QIODevice::ReadWrite));
        QVERIFY(f.setFileTime(QDateTime::currentDateTime().addDays(-8), QFileDevice::FileModificationTime));
        f.close();
        AppImageUpdater u(rel.app);
        QVERIFY(QFile::exists(fresh));
        QVERIFY(!QFile::exists(old));
        QVERIFY(!QFile::exists(stale));
    }

    void aSwappedUpdateFileIsRefused() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        QCOMPARE(checkAndUpdate(u, rel.api()), QString("ready"));
        QByteArray other = rel.newFile;
        other[100] = char(~other[100]);
        QVERIFY(writeFile(dir.filePath("other"), other));
        QVERIFY(::rename(QFile::encodeName(dir.filePath("other")).constData(),
                         QFile::encodeName(u.stagedPath()).constData()) == 0);
        u.restart();
        QVERIFY(!u.relaunchPending());
        QCOMPARE(u.state(), QString("failed"));
        QCOMPARE(u.errorKind(), QString("damaged"));
        QCOMPARE(readFile(rel.app), rel.oldFile);
        QCOMPARE(readFile(u.stagedPath()), other);
    }

    void anUpdateFileChangedInPlaceIsRefused() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        QCOMPARE(checkAndUpdate(u, rel.api()), QString("ready"));
        QFile f(u.stagedPath());
        QVERIFY(f.open(QIODevice::Append));
        f.write("x");
        f.close();
        u.restart();
        QCOMPARE(u.state(), QString("failed"));
        QCOMPARE(readFile(rel.app), rel.oldFile);
    }

    void quittingMidDownloadRemovesTheFile() {
        QTemporaryDir dir;
        Release rel(dir.path());
        rel.gh.stallAfter = 1000;
        auto u = std::make_unique<AppImageUpdater>(rel.app);
        u->setApiUrl(rel.api());
        QSignalSpy checked(u.get(), &AppImageUpdater::checkDone);
        u->check();
        QVERIFY(checked.wait(10000));
        u->update();
        QCOMPARE(u->state(), QString("downloading"));
        QTRY_VERIFY(u->fetched() > 0);
        QCOMPARE(updateFiles(dir.path()).size(), 1);
        u.reset();
        QVERIFY(updateFiles(dir.path()).isEmpty());
        QCOMPARE(readFile(rel.app), rel.oldFile);
    }

    void aStalledDownloadFailsAsNetwork() {
        QTemporaryDir dir;
        Release rel(dir.path());
        rel.gh.stallAfter = 1000;
        AppImageUpdater u(rel.app);
        u.setTransferTimeout(500);
        QCOMPARE(checkAndUpdate(u, rel.api()), QString("failed"));
        QCOMPARE(u.errorKind(), QString("download"));
        QVERIFY(updateFiles(dir.path()).isEmpty());
        QCOMPARE(readFile(rel.app), rel.oldFile);
    }

    void aStalledCheckOnlyLogs() {
        QTemporaryDir dir;
        Release rel(dir.path());
        QTcpServer silent;
        QVERIFY(silent.listen(QHostAddress::LocalHost));
        AppImageUpdater u(rel.app);
        u.setTransferTimeout(300);
        u.setApiUrl(QUrl("http://127.0.0.1:" + QString::number(silent.serverPort()) + "/latest"));
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(5000));
        QCOMPARE(u.state(), QString());
        u.setApiUrl(rel.api());
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
    }

    void anEmptyWholeAnswerFailsCleanly() {
        const Pair p = makePair(2048);
        Server s;
        s.emptyOk = true;
        s.files["new.bin"] = p.newData;
        QTemporaryDir dir;
        const QString oldPath = dir.filePath("old"), out = dir.filePath("out");
        QVERIFY(writeFile(oldPath, p.oldData));
        const auto c = zsync::parse(makeZsync(p.newData, 2048, 2, 2, 5, "new.bin", "new.bin"));
        const Run r = runJob(*c, QUrl(s.base() + "/new.bin.zsync"), oldPath, out);
        QVERIFY(!r.ok);
        QCOMPARE(r.why, ZsyncJob::Network);
        QVERIFY(!QFile::exists(out));
    }

    void aNewerPreviewIsOffered() {
        QTemporaryDir dir;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel), QString("available"));
        QVERIFY(!u.leavesPreview());
        QCOMPARE(u.version(), QString("melo 0.6.0-preview 2025-12-11"));
        QCOMPARE(rel.gh.asked.mid(0, 3), (QList<QByteArray> { "/latest", "/preview", "/commits/preview" }));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
    }
    void theSamePreviewIsCurrent() {
        QTemporaryDir dir;
        PreviewRelease rel(dir.path());
        rel.setPreview("0.6.0-preview", kBuilt);
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel), QString("current"));
        rel.setPreview("0.6.0-preview", kBuilt - 3600);
        AppImageUpdater v(rel.app);
        QCOMPARE(checkPreview(v, rel), QString("current"));
    }
    void aLaterLinesPreviewIsAManualDownload() {
        QTemporaryDir dir;
        PreviewRelease rel(dir.path());
        rel.setPreview("0.7.0-preview", kBuilt + 86400);
        rel.setStable("alpha-5.1");
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel), QString("current"));
    }
    void aStableReleaseMovesThePreviewToTheMainLine() {
        QTemporaryDir dir;
        PreviewRelease rel(dir.path());
        rel.setStable("alpha-6");
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel), QString("available"));
        QVERIFY(u.leavesPreview());
        QCOMPARE(u.offeredTag(), QString("alpha-6"));
        QCOMPARE(u.version(), QString("Alpha 6"));
        QVERIFY(!rel.gh.asked.contains("/preview"));
        QTRY_COMPARE(u.notes().size(), 1);
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        rel.setStable("alpha-6.1");
        AppImageUpdater v(rel.app);
        QCOMPARE(checkPreview(v, rel), QString("available"));
        QCOMPARE(v.offeredTag(), QString("alpha-6.1"));
    }
    void skippingAPreviewSkipsThatBuild() {
        QTemporaryDir dir;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        QSignalSpy remembered(&u, &AppImageUpdater::remember);
        QCOMPARE(checkPreview(u, rel), QString("available"));
        u.skip();
        const QString skipped = remembered.last().at(1).toString();
        QCOMPARE(skipped, QString("preview@%1").arg(kBuilt + 86400));
        AppImageUpdater v(rel.app);
        v.setSkipped(skipped);
        QCOMPARE(checkPreview(v, rel), QString("current"));
        rel.setPreview("0.6.0-preview", kBuilt + 2 * 86400);
        AppImageUpdater w(rel.app);
        w.setSkipped(skipped);
        QCOMPARE(checkPreview(w, rel), QString("available"));
    }
    void theRecordedPreviewIsCurrentForItsOwnBuild() {
        QTemporaryDir dir;
        RecordedPreview rel(dir.path());
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel, "0.6.0-preview", recordedPreviewEpoch()), QString("current"));
        QCOMPARE(rel.gh.asked.mid(0, 3), (QList<QByteArray> { "/latest", "/preview", "/commits/preview" }));
    }
    void aRefreshOfTheRecordedPreviewIsOfferedAndApplied_data() {
        QTest::addColumn<QString>("title");
        QTest::newRow("as published") << "Preview (melo 0.6.0-preview)";
        QTest::newRow("as the workflow names it") << "melo 0.6.0-preview";
    }
    void aRefreshOfTheRecordedPreviewIsOfferedAndApplied() {
        QFETCH(QString, title);
        QTemporaryDir dir;
        RecordedPreview rel(dir.path());
        rel.setTitle(title);
        const qint64 built = recordedPreviewEpoch(), refreshed = built + 26 * 3600;
        rel.setCommit(refreshed);
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel, "0.6.0-preview", built), QString("available"));
        QVERIFY(!u.leavesPreview());
        QCOMPARE(u.offeredTag(), QString("preview@%1").arg(refreshed));
        QCOMPARE(u.version(), title + " 2026-12-16");
        QCOMPARE(u.notesUrl(), QString("https://github.com/melo-foundation/melo/releases/tag/preview"));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        QVERIFY(rel.gh.asked.contains(QByteArray("/") + RecordedPreview::kZsync));
        u.restart();
        QVERIFY(u.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.newFile);
        AppImageUpdater after(rel.app);
        QCOMPARE(checkPreview(after, rel, "0.6.0-preview", refreshed), QString("current"));
    }
    void theRecordedPreviewLeavesForAlpha6() {
        QTemporaryDir dir;
        RecordedPreview rel(dir.path());
        rel.setCommit(recordedPreviewEpoch() + 86400);
        rel.setStable("alpha-6");
        AppImageUpdater u(rel.app);
        QCOMPARE(checkPreview(u, rel, "0.6.0-preview", recordedPreviewEpoch()), QString("available"));
        QVERIFY(u.leavesPreview());
        QCOMPARE(u.offeredTag(), QString("alpha-6"));
        QVERIFY(!rel.gh.asked.contains("/preview"));
    }

    void anUpdateKeepsThePreviousVersionForRollBack() {
        QTemporaryDir dir, state;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setStateDir(state.path());
        QCOMPARE(u.previousVersion(), QString());
        QCOMPARE(checkPreview(u, rel), QString("available"));
        const QString key = u.offeredTag();
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        u.restart();
        QVERIFY(u.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.newFile);
        QCOMPARE(readFile(rel.app + ".previous"), rel.oldFile);

        AppImageUpdater after(rel.app);
        after.setStateDir(state.path());
        after.setQuit([] {});
        QCOMPARE(after.previousVersion(), QString("melo 0.6.0-preview 2025-12-10"));
        after.rollBack();
        QVERIFY(after.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.oldFile);
        QVERIFY(!QFile::exists(rel.app + ".previous"));
        QCOMPARE(after.previousVersion(), QString());

        AppImageUpdater again(rel.app);
        again.setStateDir(state.path());
        QCOMPARE(checkPreview(again, rel), QString("current"));
        QSignalSpy checked(&again, &AppImageUpdater::checkDone);
        again.checkNow();
        QVERIFY(checked.wait(10000));
        QCOMPARE(again.state(), QString("available"));
        QCOMPARE(again.offeredTag(), key);
        rel.setPreview("0.6.0-preview", kBuilt + 2 * 86400);
        AppImageUpdater later(rel.app);
        later.setStateDir(state.path());
        QCOMPARE(checkPreview(later, rel), QString("available"));
    }
    void anUpdateThatKeepsFailingToStartIsRolledBack() {
        QTemporaryDir dir, state;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setStateDir(state.path());
        QCOMPARE(checkPreview(u, rel), QString("available"));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        u.restart();
        const QString file = state.filePath("update-rollback.json");
        for (int i = 0; i < UpdateRollback::kFailedStarts; ++i) {
            UpdateRollback start(file, rel.app);
            QVERIFY2(!start.startFailedTooOften(), qPrintable(QString::number(i)));
        }
        UpdateRollback launch(file, rel.app);
        QVERIFY(launch.startFailedTooOften());
        QVERIFY(launch.rollBack(nullptr));
        QCOMPARE(readFile(rel.app), rel.oldFile);
        QVERIFY(UpdateRollback(file, rel.app).rolledBack().contains(QString("preview@%1").arg(kBuilt + 86400)));
        for (int i = 0; i <= UpdateRollback::kFailedStarts; ++i) QVERIFY(!UpdateRollback(file, rel.app).startFailedTooOften());
    }
    void anUpdateThatStartedOnceIsKept() {
        QTemporaryDir dir, state;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setStateDir(state.path());
        QCOMPARE(checkPreview(u, rel), QString("available"));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        u.restart();
        const QString file = state.filePath("update-rollback.json");
        QVERIFY(!UpdateRollback(file, rel.app).startFailedTooOften());
        AppImageUpdater up(rel.app);
        up.setStateDir(state.path());
        up.markStarted();
        for (int i = 0; i <= UpdateRollback::kFailedStarts; ++i) QVERIFY(!UpdateRollback(file, rel.app).startFailedTooOften());
        QCOMPARE(readFile(rel.app), rel.newFile);
        QCOMPARE(up.previousVersion(), QString("melo 0.6.0-preview 2025-12-10"));
    }
    void aHandReplacedAppImageIsNotRolledBack() {
        QTemporaryDir dir, state;
        PreviewRelease rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setStateDir(state.path());
        QCOMPARE(checkPreview(u, rel), QString("available"));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("ready"), 30000);
        u.restart();
        QVERIFY(writeFile(rel.app + ".hand", "hand-made"));
        QFile::remove(rel.app);
        QVERIFY(QFile::rename(rel.app + ".hand", rel.app));
        const QString file = state.filePath("update-rollback.json");
        for (int i = 0; i <= UpdateRollback::kFailedStarts; ++i) QVERIFY(!UpdateRollback(file, rel.app).startFailedTooOften());
        QCOMPARE(readFile(rel.app), QByteArray("hand-made"));
    }
    void aFailedUpdateKeepsNoPreviousVersion() {
        QTemporaryDir dir, state;
        PreviewRelease rel(dir.path());
        QByteArray bad = rel.newFile;
        for (int i = 0; i < 3000; ++i) bad[2048 * 205 + i] = char(~bad[2048 * 205 + i]);
        rel.gh.corrupt["m.AppImage"] = bad;
        AppImageUpdater u(rel.app);
        u.setStateDir(state.path());
        QCOMPARE(checkPreview(u, rel), QString("available"));
        u.update();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("failed"), 30000);
        QCOMPARE(u.errorKind(), QString("damaged"));
        u.restart();
        QVERIFY(!u.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.oldFile);
        QVERIFY(!QFile::exists(rel.app + ".previous"));
        QVERIFY(updateFiles(dir.path()).isEmpty());
        QCOMPARE(u.previousVersion(), QString());
        rel.gh.corrupt.clear();
        rel.gh.stallAfter = 4096;
        u.setTransferTimeout(500);
        u.retry();
        QTRY_COMPARE_WITH_TIMEOUT(u.state(), QString("failed"), 30000);
        QCOMPARE(u.errorKind(), QString("download"));
        QCOMPARE(readFile(rel.app), rel.oldFile);
        QVERIFY(!QFile::exists(rel.app + ".previous"));
        QVERIFY(updateFiles(dir.path()).isEmpty());
        QVERIFY(!QFile::exists(state.filePath("update-rollback.json")));
    }
    void buildLabels() {
        QCOMPARE(UpdateRollback::buildLabel("0.6.0-preview", kBuilt), QString("melo 0.6.0-preview 2025-12-10"));
        QCOMPARE(UpdateRollback::buildLabel("0.5.2", kBuilt), QString("Alpha 5.2"));
        QCOMPARE(UpdateRollback::buildLabel("0.6.0", kBuilt), QString("Alpha 6"));
    }

    void aStableBuildNeverSeesThePreview() {
        QTemporaryDir dir;
        Release rel(dir.path(), "alpha-5");
        rel.gh.files["preview"] = rel.gh.files["latest"];
        AppImageUpdater u(rel.app);
        u.setCurrentVersion("0.5.0");
        u.setBuildEpoch(kBuilt);
        QCOMPARE(checkAndUpdate(u, rel.api()), QString());
        QCOMPARE(rel.gh.asked.first(), QByteArray("/latest"));
        QVERIFY(!rel.gh.asked.contains("/preview") && !rel.gh.asked.contains("/commits/preview"));
    }
    void previewVersionsCompareAsSemver() {
        QVERIFY(AppImageUpdater::offered("alpha-6", "0.6.0-preview", "aa", "bb"));
        QVERIFY(!AppImageUpdater::offered("alpha-5.1", "0.6.0-preview", "aa", "bb"));
    }

    void anOlderReleaseIsNotOffered() {
        QTemporaryDir dir;
        Release rel(dir.path(), "alpha-4");
        AppImageUpdater u(rel.app);
        u.setCurrentVersion("0.5.0");
        QCOMPARE(checkAndUpdate(u, rel.api()), QString());
        QVERIFY(!AppImageUpdater::offered("alpha-5", "0.5.0", "aa", "bb"));
        QVERIFY(AppImageUpdater::offered("alpha-5.1", "0.5.0", "aa", "bb"));
        QVERIFY(AppImageUpdater::offered("alpha-6", "0.5.3", "aa", "bb"));
        QVERIFY(!AppImageUpdater::offered("v0.4.9", "0.5.0", "aa", "bb"));
        QVERIFY(AppImageUpdater::offered("nightly", "0.5.0", "aa", "bb"));
        QVERIFY(!AppImageUpdater::offered("nightly", "0.5.0", "aa", "aa"));
        QVERIFY(!AppImageUpdater::offered("alpha-6", "0.5.0", "aa", "aa"));
    }

    void appDirFollowsSharun() {
        QTemporaryDir dir;
        auto restore = qScopeGuard([] { qunsetenv("SHARUN_DIR"); });
        QCOMPARE(meloAppDir(), QCoreApplication::applicationDirPath());
        qputenv("SHARUN_DIR", dir.path().toUtf8());
        QCOMPARE(meloAppDir(), QCoreApplication::applicationDirPath());
        QVERIFY(QDir(dir.path()).mkpath("bin"));
        QVERIFY(writeFile(dir.filePath("bin/melo"), "x"));
        QCOMPARE(meloAppDir(), dir.path() + "/bin");
    }

    void followsATracingParentOut() {
        QVERIFY(!followTracingParent());
        int p[2], go[2];
        QVERIFY(::pipe(p) == 0 && ::pipe(go) == 0);
        const pid_t tracer = ::fork();
        if (tracer == 0) {
            ::close(p[0]);
            const pid_t app = ::fork();
            if (app == 0) {
                ::close(go[0]);
                ::signal(SIGTERM, SIG_DFL);
                if (::ptrace(PTRACE_TRACEME, 0, nullptr, nullptr) != 0) { [[maybe_unused]] auto n = ::write(p[1], "s", 1); ::_exit(0); }
                ::raise(SIGSTOP);
                const char c = followTracingParent() ? '1' : '0';
                [[maybe_unused]] auto n = ::write(p[1], &c, 1);
                ::close(go[1]);
                for (;;) ::pause();
            }
            ::close(p[1]); ::close(go[1]);
            int st = 0;
            ::waitpid(app, &st, 0);
            ::ptrace(PTRACE_CONT, app, nullptr, nullptr);
            char c;
            [[maybe_unused]] auto n = ::read(go[0], &c, 1);
            ::_exit(0);
        }
        ::close(p[1]); ::close(go[0]); ::close(go[1]);
        char c = 0;
        QCOMPARE(::read(p[0], &c, 1), ssize_t(1));
        int st = 0;
        ::waitpid(tracer, &st, 0);
        if (c == 's') { ::close(p[0]); QSKIP("ptrace is not permitted here"); }
        QCOMPARE(c, '1');
        pollfd pf { p[0], POLLIN, 0 };
        QVERIFY(::poll(&pf, 1, 5000) == 1);
        QCOMPARE(::read(p[0], &c, 1), ssize_t(0));
        ::close(p[0]);
    }

    void relaunchKeepsOnlyFlags() {
        QCOMPARE(AppImageUpdater::relaunchArgs({ "--play-pause", "https://music.youtube.com/watch?v=x",
                                                 "/home/u/song.mp3", "-v", "song.ogg" }),
                 (QStringList { "--play-pause", "-v" }));
    }

    void aSymlinkedAppImageStaysALink() {
        QTemporaryDir dir;
        QDir().mkpath(dir.filePath("real"));
        Release rel(dir.filePath("real"));
        const QString link = dir.filePath("melo.AppImage");
        QVERIFY(QFile::link(rel.app, link));
        qputenv("APPIMAGE", link.toUtf8());
        auto restore = qScopeGuard([] { qunsetenv("APPIMAGE"); });
        const QString running = AppImageUpdater::runningAppImage();
        QCOMPARE(running, QFileInfo(rel.app).canonicalFilePath());
        AppImageUpdater u(running);
        QCOMPARE(checkAndUpdate(u, rel.api()), QString("ready"));
        u.restart();
        QVERIFY(u.relaunchPending());
        QVERIFY(QFileInfo(link).isSymLink());
        QCOMPARE(readFile(link), rel.newFile);
    }

    void oversizedControlFilesAreRefused() {
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 2097152\nLength: 4000\nHash-Lengths: 2,2,4\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\n"));
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 2048\nLength: 5000000000\nHash-Lengths: 2,2,4\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\n"));
        QVERIFY(!zsync::parse("zsync: 0.6.2\nBlocksize: 1\nLength: 100000000\nHash-Lengths: 2,2,4\nURL: x\nSHA-1: 0000000000000000000000000000000000000000\n\n"));
    }

    void skipIsRememberedAndCheckNowIgnoresIt() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy remembered(&u, &AppImageUpdater::remember);
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        u.skip();
        QCOMPARE(u.state(), QString());
        QCOMPARE(remembered.size(), 1);
        QCOMPARE(remembered.last().at(0).toString(), QString("updateSkipped"));
        QCOMPARE(remembered.last().at(1).toString(), QString("alpha-5"));

        AppImageUpdater v(rel.app);
        v.setApiUrl(rel.api());
        v.setSkipped("alpha-5");
        QSignalSpy vChecked(&v, &AppImageUpdater::checkDone);
        v.check();
        QVERIFY(vChecked.wait(10000));
        QCOMPARE(v.state(), QString());
        QCOMPARE(v.checkResult(), QString("current"));
        v.checkNow();
        QVERIFY(vChecked.wait(10000));
        QCOMPARE(v.state(), QString("available"));
        QCOMPARE(v.checkResult(), QString("available"));

        rel.setLatest("alpha-6");
        AppImageUpdater w(rel.app);
        w.setApiUrl(rel.api());
        w.setSkipped("alpha-5");
        QSignalSpy wChecked(&w, &AppImageUpdater::checkDone);
        w.check();
        QVERIFY(wChecked.wait(10000));
        QCOMPARE(w.state(), QString("available"));
        QCOMPARE(w.version(), QString("Alpha 6"));
    }

    void anOfferIsAnnouncedOnce() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy offered(&u, &AppImageUpdater::offerFound);
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(offered.size(), 1);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(offered.size(), 1);
        u.checkNow();
        QVERIFY(checked.wait(10000));
        QCOMPARE(offered.size(), 2);
        u.later();
        u.setLaterUntil(0);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(offered.size(), 3);
    }

    void laterHoldsUntilTheNextDailyCheck() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy remembered(&u, &AppImageUpdater::remember);
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        const qint64 before = QDateTime::currentMSecsSinceEpoch();
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        u.later();
        QCOMPARE(u.state(), QString());
        QCOMPARE(remembered.last().at(0).toString(), QString("updateLaterUntil"));
        const qint64 until = remembered.last().at(1).toLongLong();
        QVERIFY(until >= before + AppImageUpdater::kIntervalMs);
        QVERIFY(until <= QDateTime::currentMSecsSinceEpoch() + AppImageUpdater::kIntervalMs);

        AppImageUpdater v(rel.app);
        v.setApiUrl(rel.api());
        v.setLaterUntil(until);
        QSignalSpy vChecked(&v, &AppImageUpdater::checkDone);
        v.check();
        QVERIFY(vChecked.wait(10000));
        QCOMPARE(v.state(), QString());
        v.checkNow();
        QVERIFY(vChecked.wait(10000));
        QCOMPARE(v.state(), QString("available"));

        AppImageUpdater w(rel.app);
        w.setApiUrl(rel.api());
        w.setLaterUntil(QDateTime::currentMSecsSinceEpoch() - 1000);
        QSignalSpy wChecked(&w, &AppImageUpdater::checkDone);
        w.check();
        QVERIFY(wChecked.wait(10000));
        QCOMPARE(w.state(), QString("available"));
    }

    void quittingAppliesAVerifiedUpdate() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater a(rel.app);
        QVERIFY(!a.applyAtQuit());
        QCOMPARE(checkAndUpdate(a, rel.api()), QString("ready"));
        {
            AppImageUpdater b(rel.app);
            QVERIFY(QFile::exists(a.stagedPath()));
            QVERIFY(!b.applyAtQuit());
        }
        QVERIFY(QFile::exists(a.stagedPath()));
        QVERIFY(a.applyAtQuit());
        QVERIFY(!a.relaunchPending());
        QCOMPARE(readFile(rel.app), rel.newFile);
        QVERIFY(updateFiles(dir.path()).isEmpty());
        QVERIFY(!a.applyAtQuit());
    }

    void quittingNeverAppliesAFailedOrChangedUpdate() {
        {
            QTemporaryDir dir;
            Release rel(dir.path());
            QByteArray bad = rel.newFile;
            for (int i = 0; i < 3000; ++i) bad[2048 * 205 + i] = char(~bad[2048 * 205 + i]);
            rel.gh.corrupt["m.AppImage"] = bad;
            AppImageUpdater u(rel.app);
            QCOMPARE(checkAndUpdate(u, rel.api()), QString("failed"));
            QVERIFY(!u.applyAtQuit());
            QCOMPARE(readFile(rel.app), rel.oldFile);
        }
        {
            QTemporaryDir dir;
            Release rel(dir.path());
            AppImageUpdater u(rel.app);
            QCOMPARE(checkAndUpdate(u, rel.api()), QString("ready"));
            QByteArray other = rel.newFile;
            other[100] = char(~other[100]);
            QVERIFY(writeFile(dir.filePath("other"), other));
            QVERIFY(::rename(QFile::encodeName(dir.filePath("other")).constData(),
                             QFile::encodeName(u.stagedPath()).constData()) == 0);
            QVERIFY(!u.applyAtQuit());
            QCOMPARE(u.errorKind(), QString("damaged"));
            QCOMPARE(readFile(rel.app), rel.oldFile);
        }
    }

    void notesListEveryNewerRelease() {
        QTemporaryDir dir;
        Release rel(dir.path());
        rel.gh.files["releases"] = QJsonDocument(QJsonArray {
            Release::entry("alpha-4", "2026-10-20", "- four"),
            Release::entry("alpha-6", "2026-11-10", "- six", false, true),
            Release::entry("alpha-3.1", "2026-10-04", "- three one"),
            Release::entry("alpha-5", "2026-11-02", "## Five\n\n![shot](https://example.org/a.png) <b>x</b>"),
            Release::entry("nightly", "2026-11-11", "- nightly", false, true),
            Release::entry("alpha-4.2", "2026-10-30", "- draft", true),
            Release::entry("alpha-3", "2026-10-01", "- three"),
            Release::entry("alpha-4.1", "2026-10-25", "- four one"),
        }).toJson();
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        u.setCurrentVersion("0.3.1");
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        QCOMPARE(u.version(), QString("Alpha 5"));
        QTRY_COMPARE(u.notes().size(), 3);
        QStringList labels, dates;
        for (const QVariant& n : u.notes()) {
            labels << n.toMap().value("label").toString();
            dates << n.toMap().value("date").toString();
        }
        QCOMPARE(labels, (QStringList { "Alpha 5", "Alpha 4.1", "Alpha 4" }));
        QCOMPARE(dates, (QStringList { "2026-11-02", "2026-10-25", "2026-10-20" }));
        const QString five = u.notes().first().toMap().value("body").toString();
        QVERIFY(five.contains("## Five"));
        QVERIFY(!five.contains("example.org"));
        QVERIFY(!five.contains("<b>"));
    }

    void notesFallBackToTheOfferedRelease() {
        QTemporaryDir dir;
        Release rel(dir.path());
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.notes().size(), 1);
        QCOMPARE(u.notes().first().toMap().value("label").toString(), QString("Alpha 5"));
        QCOMPARE(u.notes().first().toMap().value("body").toString(), QString("- notes of alpha-5"));
    }

    void aNightlyHasNoNotes() {
        QTemporaryDir dir;
        Release rel(dir.path(), "nightly");
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        QVERIFY(u.notes().isEmpty());
    }

    void anOlderNightlyIsNotOffered() {
        QTemporaryDir dir;
        Release rel(dir.path(), "nightly");
        rel.setCommit("nightly", "2026-11-01T12:00:00Z");
        const qint64 built = QDateTime::fromString("2026-11-02T12:00:00Z", Qt::ISODate).toSecsSinceEpoch();
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        u.setBuildEpoch(built);
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QVERIFY(rel.gh.asked.contains("/commits/nightly"));
        QCOMPARE(u.checkResult(), QString("current"));
        QCOMPARE(u.state(), QString());
        QVERIFY(!rel.gh.asked.contains("/m.zsync"));
        rel.setCommit("nightly", "2026-11-02T12:00:00Z");
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.checkResult(), QString("current"));
        rel.setCommit("nightly", "2026-11-03T12:00:00Z");
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.state(), QString("available"));
        QVERIFY(u.version().endsWith("2026-11-03"));
        QCOMPARE(u.offeredTag(), QString("nightly@%1").arg(built + 86400));
    }

    void safeMarkdownLoadsNothing() {
        const QString md = appimage::safeMarkdown(
            "# Title\r\n\r\n![alt text](https://example.org/a.png) and ![ref][1]\n"
            "<img src=\"https://example.org/b.png\"> <script>alert(1)</script>\n"
            "<https://example.org/page> [a link](https://example.org/c)\n\n[1]: https://example.org/d.png");
        QVERIFY(!md.contains("!["));
        QVERIFY(!md.contains("<img"));
        QVERIFY(!md.contains("<script"));
        QVERIFY(!md.contains("\r"));
        QVERIFY(md.contains("alt text"));
        QVERIFY(md.contains("[https://example.org/page](https://example.org/page)"));
        QVERIFY(md.contains("[a link](https://example.org/c)"));
    }

    void securityLineIsNotShown() {
        QCOMPARE(appimage::withoutSecurityLine("**Security update.**\n\n- CVE-2026-1"), QString("\n- CVE-2026-1"));
        QCOMPARE(appimage::withoutSecurityLine("Hotfix.\r\n**Security update.**\r\n- a fix"), QString("Hotfix.\r\n- a fix"));
        QCOMPARE(appimage::withoutSecurityLine("This is not a security update."), QString("This is not a security update."));
    }
    void securityNotesFindTheLine() {
        QVERIFY(appimage::securityNotes("**Security update.**\n\n- CVE-2026-1: a crafted playlist runs no code"));
        QVERIFY(appimage::securityNotes("Hotfix for Alpha 4.\r\n\r\n**Security update.**\r\n\r\n- CVE-2026-1"));
        QVERIFY(appimage::securityNotes("## Fixes\n\nSecurity update\n"));
        QVERIFY(appimage::securityNotes("> _security update._"));
        QVERIFY(!appimage::securityNotes("- Fix the search filters"));
        QVERIFY(!appimage::securityNotes(""));
        QVERIFY(!appimage::securityNotes("- This is not a security update."));
        QVERIFY(!appimage::securityNotes("**Security update.** pending for Alpha 6"));
    }

    void notesMarkSecurityReleases() {
        QTemporaryDir dir;
        Release rel(dir.path());
        rel.gh.files["releases"] = QJsonDocument(QJsonArray {
            Release::entry("alpha-5", "2026-11-02", "- five"),
            Release::entry("alpha-4.1", "2026-10-25", "**Security update.**\n\n- CVE-2026-1"),
            Release::entry("alpha-4", "2026-10-20", "- four"),
        }).toJson();
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        u.setCurrentVersion("0.3.1");
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.notes().first().toMap().value("security").toBool(), false);
        QTRY_COMPARE(u.notes().size(), 3);
        QList<bool> marks;
        for (const QVariant& n : u.notes()) marks << n.toMap().value("security").toBool();
        QCOMPARE(marks, (QList<bool> { false, true, false }));
    }

    void theOfferedReleaseIsMarkedBeforeTheList() {
        QTemporaryDir dir;
        Release rel(dir.path());
        QJsonObject r = QJsonDocument::fromJson(rel.gh.files["latest"]).object();
        r["body"] = "**Security update.**\n\n- CVE-2026-2";
        rel.gh.files["latest"] = QJsonDocument(r).toJson();
        AppImageUpdater u(rel.app);
        u.setApiUrl(rel.api());
        QSignalSpy checked(&u, &AppImageUpdater::checkDone);
        u.check();
        QVERIFY(checked.wait(10000));
        QCOMPARE(u.notes().size(), 1);
        QVERIFY(u.notes().first().toMap().value("security").toBool());
    }

    void readOnlyFolderCannotUpdate() {
        QTemporaryDir dir;
        const QString sub = dir.filePath("ro");
        QDir().mkpath(sub);
        const QString app = sub + "/m.AppImage";
        QVERIFY(writeFile(app, makeElf({ { ".upd_info", updInfo("gh-releases-zsync|o|r|latest|m.zsync") } })));
        QFile::setPermissions(sub, QFileDevice::ReadOwner | QFileDevice::ExeOwner);
        auto restore = qScopeGuard([&] { QFile::setPermissions(sub, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner); });
        if (::access(QFile::encodeName(sub).constData(), W_OK) == 0) QSKIP("running as root");
        AppImageUpdater u(app);
        QVERIFY(u.supported());
        QVERIFY(!u.canUpdate());
    }
};

QTEST_GUILESS_MAIN(TstAppImageUpdate)
#include "tst_appimageupdate.moc"
