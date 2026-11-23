#include <QtTest>
#include <QBuffer>
#include <QCryptographicHash>
#include <QDir>
#include <QDirIterator>
#include <QElapsedTimer>
#include <QFile>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QRegularExpression>
#include <QTemporaryDir>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"
#include "ZipWriter.h"

// Theme import off the GUI thread: the event loop keeps turning, the result is the
// synchronous one, and a failure, a cancel or a quit leaves nothing behind. Wearing
// a theme waits for its pictures to decode off the GUI thread, then switches at once.
class TestThemeImport : public QObject {
    Q_OBJECT

    QTemporaryDir dir_, src_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;
    static constexpr int kBig = 7;   // pictures in the big fixture

    QString themes() const { return dir_.path() + "/themes"; }
    QString staging() const { return themes() + "/.importing"; }
    static void put(const QString& path, const QByteArray& data) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(data);
    }
    static QByteArray png(int w, int h) {
        QImage im(w, h, QImage::Format_ARGB32);
        for (int y = 0; y < h; ++y) {
            auto* line = reinterpret_cast<QRgb*>(im.scanLine(y));
            for (int x = 0; x < w; ++x) line[x] = qRgba((x * 7 + y * 13) & 0xff, (x ^ y) & 0xff, y & 0xff, 255);
        }
        QByteArray out;
        QBuffer b(&out);
        b.open(QIODevice::WriteOnly);
        im.save(&b, "PNG");
        return out;
    }
    static QByteArray jpeg() {
        QImage im(8, 8, QImage::Format_RGB32);
        im.fill(Qt::red);
        QByteArray out;
        QBuffer b(&out);
        b.open(QIODevice::WriteOnly);
        im.save(&b, "JPG");
        return out;
    }
    static QJsonObject layer(const QString& src) {
        return QJsonObject{{"source", "image"}, {"params", QJsonObject{{"src", src}, {"fit", 5}, {"speed", 0}, {"scale", 1}, {"angle", 0}}}};
    }
    // n pictures on the button, the first also on a bar it brings
    static QJsonObject theme(const QString& name, int n, const QString& colour = "#101010") {
        QJsonArray layers{"#00000000"};
        for (int i = 0; i < n; ++i) layers.append(layer(QString("pictures/p%1.png").arg(i)));
        const QJsonObject panel{{"type", "panel"}, {"look", QJsonObject{{"layers", QJsonArray{layer("pictures/p0.png")}}}},
                                {"rows", QJsonArray{QJsonObject{{"height", 20}, {"cells", QJsonArray{QJsonObject{{"type", "spacer"}, {"w", 20}}}}}}}};
        const QJsonObject bar{{"height", 40}, {"rows", QJsonArray{QJsonObject{{"height", 40}, {"cells", QJsonArray{panel}}}}}};
        return QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"name", name},
                           {"palette", QJsonObject{{"window", colour}, {"button", QJsonObject{{"layers", layers}}}}},
                           {"settings", QJsonObject{{"barMain", "deck"}}},
                           {"bars", QJsonObject{{"deck", QJsonObject{{"name", "Deck"}, {"doc", bar}}}}}};
    }
    QString archive(const QString& file, const QJsonObject& t, const QMap<QString, QByteArray>& files) {
        ZipWriter z;
        z.add("theme.json", QJsonDocument(t).toJson());
        for (auto it = files.constBegin(); it != files.constEnd(); ++it) z.add(it.key(), it.value());
        const QString p = src_.path() + "/" + file;
        put(p, z.finish());
        return p;
    }
    QString big_, small_;

    // what an import left: the theme file with its ids taken out, its pictures, its bar
    QString result(const QString& id) const {
        QFile f(themes() + "/" + id + ".json");
        if (!f.open(QIODevice::ReadOnly)) return {};
        const QJsonObject t = QJsonDocument::fromJson(f.readAll()).object();
        const QString bar = t["settings"].toObject()["barMain"].toString();
        QString out = QString::fromUtf8(QJsonDocument(t).toJson(QJsonDocument::Compact));
        out.replace(id, "ID");
        if (!bar.isEmpty()) {
            out.replace(bar, "BAR");
            out += "\nbar " + QString::fromUtf8(QJsonDocument(QJsonObject::fromVariantMap(store_->layoutDoc(bar))).toJson(QJsonDocument::Compact))
                                  .replace(bar, "BAR");
        }
        QStringList files;
        QDirIterator it(themes() + "/" + id, QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QString p = it.next();
            QFile pf(p);
            pf.open(QIODevice::ReadOnly);
            files << p.mid(themes().size() + id.size() + 2) + " "
                         + QCryptographicHash::hash(pf.readAll(), QCryptographicHash::Sha1).toHex();
        }
        files.sort();
        return out + "\n" + files.join("\n");
    }
    bool stagingEmpty() const { return QDir(staging()).isEmpty() || !QDir(staging()).exists(); }

    struct Run { QString id, error; qint64 maxGapMs = 0, ms = 0; QList<QPair<int, int>> progress; };
    // one async import, the event loop timed while it runs
    Run runAsync(const QString& path) {
        Run r;
        QSignalSpy done(store_, &ThemeStore::importFinished), failed(store_, &ThemeStore::importFailed);
        QElapsedTimer clock, gap;
        QTimer tick;
        tick.setInterval(2);
        connect(&tick, &QTimer::timeout, this, [&] { r.maxGapMs = std::max(r.maxGapMs, gap.restart()); });
        auto c = connect(store_, &ThemeStore::importProgressChanged, this, [&] {
            if (store_->importTicket()) r.progress.append({store_->importDone(), store_->importTotal()});
        });
        clock.start();
        gap.start();
        tick.start();
        const int ticket = store_->startImport(path);
        r.maxGapMs = std::max(r.maxGapMs, gap.restart());
        while (done.isEmpty() && failed.isEmpty() && clock.elapsed() < 60000) QTest::qWait(1);
        r.maxGapMs = std::max(r.maxGapMs, gap.elapsed());
        r.ms = clock.elapsed();
        disconnect(c);
        if (!done.isEmpty() && done[0][0].toInt() == ticket) r.id = done[0][1].toString();
        if (!failed.isEmpty() && failed[0][0].toInt() == ticket) r.error = failed[0][1].toString();
        return r;
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid() && src_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        const QByteArray pic = png(4000, 4000);
        QMap<QString, QByteArray> files;
        for (int i = 0; i < kBig; ++i) files[QString("pictures/p%1.png").arg(i)] = pic;
        files["preview/ink.png"] = png(32, 32);
        big_ = archive("big.melotheme", theme("Big", kBig), files);
        small_ = archive("small.melotheme", theme("Small", 1), {{"pictures/p0.png", png(64, 64)}});
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
    }

    void aBigImportLeavesTheEventLoopTurning() {
        QElapsedTimer t;
        t.start();
        const QString syncId = store_->importTheme(big_);
        const qint64 syncMs = t.elapsed();
        QVERIFY2(!syncId.isEmpty(), qPrintable(store_->lastError()));
        const Run r = runAsync(big_);
        QVERIFY2(!r.id.isEmpty(), qPrintable(r.error));
        qInfo("sync import blocks %lld ms; async: %lld ms in all, longest event-loop stall %lld ms",
              syncMs, r.ms, r.maxGapMs);
        QVERIFY2(syncMs > 4 * r.maxGapMs, "the fixture is too small to show a stall");
        QVERIFY(r.maxGapMs < 100);
        // the same theme as the synchronous path
        QCOMPARE(result(r.id), result(syncId));
        QVERIFY(QFile::exists(themes() + "/" + r.id + "/pictures/p6.png"));
        // progress counts the files checked, up to all of them
        QVERIFY(!r.progress.isEmpty());
        QCOMPARE(r.progress.last(), (QPair<int, int>{kBig + 1, kBig + 1}));
        QCOMPARE(store_->importTicket(), 0);
        QVERIFY(stagingEmpty());
        store_->deleteTheme(syncId);
        store_->deleteTheme(r.id);
    }

    void failuresGiveTheSynchronousError() {
        const QString wrong = archive("wrong.melotheme", theme("Wrong", 1),
                                      {{"pictures/p0.png", jpeg()}});
        const QString badColour = archive("colour.melotheme", theme("Colour", 1, "nope"), {{"pictures/p0.png", png(8, 8)}});
        const int before = store_->themes().size();
        for (const QString& p : {wrong, badColour, src_.path() + "/missing.melotheme"}) {
            QVERIFY(store_->importTheme(p).isEmpty());
            const QString syncError = store_->lastError();
            QVERIFY(!syncError.isEmpty());
            const Run r = runAsync(p);
            QVERIFY(r.id.isEmpty());
            QCOMPARE(r.error, syncError);
            QCOMPARE(store_->lastError(), syncError);
            QVERIFY(stagingEmpty());
        }
        QCOMPARE(store_->themes().size(), before);
    }

    void aCancelledImportLeavesNothing() {
        QSignalSpy done(store_, &ThemeStore::importFinished), failed(store_, &ThemeStore::importFailed);
        const int before = store_->themes().size();
        const int ticket = store_->startImport(big_);
        QTRY_VERIFY(store_->importDone() > 0);
        store_->cancelImport(ticket);
        QCOMPARE(store_->importTicket(), 0);
        // the next one waits for the cancelled read to stop, then runs
        const Run r = runAsync(small_);
        QVERIFY2(!r.id.isEmpty(), qPrintable(r.error));
        QCOMPARE(done.size(), 1);
        QCOMPARE(failed.size(), 0);
        QCOMPARE(store_->themes().size(), before + 1);
        QVERIFY(stagingEmpty());
        store_->deleteTheme(r.id);
        // and one cancelled while queued never starts
        const int a = store_->startImport(small_), b = store_->startImport(small_);
        store_->cancelImport(b);
        QTRY_COMPARE(done.size(), 2);
        QCOMPARE(done[1][0].toInt(), a);
        QTest::qWait(50);
        QCOMPARE(done.size(), 2);
        store_->deleteTheme(done[1][1].toString());
    }

    void twoImportsRunOneAfterTheOther() {
        QSignalSpy done(store_, &ThemeStore::importFinished);
        QList<int> seen;
        auto c = connect(store_, &ThemeStore::importProgressChanged, this, [&] {
            if (store_->importTicket() && (seen.isEmpty() || seen.last() != store_->importTicket())) seen << store_->importTicket();
        });
        const int a = store_->startImport(big_), b = store_->startImport(small_);
        QTRY_COMPARE_WITH_TIMEOUT(done.size(), 2, 60000);
        disconnect(c);
        QCOMPARE(done[0][0].toInt(), a);
        QCOMPARE(done[1][0].toInt(), b);
        QCOMPARE(seen, (QList<int>{a, b}));
        QVERIFY(done[0][1].toString() != done[1][1].toString());
        QCOMPARE(result(done[1][1].toString()).isEmpty(), false);
        for (const auto& d : done) store_->deleteTheme(d[1].toString());
    }

    void quittingMidImportWaitsAndCleansUp() {
        const QStringList before = QDir(themes()).entryList({"*.json"}, QDir::Files);
        auto* other = new ThemeStore(settings_);
        QSignalSpy done(other, &ThemeStore::importFinished);
        other->startImport(big_);
        other->startImport(small_);
        QTRY_VERIFY(other->importDone() > 0);
        QElapsedTimer t;
        t.start();
        delete other;
        qInfo("quit mid-import took %lld ms", t.elapsed());
        QVERIFY(t.elapsed() < 5000);
        QCOMPARE(done.size(), 0);
        QVERIFY(stagingEmpty());
        QCOMPARE(QDir(themes()).entryList({"*.json"}, QDir::Files), before);
    }

    void wearPicturesListsWhatTheThemeDraws() {
        const QString id = store_->importTheme(big_);
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        const QVariantList pics = store_->wearPictures(id);
        // the button's seven at their own pixels (fit 5), and the bar's copy of the first
        QVERIFY2(pics.size() == kBig + 1, qPrintable(QJsonDocument::fromVariant(pics).toJson(QJsonDocument::Compact)));
        int own = 0;
        for (const QVariant& v : pics) {
            QCOMPARE(v.toMap()["size"].toString(), QString("native"));
            // fromLocalFile: "file://" + "D:/..." would make the drive letter the host
            own += v.toMap()["src"].toString().startsWith(QUrl::fromLocalFile(themes() + "/" + id + "/pictures/p").toString());
        }
        QCOMPARE(own, kBig);
        QVERIFY(store_->wearPictures("modern").isEmpty() || store_->wearPictures("modern").size() < kBig);
        store_->deleteTheme(id);
    }

    void wearingWaitsForThePicturesThenSwitches() {
        const QString id = store_->importTheme(big_);
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        store_->setActive("modern");
        QQmlEngine engine;
        engine.rootContext()->setContextProperty("ThemeBackend", store_);
        engine.rootContext()->setContextProperty("Settings", settings_);
        QQmlComponent c(&engine);
        c.setData(("import QtQuick\nimport \"" + QUrl::fromLocalFile(MELO_SOURCE_DIR "/src/qml").toString() + "\"\nQtObject {\n"
                  "property int worn: 0\n"
                  "function wear(id) { AppearanceDraft.wear(id, () => worn++) }\n"
                  "function draft() { return AppearanceDraft }\n"
                  "function first() { return ThemeBackend.wearPictures(ThemeBackend.activeId)[0].url }\n"
                  "}").toUtf8(), QUrl());
        std::unique_ptr<QObject> o(c.create());
        QVERIFY2(o, qPrintable(c.errorString()));
        QObject* draft = nullptr;
        {
            QVariant r;
            QMetaObject::invokeMethod(o.get(), "draft", Q_RETURN_ARG(QVariant, r));
            draft = r.value<QObject*>();
        }
        QVERIFY(draft);
        // a newer wear drops the older: only the last one switches
        QMetaObject::invokeMethod(o.get(), "wear", Q_ARG(QVariant, id));
        QCOMPARE(store_->activeId(), QString("modern"));
        QCOMPARE(draft->property("readying").toString(), id);
        QCOMPARE(draft->property("readyTotal").toInt(), kBig + 1);
        QElapsedTimer clock, gap;
        qint64 maxGap = 0;
        QTimer tick;
        tick.setInterval(2);
        connect(&tick, &QTimer::timeout, this, [&] { maxGap = std::max(maxGap, gap.restart()); });
        clock.start();
        gap.start();
        tick.start();
        QMetaObject::invokeMethod(o.get(), "wear", Q_ARG(QVariant, id));
        while (store_->activeId() != id && clock.elapsed() < 60000) QTest::qWait(1);
        maxGap = std::max(maxGap, gap.elapsed());
        QCOMPARE(store_->activeId(), id);
        QCOMPARE(o->property("worn").toInt(), 1);
        QCOMPARE(draft->property("readying").toString(), QString());
        qInfo("wear readied in %lld ms, longest event-loop stall %lld ms", clock.elapsed(), maxGap);
        QVERIFY(maxGap < 100);
        // what StyledFill then loads in step is already decoded
        QVariant url;
        QMetaObject::invokeMethod(o.get(), "first", Q_RETURN_ARG(QVariant, url));
        QQmlComponent img(&engine);
        img.setData("import QtQuick\nImage { asynchronous: false; sourceSize: Qt.size(0, 0) }", QUrl());
        QElapsedTimer t;
        t.start();
        std::unique_ptr<QObject> im(img.createWithInitialProperties({{"source", url}}));
        const qint64 hit = t.elapsed();
        QVERIFY2(im, qPrintable(img.errorString()));
        QCOMPARE(im->property("status").toInt(), 1);   // Ready
        qInfo("a synchronous load after the wear took %lld ms", hit);
        QVERIFY(hit < 50);
        // a theme without pictures is worn in the call
        const QString plainFile = src_.path() + "/plain.json";
        put(plainFile, QJsonDocument(QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"name", "Plain"},
                                                 {"palette", QJsonObject{{"window", "#202020"}}}}).toJson());
        const QString plain = store_->importTheme(plainFile);
        QVERIFY2(!plain.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(store_->wearPictures(plain).isEmpty());
        QMetaObject::invokeMethod(o.get(), "wear", Q_ARG(QVariant, plain));
        QCOMPARE(store_->activeId(), plain);
        QCOMPARE(o->property("worn").toInt(), 2);
        store_->deleteTheme(plain);
        store_->deleteTheme(id);
    }

    void cleanupTestCase() {
        delete store_;
        store_ = nullptr;
    }
};

QTEST_MAIN(TestThemeImport)
#include "tst_themeimport.moc"
