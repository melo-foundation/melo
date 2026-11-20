#include <QUrl>
#include <QtTest>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQmlExpression>
#include <QTemporaryDir>
#include <memory>
#include "PreviewBaker.h"
#include "PreviewStore.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"
#include "ThemeAssets.h"
#include <QBuffer>
#include <QJsonObject>

// The app's `sidecar` as QML sees it: up, and every rpc counted
class RpcProbe : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool ready READ ready NOTIFY readyChanged)
public:
    bool ready() const { return true; }
    Q_INVOKABLE void rpc(const QString& method, const QVariantMap&, const QJSValue&) { calls << method; }
    QStringList calls;
signals:
    void readyChanged();
};

// A theme's tile baked off screen: a PNG of the size asked whose centre is
// drawn; and the key moves with a role and with the tile size. A real
// ThemeStore over a temp MELO_CONFIG_DIR; the baker needs a GL context, so
// without a display it skips.
class TestPreviewBaker : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* themes_ = nullptr;
    PreviewStore* store_ = nullptr;
    QQmlEngine* engine_ = nullptr;
    PreviewBaker* baker_ = nullptr;
    RpcProbe probe_;

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QDir().mkpath(dir_.path() + "/themes");
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        themes_ = new ThemeStore(settings_, this);
        themes_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store_ = new PreviewStore(themes_, this);
        engine_ = new QQmlEngine(this);
        engine_->rootContext()->setContextProperty("ThemeBackend", themes_);
        engine_->rootContext()->setContextProperty("PreviewStore", store_);
        engine_->rootContext()->setContextProperty("Settings", settings_);
        engine_->rootContext()->setContextProperty("sidecar", &probe_);
        baker_ = new PreviewBaker(engine_, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance/ThemePreview.qml")),
                                  themes_, store_, this);
    }
    void cleanupTestCase() {
        delete baker_;   // its scene belongs to the engine
        baker_ = nullptr;
    }

    // a theme's tile is one size; a style's picture is its own size and scale
    void keyMovesWithARoleNotTheSize() {
        themes_->setActive(QStringLiteral("modern"));
        const QString k1 = store_->key(QStringLiteral("modern"), 1, 240, 150);
        QCOMPARE(store_->key(QStringLiteral("modern"), 1, 240, 150), k1);
        QCOMPARE(store_->key(QStringLiteral("modern"), 1, 216, 135), k1);
        QCOMPARE(store_->key(QStringLiteral("modern"), 1.9, 240, 150), k1);
        const QString v = QStringLiteral("variant:background:bi-bg-gradient");
        QVERIFY(store_->key(v, 1, 150, 84) != store_->key(v, 2, 150, 84));
        QVERIFY(store_->key(v, 1, 150, 84) != store_->key(v, 1, 200, 84));
        // another theme's key does not move with the worn one's edits
        const QString l1 = store_->key(QStringLiteral("hifi"), 1, 240, 150);
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#00ffff"));
        QCOMPARE(store_->key(QStringLiteral("hifi"), 1, 240, 150), l1);
        themes_->discard();
    }

    // the key is what is drawn: the theme, its font and the preview's code,
    // never the app's version
    void keyFollowsTheDrawingNotTheAppVersion() {
        themes_->setActive(QStringLiteral("modern"));
        const QString id = QStringLiteral("hifi");
        const QString k = store_->key(id, 1, 240, 150);
        const QString was = QCoreApplication::applicationVersion();
        QCoreApplication::setApplicationVersion(QStringLiteral("99.1.2"));
        QCOMPARE(store_->key(id, 1, 240, 150), k);
        QCoreApplication::setApplicationVersion(was);
        // a font is part of the theme
        themes_->setThemeSetting(QStringLiteral("font"), QStringLiteral("DejaVu Serif"));
        const QString serif = themes_->saveThemeAs(QStringLiteral("Serif"), {});
        themes_->setThemeSetting(QStringLiteral("font"), QStringLiteral("DejaVu Sans Mono"));
        const QString mono = themes_->saveThemeAs(QStringLiteral("Mono"), {});
        QVERIFY(!serif.isEmpty() && !mono.isEmpty());
        QVERIFY(store_->key(serif, 1, 240, 150) != store_->key(mono, 1, 240, 150));
        themes_->setActive(QStringLiteral("modern"));
        // the preview's code, as code.txt lists it
        QTemporaryDir qml;
        QDir().mkpath(qml.filePath(QStringLiteral("previews")));
        const auto write = [&qml](const QString& rel, const QByteArray& body) {
            QFile f(qml.filePath(rel));
            QVERIFY(f.open(QIODevice::WriteOnly | QIODevice::Truncate));
            f.write(body);
        };
        write(QStringLiteral("previews/code.txt"), "Drawn.qml\n");
        write(QStringLiteral("Drawn.qml"), "Item {}");
        write(QStringLiteral("Other.qml"), "Item {}");
        store_->setQmlDir(qml.path());
        const QString c1 = store_->key(id, 1, 240, 150);
        QVERIFY(c1 != k);
        write(QStringLiteral("Other.qml"), "Item { width: 3 }");
        store_->setQmlDir(qml.path());
        QCOMPARE(store_->key(id, 1, 240, 150), c1);
        write(QStringLiteral("Drawn.qml"), "Item { width: 3 }");
        store_->setQmlDir(qml.path());
        QVERIFY(store_->key(id, 1, 240, 150) != c1);
        store_->setQmlDir(QString());
        QCOMPARE(store_->key(id, 1, 240, 150), k);
    }

    // a tile is the theme as saved: an edit moves no key, a save does
    void anEditMovesNoKeyASaveDoes() {
        themes_->setActive(QStringLiteral("modern"));
        const QString mine = themes_->saveThemeAs(QStringLiteral("Mine"), {});
        QCOMPARE(themes_->activeId(), mine);
        const QString saved = store_->key(mine, 1, 240, 150);
        themes_->setThemeSetting(QStringLiteral("windowRadius"), 23);
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#ff00ff"));
        QCOMPARE(store_->key(mine, 1, 240, 150), saved);
        const int gen = store_->generation();
        QVERIFY(themes_->saveActive());
        QVERIFY(store_->key(mine, 1, 240, 150) != saved);
        QVERIFY(store_->generation() != gen);   // the tiles ask again
        themes_->setActive(QStringLiteral("modern"));
    }

    // a picture asks the sidecar nothing: its title bar's account menu did, at every build
    void aBakeAsksTheSidecarNothing() {
        const bool ok = baker_->bakeNow(QStringLiteral("modern"), 1, 240, 150);
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(ok);
        QCoreApplication::processEvents();
        QCOMPARE(probe_.calls, QStringList());
    }

    // an rpc from an engine that does not own the sidecar's wrapper is answered in the caller's engine
    void anRpcAnswersInTheCallersEngine() {
        QQmlEngine first, second;
        first.rootContext()->setContextProperty("sidecar", sidecar_);
        second.rootContext()->setContextProperty("sidecar", sidecar_);
        QQmlExpression wrap(first.rootContext(), nullptr, QStringLiteral("sidecar"));
        const QJSValue held = first.newQObject(sidecar_);   // the first engine keeps its wrapper, as melo's main engine does
        QVERIFY(wrap.evaluate().value<QObject*>() == sidecar_);
        QQmlComponent c(&second);
        c.setData("import QtQml\nQtObject { property var answer\n"
                  "Component.onCompleted: sidecar.rpc(\"none/such\", {}, (r) => answer = r.ok, 10) }", {});
        QTest::failOnWarning(QRegularExpression(QStringLiteral("different engine")));
        std::unique_ptr<QObject> o(c.create());
        QVERIFY2(o, qPrintable(c.errorString()));
        QTRY_VERIFY(o->property("answer").isValid());
        QCOMPARE(o->property("answer"), QVariant(false));
    }

    void bakeWritesADrawnPng() {
        const bool ok = baker_->bakeNow(QStringLiteral("modern"), 1, 240, 150);
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(ok);
        const QString path = store_->pathFor(store_->key(QStringLiteral("modern"), 1, 240, 150));
        QVERIFY(QFile::exists(path));
        QVERIFY(path.startsWith(dir_.path()));   // under the config given, nowhere else
        const QImage img(path);
        QCOMPARE(img.size(), QSize(PreviewStore::kTileW, PreviewStore::kTileH));
        QVERIFY(qAlpha(img.pixel(480, 300)) > 0);
        QVERIFY(!store_->urlFor(QStringLiteral("modern"), 1, 240, 150).isEmpty());
        // two themes are different pictures
        QVERIFY(baker_->bakeNow(QStringLiteral("hifi"), 1, 240, 150));
        const QImage other(store_->pathFor(store_->key(QStringLiteral("hifi"), 1, 240, 150)));
        QVERIFY(other.pixel(480, 300) != img.pixel(480, 300) || other.pixel(120, 80) != img.pixel(120, 80));
    }

    // a tile is decoded and scaled once per size asked, then held: the
    // provider answers without reading the file
    void aTileIsScaledToTheSizeAsked() {
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(baker_->bakeNow(QStringLiteral("hifi"), 2, 200, 125));
        const QString key = store_->key(QStringLiteral("hifi"), 1, 0, 0);
        const QImage onDisk(store_->pathFor(key));
        QCOMPARE(onDisk.size(), QSize(PreviewStore::kTileW, PreviewStore::kTileH));
        PreviewImageProvider provider(store_);
        QSize size;
        const QImage small = provider.requestImage(key, &size, QSize(400, 250));
        QCOMPARE(size, QSize(400, 250));
        QCOMPARE(small.size(), QSize(400, 250));
        const QRgb a = small.pixel(200, 125), b = onDisk.pixel(480, 300);
        QVERIFY(qAbs(qRed(a) - qRed(b)) <= 24 && qAbs(qGreen(a) - qGreen(b)) <= 24 && qAbs(qBlue(a) - qBlue(b)) <= 24);
        QCOMPARE(provider.requestImage(key, &size, {}).size(), onDisk.size());
        // the file renamed away: still answered from memory
        QVERIFY(QFile::rename(store_->pathFor(key), store_->pathFor(key) + QStringLiteral(".away")));
        QVERIFY(!provider.requestImage(key, &size, QSize(400, 250)).isNull());
        // released: read from the file again
        store_->release();
        QVERIFY(provider.requestImage(key, &size, QSize(400, 250)).isNull());
        QVERIFY(QFile::rename(store_->pathFor(key) + QStringLiteral(".away"), store_->pathFor(key)));
        // in the format a texture takes as it is
        const QImage::Format f = provider.requestImage(key, &size, QSize(400, 250)).format();
        QVERIFY(f == QImage::Format_ARGB32_Premultiplied || f == QImage::Format_RGB32);
        QVERIFY(provider.requestImage(QStringLiteral("nosuchkey"), &size, {}).isNull());
    }

    // a theme shown again signals nothing; a moved setting signals the settings only
    void aShowSignalsOnlyWhatMoved() {
        PreviewBackend backend(themes_);
        QSignalSpy settings(&backend, &PreviewBackend::settingsChanged), palette(&backend, &PreviewBackend::paletteChanged);
        QVariantMap r = themes_->themeResolved(QStringLiteral("modern"));
        backend.show(r);
        QCOMPARE(settings.count(), 1);
        QCOMPARE(palette.count(), 1);
        backend.show(r);
        QCOMPARE(settings.count(), 1);
        QCOMPARE(palette.count(), 1);
        QVariantMap s = r.value("settings").toMap();
        s["windowRadius"] = s.value("windowRadius").toInt() + 3;
        r["settings"] = s;
        backend.show(r);
        QCOMPARE(settings.count(), 2);
        QCOMPARE(palette.count(), 1);
    }

    // a picture wanted now is built on the event loop and lands without input
    void aPictureWantedNowLands() {
        if (!baker_->available()) QSKIP("no GL context here");
        const QString id = QStringLiteral("variant:background:bi-bg-gradient");
        baker_->bakeAll({id}, 1, 150, 84, true);
        QTRY_VERIFY_WITH_TIMEOUT(store_->has(store_->key(id, 1, 150, 84)), 5000);
        const QImage img(store_->pathFor(store_->key(id, 1, 150, 84)));
        QCOMPARE(img.size(), QSize(150, 84));
    }

    // a new image replaces the old; the old file goes only once the new is written
    void aChangedThemeReplacesItsImage() {
        if (!baker_->available()) QSKIP("no GL context here");
        themes_->setActive(QStringLiteral("modern"));
        // its own picture: one no other theme's index names
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#123456"));
        const QString id = themes_->saveThemeAs(QStringLiteral("Changed"), {});
        QVERIFY(baker_->bakeNow(id, 1, 240, 150));
        const QString before = store_->pathFor(store_->key(id, 1, 240, 150));
        QVERIFY(QFile::exists(before));
        themes_->setPaletteColor(QStringLiteral("window"), QStringLiteral("#402040"));
        QVERIFY(themes_->saveActive());
        QVERIFY(baker_->bakeNow(id, 1, 240, 150));
        const QString after = store_->pathFor(store_->key(id, 1, 240, 150));
        QVERIFY(after != before);
        QVERIFY(QFile::exists(after));
        QVERIFY(!QFile::exists(before));
        themes_->setActive(QStringLiteral("modern"));
    }

    // a tile that ships is used before any bake, and never written over
    void aShippedTileIsFoundFirst() {
        QTemporaryDir qml;
        QDir().mkpath(qml.filePath(QStringLiteral("previews")));
        QDir().mkpath(qml.filePath(QStringLiteral("themes/bundled/preview")));
        // a theme no test has baked
        themes_->setActive(QStringLiteral("modern"));
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#0a8040"));
        const QString id = themes_->saveThemeAs(QStringLiteral("Shipped"), {});
        QVERIFY(!id.isEmpty());
        themes_->setActive(QStringLiteral("modern"));
        store_->setQmlDir(qml.path());
        const QString key = store_->key(id, 1, 0, 0);
        QVERIFY(!store_->has(key));
        QImage tile(PreviewStore::kTileW, PreviewStore::kTileH, QImage::Format_RGB32);
        tile.fill(QColor(10, 200, 30));
        QVERIFY(tile.save(qml.filePath(QStringLiteral("previews/%1.png").arg(key))));
        QImage other(tile);
        other.fill(QColor(200, 10, 30));
        QVERIFY(other.save(qml.filePath(QStringLiteral("themes/bundled/preview/%1.png").arg(QString(32, QLatin1Char('a'))))));
        store_->setQmlDir(qml.path());
        QVERIFY(store_->has(key));
        QVERIFY(store_->has(QString(32, QLatin1Char('a'))));
        QCOMPARE(store_->readPath(key), qml.filePath(QStringLiteral("previews/%1.png").arg(key)));
        QCOMPARE(store_->urlFor(id, 2, 216, 135), QStringLiteral("image://preview/") + key);
        QCOMPARE(store_->image(key, QSize(96, 60)).pixelColor(48, 30), QColor(10, 200, 30));
        // a bake asked for it finds it there
        baker_->bakeAll({id}, 2, 216, 135, true);
        QVERIFY(!QFile::exists(store_->pathFor(key)));
        store_->setQmlDir(QString());
    }

    // a theme's tile goes out with it and comes back under the new id; one
    // not drawn by this melo is shown until this melo draws its own
    void aTileTravelsWithItsTheme() {
        QTemporaryDir qml;
        store_->setQmlDir(qml.path());
        QImage tile(PreviewStore::kTileW, PreviewStore::kTileH, QImage::Format_RGB32);
        tile.fill(QColor(30, 60, 90));
        QByteArray png;
        { QBuffer b(&png); b.open(QIODevice::WriteOnly); tile.save(&b, "PNG"); }
        QVERIFY(!store_->adopt(QStringLiteral("hifi"), QStringLiteral("../x"), png));
        QVERIFY(!store_->adopt(QStringLiteral("hifi"), QString(32, QLatin1Char('b')), png.left(100)));
        const QString foreign = QString(32, QLatin1Char('c'));
        QVERIFY(store_->adopt(QStringLiteral("hifi"), foreign, png));
        QVERIFY(store_->has(foreign));
        QVERIFY(store_->key(QStringLiteral("hifi"), 1, 0, 0) != foreign);
        QCOMPARE(store_->urlFor(QStringLiteral("hifi"), 1, 216, 135), QStringLiteral("image://preview/") + foreign);
        // an archive carries it as preview/<key>.png, and a picture is not mistaken for it
        const QByteArray zip = ThemeAssets::pack(QJsonObject{{"id", "t"}, {"palette", QJsonObject{}}}, QString(), nullptr, foreign, png);
        const ThemeAssets::Bundle back = ThemeAssets::readArchive(zip);
        QVERIFY2(back.error.isEmpty(), qPrintable(back.error));
        QCOMPARE(back.tiles.keys(), QStringList{foreign});
        QCOMPARE(back.tiles.value(foreign), png);
        QVERIFY(back.pictures.isEmpty());
        store_->setQmlDir(QString());
    }
};

int main(int argc, char** argv) {
    // the offscreen platform renders through GL where a display is reachable
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM")) qputenv("QT_QPA_PLATFORM", "offscreen");
    // offscreen draws in software unless told otherwise, and software has no render control
    if (!qEnvironmentVariableIsEmpty("DISPLAY") && qEnvironmentVariableIsEmpty("QT_QUICK_BACKEND")) qputenv("QT_QUICK_BACKEND", "rhi");
    QGuiApplication app(argc, argv);
    TestPreviewBaker t;
    return QTest::qExec(&t, argc, argv);
}
#include "tst_previewbaker.moc"
