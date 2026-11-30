#include "shippedthemes.h"
#include "ThemeFormat.h"
#include <QUrl>
#include <QPalette>
#include <QGuiApplication>
#include <QtTest>
#include <QSGTexture>
#include <QQuickWindow>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QRegularExpression>
#include <QQmlExpression>
#include <QTemporaryDir>
#include <memory>
#include "BundledFonts.h"
#include "PlayerState.h"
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
    QTemporaryDir tmp_;   // the temp folder the baker sees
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
        QVERIFY(tmp_.isValid());
        qputenv("TMPDIR", tmp_.path().toLocal8Bit());
        // the fonts melo ships, as main.cpp registers them: a key names the family a theme resolves to
        BundledFonts::loadAtStart({QStringLiteral(MELO_SOURCE_DIR "/assets/fonts")});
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
    // every built-in's key names its shipped tile: a default that reaches
    // themeSaved() moves every key and stales every shipped tile
    void everyBuiltInKeyNamesItsShippedTile() {
        const QString themes = QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes");
        store_->setQmlDir(QStringLiteral(MELO_SOURCE_DIR "/src/qml"));
        const auto resetQml = qScopeGuard([this] { store_->setQmlDir(QString()); });
        const QStringList ids = QDir(themes).entryList(QDir::Dirs | QDir::NoDotAndDotDot);
        QVERIFY(ids.size() >= 4);
        QStringList stale, otherFont;
        for (const QString& id : ids) {
            // a tile shows the theme in its font; where that font is missing the key names the
            // fallback, and the tile is baked on the machine (Liberation Sans on Windows)
            const QString font = ThemeFormat::fontList(themes_->themeSaved(id).value("settings").toMap().value("font").toString()).value(0);
            if (!font.isEmpty() && themes_->resolveFont(font, false) != font) { otherFont << id + " (" + font + ")"; continue; }
            const QString key = store_->key(id, 1, 0, 0);
            if (!QFile::exists(themes + "/" + id + "/" + PreviewStore::kTileFolder + "/" + key + ".png")) stale << id + " " + key;
        }
        if (!otherFont.isEmpty()) qWarning("drawn in another font here, not checked: %s", qPrintable(otherFont.join(", ")));
        QVERIFY(otherFont.size() < ids.size());
        QVERIFY2(stale.isEmpty(), qPrintable("no shipped tile for the computed key: " + stale.join(", ")));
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
        // the code that draws it moves no key: a tile is baked once and kept
        QTemporaryDir qml;
        QFile f(qml.filePath(QStringLiteral("Drawn.qml")));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write("Item {}");
        f.close();
        store_->setQmlDir(qml.path());
        const QString c1 = store_->key(id, 1, 240, 150);
        QVERIFY(f.open(QIODevice::WriteOnly | QIODevice::Truncate));
        f.write("Item { width: 3 }");
        f.close();
        store_->setQmlDir(qml.path());
        QCOMPARE(store_->key(id, 1, 240, 150), c1);
        store_->setQmlDir(QString());
        QCOMPARE(store_->key(id, 1, 240, 150), k);
    }

    // colour, Mode, Amount and transparency picks and unsaved preset edits
    // move no tile's key: a tile is the theme as saved, in its own colours
    void aPickMovesNoKey() {
        themes_->setActive(QStringLiteral("modern"));
        const QStringList ids = shippedThemes({QStringLiteral("modern"), QStringLiteral("gel"), QStringLiteral("hifi"), QStringLiteral("raw"),
                                               QStringLiteral("swiss")});
        const QString style = QStringLiteral("variant:window:bi-win-rounded");
        QStringList before;
        for (const QString& id : ids) before << store_->key(id, 1, 0, 0);
        const QString styleKey = store_->key(style, 1, 200, 84);
        const auto same = [&] {
            for (int i = 0; i < ids.size(); ++i)
                if (store_->key(ids[i], 1, 0, 0) != before[i]) return false;
            return store_->key(style, 1, 200, 84) == styleKey;
        };
        themes_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QVERIFY(same());
        themes_->setColourMode(QStringLiteral("dark"));
        QVERIFY(same());
        themes_->setColourMode(QStringLiteral("light"));
        themes_->pickColour(QStringLiteral("light"), QStringLiteral("light-blue"));
        QVERIFY(same());
        settings_->uiSet(QStringLiteral("transparencyAmount"), 0.5);
        QVERIFY(same());
        themes_->pickTransparency(QStringLiteral("frosted"));
        QVERIFY(same());
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#00ffff"));
        QVERIFY(same());
        themes_->discard();
        themes_->pickTransparency(QStringLiteral("solid"));
        settings_->uiSet(QStringLiteral("transparencyAmount"), 1.0);
        themes_->setColourMode(QStringLiteral("auto"));
    }

    // a theme's key is the same worn or not, and in any preset it is worn in
    void aWornThemeKeepsItsKey() {
        themes_->setActive(QStringLiteral("modern"));
        const QString gel = store_->key(QStringLiteral("gel"), 1, 0, 0);
        const QString modern = store_->key(QStringLiteral("modern"), 1, 0, 0);
        themes_->setActive(QStringLiteral("gel"));
        QCOMPARE(store_->key(QStringLiteral("gel"), 1, 0, 0), gel);
        themes_->pickColour(QStringLiteral("light"), QStringLiteral("grape"));
        QCOMPARE(store_->key(QStringLiteral("gel"), 1, 0, 0), gel);
        QCOMPARE(store_->key(QStringLiteral("modern"), 1, 0, 0), modern);
        themes_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->key(QStringLiteral("gel"), 1, 0, 0), gel);
    }

    // a theme whose default is the desktop's colours is drawn in its other
    // default: a desktop palette change moves no key
    void aDesktopDefaultTileIgnoresTheDesktop() {
        themes_->setActive(QStringLiteral("modern"));
        const QString style = QStringLiteral("variant:window:bi-win-rounded");
        const QString tile = store_->key(QStringLiteral("modern"), 1, 0, 0), pic = store_->key(style, 1, 200, 84);
        const QPalette was = QGuiApplication::palette();
        QPalette p = was;
        p.setColor(QPalette::Highlight, QColor(0x20, 0xa0, 0x60));
        p.setColor(QPalette::Window, QColor(0xf4, 0xf0, 0xe8));
        p.setColor(QPalette::WindowText, QColor(0x20, 0x18, 0x10));
        p.setColor(QPalette::Base, QColor(0xff, 0xff, 0xf8));
        QGuiApplication::setPalette(p);
        QCoreApplication::processEvents();
        QCOMPARE(store_->key(QStringLiteral("modern"), 1, 0, 0), tile);
        QCOMPARE(store_->key(style, 1, 200, 84), pic);
        // Modern's tile is its Dark preset worn, the desktop accent at Dark's own
        p = was;
        p.setColor(QPalette::Highlight, QColor(0xcc, 0x33, 0x33));
        QGuiApplication::setPalette(p);
        QCoreApplication::processEvents();
        themes_->setColourMode(QStringLiteral("dark"));
        themes_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        QCoreApplication::processEvents();
        const QVariantMap tilePal = themes_->themeSaved(QStringLiteral("modern")).value("palette").toMap();
        const QVariantMap worn = themes_->themeResolved(QStringLiteral("modern")).value("palette").toMap();
        // a stack's `@flat` is the colour it composites to, cached on the worn palette only
        const auto unflat = [](QVariant v) {
            if (v.typeId() == QMetaType::QVariantMap) { QVariantMap m = v.toMap(); m.remove(QStringLiteral("@flat")); v = m; }
            return v;
        };
        for (auto it = tilePal.constBegin(); it != tilePal.constEnd(); ++it)
            QVERIFY2(unflat(worn.value(it.key())) == unflat(it.value()), qPrintable(it.key()));
        QGuiApplication::setPalette(was);
        QCoreApplication::processEvents();
        themes_->setColourMode(QStringLiteral("auto"));
    }

    // a style's picture is kept per worn theme: wearing a theme again shows its pictures unbaked
    void aStylePictureIsKeptPerWornTheme() {
        const QString style = QStringLiteral("variant:window:bi-win-squared");
        QImage pic(200, 84, QImage::Format_RGB32);
        pic.fill(Qt::red);
        themes_->setActive(QStringLiteral("modern"));
        const QString onModern = store_->key(style, 1, 200, 84);
        QVERIFY(store_->save(style, onModern, pic));
        themes_->setActive(QStringLiteral("gel"));
        const QString onGel = store_->key(style, 1, 200, 84);
        QVERIFY(onGel != onModern);
        QVERIFY(store_->save(style, onGel, pic));
        themes_->setActive(QStringLiteral("modern"));
        QVERIFY(store_->has(onModern));
        QCOMPARE(store_->urlFor(style, 1, 200, 84), QStringLiteral("image://preview/") + onModern);
        // a picture begun under one theme is kept under it, whatever is worn when it lands
        const QString hifi = QStringLiteral("variant:window:bi-win-framed@hifi");
        QVERIFY(store_->save(QStringLiteral("variant:window:bi-win-framed"), QString(32, QLatin1Char('d')), pic, hifi));
        QVERIFY(store_->has(QString(32, QLatin1Char('d'))));
        QVERIFY(store_->urlFor(QStringLiteral("variant:window:bi-win-framed"), 1, 200, 84).isEmpty());
    }

    // a tile written once is found by the next start, and releasing memory drops only decoded images
    void aTileIsKeptAcrossStartsAndReleases() {
        themes_->setActive(QStringLiteral("modern"));
        const QString key = store_->key(QStringLiteral("hifi"), 1, 0, 0);
        QImage tile(PreviewStore::kTileW, PreviewStore::kTileH, QImage::Format_RGB32);
        tile.fill(QColor(40, 80, 120));
        QVERIFY(store_->save(QStringLiteral("hifi"), key, tile));
        QCOMPARE(store_->image(key, QSize(96, 60)).pixelColor(48, 30), QColor(40, 80, 120));
        store_->release();
        QVERIFY(store_->has(key));
        QCOMPARE(store_->urlFor(QStringLiteral("hifi"), 2, 216, 135), QStringLiteral("image://preview/") + key);
        QCOMPARE(store_->image(key, QSize(96, 60)).pixelColor(48, 30), QColor(40, 80, 120));
        PreviewStore next(themes_);
        QCOMPARE(next.key(QStringLiteral("hifi"), 1, 0, 0), key);
        QVERIFY(next.has(key));
        QCOMPARE(next.urlFor(QStringLiteral("hifi"), 2, 216, 135), QStringLiteral("image://preview/") + key);
    }

    // a theme's values are resolved again only when what they read moves: another
    // theme's save or rename, an edit or a pick leaves its key cached; Hi-Fi costs 46-91 ms
    void aKeyIsResolvedOnceUntilItsThemeMoves() {
        themes_->setActive(QStringLiteral("modern"));
        const QString hifi = store_->key(QStringLiteral("hifi"), 1, 0, 0);
        const int n = store_->resolvedCount();
        QCOMPARE(store_->key(QStringLiteral("hifi"), 1, 0, 0), hifi);
        QCOMPARE(store_->resolvedCount(), n);
        // an edit, a pick, an arrangement, another theme saved and renamed
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#00ffff"));
        themes_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QVariantMap doc = themes_->layoutDoc(QStringLiteral("centre"));
        doc[QStringLiteral("centreScrub")] = QStringLiteral("edge");
        themes_->setLayoutOverride(QStringLiteral("barNp"), doc);
        const QString other = themes_->saveThemeAs(QStringLiteral("Other"), {});
        QVERIFY(!other.isEmpty());
        themes_->renameTheme(other, QStringLiteral("Other 2"));
        QCOMPARE(store_->key(QStringLiteral("hifi"), 1, 0, 0), hifi);
        QCOMPARE(store_->resolvedCount(), n);
        // the profile's size is in every tile
        const double was = settings_->uiGet(QStringLiteral("uiScale"), 1.0).toDouble();
        settings_->uiSet(QStringLiteral("uiScale"), was + 0.25);
        store_->key(QStringLiteral("hifi"), 1, 0, 0);
        QCOMPARE(store_->resolvedCount(), n + 1);
        settings_->uiSet(QStringLiteral("uiScale"), was);
        QCOMPARE(store_->key(QStringLiteral("hifi"), 1, 0, 0), hifi);
        themes_->setActive(QStringLiteral("modern"));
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

    // a picture asks the sidecar nothing, its title bar's account menu included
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

    // a tile's pictures are never filtered: Swiss's media filter would ask for image://thumb/mf/…,
    // a provider the scene does not have
    void aTilesPicturesAreNotFiltered() {
        SKIP_UNLESS_SHIPPED("swiss");
        QTest::failOnWarning(QRegularExpression(QStringLiteral("Invalid image provider")));
        const bool ok = baker_->bakeNow(QStringLiteral("swiss"), 1, 240, 150);
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(ok);
    }

    // the scene plays its own still track: the app's player is neither read nor moved
    void aBakeLeavesTheAppsPlayerAlone() {
        PlayerState app;
        engine_->rootContext()->setContextProperty("PlayerState", &app);
        PreviewBaker baker(engine_, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance/ThemePreview.qml")),
                           themes_, store_);
        const bool ok = baker.bakeNow(QStringLiteral("modern"), 1, 0, 0);
        engine_->rootContext()->setContextProperty("PlayerState", QVariant());
        if (!baker.available()) QSKIP("no GL context here");
        QVERIFY(ok);
        QVERIFY(!app.hasTrack());
        QCOMPARE(app.view(), int(PlayerState::Home));
        const QImage img(store_->pathFor(store_->key(QStringLiteral("modern"), 1, 0, 0)));
        QCOMPARE(img.size(), QSize(PreviewStore::kTileW, PreviewStore::kTileH));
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
        // the factory answers the size; its picture is what the store decodes for it
        auto picture = [&](const QSize& asked) {
            std::unique_ptr<QQuickTextureFactory> f(provider.requestTexture(key, &size, asked));
            if (!f) return QImage();
            const QImage img = store_->image(key, asked.isValid() ? asked : QSize());
            return f->textureSize() == img.size() ? img : QImage();
        };
        const QImage small = picture(QSize(400, 250));
        QCOMPARE(size, QSize(400, 250));
        QCOMPARE(small.size(), QSize(400, 250));
        const QRgb a = small.pixel(200, 125), b = onDisk.pixel(480, 300);
        QVERIFY(qAbs(qRed(a) - qRed(b)) <= 24 && qAbs(qGreen(a) - qGreen(b)) <= 24 && qAbs(qBlue(a) - qBlue(b)) <= 24);
        QCOMPARE(picture({}).size(), onDisk.size());
        QCOMPARE(size, onDisk.size());
        // the file renamed away: still answered from memory
        QVERIFY(QFile::rename(store_->pathFor(key), store_->pathFor(key) + QStringLiteral(".away")));
        QVERIFY(!picture(QSize(400, 250)).isNull());
        // released: read from the file again
        store_->release();
        QVERIFY(picture(QSize(400, 250)).isNull());
        QVERIFY(QFile::rename(store_->pathFor(key) + QStringLiteral(".away"), store_->pathFor(key)));
        // in the format a texture takes as it is
        const QImage::Format f = picture(QSize(400, 250)).format();
        QVERIFY(f == QImage::Format_ARGB32_Premultiplied || f == QImage::Format_RGB32);
        QVERIFY(!provider.requestTexture(QStringLiteral("nosuchkey"), &size, {}));
    }

    // Uploaded once per window and shared: the decoded copy goes with the upload, a
    // second tile of the same theme takes the same texture, and release() lets it go.
    void aTileIsUploadedOnceAndItsPictureDropped() {
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(baker_->bakeNow(QStringLiteral("hifi"), 2, 200, 125));
        const QString key = store_->key(QStringLiteral("hifi"), 1, 0, 0);
        store_->release();
        QQuickWindow win;
        win.resize(200, 120);
        win.show();
        if (!QTest::qWaitForWindowExposed(&win)) QSKIP("no window exposed");
        PreviewImageProvider provider(store_);
        QSize size;
        std::unique_ptr<QQuickTextureFactory> f(provider.requestTexture(key, &size, QSize(400, 250)));
        QVERIFY(f);
        QCOMPARE(store_->heldBytes(), 0);   // nothing decoded for a sized request
        std::unique_ptr<QSGTexture> one(f->createTexture(&win));
        QVERIFY(one);
        QCOMPARE(one->textureSize(), QSize(400, 250));
        QCOMPARE(store_->heldBytes(), 0);   // uploaded: the decoded picture went
        QVERIFY(f->image().isNull());       // and asking for it reads no file
        std::unique_ptr<QQuickTextureFactory> g(provider.requestTexture(key, &size, QSize(400, 250)));
        std::unique_ptr<QSGTexture> two(g->createTexture(&win));
        QCOMPARE(two->comparisonKey(), one->comparisonKey());
        QCOMPARE(store_->heldBytes(), 0);   // no second decode
        store_->release();
        QCOMPARE(one->textureSize(), QSize(400, 250));   // a shown tile keeps its texture
    }

    // a theme shown again signals nothing; a moved setting signals the settings only
    void aShowSignalsOnlyWhatMoved() {
        PreviewBackend backend(themes_);
        QSignalSpy settings(&backend, &PreviewBackend::settingsChanged), palette(&backend, &PreviewBackend::paletteChanged);
        QVariantMap r = themes_->themeResolved(QStringLiteral("modern"));
        const QVariantMap own = themes_->savedOwnKeys(QStringLiteral("modern"));
        backend.show(r, own);
        QCOMPARE(settings.count(), 1);
        QCOMPARE(palette.count(), 1);
        backend.show(r, own);
        QCOMPARE(settings.count(), 1);
        QCOMPARE(palette.count(), 1);
        QVariantMap s = r.value("settings").toMap();
        s["windowRadius"] = s.value("windowRadius").toInt() + 3;
        r["settings"] = s;
        backend.show(r, own);
        QCOMPARE(settings.count(), 2);
        QCOMPARE(palette.count(), 1);
    }
    // a tile knows which keys its theme sets, as the app does (Raw's own tabHeight)
    void aTileKnowsItsThemesOwnKeys() {
        SKIP_UNLESS_SHIPPED("raw");
        PreviewBackend backend(themes_);
        backend.show(themes_->themeSaved(QStringLiteral("raw")), themes_->savedOwnKeys(QStringLiteral("raw")));
        QCOMPARE(backend.ownSettingKeys().value("tabHeight").toBool(), true);
        QVERIFY(!backend.ownSettingKeys().contains("motion"));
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
        // colours saved over a copy are one more preset beside its default: a window edit changes the tile
        themes_->setThemeSetting(QStringLiteral("windowRadius"), 3);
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

    // a theme's mediaFilter (grey / tint / dither) visibly filters the sample art in its baked tile
    void aThemeMediaFilterShowsInItsBakedTile() {
        themes_->setActive(QStringLiteral("modern"));
        themes_->setThemeSetting(QStringLiteral("mediaFilter"), QVariant());
        const QString plain = themes_->saveThemeAs(QStringLiteral("Plain Preview"), {});
        themes_->setThemeSetting(QStringLiteral("mediaFilter"),
            QVariantMap{{"layers", QVariantList{QVariantMap{{"source", "grey"}}}},
                        {"on", QVariantList{"art"}}, {"onv", 2}});
        const QString filtered = themes_->saveThemeAs(QStringLiteral("Grey Preview"), {});
        QVERIFY(!plain.isEmpty() && !filtered.isEmpty());
        if (!baker_->bakeNow(plain, 1, 216, 135)) QSKIP("no GL context for preview bake");
        QVERIFY(baker_->bakeNow(filtered, 1, 216, 135));
        const QImage imgPlain = store_->image(store_->key(plain, 1, 216, 135));
        const QImage imgFiltered = store_->image(store_->key(filtered, 1, 216, 135));
        QVERIFY(!imgPlain.isNull() && !imgFiltered.isNull());
        QCOMPARE(imgPlain.size(), imgFiltered.size());
        // Sample the middle card-art band: plain art has colour saturation; grey filter removes it
        int colouredPlain = 0, colouredFiltered = 0;
        for (int y = imgPlain.height() * 45 / 100; y < imgPlain.height() * 68 / 100; y += 2) {
            for (int x = imgPlain.width() * 8 / 100; x < imgPlain.width() * 92 / 100; x += 2) {
                const QColor a = imgPlain.pixelColor(x, y), b = imgFiltered.pixelColor(x, y);
                if (std::max({a.red(), a.green(), a.blue()}) - std::min({a.red(), a.green(), a.blue()}) > 24) ++colouredPlain;
                if (std::max({b.red(), b.green(), b.blue()}) - std::min({b.red(), b.green(), b.blue()}) > 24) ++colouredFiltered;
            }
        }
        QVERIFY2(colouredPlain > 500, qPrintable(QStringLiteral("plain preview art lacked colour: %1").arg(colouredPlain)));
        QVERIFY2(colouredFiltered < colouredPlain / 3,
                 qPrintable(QStringLiteral("mediaFilter grey did not desaturate preview art: plain=%1 filtered=%2")
                            .arg(colouredPlain).arg(colouredFiltered)));
        themes_->setActive(QStringLiteral("modern"));
    }

    // bakes leave nothing in the shared temp folder: it outlives melo and every user shares it
    void aBakeLeavesNothingInTemp() {
        themes_->setActive(QStringLiteral("modern"));
        themes_->setThemeSetting(QStringLiteral("mediaFilter"),
            QVariantMap{{"layers", QVariantList{QVariantMap{{"source", "grey"}}}},
                        {"on", QVariantList{"art"}}, {"onv", 2}});
        const QString id = themes_->saveThemeAs(QStringLiteral("Temp Preview"), {});
        QVERIFY(!id.isEmpty());
        if (!baker_->bakeNow(id, 1, 216, 135)) QSKIP("no GL context for preview bake");
        const QStringList left = QDir(tmp_.path()).entryList({QStringLiteral("melo*")}, QDir::AllEntries | QDir::NoDotAndDotDot);
        QVERIFY2(left.isEmpty(), qPrintable("left in temp: " + left.join(", ")));
        themes_->setActive(QStringLiteral("modern"));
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
