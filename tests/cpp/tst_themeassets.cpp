#include <QtTest>
#include <QBuffer>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QImageReader>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QUrl>
#include <filesystem>
#include <zlib.h>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeAssets.h"
#include "PictureBake.h"
#include "SafeStart.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"
#include "ZipReader.h"
#include "ZipWriter.h"

// A theme's pictures: named relative to it, carried by one archive, copied
// into melo's own storage on import, and every archive treated as untrusted.
class TestThemeAssets : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QTemporaryDir src_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    QString themes() const { return dir_.path() + "/themes"; }
    static QByteArray png(int w = 8, int h = 8, QColor c = Qt::red) {
        QImage im(w, h, QImage::Format_ARGB32);
        im.fill(c);
        QByteArray out;
        QBuffer b(&out);
        b.open(QIODevice::WriteOnly);
        im.save(&b, "PNG");
        return out;
    }
    static QByteArray encoded(const char* format) {
        // Qt writes no GIF: a 1x1 one by hand
        if (QByteArray(format) == "GIF")
            return QByteArray("GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\x00\x00\x00\x00\x00"
                              ",\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02\x44\x01\x00;", 35);
        QImage im(8, 8, QImage::Format_ARGB32);
        im.fill(Qt::red);
        QByteArray out;
        QBuffer b(&out);
        b.open(QIODevice::WriteOnly);
        im.save(&b, format);
        return out;
    }
    static void put(const QString& path, const QByteArray& data) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(data);
    }
    static QJsonObject read(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    static QJsonObject image(const QString& src) {
        return QJsonObject{{"colour", "#202020"}, {"source", "image"},
                           {"params", QJsonObject{{"src", src}, {"fit", 5}, {"speed", 0}, {"scale", 1}, {"angle", 0}}}};
    }
    static QJsonObject theme(const QString& id, const QString& button, const QString& glyph = {}) {
        QJsonObject s;
        if (!glyph.isEmpty()) s["glyphs"] = QJsonObject{{"play", QJsonObject{{"image", glyph}, {"tint", true}}}};
        return QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                           {"palette", QJsonObject{{"window", "#101010"}, {"button", image(button)}}},
                           {"settings", s}};
    }
    static QString buttonSrc(const QVariantMap& palette) {
        return palette.value("button").toMap().value("params").toMap().value("src").toString();
    }
    QString paletteSrc(const QString& id) const {
        return buttonSrc(store_->themeSaved(id).value("palette").toMap());
    }
    static QByteArray archive(const QJsonObject& t, const QMap<QString, QByteArray>& files) {
        ZipWriter z;
        z.add("theme.json", QJsonDocument(t).toJson());
        for (auto it = files.constBegin(); it != files.constEnd(); ++it) z.add(it.key(), it.value());
        return z.finish();
    }
    QString importBytes(const QString& name, const QByteArray& bytes) {
        const QString p = src_.path() + "/" + name;
        put(p, bytes);
        return store_->importTheme(p);
    }

    // near, part-way, far from the LED's amber; the @2x twice the size
    static QByteArray strip(int k) {
        QImage im(3 * k, k, QImage::Format_ARGB32);
        for (int x = 0; x < 3 * k; ++x)
            for (int y = 0; y < k; ++y) im.setPixel(x, y, QColor(QStringList{"#ff9a30", "#3a2008", "#2050ff"}[x / k]).rgba());
        QByteArray out;
        QBuffer b(&out);
        b.open(QIODevice::WriteOnly);
        im.save(&b, "PNG");
        return out;
    }
    // an image layer following tint t1 from its amber
    static QJsonObject tintedTheme() {
        const QJsonObject led{{"colour", "#ff9a30"}, {"tint", QJsonObject{{"id", "t1"}, {"l", 0}, {"c", 1}, {"h", 0}}},
                              {"source", "image"}, {"space", "item"},
                              {"params", QJsonObject{{"src", "led.png"}, {"fit", 4}, {"speed", 0}, {"scale", 1}, {"angle", 0},
                                                     {"from", "#ff9a30"}, {"range", 0.35}}}};
        return QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", "tinted-pic"}, {"name", "tinted-pic"},
                           {"tints", QJsonArray{QJsonObject{{"id", "t1"}, {"name", "Amber"}, {"colour", "#ff9a30"}}}},
                           {"palette", QJsonObject{{"window", "#101010"}, {"button", QJsonObject{{"layers", QJsonArray{"#00000000", led}}}}}}};
    }
    static QVariantMap ledLayer(const QVariantMap& palette) {
        return palette.value("button").toMap().value("layers").toList().value(1).toMap();
    }
    static QImage pictureOf(const QString& url) { return QImage(QUrl(url).toLocalFile()).convertToFormat(QImage::Format_ARGB32); }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid() && src_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QJsonObject t = theme("custom-rel", "./keys/rest.png");
        put(themes() + "/custom-rel.json", QJsonDocument(t).toJson());
        put(themes() + "/custom-rel/keys/rest.png", png());
        put(themes() + "/custom-rel/keys/rest@2x.png", png(16, 16));
        put(themes() + "/tinted-pic.json", QJsonDocument(tintedTheme()).toJson());
        put(themes() + "/tinted-pic/led.png", strip(1));
        put(themes() + "/tinted-pic/led@2x.png", strip(2));
        // a theme of your own naming a picture elsewhere on this machine
        put(src_.path() + "/elsewhere/face.png", png());
        put(themes() + "/abs-own.json",
            QJsonDocument(theme("abs-own", QUrl::fromLocalFile(src_.path() + "/elsewhere/face.png").toString())).toJson());
        // and a sound elsewhere
        put(src_.path() + "/elsewhere/chime.ogg", ogg());
        QJsonObject withSound = startupTheme("", QUrl::fromLocalFile(src_.path() + "/elsewhere/chime.ogg").toString());
        withSound["id"] = "abs-sound";
        put(themes() + "/abs-sound.json", QJsonDocument(withSound).toJson());
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
    }

    void namesAreCheckedAsPaths() {
        QCOMPARE(ThemeAssets::cleanName("./a/b.png"), QString("a/b.png"));
        for (const char* bad : {"../a.png", "a/../b.png", "/etc/a.png", "a\\b.png", "C:/a.png", "a//b.png",
                                "file:///a.png", "a/./b.png", ""})
            QVERIFY2(ThemeAssets::cleanName(bad).isEmpty(), bad);
        QVERIFY(ThemeAssets::isRelative("rest.png"));
        QVERIFY(!ThemeAssets::isRelative("data:image/png;base64,AA"));
        QVERIFY(!ThemeAssets::isRelative("file:///x.png"));
        QCOMPARE(ThemeAssets::variant2x("keys/rest.png"), QString("keys/rest@2x.png"));
        QVERIFY(ThemeAssets::assetDir(themes(), "../x").isEmpty());
        QVERIFY(ThemeAssets::assetDir(themes(), ".x").isEmpty());
    }

    void relativePicturesLoadFromTheThemesFolder() {
        const QString src = paletteSrc("custom-rel");
        QCOMPARE(src, QUrl::fromLocalFile(themes() + "/custom-rel/keys/rest.png").toString());
        // the file on disk keeps the relative name after a rewrite
        store_->renameTheme("custom-rel", "Renamed");
        const QJsonObject f = read(themes() + "/custom-rel.json");
        QCOMPARE(buttonSrc(f["palette"].toObject().toVariantMap()), QString("keys/rest.png"));
    }

    void exportWritesOneArchiveWithThePictures() {
        const QString out = src_.path() + "/out.json";
        QVERIFY(store_->exportTheme("custom-rel", out));
        QVERIFY(!QFile::exists(out));
        QFile f(src_.path() + "/out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.isValid());
        const QStringList names = z.entryNames();
        QCOMPARE(QSet<QString>(names.begin(), names.end()),
                 (QSet<QString>{"theme.json", "keys/rest.png", "keys/rest@2x.png"}));
        const QJsonObject t = QJsonDocument::fromJson(z.read("theme.json")).object();
        QCOMPARE(buttonSrc(t["palette"].toObject().toVariantMap()), QString("keys/rest.png"));
    }

    void aThemeWithoutPicturesExportsAsAnArchive() {
        QJsonObject t = theme("x", "#ffffff");
        t["palette"] = QJsonObject{{"window", "#101010"}};
        const QString id = importBytes("plain.json", QJsonDocument(t).toJson());
        QVERIFY(!id.isEmpty());
        for (const QString& asked : {QStringLiteral("/plain-out"), QStringLiteral("/plain-out.json")}) {
            QVERIFY(store_->exportTheme(id, src_.path() + asked));
            QVERIFY(!QFile::exists(src_.path() + "/plain-out.json"));
        }
        const QString out = src_.path() + "/plain-out.melotheme";
        QFile f(out);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.isValid());
        QCOMPARE(z.entryNames(), QStringList{"theme.json"});
        // and it imports as the same theme
        const QString back = store_->importTheme(out);
        QVERIFY2(!back.isEmpty(), qPrintable(store_->lastError()));
        QCOMPARE(read(themes() + "/" + back + ".json")["palette"], read(themes() + "/" + id + ".json")["palette"]);
        store_->deleteTheme(back);
    }

    void anArchiveImportsIntoTheThemesOwnFolder() {
        const QString id = store_->importTheme(src_.path() + "/out.melotheme");
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        const QString own = themes() + "/" + id;
        QVERIFY(QFile::exists(own + "/keys/rest.png"));
        QVERIFY(QFile::exists(own + "/keys/rest@2x.png"));
        QCOMPARE(paletteSrc(id), QUrl::fromLocalFile(own + "/keys/rest.png").toString());
        QCOMPARE(buttonSrc(read(themes() + "/" + id + ".json")["palette"].toObject().toVariantMap()),
                 QString("keys/rest.png"));
        // the source going away leaves it whole
        QFile::remove(src_.path() + "/out.melotheme");
        QVERIFY(QFile::exists(own + "/keys/rest.png"));
        store_->deleteTheme(id);
        QVERIFY(!QDir(own).exists());
    }

    void aLooseFileBringsThePicturesBesideIt() {
        put(src_.path() + "/loose/rest.png", png());
        put(src_.path() + "/loose/play@2x.png", png(16, 16));
        put(src_.path() + "/loose/theme.json",
            QJsonDocument(theme("x", "rest.png", "play.png")).toJson());
        const QString id = store_->importTheme(src_.path() + "/loose/theme.json");
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(QFile::exists(themes() + "/" + id + "/rest.png"));
        QVERIFY(QFile::exists(themes() + "/" + id + "/play@2x.png"));
        QVERIFY(!QFile::exists(themes() + "/" + id + "/play.png"));
    }

    // an imported theme names no picture outside itself; your own goes out with it
    void anAbsolutePictureIsRefusedAndExportCopiesItIn() {
        const QString url = QUrl::fromLocalFile(src_.path() + "/elsewhere/face.png").toString();
        QVERIFY(importBytes("abs.json", QJsonDocument(theme("x", url)).toJson()).isEmpty());
        QCOMPARE(store_->lastError(), QString("Unsafe picture path %1. Put it beside the theme file.").arg(url));
        QCOMPARE(paletteSrc("abs-own"), url);
        QVERIFY(store_->exportTheme("abs-own", src_.path() + "/abs-out.melotheme"));
        QFile f(src_.path() + "/abs-out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.entryNames().contains("pictures/face.png"));
        const QJsonObject t = QJsonDocument::fromJson(z.read("theme.json")).object();
        QCOMPARE(buttonSrc(t["palette"].toObject().toVariantMap()), QString("pictures/face.png"));
    }

    // a plain absolute path is a file on every platform: "C:/..." on Windows
    void aPlainAbsolutePathIsLocal() {
        const QString path = src_.path() + "/elsewhere/face.png";
        QCOMPARE(ThemeAssets::localPath(path), path);
        QCOMPARE(ThemeAssets::localPath(QUrl::fromLocalFile(path).toString()), path);
#ifdef Q_OS_WIN
        QCOMPARE(ThemeAssets::localPath(QStringLiteral("C:/x/face.png")), QStringLiteral("C:/x/face.png"));
#endif
        QVERIFY(ThemeAssets::localPath(QStringLiteral("pictures/face.png")).isEmpty());
        QVERIFY(ThemeAssets::localPath(QStringLiteral(":/melo/face.png")).isEmpty());
        QVERIFY(ThemeAssets::localPath(QStringLiteral("https://example.com/face.png")).isEmpty());
    }

    void untrustedArchivesAreRefused_data() {
        QTest::addColumn<QByteArray>("bytes");
        QTest::addColumn<QString>("error");
        const QJsonObject t = theme("x", "rest.png");
        const QByteArray ok = png();
        QTest::newRow("traversal") << archive(t, {{"../rest.png", ok}, {"rest.png", ok}}) << "Unsafe path";
        QTest::newRow("absolute") << archive(t, {{"/rest.png", ok}, {"rest.png", ok}}) << "Unsafe path";
        QTest::newRow("backslash") << archive(t, {{"a\\rest.png", ok}, {"rest.png", ok}}) << "Unsafe path";
        QTest::newRow("not a picture") << archive(t, {{"rest.png", ok}, {"readme.txt", "hi"}}) << "is not a picture";
        QTest::newRow("picture in name only") << archive(t, {{"rest.png", "<html>"}}) << "is not a picture";
        QTest::newRow("missing") << archive(t, {}) << "Missing picture rest.png in the archive";
        QTest::newRow("oversize") << archive(t, {{"rest.png", QByteArray(17 << 20, '\0')}}) << "is over 16 MB";
        QMap<QString, QByteArray> many{{"rest.png", ok}};
        for (int i = 0; i < 5; ++i) many[QString("big%1.png").arg(i)] = QByteArray(15 << 20, '\0');
        QTest::newRow("total") << archive(t, many) << "over 64 MB together";
        QTest::newRow("tiff named png") << archive(t, {{"rest.png", encoded("TIFF")}}) << "rest.png is in TIFF format. Save it as PNG.";
        QTest::newRow("jpeg named png") << archive(t, {{"rest.png", encoded("JPEG")}}) << "rest.png is in JPEG format. Save it as PNG.";
        const QByteArray svg = "<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><rect width='8' height='8'/></svg>";
        QTest::newRow("svg named png") << archive(t, {{"rest.png", svg}}) << "rest.png is in SVG format";
        QJsonObject vec = theme("x", "rest.svg");
        QTest::newRow("svg reaching out") << archive(vec, {{"rest.svg",
            "<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='8' height='8'>"
            "<image xlink:href='file:///etc/passwd' width='8' height='8'/></svg>"}}) << "rest.svg holds links or embedded pictures";
        QTest::newRow("svg css url") << archive(vec, {{"rest.svg",
            "<svg xmlns='http://www.w3.org/2000/svg' width='8' height='8'><style>rect{fill:url(/tmp/x.png)}</style>"
            "<rect width='8' height='8'/></svg>"}}) << "holds links or embedded pictures";
        QTest::newRow("huge picture") << archive(t, {{"rest.png", png(9000, 2)}}) << "pixels a side";
        QJsonObject up = theme("x", "../rest.png");
        QTest::newRow("reference out") << archive(up, {{"rest.png", ok}}) << "Unsafe picture path";
        QTest::newRow("not a zip") << QByteArray("PK\x03\x04garbage", 12) << "Not a melo theme";
        // a symbolic link: the mode in the central directory's external attributes
        QByteArray link = archive(t, {{"rest.png", ok}});
        int cd = -1;
        for (int i = 0; (i = link.indexOf("PK\x01\x02", i)) >= 0; ++i) cd = i;   // the last entry
        QVERIFY(cd > 0);
        const quint32 mode = quint32(0120777) << 16;
        for (int k = 0; k < 4; ++k) link[cd + 38 + k] = char((mode >> (8 * k)) & 0xff);
        QTest::newRow("symlink") << link << "is a link";
    }
    void untrustedArchivesAreRefused() {
        QFETCH(QByteArray, bytes);
        QFETCH(QString, error);
        const int before = QDir(themes()).entryList({"*.json"}).size();
        const QString id = importBytes("bad.melotheme", bytes);
        QVERIFY(id.isEmpty());
        QVERIFY2(store_->lastError().contains(error), qPrintable(store_->lastError()));
        QCOMPARE(QDir(themes()).entryList({"*.json"}).size(), before);
    }

    // every allowed format under its own name, and a plain SVG, still come in
    void eachFormatComesInUnderItsOwnName() {
        for (const auto& [name, format] : QList<QPair<QString, const char*>>{
                 {"a.png", "PNG"}, {"a.jpg", "JPEG"}, {"a.jpeg", "JPEG"}, {"a.gif", "GIF"}, {"a.bmp", "BMP"},
                 {"a.ico", "ICO"}, {"a.webp", "WEBP"}}) {
            const QByteArray bytes = encoded(format);
            QVERIFY2(!bytes.isEmpty(), format);
            QVERIFY2(ThemeAssets::checkPicture(name, bytes).isEmpty(), qPrintable(ThemeAssets::checkPicture(name, bytes)));
        }
        const QByteArray svg = "<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='8' height='8'>"
                               "<defs><linearGradient id='g'/></defs><rect width='8' height='8' fill='url(#g)'/>"
                               "<use xlink:href='#g'/></svg>";
        QVERIFY2(ThemeAssets::checkPicture("a.svg", svg).isEmpty(), qPrintable(ThemeAssets::checkPicture("a.svg", svg)));
        QVERIFY(!ThemeAssets::checkPicture("a.tiff", encoded("TIFF")).isEmpty());
    }

    // a theme copied into the folder by hand: a picture whose content is not what its name says draws nothing
    void aPictureCopiedInByHandIsCheckedToo() {
        put(themes() + "/hand-tiff.json", QJsonDocument(theme("hand-tiff", "keys/rest.png", "play.png")).toJson());
        put(themes() + "/hand-tiff/keys/rest.png", encoded("TIFF"));
        put(themes() + "/hand-tiff/play.png", png());
        ThemeStore store(settings_);
        const QString tiff = buttonSrc(store.themeSaved("hand-tiff").value("palette").toMap());
        QCOMPARE(tiff, QUrl::fromLocalFile(themes() + "/hand-tiff/keys/rest.png").toString());
        QCOMPARE(store.picture(tiff, 1), QString());
        const QString ok = QUrl::fromLocalFile(themes() + "/hand-tiff/play.png").toString();
        QCOMPARE(store.picture(ok, 1), ok);
        // and melo's own decoders read a name's format only
        QImageReader r(themes() + "/hand-tiff/keys/rest.png");
        QVERIFY(ThemeAssets::pin(r, r.fileName()));
        QVERIFY(r.read().isNull());
        QFile::remove(themes() + "/hand-tiff.json");
    }

    // a colour preset's advanced entries name pictures by pointer; they are checked as any other
    static QJsonObject withAdvanced(const QJsonObject& set, const QJsonObject& add = {}) {
        QJsonObject t = theme("x", "rest.png");
        QJsonObject entry{{"set", set}};
        if (!add.isEmpty()) entry["add"] = add;
        t["presets"] = QJsonObject{{"colours", QJsonArray{QJsonObject{{"id", "c1"}, {"name", "One"},
                                                                     {"advanced", QJsonArray{entry}}}}}};
        return t;
    }
    void advancedPicturesAreChecked() {
        const QByteArray ok = png();
        for (const QString& bad : {QStringLiteral("https://example.com/p.png"), QStringLiteral("file:///etc/passwd"),
                                   QStringLiteral("/etc/hosts"), QStringLiteral("../up.png")}) {
            QVERIFY(importBytes("adv.melotheme", archive(withAdvanced({{"/settings/background/src", bad}}), {{"rest.png", ok}})).isEmpty());
            QCOMPARE(store_->lastError(), QString("Unsafe picture path %1 in the archive.").arg(bad));
            QVERIFY(importBytes("adv.melotheme", archive(withAdvanced({{"/settings/startSound/src", bad}}), {{"rest.png", ok}})).isEmpty());
            QVERIFY(importBytes("adv.melotheme",
                archive(withAdvanced({}, {{"/settings/glyphs/play/image", bad}}), {{"rest.png", ok}})).isEmpty());
        }
        // one it carries comes in, read from the theme's folder
        const QString id = importBytes("adv.melotheme",
            archive(withAdvanced({{"/settings/background/src", "bg.png"}}), {{"rest.png", ok}, {"bg.png", ok}}));
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(QFile::exists(themes() + "/" + id + "/bg.png"));
        const QJsonObject saved = read(themes() + "/" + id + ".json");
        QCOMPARE(saved["presets"].toObject()["colours"].toArray()[0].toObject()["advanced"].toArray()[0]
                     .toObject()["set"].toObject()["/settings/background/src"].toString(), QString("bg.png"));
        // a preset of another kind loses a local one
        const QJsonObject local = ThemeAssets::withoutLocal(withAdvanced({{"/settings/background/src", "file:///etc/x.png"}}));
        QCOMPARE(local["presets"].toObject()["colours"].toArray()[0].toObject()["advanced"].toArray()[0]
                     .toObject()["set"].toObject()["/settings/background/src"].toString(), QString());
        store_->deleteTheme(id);
    }

    // a theme picture never reaches the network, and a data: one is checked as a file is
    void aPictureIsLocalOnly() {
        for (const char* remote : {"https://example.com/p.png", "http://127.0.0.1/p.png", "HTTP://192.168.1.1/p.png",
                                   "ftp://example.com/p.png", "smb://host/p.png"})
            QCOMPARE(store_->picture(remote, 1), QString());
        for (const char* local : {"qrc:/melo/p.png", "image://anim/1/0"}) QCOMPARE(store_->picture(local, 1), QString(local));
        const QString ok = "data:image/png;base64," + QString::fromLatin1(png().toBase64());
        QCOMPARE(store_->picture(ok, 1), ok);
        for (const QString& bad : {"data:image/png;base64," + QString::fromLatin1(encoded("TIFF").toBase64()),
                                   "data:image/tiff;base64," + QString::fromLatin1(encoded("TIFF").toBase64()),
                                   QString("data:text/html,<b>"),
                                   "data:image/png;base64," + QString(22 << 20, QChar('A'))})
            QCOMPARE(store_->picture(bad, 1), QString());
    }

    // an APNG claiming `frames` frames: its acTL chunk after IHDR
    static QByteArray claimingFrames(const QByteArray& png, quint32 frames) {
        QByteArray chunk("acTL");
        for (quint32 v : {frames, 0u}) for (int k = 3; k >= 0; --k) chunk.append(char((v >> (8 * k)) & 0xff));
        const quint32 crc = quint32(crc32(0, reinterpret_cast<const uchar*>(chunk.constData()), uInt(chunk.size())));
        QByteArray out = png.left(33);   // signature and IHDR
        for (int k = 3; k >= 0; --k) out.append(char((8u >> (8 * k)) & 0xff));
        out += chunk;
        for (int k = 3; k >= 0; --k) out.append(char((crc >> (8 * k)) & 0xff));
        return out + png.mid(33);
    }

    // what the pictures take once decoded is capped, per picture and per theme; data: ones count
    void decodedSizeIsBudgeted() {
        const QByteArray many = claimingFrames(png(4096, 4096), 5);   // 320 MB of frames
        QVERIFY(importBytes("frames.melotheme", archive(theme("x", "rest.png"), {{"rest.png", many}})).isEmpty());
        QVERIFY2(store_->lastError().contains("rest.png is over 256 MB decoded"), qPrintable(store_->lastError()));
        // three of 8192x6000 are 576 MB, over the 512 a theme may hold
        const QByteArray big = png(8192, 6000);
        QJsonObject t = theme("x", "a.png", "b.png");
        t["settings"] = QJsonObject{{"glyphs", QJsonObject{{"play", QJsonObject{{"image", "b.png"}}},
                                                          {"pause", QJsonObject{{"image", "c.png"}}}}}};
        QVERIFY(importBytes("big.melotheme", archive(t, {{"a.png", big}, {"b.png", big}, {"c.png", big}})).isEmpty());
        QVERIFY2(store_->lastError().contains("over 512 MB decoded"), qPrintable(store_->lastError()));
        // a data: picture is checked as a file is, and there are at most 32
        const QString tiff = "data:image/png;base64," + QString::fromLatin1(encoded("TIFF").toBase64());
        QVERIFY(importBytes("data.melotheme", archive(theme("x", tiff), {})).isEmpty());
        QVERIFY2(store_->lastError().startsWith("A data: picture is not a picture"), qPrintable(store_->lastError()));
        const QString ok = "data:image/png;base64," + QString::fromLatin1(png().toBase64());
        QJsonObject glyphs;
        for (int i = 0; i < 33; ++i) glyphs[QString("g%1").arg(i)] = QJsonObject{{"image", ok}};
        QJsonObject lots = theme("x", ok);
        lots["settings"] = QJsonObject{{"glyphs", glyphs}};
        QVERIFY(importBytes("lots.melotheme", archive(lots, {})).isEmpty());
        QVERIFY2(store_->lastError().startsWith("Over 32 data: pictures"), qPrintable(store_->lastError()));
        const QString one = importBytes("one.melotheme", archive(theme("x", ok), {}));
        QVERIFY2(!one.isEmpty(), qPrintable(store_->lastError()));
        store_->deleteTheme(one);
    }

    // a loose .json is held to the archive's 4 MB
    void aLooseFileIsAtMost4MB() {
        QByteArray json = QJsonDocument(theme("x", "#ffffff")).toJson();
        json.insert(1, QByteArray(5 << 20, ' '));
        QVERIFY(importBytes("huge.json", json).isEmpty());
        QCOMPARE(store_->lastError(), QString("The file is over 4 MB. Pick a .json exported by melo."));
    }

    // a theme that did not reach its first frame last start is not worn again; a built-in always is
    void aThemeThatStoppedTheStartFallsBackToModern() {
        const QString cfg = dir_.path();
        ThemeStore store(settings_);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive("custom-rel");
        QVERIFY(SafeStart::apply(store, cfg, false).isEmpty());
        QCOMPARE(SafeStart::unfinished(cfg), QString("custom-rel"));
        // the start before stopped short: Modern, and the note says which
        const QString name = store.activeName();
        const QString note = SafeStart::apply(store, cfg, false);
        QCOMPARE(store.activeId(), QString("modern"));
        QCOMPARE(note, QString("%1 stopped melo starting. Wearing Modern. Pick it in Appearance to try again.").arg(name));
        QVERIFY(SafeStart::unfinished(cfg).isEmpty());
        // drawn: the next start keeps it
        store.setActive("custom-rel");
        QVERIFY(SafeStart::apply(store, cfg, false).isEmpty());
        SafeStart::drawn(cfg);
        QVERIFY(SafeStart::apply(store, cfg, false).isEmpty());
        QCOMPARE(store.activeId(), QString("custom-rel"));
        // --safe-theme
        QVERIFY(!SafeStart::apply(store, cfg, true).isEmpty());
        QCOMPARE(store.activeId(), QString("modern"));
        // a built-in never falls back
        store.setActive("hifi");
        QCOMPARE(store.activeId(), QString("hifi"));
        QVERIFY(SafeStart::apply(store, cfg, true).isEmpty());
        QCOMPARE(store.activeId(), QString("hifi"));
        QVERIFY(SafeStart::unfinished(cfg).isEmpty());
        store.setActive("custom-rel");
    }

    // layers, scopes and paths are capped, at import and for a file copied in by hand
    void theStructureIsCapped_data() {
        QTest::addColumn<QJsonObject>("doc");
        QTest::addColumn<QString>("error");
        QJsonObject t = theme("x", "#ffffff");
        QJsonArray seventeen;
        for (int i = 0; i < 17; ++i) seventeen.append("#10101010");
        QJsonObject pal = t["palette"].toObject();
        pal["card"] = QJsonObject{{"layers", seventeen}};
        QJsonObject layered = t;
        layered["palette"] = pal;
        QTest::newRow("layers") << layered << "An entry has over 16 layers. Use fewer layers.";
        QJsonObject scoped = t;
        QJsonObject scopes;
        for (int i = 0; i < 1025; ++i) scopes[QString("s%1").arg(i)] = QJsonObject{};
        scoped["scopes"] = scopes;
        QTest::newRow("scopes") << scoped << "The theme has over 1024 scopes. Use fewer scopes.";
        QJsonObject pathed = t;
        pathed["settings"] = QJsonObject{{"glyphs", QJsonObject{{"play", QJsonObject{
            {"vb", 24}, {"paths", QJsonArray{"M0 0" + QString(70000, 'L')}}}}}}};
        QTest::newRow("glyph path") << pathed << "A path is over 64 KB. Simplify the shape.";
        QJsonObject shaped = t;
        shaped["settings"] = QJsonObject{{"windowShape", QJsonObject{{"path", QString(70000, 'L')}}}};
        QTest::newRow("window shape") << shaped << "A path is over 64 KB. Simplify the shape.";
    }
    void theStructureIsCapped() {
        QFETCH(QJsonObject, doc);
        QFETCH(QString, error);
        QVERIFY(importBytes("big.json", QJsonDocument(doc).toJson()).isEmpty());
        QCOMPARE(store_->lastError(), error);
        QVERIFY(importBytes("big.melotheme", archive(doc, {})).isEmpty());
        QCOMPARE(store_->lastError(), error);
        // copied in by hand, it is not listed
        QJsonObject own = doc;
        own["id"] = "hand-big";
        put(themes() + "/hand-big.json", QJsonDocument(own).toJson());
        ThemeStore store(settings_);
        for (const QVariant& v : store.themes()) QVERIFY(v.toMap().value("id").toString() != "hand-big");
        QFile::remove(themes() + "/hand-big.json");
    }

    // the decode limit is process-wide: a check leaves it as main set it
    void aCheckLeavesTheDecodeLimitAlone() {
        const int before = QImageReader::allocationLimit();
        QImageReader::setAllocationLimit(32);
        QVERIFY(ThemeAssets::checkPicture("a.png", png()).isEmpty());
        QCOMPARE(QImageReader::allocationLimit(), 32);
        QImageReader::setAllocationLimit(before);
    }

    void aLooseFileCannotReachOutOrFollowALink() {
        put(src_.path() + "/secret.png", png());
        put(src_.path() + "/inner/theme.json", QJsonDocument(theme("x", "../secret.png")).toJson());
        QVERIFY(store_->importTheme(src_.path() + "/inner/theme.json").isEmpty());
        QVERIFY(store_->lastError().contains("Unsafe picture path"));
        put(src_.path() + "/inner2/theme.json", QJsonDocument(theme("x", "gone.png")).toJson());
        QVERIFY(store_->importTheme(src_.path() + "/inner2/theme.json").isEmpty());
        QVERIFY2(store_->lastError().contains("Missing picture gone.png. Put it beside the theme file."),
                 qPrintable(store_->lastError()));
        // QFile::link makes a .lnk shortcut on Windows; a symbolic link there needs Developer Mode or admin
        std::error_code ec;
        std::filesystem::create_symlink(std::filesystem::path(QString(src_.path() + "/secret.png").toStdU16String()),
                                        std::filesystem::path(QString(src_.path() + "/inner/rest.png").toStdU16String()), ec);
        if (ec) QSKIP(qPrintable("no symbolic link: " + QString::fromStdString(ec.message())));
        put(src_.path() + "/inner/theme.json", QJsonDocument(theme("x", "rest.png")).toJson());
        QVERIFY(store_->importTheme(src_.path() + "/inner/theme.json").isEmpty());
        QVERIFY2(store_->lastError().contains("is a link"), qPrintable(store_->lastError()));
    }

    void saveAsKeepsItsOwnCopies() {
        store_->setActive("custom-rel");
        const QString id = store_->saveThemeAs("Copy", {});
        QVERIFY(!id.isEmpty());
        QVERIFY(QFile::exists(themes() + "/" + id + "/keys/rest.png"));
        QVERIFY(QFile::exists(themes() + "/" + id + "/keys/rest@2x.png"));
        QCOMPARE(buttonSrc(read(themes() + "/" + id + ".json")["palette"].toObject().toVariantMap()),
                 QString("keys/rest.png"));
    }

    // The splash and the startup sound go everywhere the theme goes: import,
    // the worn settings, Save as, export and back.
    static QByteArray ogg() { return QByteArray("OggS") + QByteArray(60, '\x01'); }
    static QJsonObject startupTheme(const QString& image, const QString& sound) {
        QJsonObject t = theme("startup", "#ffffff");
        t["palette"] = QJsonObject{{"window", "#101010"}};
        t["settings"] = QJsonObject{
            {"splash", QJsonObject{{"image", image},
                                   {"look", QJsonObject{{"cut", true}, {"parts", QJsonObject{{"tile", "#ff2020"}}}}}}},
            {"startSound", QJsonObject{{"src", sound}}}};
        return t;
    }
    static QString splashImage(const QJsonObject& t) {
        return t["settings"].toObject()["splash"].toObject()["image"].toString();
    }
    static QString soundSrc(const QJsonObject& t) {
        return t["settings"].toObject()["startSound"].toObject()["src"].toString();
    }
    void startupKeysTravelWithTheTheme() {
        const QString id = importBytes("startup.melotheme",
            archive(startupTheme("splash.png", "sounds/start.ogg"), {{"splash.png", png(32, 12)}, {"sounds/start.ogg", ogg()}}));
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        const QString own = themes() + "/" + id;
        QVERIFY(QFile::exists(own + "/splash.png"));
        QVERIFY(QFile::exists(own + "/sounds/start.ogg"));
        const QJsonObject file = read(themes() + "/" + id + ".json");
        QCOMPARE(splashImage(file), QString("splash.png"));
        QCOMPARE(soundSrc(file), QString("sounds/start.ogg"));
        QCOMPARE(file["settings"].toObject()["splash"].toObject()["look"].toObject()["parts"].toObject()["tile"].toString(),
                 QString("#ff2020"));

        // worn: the settings name the files in the theme's folder
        store_->setActive(id);
        QCOMPARE(store_->settings().value("splash").toMap().value("image").toString(),
                 QUrl::fromLocalFile(own + "/splash.png").toString());
        QCOMPARE(store_->settings().value("startSound").toMap().value("src").toString(),
                 QUrl::fromLocalFile(own + "/sounds/start.ogg").toString());

        // Save as keeps copies of its own
        const QString copy = store_->saveThemeAs("Startup copy", {});
        QVERIFY(!copy.isEmpty());
        QVERIFY(QFile::exists(themes() + "/" + copy + "/splash.png"));
        QVERIFY(QFile::exists(themes() + "/" + copy + "/sounds/start.ogg"));
        const QJsonObject copied = read(themes() + "/" + copy + ".json");
        QCOMPARE(splashImage(copied), QString("splash.png"));
        QCOMPARE(soundSrc(copied), QString("sounds/start.ogg"));

        // export carries both, and imports as the same theme
        QVERIFY(store_->exportTheme(id, src_.path() + "/startup-out.melotheme"));
        QFile f(src_.path() + "/startup-out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.entryNames().contains("splash.png"));
        QVERIFY(z.entryNames().contains("sounds/start.ogg"));
        QCOMPARE(z.read("sounds/start.ogg"), ogg());
        const QJsonObject out = QJsonDocument::fromJson(z.read("theme.json")).object();
        QCOMPARE(out["settings"].toObject()["splash"], file["settings"].toObject()["splash"]);
        QCOMPARE(out["settings"].toObject()["startSound"], file["settings"].toObject()["startSound"]);
        const QString back = store_->importTheme(src_.path() + "/startup-out.melotheme");
        QVERIFY2(!back.isEmpty(), qPrintable(store_->lastError()));
        QCOMPARE(read(themes() + "/" + back + ".json")["settings"], file["settings"]);
        store_->setActive("abs-own");
        // a theme without them: melo's
        QVERIFY(store_->settings().value("splash").toMap().isEmpty());
        QVERIFY(store_->settings().value("startSound").toMap().isEmpty());
        for (const QString& i : {id, copy, back}) store_->deleteTheme(i);
    }

    // a look's own masks are the theme's pictures: they travel with it
    void splashMasksTravelWithTheTheme() {
        QJsonObject t = startupTheme("", "sounds/start.ogg");
        QJsonObject look{{"cut", true}, {"parts", QJsonObject{{"tile", "#2050e0"}}},
                         {"masks", QJsonObject{{"tile", QJsonObject{{"image", "masks/shape.png"}}}}}};
        QJsonObject st = t["settings"].toObject();
        st["splash"] = QJsonObject{{"look", look}};
        t["settings"] = st;
        const QString id = importBytes("masks.melotheme",
            archive(t, {{"masks/shape.png", png(56, 20)}, {"sounds/start.ogg", ogg()}}));
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(QFile::exists(themes() + "/" + id + "/masks/shape.png"));
        store_->setActive(id);
        QCOMPARE(store_->settings().value("splash").toMap().value("look").toMap().value("masks").toMap()
                     .value("tile").toMap().value("image").toString(),
                 QUrl::fromLocalFile(themes() + "/" + id + "/masks/shape.png").toString());
        QVERIFY(store_->exportTheme(id, src_.path() + "/masks-out.melotheme"));
        QFile f(src_.path() + "/masks-out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.entryNames().contains("masks/shape.png"));
        QCOMPARE(QJsonDocument::fromJson(z.read("theme.json")).object()["settings"].toObject()["splash"].toObject()["look"].toObject(), look);
        store_->setActive("abs-own");
        store_->deleteTheme(id);
    }

    // A file picked in the editor is the theme's once saved: the original can go.
    void aPickedStartupFileIsKeptByTheTheme() {
        const QString orig = src_.path() + "/picked/bell.ogg";
        put(orig, ogg());
        const QVariantMap r = store_->startupFile(orig);
        QVERIFY2(r.value("ok").toBool(), qPrintable(r.value("error").toString()));
        QVERIFY(!store_->startupFile(src_.path() + "/elsewhere/face.png").value("ref").toString().isEmpty());
        put(src_.path() + "/picked/fake.ogg", "<html>");
        QVERIFY(!store_->startupFile(src_.path() + "/picked/fake.ogg").value("ok").toBool());
        store_->setActive("custom-rel");
        store_->setThemeSetting("startSound", QVariantMap{{"src", r.value("ref")}});
        const QString id = store_->saveThemeAs("Picked", {});
        QVERIFY(!id.isEmpty());
        QFile::remove(orig);
        QVERIFY(QFile::exists(themes() + "/" + id + "/bell.ogg"));
        QCOMPARE(soundSrc(read(themes() + "/" + id + ".json")), QString("bell.ogg"));
        store_->setActive("abs-own");
        store_->deleteTheme(id);
    }

    // a sound of your own elsewhere goes under sounds/; a sound in name only is refused
    void aSoundIsCheckedAndCopiedIn() {
        QVERIFY(store_->exportTheme("abs-sound", src_.path() + "/sound-out.melotheme"));
        QFile f(src_.path() + "/sound-out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QVERIFY(z.entryNames().contains("sounds/chime.ogg"));
        QCOMPARE(soundSrc(QJsonDocument::fromJson(z.read("theme.json")).object()), QString("sounds/chime.ogg"));

        QVERIFY(importBytes("fake.melotheme",
            archive(startupTheme("", "start.ogg"), {{"start.ogg", "<html>"}})).isEmpty());
        QVERIFY2(store_->lastError().contains("is not a sound"), qPrintable(store_->lastError()));
        QVERIFY(ThemeAssets::checkSound("a.wav", QByteArrayLiteral("RIFF\0\0\0\0WAVEfmt ")).isEmpty());
        QVERIFY(ThemeAssets::checkSound("a.mp3", QByteArray("ID3\x04")).isEmpty());
        QVERIFY(!ThemeAssets::checkSound("a.txt", ogg()).isEmpty());
    }

    void theAllColoursShiftBakesThePictures() {
        store_->setActive("custom-rel");
        const QString orig = buttonSrc(store_->palette());
        QCOMPARE(orig, QUrl::fromLocalFile(themes() + "/custom-rel/keys/rest.png").toString());
        const QByteArray before = [&] { QFile f(themes() + "/custom-rel/keys/rest.png"); f.open(QIODevice::ReadOnly); return f.readAll(); }();
        store_->setAllShift(0, 1, 120, "shift");
        // the pictures swap once baked; until then the originals stay
        QCOMPARE(buttonSrc(store_->palette()), orig);
        QTRY_VERIFY(buttonSrc(store_->palette()) != orig);
        const QString baked = buttonSrc(store_->palette());
        QVERIFY(baked.startsWith(QUrl::fromLocalFile(dir_.path() + "/cache/shifted/").toString()));
        QCOMPARE(QImage(QUrl(baked).toLocalFile()).pixel(0, 0),
                 PictureBake::shiftPixel(qRgb(255, 0, 0), ThemeFormat::Shift{0, 1, 120, false}));
        QCOMPARE(store_->picture(baked, 2), ThemeAssets::variant2x(baked));
        QVERIFY(QFile::exists(QUrl(ThemeAssets::variant2x(baked)).toLocalFile()));
        // export carries the originals
        QVERIFY(store_->exportTheme("custom-rel", src_.path() + "/shifted-out.melotheme"));
        QFile f(src_.path() + "/shifted-out.melotheme");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const ZipReader z(f.readAll());
        QCOMPARE(z.read("keys/rest.png"), before);
        QCOMPARE(buttonSrc(QJsonDocument::fromJson(z.read("theme.json")).object()["palette"].toObject().toVariantMap()),
                 QString("keys/rest.png"));
        // no shift: the originals at once
        store_->setAllShift(0, 1, 0, "shift");
        QCOMPARE(buttonSrc(store_->palette()), orig);
        // a value baked before comes back without waiting
        store_->setAllShift(0, 1, 120, "shift");
        QCOMPARE(buttonSrc(store_->palette()), baked);
        store_->setAllShift(0, 1, 0, "shift");
    }

    // An image layer following a tint: its picture's pixels near `from` move
    // with the tint, the rest stay (Photoshop's Replace Color)
    void aPictureFollowsItsTint() {
        using namespace ThemeFormat;
        store_->setActive("tinted-pic");
        const QString orig = QUrl::fromLocalFile(themes() + "/tinted-pic/led.png").toString();
        // at the tint's own colour the picture is itself
        QCOMPARE(ledLayer(store_->palette()).value("params").toMap().value("src").toString(), orig);
        // the editor's picker opens on the entry with its refs: the layer still follows
        const QVariantMap nv = store_->nodeValue("button", "", "");
        const QVariantMap withRef = nv.value("refs").toMap().value("layers").toList().value(1).toMap();
        QCOMPARE(withRef.value("tint").toMap().value("id").toString(), QString("t1"));
        QCOMPARE(withRef.value("params").toMap().value("from").toString(), QString("#ff9a30"));
        QVERIFY(!nv.value("entry").toMap().value("layers").toList().value(1).toMap().contains("tint"));
        // a tint following it counts the picture as a place
        for (const QVariant& t : store_->tints())
            if (t.toMap().value("id") == "t1") QCOMPARE(t.toMap().value("places").toInt(), 1);
        store_->setTint("t1", "#30b060");
        // the last picture stays until the copy is made
        QCOMPARE(ledLayer(store_->palette()).value("params").toMap().value("src").toString(), orig);
        QTRY_VERIFY(ledLayer(store_->palette()).value("params").toMap().value("src").toString() != orig);
        const QString moved = ledLayer(store_->palette()).value("params").toMap().value("src").toString();
        QVERIFY(moved.startsWith(QUrl::fromLocalFile(dir_.path() + "/cache/shifted/").toString()));
        const QImage a = pictureOf(moved);
        QVERIFY(deltaE(parseHex(QColor(a.pixel(0, 0)).name()), parseHex("#30b060")) < 0.01);
        const QColor mid(a.pixel(1, 0));
        QVERIFY(mid != QColor("#3a2008"));
        QVERIFY(deltaE(parseHex(mid.name()), parseHex("#3a2008")) < deltaE(parseHex(mid.name()), parseHex("#30b060")));
        QCOMPARE(QColor(a.pixel(2, 0)).name(), QString("#2050ff"));
        QVERIFY(QFile::exists(QUrl(ThemeAssets::variant2x(moved)).toLocalFile()));
        // the All colours shift draws over the moved picture
        const PictureMove mv{parseHex("#ff9a30"), parseHex("#30b060"), 0.35};
        const Shift sh{0, 1, 120, false};
        store_->setAllShift(0, 1, 120, "shift");
        QTRY_VERIFY(ledLayer(store_->palette()).value("params").toMap().value("src").toString() != moved);
        const QImage b = pictureOf(ledLayer(store_->palette()).value("params").toMap().value("src").toString());
        for (int x = 0; x < 3; ++x)
            QCOMPARE(b.pixel(x, 0), PictureBake::recolourPixel(QColor(QStringList{"#ff9a30", "#3a2008", "#2050ff"}[x]).rgba(),
                                                                PictureBake::Recipe(mv, sh)));
        store_->setAllShift(0, 1, 0, "shift");
        QTRY_COMPARE(ledLayer(store_->palette()).value("params").toMap().value("src").toString(), moved);
        // saved and exported: the ref, the modifiable colour and the range ride along
        const QString id = store_->saveThemeAs("Tinted copy", {});
        QVERIFY(!id.isEmpty());
        for (const QJsonObject& f : {read(themes() + "/" + id + ".json"),
                                     [&] {
                                         const QString out = src_.path() + "/tinted.melotheme";
                                         [&] { QVERIFY(store_->exportTheme(id, out)); }();
                                         QFile z(out);
                                         z.open(QIODevice::ReadOnly);
                                         return QJsonDocument::fromJson(ZipReader(z.readAll()).read("theme.json")).object();
                                     }()}) {
            const QJsonObject l = f["palette"].toObject()["button"].toObject()["layers"].toArray()[1].toObject();
            QCOMPARE(l["params"].toObject()["from"].toString(), QString("#ff9a30"));
            QCOMPARE(l["params"].toObject()["range"].toDouble(), 0.35);
            QCOMPARE(l["params"].toObject()["src"].toString(), QString("led.png"));
            QCOMPARE(l["tint"].toObject()["id"].toString(), QString("t1"));
            QCOMPARE(l["colour"].toString(), QString("#30b060"));
            QCOMPARE(f["tints"].toArray()[0].toObject()["colour"].toString(), QString("#30b060"));
        }
        // read back, it draws the same colours from its own copy of the picture
        store_->setActive(id);
        const auto src = [&] { return ledLayer(store_->palette()).value("params").toMap().value("src").toString(); };
        QTRY_VERIFY(src().startsWith(QUrl::fromLocalFile(dir_.path() + "/cache/shifted/").toString()));
        QCOMPARE(pictureOf(src()).pixel(0, 0), a.pixel(0, 0));
        QCOMPARE(pictureOf(src()).pixel(2, 0), a.pixel(2, 0));
        store_->setActive("custom-rel");
    }

    void anAt2xPictureLoadsAboveRatioOne() {
        const QString url = QUrl::fromLocalFile(themes() + "/custom-rel/keys/rest.png").toString();
        const QString hi = QUrl::fromLocalFile(themes() + "/custom-rel/keys/rest@2x.png").toString();
        QCOMPARE(store_->picture(url, 1), url);
        QCOMPARE(store_->picture(url, 2), hi);
        QCOMPARE(store_->picture(url, 1.25), hi);
        // only the @2x there: it loads at any ratio
        put(src_.path() + "/only@2x.png", png(16, 16));
        QCOMPARE(store_->picture(QUrl::fromLocalFile(src_.path() + "/only.png").toString(), 1),
                 QUrl::fromLocalFile(src_.path() + "/only@2x.png").toString());
        // nothing beside it, or not a local file: as given
        const QString lone = QUrl::fromLocalFile(src_.path() + "/elsewhere/face.png").toString();
        QCOMPARE(store_->picture(lone, 2), lone);
        const QString data = "data:image/png;base64," + QString::fromLatin1(png().toBase64());
        QCOMPARE(store_->picture(data, 2), data);
    }
};

QTEST_MAIN(TestThemeAssets)
#include "tst_themeassets.moc"
