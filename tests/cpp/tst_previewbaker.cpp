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

    void keyMovesWithARoleAndTheSize() {
        themes_->setActive(QStringLiteral("dark-default"));
        const QString k1 = store_->key(QStringLiteral("dark-default"), 1, 240, 150);
        QCOMPARE(store_->key(QStringLiteral("dark-default"), 1, 240, 150), k1);
        QVERIFY(store_->key(QStringLiteral("dark-default"), 1, 216, 135) != k1);
        QVERIFY(store_->key(QStringLiteral("dark-default"), 1.9, 240, 150) != k1);
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#ff00ff"));
        QVERIFY(store_->key(QStringLiteral("dark-default"), 1, 240, 150) != k1);
        themes_->discard();
        QCOMPARE(store_->key(QStringLiteral("dark-default"), 1, 240, 150), k1);
        // another theme's key does not move with the worn one's edits
        const QString l1 = store_->key(QStringLiteral("light"), 1, 240, 150);
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#00ffff"));
        QCOMPARE(store_->key(QStringLiteral("light"), 1, 240, 150), l1);
        themes_->discard();
    }

    // a theme left with edits is pictured as its file has it, and worn again
    // it draws that; a setting edit moves the worn theme's key too
    void aThemeLeftDropsItsEditsFromItsKey() {
        themes_->setActive(QStringLiteral("dark-default"));
        const QString plain = store_->key(QStringLiteral("dark-default"), 1, 240, 150);
        const int gen = store_->generation();
        themes_->setThemeSetting(QStringLiteral("windowRadius"), 23);
        QCOMPARE(themes_->settings().value(QStringLiteral("windowRadius")).toInt(), 23);
        const QString radius = store_->key(QStringLiteral("dark-default"), 1, 240, 150);
        QVERIFY(radius != plain);
        themes_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#ff00ff"));
        QVERIFY(store_->key(QStringLiteral("dark-default"), 1, 240, 150) != radius);
        themes_->setActive(QStringLiteral("light"));
        QCOMPARE(store_->key(QStringLiteral("dark-default"), 1, 240, 150), plain);
        QVERIFY(store_->generation() != gen);   // the tiles ask again
        themes_->setActive(QStringLiteral("dark-default"));
        QCOMPARE(store_->key(QStringLiteral("dark-default"), 1, 240, 150), plain);
    }

    // a picture asks the sidecar nothing: its title bar's account menu did, at every build
    void aBakeAsksTheSidecarNothing() {
        const bool ok = baker_->bakeNow(QStringLiteral("dark-default"), 1, 240, 150);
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
        const bool ok = baker_->bakeNow(QStringLiteral("dark-default"), 1, 240, 150);
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(ok);
        const QString path = store_->pathFor(store_->key(QStringLiteral("dark-default"), 1, 240, 150));
        QVERIFY(QFile::exists(path));
        QVERIFY(path.startsWith(dir_.path()));   // under the config given, nowhere else
        const QImage img(path);
        QCOMPARE(img.size(), QSize(240, 150));
        QVERIFY(qAlpha(img.pixel(120, 75)) > 0);
        QVERIFY(!store_->urlFor(QStringLiteral("dark-default"), 1, 240, 150).isEmpty());
        // Light and Dark are different pictures
        QVERIFY(baker_->bakeNow(QStringLiteral("light"), 1, 240, 150));
        const QImage light(store_->pathFor(store_->key(QStringLiteral("light"), 1, 240, 150)));
        QVERIFY(light.pixel(120, 75) != img.pixel(120, 75) || light.pixel(30, 20) != img.pixel(30, 20));
    }

    // a size or scale not baked yet shows the theme's image at the size it has,
    // never nothing; another theme's image never stands in
    void anotherSizeShowsTheImageItHas() {
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(baker_->bakeNow(QStringLiteral("dark-default"), 1, 240, 150));
        const QString have = QStringLiteral("image://preview/") + store_->key(QStringLiteral("dark-default"), 1, 240, 150);
        QCOMPARE(store_->urlFor(QStringLiteral("dark-default"), 1.9, 216, 135), have);
        QVERIFY(store_->urlFor(QStringLiteral("midnight-blue"), 1.9, 216, 135).isEmpty());
    }

    // a bake is held decoded: the provider answers without reading the file
    void aBakeIsHeldDecoded() {
        if (!baker_->available()) QSKIP("no GL context here");
        QVERIFY(baker_->bakeNow(QStringLiteral("light"), 1, 200, 125));
        const QString key = store_->key(QStringLiteral("light"), 1, 200, 125);
        const QImage onDisk(store_->pathFor(key));
        PreviewImageProvider provider(store_);
        QSize size;
        const QImage first = provider.requestImage(key, &size, {});
        QCOMPARE(size, QSize(200, 125));
        QCOMPARE(first.size(), onDisk.size());
        const QRgb a = first.pixel(100, 62), b = onDisk.pixel(100, 62);
        QVERIFY(qAbs(qRed(a) - qRed(b)) <= 2 && qAbs(qGreen(a) - qGreen(b)) <= 2 && qAbs(qBlue(a) - qBlue(b)) <= 2);
        // the file renamed away: still answered from memory
        QVERIFY(QFile::rename(store_->pathFor(key), store_->pathFor(key) + QStringLiteral(".away")));
        QVERIFY(!provider.requestImage(key, &size, {}).isNull());
        QVERIFY(QFile::rename(store_->pathFor(key) + QStringLiteral(".away"), store_->pathFor(key)));
        QVERIFY(provider.requestImage(QStringLiteral("nosuchkey"), &size, {}).isNull());
    }

    // a theme shown again signals nothing; a moved setting signals the settings only
    void aShowSignalsOnlyWhatMoved() {
        PreviewBackend backend(themes_);
        QSignalSpy settings(&backend, &PreviewBackend::settingsChanged), palette(&backend, &PreviewBackend::paletteChanged);
        QVariantMap r = themes_->themeResolved(QStringLiteral("dark-default"));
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
        themes_->setActive(QStringLiteral("dark-default"));
        const QString before = store_->pathFor(store_->key(QStringLiteral("dark-default"), 1, 240, 150));
        QVERIFY(QFile::exists(before));
        themes_->setPaletteColor(QStringLiteral("window"), QStringLiteral("#402040"));
        QVERIFY(baker_->bakeNow(QStringLiteral("dark-default"), 1, 240, 150));
        const QString after = store_->pathFor(store_->key(QStringLiteral("dark-default"), 1, 240, 150));
        QVERIFY(after != before);
        QVERIFY(QFile::exists(after));
        QVERIFY(!QFile::exists(before));
        themes_->discard();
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
