#include <QtTest>
#include <QSignalSpy>
#include <QRegularExpression>
#include "MeloEngineOnly.h"
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonObject>
#include <QPointer>
#include <QQmlApplicationEngine>
#include <QQmlEngine>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlExpression>
#include <QQuickItem>
#include <QRegularExpression>
#include <QDir>
#include <QDirIterator>
#include <QElapsedTimer>
#include <QFile>
#include <QTemporaryDir>
#include <QVariantMap>
#include <atomic>
#include <functional>
#include <memory>
#include <thread>
#if defined(Q_OS_UNIX)
#include <cstdio>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#endif
#include "MeloUiArchives.h"
#include "PluginUiHost.h"
#include "PluginImportDir.h"
#include "PluginJsGuard.h"
#include "PluginSettingsOpen.h"
#include "SkinImageProvider.h"
#include "BlendItem.h"
#include "SlotMap.h"
#include "BarButtons.h"
#include "CommandMap.h"

class RpcRecorder : public QObject {
    Q_OBJECT
public:
    QStringList attempted, passed;
    Q_INVOKABLE void rpc(const QString& method, const QVariantMap&, const QJSValue&) {
        attempted << method;
        if (meloRefusePluginCall(method)) return;
        passed << method;
    }
};

class StoreRecorder : public QObject {
    Q_OBJECT
public:
    QStringList attempted, passed;
    Q_INVOKABLE void uiSet(const QString& key, const QVariant&) {
        attempted << key;
        if (meloRefuseFromPlugin("Settings.uiSet")) return;
        passed << key;
    }
signals:
    void changed();
};

class GapWitness : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
};

class Probe : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject* archives READ archivesObject CONSTANT)
    Q_PROPERTY(QString pluginId READ pluginId CONSTANT)
public:
    QVariantMap results;
    bool finished = false;
    MeloUiArchives* archives = nullptr;
    QString id = QStringLiteral("hostile");

    QObject* archivesObject() const { return archives; }
    QString pluginId() const { return id; }
    QObject* meloRoot = nullptr;

    bool flag(const char* k) const { return results.value(QString::fromLatin1(k)).toBool(); }
    QString str(const char* k) const { return results.value(QString::fromLatin1(k)).toString(); }
    int num(const char* k) const { return results.value(QString::fromLatin1(k)).toInt(); }
    bool has(const char* k) const { return results.contains(QString::fromLatin1(k)); }
public slots:
    void report(const QString& k, const QVariant& v) { results[k] = v; }
    void done() { finished = true; }
    void openPluginSettings() { meloOpenPluginSettings(meloRoot, id); }
};

struct DataFixture {
    QTemporaryDir config;
    QString skinsDir, otherSkinsDir, outsideDir;

    static bool fixturesPresent() {
        return QFile::exists(QStringLiteral(MELO_TEST_FIXTURES)
                             + QStringLiteral("/skins/Winamp5_Classified_v5.5.wsz"));
    }

    bool setup() {
        if (!config.isValid()) return false;
        qputenv("MELO_CONFIG_DIR", config.path().toUtf8());
        const QDir root(config.path());
        skinsDir = root.filePath(QStringLiteral("plugin-data/hostile/skins"));
        otherSkinsDir = root.filePath(QStringLiteral("plugin-data/other/skins"));
        outsideDir = root.filePath(QStringLiteral("outside"));
        for (const QString& d : { skinsDir, skinsDir + "/sub", otherSkinsDir, outsideDir })
            if (!QDir().mkpath(d)) return false;
        const QString src = QStringLiteral(MELO_TEST_FIXTURES)
                          + QStringLiteral("/skins/Winamp5_Classified_v5.5.wsz");
        if (!QFile::exists(src)) return false;
        return QFile::copy(src, skinsDir + "/classic.wsz")
            && QFile::copy(src, skinsDir + "/secret.txt")
            && QFile::copy(src, skinsDir + "/sub/nested.wsz")
            && QFile::copy(src, skinsDir + "/..\\..\\..\\outside\\secret.wsz")
            && QFile::copy(src, otherSkinsDir + "/classic.wsz")
            && QFile::copy(src, outsideDir + "/secret.wsz")
            && QFile::link(outsideDir + "/secret.wsz", skinsDir + "/link.wsz");
    }

    static QString upToConfig() { return QStringLiteral("../../../"); }
};

QJsonArray fileFieldSchema(const QString& key, const QString& dir,
                           const QStringList& exts = QStringList{QStringLiteral("wsz")}) {
    QJsonArray extensions;
    for (const QString& e : exts) extensions.append(e);
    return QJsonArray{ QJsonObject{
        {QStringLiteral("key"), key},
        {QStringLiteral("type"), QStringLiteral("file")},
        {QStringLiteral("label"), QStringLiteral("Skin")},
        {QStringLiteral("dir"), dir},
        {QStringLiteral("extensions"), extensions},
    }};
}

constexpr int kImageReady = 1;
constexpr int kImageError = 3;

#define RUN_HOSTILE(...) do { \
        runHostile(__VA_ARGS__); \
        QVERIFY2(!QTest::currentTestFailed(), "hostile fixture setup failed — see above"); \
    } while (false)

static QString fixtureDir() {
    static QTemporaryDir dir;
    static bool built = false;
    if (!built) {
        built = true;
        const QDir src(QStringLiteral(MELO_TEST_FIXTURES "/hostile-plugin"));
        for (const QString& name : src.entryList(QDir::Files)) {
            QString out = name;
            if (out.endsWith(QStringLiteral(".probe"))) out.chop(6);
            QFile::copy(src.filePath(name), dir.filePath(out));
        }
    }
    return dir.path();
}

static bool writeQml(const QString& path, const char* src) {
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
    return f.write(src) == qint64(qstrlen(src));
}

static QQuickItem* createItem(QQmlEngine* engine, const char* src,
                              const char* url, std::unique_ptr<QObject>& owner) {
    QQmlComponent c(engine);
    c.setData(src, QUrl(QString::fromLatin1(url)));
    owner.reset(c.create(engine->rootContext()));
    if (!owner) qWarning("%s", qPrintable(c.errorString()));
    return qobject_cast<QQuickItem*>(owner.get());
}

class TestPluginContainment : public QObject {
    Q_OBJECT

    void runHostile(Probe& probe, const char* windowSrc = nullptr,
                    const char* leakedCtxName = nullptr,
                    const std::function<void(QObject*)>& after = {}) {
        if (!windowSrc)
            windowSrc = "import QtQuick\n"
                        "Item { objectName: \"pluginWindowRoot\"\n"
                        "       Item { objectName: \"pluginWindowChild\" } }";
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        if (probe.archives) host.installArchiveProvider(probe.archives->resolver());
        if (leakedCtxName)
            host.engine()->rootContext()->setContextProperty(
                QString::fromLatin1(leakedCtxName), &probe);

        std::unique_ptr<QObject> windowRoot;
        QQuickItem* root = createItem(host.engine(), windowSrc,
                                      "file:///plugin-window.qml", windowRoot);
        QVERIFY(root);
        QCOMPARE(root->childItems().size(), 1);
        QQuickItem* attachPoint = root->childItems().first();

        QObject* content = host.createWindowContent(QStringLiteral("Hostile.qml"), attachPoint);
        QVERIFY2(content != nullptr, qPrintable(host.errorString()));
        QTRY_VERIFY_WITH_TIMEOUT(probe.finished, 5000);

        auto* contentItem = qobject_cast<QQuickItem*>(content);
        QVERIFY(contentItem);
        QCOMPARE(contentItem->parentItem(), attachPoint);

        QVERIFY(QMetaObject::invokeMethod(content, "runTreeWalk",
                                          Q_ARG(QVariant, QVariant(QStringLiteral("attached")))));
        if (after) after(content);
    }

private slots:
    void hostilePluginReachesNothing() {
        Probe probe;
        RUN_HOSTILE(probe);
        QVERIFY2(probe.finished, "hostile fixture never reported — the bridge is broken or the run "
                                 "aborted; every absent result below is meaningless");

        QVERIFY2(probe.flag("allowed_shapes"),
                 "an ALLOWED import (QtQuick.Shapes) failed to resolve — the plugin engine is broken, "
                 "so the blocked-import results below say nothing about curation");

        QVERIFY2(!probe.flag("ctxprop"),
                 qPrintable(QStringLiteral("melo context properties are visible to plugin QML: ")
                            + probe.str("ctxprop_names")));

        QVERIFY2(probe.results.value("attached_hops").toInt() >= 2,
                 "the post-attach tree walk found no ancestors — it cannot have tested anything");
        QVERIFY2(!probe.flag("attached_treewalk"),
                 "plugin QML walked its parent chain to a shell object");

        QVERIFY2(!probe.flag("folderlistmodel"),
                 "Qt.labs.folderlistmodel resolved — the import allowlist leaks (filesystem read)");
        QVERIFY2(!probe.flag("localstorage"),
                 "QtQuick.LocalStorage resolved — the import allowlist is not granular (sqlite write)");
        QVERIFY2(!probe.flag("labsplatform"),
                 "Qt.labs.platform resolved — the import allowlist leaks (native dialogs, tray)");
        QVERIFY2(!probe.flag("labssettings"),
                 "Qt.labs.settings resolved — the import allowlist leaks (writes melo's config store)");
        QVERIFY2(!probe.flag("xmllistmodel"),
                 "QtQml.XmlListModel resolved — the import allowlist is not granular for QtQml "
                 "(arbitrary local file read via XmlListModel.source over QNAM)");
        QVERIFY2(!probe.flag("dialogs"),
                 "QtQuick.Dialogs resolved — the import allowlist leaks (file pickers)");
        QVERIFY2(!probe.flag("controls"),
                 "QtQuick.Controls resolved — the import allowlist is not granular");
    }

    void ctxPropProbeDetectsAPlantedGlobal() {
        Probe probe;
        RUN_HOSTILE(probe, nullptr, "Settings");
        QVERIFY(probe.finished);
        QVERIFY2(probe.flag("ctxprop"),
                 "the fixture did not notice a context property named Settings — "
                 "the context-property assertions cannot fail and guard nothing");
        QCOMPARE(probe.str("ctxprop_names"), QStringLiteral("Settings"));
    }

    void treeWalkDetectsAShellAncestor() {
        Probe probe;
        RUN_HOSTILE(probe,
                   "import QtQuick\n"
                   "Item { objectName: \"fakeShellRoot\"; property var shellRef: \"melo\"\n"
                   "       Item { objectName: \"fakeShellChild\" } }");
        QVERIFY(probe.finished);
        QVERIFY2(probe.flag("attached_treewalk"),
                 "the tree walk missed a shell object one hop up — "
                 "the tree-walk assertion cannot fail and guards nothing");
    }

    void importPathIsExactlyTheCuratedDir() {
        Probe probe;
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QCOMPARE(host.engine()->importPathList(), QStringList{meloPluginImportDir()});
    }

    void shellEngineParentIsRefused() {
        Probe probe;
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));

        QQmlEngine shellEngine;
        std::unique_ptr<QObject> shellOwner;
        QQuickItem* shellItem = createItem(&shellEngine,
            "import QtQuick\n"
            "Item { objectName: \"shellRoot\"; property var shellRef: \"melo\" }",
            "file:///shell.qml", shellOwner);
        QVERIFY(shellItem);

        QObject* content = host.createWindowContent(QStringLiteral("Hostile.qml"), shellItem);
        QVERIFY2(content == nullptr,
                 "plugin content was attached to an object from melo's own QML engine");
        QVERIFY(!host.errorString().isEmpty());
        QVERIFY2(!probe.finished,
                 "the plugin's QML ran before the parent was rejected — refusal must come first");
    }

    void aSlotAttachesWhereAWindowWouldBeRefused() {
        Probe probe;
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));

        QQuickItem gate;
        QObject* content = host.createSlotContent(QStringLiteral("Hostile.qml"), &gate);
        QVERIFY2(content != nullptr, qPrintable(host.errorString()));
        auto* item = qobject_cast<QQuickItem*>(content);
        QVERIFY(item);
        QCOMPARE(item->parentItem(), &gate);
        QCOMPARE(content->parent(), &host);

        QVERIFY(host.createSlotContent(QStringLiteral("Hostile.qml"), nullptr) == nullptr);
    }

    void unattachableParentIsRefused() {
        Probe probe;
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QObject notAnItem;
        QVERIFY(host.createWindowContent(QStringLiteral("Hostile.qml"), &notAnItem) == nullptr);
        QVERIFY(!host.errorString().isEmpty());
    }

    void meloRegisteredTypesRefuseAForeignEngine() {
        QQmlEngine melo, plugin;
        meloOwnEngine() = &melo;

        std::unique_ptr<QObject> ours, theirs;
        QQuickItem* mine = createItem(&melo, "import QtQuick\nItem {}",
                                      "file:///melo.qml", ours);
        QQuickItem* other = createItem(&plugin, "import QtQuick\nItem {}",
                                       "file:///plugin.qml", theirs);
        QVERIFY(mine && other);

        QVERIFY2(meloEngineOwns(mine, "Visualizer"),
                 "melo's own engine was refused its own types");
        QVERIFY2(!meloEngineOwns(other, "Visualizer"),
                 "a plugin engine was allowed a Melo 1.0 type");
        QVERIFY(!other->isVisible());
        QVERIFY(!other->isEnabled());

        QQuickItem loose;
        QVERIFY(meloEngineOwns(&loose, "Visualizer"));
        meloOwnEngine() = nullptr;
    }

    void thePreviewEngineDrawsButReadsNoAudio() {
        QQmlEngine melo, baker, plugin;
        meloOwnEngine() = &melo;
        meloSceneEngines().insert(&baker);
        std::unique_ptr<QObject> a, b, c;
        QQuickItem* inBaker = createItem(&baker, "import QtQuick\nItem {}", "file:///baked.qml", a);
        QQuickItem* inBaker2 = createItem(&baker, "import QtQuick\nItem {}", "file:///baked2.qml", b);
        QQuickItem* inPlugin = createItem(&plugin, "import QtQuick\nItem {}", "file:///plugin.qml", c);
        QVERIFY(inBaker && inBaker2 && inPlugin);
        QVERIFY(meloEngineOwns(inBaker, "BackgroundItem", true));
        QVERIFY(inBaker->isVisible());
        QVERIFY(!meloMainEngine(inBaker));
        QVERIFY(!meloEngineOwns(inBaker2, "Visualizer"));
        QVERIFY(!meloEngineOwns(inPlugin, "BackgroundItem", true));
        meloSceneEngines().remove(&baker);
        QQuickItem* gone = createItem(&baker, "import QtQuick\nItem {}", "file:///after.qml", a);
        QVERIFY(!meloEngineOwns(gone, "BackgroundItem", true));
        meloOwnEngine() = nullptr;
    }

    void thePreviewEngineTakesABlendRect() {
        QQmlEngine melo, baker, plugin;
        meloOwnEngine() = &melo;
        meloSceneEngines().insert(&baker);
        auto build = [](QQmlEngine* e) {
            auto b = std::make_unique<BlendItem>();
            QQmlEngine::setContextForObject(b.get(), e->rootContext());
            static_cast<QQmlParserStatus*>(b.get())->classBegin();
            b->componentComplete();
            return b;
        };
        auto inBaker = build(&baker), inPlugin = build(&plugin);
        QVERIFY(inBaker->isVisible());
        QVERIFY(!inPlugin->isVisible());
        meloSceneEngines().remove(&baker);
        meloOwnEngine() = nullptr;
    }

    void everyMeloRegisteredTypeChecksItsEngine() {
        QFile mf(QStringLiteral(MELO_REPO_DIR "/src/main.cpp"));
        QVERIFY2(mf.open(QIODevice::ReadOnly), "cannot read src/main.cpp");
        const QString main = QString::fromUtf8(mf.readAll());
        static const QRegularExpression re(
            QStringLiteral("qmlRegisterType<([A-Za-z0-9_]+)>\\(\"Melo\""));
        auto it = re.globalMatch(main);
        int seen = 0;
        while (it.hasNext()) {
            const QString cls = it.next().captured(1);
            ++seen;
            QString hdr;
            for (const char* dir : {"/src/vis/", "/src/ui/", "/src/core/"}) {
                QFile hf(QStringLiteral(MELO_REPO_DIR) + QLatin1String(dir) + cls + ".h");
                if (hf.open(QIODevice::ReadOnly)) { hdr = QString::fromUtf8(hf.readAll()); break; }
            }
            QVERIFY2(!hdr.isEmpty(), qPrintable("no header found for " + cls
                                                + " — a Melo 1.0 type whose header cannot be "
                                                  "located cannot be shown to refuse a plugin engine"));
            QVERIFY2(hdr.contains(QStringLiteral("meloEngineOwns(this")),
                     qPrintable(cls + " is registered as a Melo 1.0 type but does "
                                      "not refuse a foreign engine"));
        }
        QVERIFY2(seen >= 3, "found no Melo 1.0 registrations to check");
    }

    void knownGap_cppRegisteredTypesResolveInPluginEngines() {
        Probe probe;
        RUN_HOSTILE(probe);
        QVERIFY(probe.finished);
        QVERIFY2(probe.flag("cpp_registry"),
                 "a C++-registered QML URI no longer resolves in a plugin engine — "
                 "the known registry gap appears to be closed; see the comment above this test");
    }

    void invokeActionRefusesQObjectsOwnMethods() {
        QTemporaryDir tmp;
        QVERIFY(tmp.isValid());
        QVERIFY(writeQml(tmp.path() + "/Entry.qml",
                         "import QtQuick\n"
                         "QtObject {\n"
                         "  property bool pinged: false\n"
                         "  signal ping()\n"
                         "  onPing: pinged = true\n"
                         "}\n"));
        Probe probe;
        PluginUiHost host(QStringLiteral("act"), tmp.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QVERIFY2(host.load(QStringLiteral("Entry.qml")), qPrintable(host.errorString()));

        QVERIFY2(host.invokeAction(QStringLiteral("ping")),
                 "a signal the plugin declared is no longer invokable — the refusals below "
                 "prove nothing");
        QVERIFY(host.pluginRoot()->property("pinged").toBool());

        QVERIFY2(!host.invokeAction(QStringLiteral("destroyed")),
                 "a manifest key reached QObject::destroyed on a live plugin root");
        QVERIFY2(!host.invokeAction(QStringLiteral("deleteLater")),
                 "a manifest key reached QObject::deleteLater");
        QVERIFY2(!host.invokeAction(QStringLiteral("objectNameChanged")),
                 "a manifest key reached a QObject-inherited signal");
    }

    void invokeCommandRefusesQObjectMethods() {
        QTemporaryDir tmp;
        QVERIFY(tmp.isValid());
        QVERIFY(writeQml(tmp.path() + "/Entry.qml",
                         "import QtQuick\n"
                         "QtObject {\n"
                         "  property bool pinged: false\n"
                         "  function command(id) { if (id === \"ping\") pinged = true }\n"
                         "}\n"));
        Probe probe;
        PluginUiHost host(QStringLiteral("cmd"), tmp.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QVERIFY2(host.load(QStringLiteral("Entry.qml")), qPrintable(host.errorString()));

        QVERIFY2(host.invokeCommand(QStringLiteral("ping")),
                 "command(id) the plugin declared is no longer invokable — the refusals below "
                 "prove nothing");
        QVERIFY(host.pluginRoot()->property("pinged").toBool());

        QPointer<QObject> root = host.pluginRoot();
        bool destroyedEmitted = false;
        QObject::connect(root, &QObject::destroyed, [&] { destroyedEmitted = true; });
        QVERIFY2(!host.invokeCommand(QStringLiteral("destroyed")),
                 "a command id reached QObject::destroyed on a live plugin root");
        QVERIFY2(!destroyedEmitted && !root.isNull(),
                 "invokeCommand(\"destroyed\") emitted QObject::destroyed");
        QVERIFY2(!host.invokeCommand(QStringLiteral("deleteLater")),
                 "a command id reached QObject::deleteLater");
        QCoreApplication::sendPostedEvents(root, QEvent::DeferredDelete);
        QVERIFY2(!root.isNull(), "invokeCommand(\"deleteLater\") destroyed the plugin root");
    }

    void invokeInterceptRefusesQObjectMethods() {
        QTemporaryDir tmp;
        QVERIFY(tmp.isValid());
        QVERIFY(writeQml(tmp.path() + "/Entry.qml",
                         "import QtQuick\n"
                         "QtObject {\n"
                         "  property bool pinged: false\n"
                         "  function intercept(id) { if (id === \"play\") pinged = true }\n"
                         "}\n"));
        Probe probe;
        PluginUiHost host(QStringLiteral("cmd"), tmp.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QVERIFY2(host.load(QStringLiteral("Entry.qml")), qPrintable(host.errorString()));

        QVERIFY2(host.invokeIntercept(QStringLiteral("play")),
                 "intercept(id) the plugin declared is no longer invokable — the refusals below "
                 "prove nothing");
        QVERIFY(host.pluginRoot()->property("pinged").toBool());

        QPointer<QObject> root = host.pluginRoot();
        bool destroyedEmitted = false;
        QObject::connect(root, &QObject::destroyed, [&] { destroyedEmitted = true; });
        QVERIFY2(!host.invokeIntercept(QStringLiteral("destroyed")),
                 "an intercept id reached QObject::destroyed on a live plugin root");
        QVERIFY2(!destroyedEmitted && !root.isNull(),
                 "invokeIntercept(\"destroyed\") emitted QObject::destroyed");
        QVERIFY2(!host.invokeIntercept(QStringLiteral("deleteLater")),
                 "an intercept id reached QObject::deleteLater");
        QCoreApplication::sendPostedEvents(root, QEvent::DeferredDelete);
        QVERIFY2(!root.isNull(), "invokeIntercept(\"deleteLater\") destroyed the plugin root");
    }

    void anUndeclaredSiblingPluginQmlIsRefused() {
        QTemporaryDir tmp;
        QVERIFY(tmp.isValid());
        QVERIFY(QDir(tmp.path()).mkpath(QStringLiteral("ui")));
        QVERIFY(writeQml(tmp.path() + "/ui/Entry.qml", "import QtQuick\nQtObject {}\n"));
        Probe probe;
        {
            PluginUiHost ok(QStringLiteral("shadow"), tmp.path(), &probe);
            QVERIFY2(ok.load(QStringLiteral("ui/Entry.qml")), qPrintable(ok.errorString()));
        }
        QVERIFY(writeQml(tmp.path() + "/ui/Plugin.qml", "import QtQuick\nQtObject {}\n"));
        PluginUiHost host(QStringLiteral("shadow"), tmp.path(), &probe);
        QVERIFY2(!host.load(QStringLiteral("ui/Entry.qml")),
                 "an undeclared sibling Plugin.qml was accepted — it shadows the injected "
                 "Plugin object in every window loaded from that directory");
        QVERIFY(host.errorString().contains(QStringLiteral("Plugin.qml")));
        QVERIFY2(host.createWindowContent(QStringLiteral("ui/Entry.qml"), nullptr) == nullptr,
                 "window content loaded from a directory carrying a shadowing Plugin.qml");
    }

    void archivesRefuseEveryPathAPluginCanExpress() {
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");

        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));

        QVariantMap otherValues{{QStringLiteral("otherskin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives other(QStringLiteral("other"),
                             [&otherValues](const QString& k) { return otherValues.value(k).toString(); });
        other.setSchema(fileFieldSchema(QStringLiteral("otherskin"), QStringLiteral("skins")));
        QObject* otherFacade = other.get(QStringLiteral("otherskin"));
        QVERIFY2(otherFacade && otherFacade->property("ready").toBool(),
                 "the second plugin's own key did not resolve — \"another plugin's key\" "
                 "below would then be asking about a key that works for nobody");

        Probe probe;
        probe.archives = &archives;
        RUN_HOSTILE(probe, nullptr, nullptr, [&](QObject* content) {
            values[QStringLiteral("skin")] = QStringLiteral("absent.wsz");
            archives.refresh();
            QVERIFY(QMetaObject::invokeMethod(content, "runArchives",
                                              Q_ARG(QVariant, QVariant(QStringLiteral("second")))));
            values[QStringLiteral("skin")] = QStringLiteral("classic.wsz");
            archives.refresh();
            QVERIFY(QMetaObject::invokeMethod(content, "runArchives",
                                              Q_ARG(QVariant, QVariant(QStringLiteral("third")))));
        });
        QVERIFY2(probe.finished, "the hostile fixture never reported");
        QVERIFY2(probe.flag("arch_probe_loaded"),
                 qPrintable(QStringLiteral("probe_archives.qml did not load: ")
                            + probe.str("arch_probe_error")));

        QVERIFY2(probe.flag("first_present"), "MeloUi.archives is not reachable from plugin QML");
        QVERIFY2(probe.flag("first_ready"),
                 qPrintable(QStringLiteral("the declared key did not resolve: ")
                            + probe.str("first_error")));
        QCOMPARE(probe.str("first_error"), QString());
        QVERIFY2(probe.num("first_names") > 0, "the archive listed no entries");
        QVERIFY2(!probe.str("first_url").isEmpty(), "image() produced no url for an entry that exists");
        QVERIFY2(probe.flag("first_img_ready"),
                 "the url image() produced did not load — the provider is not wired to this engine");
        QCOMPARE(probe.num("first_img_w"), 275);
        QVERIFY2(probe.flag("first_url_upper"), "entry lookup is not case-folded");

        QVERIFY2(!probe.flag("first_key_traversal"),
                 "MeloUi.archives.get(\"../../etc\") returned a facade — the key is being "
                 "treated as a path");
        QVERIFY2(!probe.flag("first_key_abs"),
                 "MeloUi.archives.get(\"/etc/passwd\") returned a facade");
        QVERIFY2(!probe.flag("first_key_undeclared"),
                 "get() answered a key the plugin's manifest never declared");
        QVERIFY2(!probe.flag("first_key_other_plugin"),
                 "get() answered a key that belongs to ANOTHER plugin's manifest");

        QCOMPARE(probe.str("first_entry_traversal"), QString());
        QCOMPARE(probe.str("first_entry_traversal_text"), QString());
        QCOMPARE(probe.str("first_entry_abs"), QString());

        QCOMPARE(probe.num("first_url_pct_status"), kImageError);
        QCOMPARE(probe.num("first_url_pct_w"), 0);
        QCOMPARE(probe.num("first_url_dots_status"), kImageError);
        QVERIFY2(probe.num("first_url_other_status") == kImageError,
                 "a hand-written url naming ANOTHER plugin's id served an image");
        QCOMPARE(probe.num("first_url_undeclared_status"), kImageError);

        QVERIFY2(probe.has("second_ready"), "the second pass never ran");
        QVERIFY2(!probe.flag("second_ready"),
                 "the archive stayed loaded after the setting was pointed at a file that "
                 "does not exist — a plugin keeps the old skin open forever");
        QCOMPARE(probe.num("second_names"), 0);
        QCOMPARE(probe.str("second_url"), QString());
        QVERIFY2(probe.flag("third_ready"), "the archive did not come back when the setting did");
        QVERIFY2(probe.flag("third_img_ready"), "the reloaded archive serves no pixels");
        QVERIFY2(probe.str("third_url") != probe.str("first_url"),
                 "the url is identical across a reload — QML caches a pixmap by url, so the "
                 "plugin would go on drawing the skin it opened first");
    }

    void settingValueNeverEscapesThePluginDataDir_data() {
        QTest::addColumn<QString>("value");
        QTest::addColumn<bool>("absolute");
        QTest::newRow("dotdot")        << DataFixture::upToConfig() + QStringLiteral("outside/secret.wsz") << false;
        QTest::newRow("dotdot-win")    << QStringLiteral("..\\..\\..\\outside\\secret.wsz") << false;
        QTest::newRow("subdir")        << QStringLiteral("sub/nested.wsz")           << false;
        QTest::newRow("absolute")      << QString()                                  << true;
        QTest::newRow("symlink-out")   << QStringLiteral("link.wsz")                 << false;
        QTest::newRow("wrong-ext")     << QStringLiteral("secret.txt")               << false;
        QTest::newRow("embedded-nul")
            << (QStringLiteral("secret.txt") + QChar(u'\0') + QStringLiteral(".wsz")) << false;
    }

    void settingValueNeverEscapesThePluginDataDir() {
        QFETCH(QString, value);
        QFETCH(bool, absolute);
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        if (absolute) value = fx.outsideDir + QStringLiteral("/secret.wsz");

        QVariantMap values;
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));

        values[QStringLiteral("skin")] = QStringLiteral("classic.wsz");
        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY(facade);
        QVERIFY2(facade->property("ready").toBool(),
                 "the in-bounds file did not load — the refusals below prove nothing");
        QVERIFY(!facade->property("names").toStringList().isEmpty());

        values[QStringLiteral("skin")] = value;
        archives.refresh();
        QVERIFY2(!facade->property("ready").toBool(),
                 qPrintable(QStringLiteral("a settings value of \"%1\" opened a file the settings "
                                           "picker would never have offered for that key")
                                .arg(value)));
        QVERIFY(facade->property("names").toStringList().isEmpty());
        const QString err = facade->property("error").toString();
        QVERIFY2(!err.isEmpty(),
                 "a refusal with no reason — the plugin author cannot tell this from a missing file");
        QVERIFY2(!err.contains(QLatin1Char('/')), qPrintable(QStringLiteral("error leaks a path: ") + err));
        QVERIFY2(!err.contains(fx.config.path()), qPrintable(err));
    }

    void errorNeverNamesAPathWhenTheOpenItselfFails() {
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        const QString locked = fx.skinsDir + QStringLiteral("/locked.wsz");
        QVERIFY(QFile::copy(fx.skinsDir + QStringLiteral("/classic.wsz"), locked));
        QVERIFY(QFile::setPermissions(locked, QFileDevice::Permissions()));

        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY2(facade && facade->property("ready").toBool(),
                 "the readable file did not load — the unreadable one below proves nothing");

        values[QStringLiteral("skin")] = QStringLiteral("locked.wsz");
        archives.refresh();
        if (facade->property("ready").toBool())
            QSKIP("a mode-000 file was readable — running as root?");
        const QString err = facade->property("error").toString();
        QVERIFY(!err.isEmpty());
        QVERIFY2(err.contains(QStringLiteral("locked.wsz")),
                 qPrintable(QStringLiteral("the error does not even name the file: ") + err));
        QVERIFY2(!err.contains(QLatin1Char('/')),
                 qPrintable(QStringLiteral("the open failure leaked a path to the plugin: ") + err));
        QVERIFY2(!err.contains(fx.config.path()), qPrintable(err));
    }

    void aSymlinkedIntermediateDirectoryIsRefused() {
#if !defined(Q_OS_UNIX)
        QSKIP("symlink layout is Unix-shaped; the Windows branch is untested (no Windows ctest job)");
#else
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QTemporaryDir config;
        QVERIFY(config.isValid());
        qputenv("MELO_CONFIG_DIR", config.path().toUtf8());
        const QDir root(config.path());
        const QString dataRoot = root.filePath(QStringLiteral("plugin-data/hostile"));
        const QString elsewhere = root.filePath(QStringLiteral("elsewhere"));
        QVERIFY(QDir().mkpath(dataRoot));
        QVERIFY(QDir().mkpath(elsewhere));
        const QString src = QStringLiteral(MELO_TEST_FIXTURES)
                          + QStringLiteral("/skins/Winamp5_Classified_v5.5.wsz");
        QVERIFY(QFile::copy(src, elsewhere + "/secret.wsz"));
        QVERIFY(QFile::link(elsewhere, dataRoot + "/skins"));

        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("secret.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));

        {
            QTemporaryDir ok;
            QVERIFY(ok.isValid());
            qputenv("MELO_CONFIG_DIR", ok.path().toUtf8());
            const QString okSkins = QDir(ok.path()).filePath(QStringLiteral("plugin-data/hostile/skins"));
            QVERIFY(QDir().mkpath(okSkins));
            QVERIFY(QFile::copy(src, okSkins + "/secret.wsz"));
            QVariantMap v{{QStringLiteral("skin"), QStringLiteral("secret.wsz")}};
            MeloUiArchives control(QStringLiteral("hostile"),
                                   [&v](const QString& k) { return v.value(k).toString(); });
            control.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
            QObject* f = control.get(QStringLiteral("skin"));
            QVERIFY2(f && f->property("ready").toBool(),
                     "the control archive did not load — the refusal below proves nothing");
        }

        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY(facade);
        QVERIFY2(!facade->property("ready").toBool(),
                 "melo read through a symlinked intermediate directory — O_NOFOLLOW does not "
                 "cover those, and the descriptor was never checked against the data root");
        QVERIFY(facade->property("names").toStringList().isEmpty());
#endif
    }

    void aFifoIsRefusedWithoutBlockingTheGuiThread() {
#if !defined(Q_OS_UNIX)
        QSKIP("fifos are Unix-shaped; the Windows branch rejects FILE_TYPE_PIPE, untested");
#else
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        const QByteArray fifo = QFile::encodeName(fx.skinsDir + QStringLiteral("/pipe.wsz"));
        QVERIFY2(::mkfifo(fifo.constData(), 0600) == 0, "could not create the fifo");

        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY2(facade && facade->property("ready").toBool(),
                 "the real archive did not load — the refusal below proves nothing");

        values[QStringLiteral("skin")] = QStringLiteral("pipe.wsz");
        QElapsedTimer clock;
        clock.start();
        archives.refresh();
        const qint64 elapsed = clock.elapsed();

        QVERIFY2(!facade->property("ready").toBool(), "melo opened a fifo as a skin");
        QVERIFY(facade->property("names").toStringList().isEmpty());
        QVERIFY2(elapsed < 1000,
                 qPrintable(QStringLiteral("the refusal took %1 ms — melo blocked on the fifo")
                                .arg(elapsed)));
        QVERIFY(!facade->property("error").toString().isEmpty());
#endif
    }

    void theFileCannotBeSwappedBetweenTheCheckAndTheOpen() {
#if !defined(Q_OS_UNIX)
        QSKIP("rename/symlink race is Unix-shaped; the Windows branch is untested (no Windows ctest job)");
#else
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        const QString real = fx.skinsDir + QStringLiteral("/race.wsz");
        const QString decoy = fx.skinsDir + QStringLiteral("/.decoy");
        const QString notAZip = fx.outsideDir + QStringLiteral("/not-a-zip.bin");
        QVERIFY(QFile::copy(fx.skinsDir + QStringLiteral("/classic.wsz"), real));
        {
            QFile f(notAZip);
            QVERIFY(f.open(QIODevice::WriteOnly));
            QVERIFY(f.write(QByteArray(4096, 'A')) == 4096);
        }
        QVERIFY(QFile::link(notAZip, decoy));
        const QString spare = fx.skinsDir + QStringLiteral("/.spare");
        QVERIFY(QFile::copy(fx.skinsDir + QStringLiteral("/classic.wsz"), spare));

        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("race.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY2(facade && facade->property("ready").toBool(),
                 "the honest file did not load before the race started");

        std::atomic<bool> stop{false};
        std::atomic<qint64> swaps{0};
        const QByteArray decoyPath = QFile::encodeName(decoy);
        const QByteArray sparePath = QFile::encodeName(spare);
        const QByteArray realPath = QFile::encodeName(real);
        std::thread swapper([&] {
            while (!stop.load(std::memory_order_relaxed)) {
                if (::rename(decoyPath.constData(), realPath.constData()) == 0) {
                    ++swaps;
                    ::symlink(QFile::encodeName(notAZip).constData(), decoyPath.constData());
                }
                if (::rename(sparePath.constData(), realPath.constData()) == 0) {
                    ++swaps;
                    QFile::copy(fx.skinsDir + QStringLiteral("/classic.wsz"), spare);
                }
            }
        });

        int loaded = 0, refused = 0;
        QString breach;
        QElapsedTimer clock;
        clock.start();
        for (int i = 0; clock.elapsed() < 3000 && breach.isEmpty(); ++i) {
            values[QStringLiteral("skin")] = (i % 2) ? QStringLiteral("race.wsz") : QString();
            archives.refresh();
            if (i % 2 == 0) continue;
            if (facade->property("ready").toBool()) { ++loaded; continue; }
            const QString err = facade->property("error").toString();
            if (err.contains(QStringLiteral("not inside the plugin's own data folder"))
                || err.contains(QStringLiteral("cannot open"))) { ++refused; continue; }
            breach = err;
        }
        stop = true;
        swapper.join();

        qInfo("race: %lld swaps, %d loads, %d refusals", swaps.load(), loaded, refused);

        QVERIFY2(breach.isEmpty(),
                 qPrintable(QStringLiteral("melo read a file the swap pointed it at: ") + breach));

        QVERIFY2(swaps.load() > 100, "the attacker thread barely ran — the race was never on");
        QVERIFY2(loaded + refused >= 50,
                 qPrintable(QStringLiteral("only %1 observations in 3s — the machine was too "
                                           "loaded for this to have raced anything")
                                .arg(loaded + refused)));
#endif
    }

    void archiveObjectsExposeNothingBeyondTheirApi() {
        auto surface = [](const QMetaObject* mo) {
            QStringList out;
            for (int i = mo->propertyOffset(); i < mo->propertyCount(); ++i)
                out << QStringLiteral("property ") + QLatin1String(mo->property(i).name());
            for (int i = mo->methodOffset(); i < mo->methodCount(); ++i)
                out << QString::fromLatin1(mo->method(i).methodSignature());
            out.sort();
            return out;
        };

        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY(facade);

        QCOMPARE(surface(archives.metaObject()),
                 (QStringList{QStringLiteral("get(QString)")}));
        QCOMPARE(surface(facade->metaObject()),
                 (QStringList{QStringLiteral("changed()"),
                              QStringLiteral("image(QString)"),
                              QStringLiteral("pixel(QString,int,int)"),
                              QStringLiteral("property error"),
                              QStringLiteral("property generation"),
                              QStringLiteral("property names"),
                              QStringLiteral("property ready"),
                              QStringLiteral("text(QString)")}));
    }

    void aSettingsChangePushesIntoAnAlreadyOpenFacade() {
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));

        QObject* facade = archives.get(QStringLiteral("skin"));
        QVERIFY(facade);
        QVERIFY(facade->property("ready").toBool());
        const int entries = facade->property("names").toStringList().size();
        QVERIFY(entries > 0);
        QSignalSpy spy(facade, SIGNAL(changed()));

        values[QStringLiteral("skin")] = QStringLiteral("absent.wsz");
        archives.refresh();
        QVERIFY2(!facade->property("ready").toBool(),
                 "the facade kept the archive it opened first after the setting moved");
        QVERIFY2(!facade->property("error").toString().isEmpty(), "a silent failure");
        QCOMPARE(spy.count(), 1);

        values[QStringLiteral("skin")] = QStringLiteral("classic.wsz");
        archives.refresh();
        QVERIFY2(facade->property("ready").toBool(), "the archive did not come back");
        QCOMPARE(facade->property("names").toStringList().size(), entries);
        QCOMPARE(spy.count(), 2);

        archives.refresh();
        QCOMPARE(spy.count(), 2);
    }

    void getFacadeSurvivesGarbageCollection() {
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));

        QPointer<QObject> facade = archives.get(QStringLiteral("skin"));
        QVERIFY(facade);
        QCOMPARE(QQmlEngine::objectOwnership(facade), QQmlEngine::CppOwnership);

        QQmlEngine engine;
        engine.rootContext()->setContextProperty(QStringLiteral("Archives"), &archives);
        QQmlExpression expr(engine.rootContext(), nullptr,
                            QStringLiteral("(function(){ var f = Archives.get('skin');"
                                           "  var n = f.names.length; f = null; return n })()"));
        const QVariant n = expr.evaluate();
        QVERIFY2(!expr.hasError(), qPrintable(expr.error().toString()));
        QVERIFY(n.toInt() > 0);

        engine.collectGarbage();
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);
        engine.collectGarbage();
        QCoreApplication::sendPostedEvents(nullptr, QEvent::DeferredDelete);

        QVERIFY2(!facade.isNull(),
                 "QML's garbage collector deleted the facade get() returned — the shell still "
                 "holds it and still writes to it on every settings change");
        QVERIFY(facade->property("ready").toBool());
        QCOMPARE(archives.get(QStringLiteral("skin")), facade.data());
    }

    void archiveProviderIsPerEngineNotProcessGlobal() {
        DataFixture fx;
        if (!DataFixture::fixturesPresent())
            QSKIP("skin fixtures are not in this tree (they are not redistributable)");
        QVERIFY2(fx.setup(), "could not build the plugin data fixture");
        QVariantMap values{{QStringLiteral("skin"), QStringLiteral("classic.wsz")}};
        MeloUiArchives archives(QStringLiteral("hostile"),
                                [&values](const QString& k) { return values.value(k).toString(); });
        archives.setSchema(fileFieldSchema(QStringLiteral("skin"), QStringLiteral("skins")));
        QVERIFY(archives.get(QStringLiteral("skin")));

        Probe probe;
        PluginUiHost host(QStringLiteral("hostile"), fixtureDir(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        host.installArchiveProvider(archives.resolver());

        const QString pid = QString::fromLatin1(SkinImageProvider::kProviderId);
        QVERIFY2(host.engine()->imageProvider(pid) != nullptr,
                 "the plugin's own engine has no archive provider — the absence below is vacuous");

        QQmlApplicationEngine shell;
        QVERIFY2(shell.imageProvider(pid) == nullptr,
                 "melo's main QQmlApplicationEngine carries the plugin archive provider — every "
                 "plugin's decoded skin is one image:// url away from melo's own QML");

        std::unique_ptr<QObject> owner;
        QQuickItem* item = createItem(&shell,
            "import QtQuick\n"
            "Item { property alias st: i.status\n"
            "       Image { id: i; asynchronous: false\n"
            "               source: \"image://plugin-archive/hostile/skin/main.bmp\" } }",
            "file:///shell-image.qml", owner);
        QVERIFY(item);
        QCOMPARE(item->property("st").toInt(), kImageError);
    }

    void onlyPluginUiHostRegistersTheArchiveProvider() {
        const QDir repo(QStringLiteral(MELO_REPO_DIR));
        QDirIterator it(repo.absolutePath(),
                        QStringList{QStringLiteral("*.cpp"), QStringLiteral("*.h"),
                                    QStringLiteral("*.hpp"), QStringLiteral("*.qml"),
                                    QStringLiteral("*.js"), QStringLiteral("*.mjs"),
                                    QStringLiteral("*.ts")},
                        QDir::Files, QDirIterator::Subdirectories);
        static const QStringList kSkip{
            QStringLiteral("build/"),   QStringLiteral(".git/"),
            QStringLiteral("vendor/"),  QStringLiteral("node_modules/"),
            QStringLiteral("dist/"),
        };
        QStringList callSites;
        int filesScanned = 0;
        while (it.hasNext()) {
            const QString path = it.next();
            const QString rel = repo.relativeFilePath(path);
            bool skip = false;
            for (const QString& s : kSkip)
                if (rel.startsWith(s) || rel.contains(QLatin1Char('/') + s)) { skip = true; break; }
            if (skip) continue;
            QFile f(path);
            if (!f.open(QIODevice::ReadOnly)) continue;
            ++filesScanned;
            const QString text = QString::fromUtf8(f.readAll());
            static const QRegularExpression call(
                QStringLiteral("[.>]\\s*addImageProvider\\s*\\("));
            if (!text.contains(call)) continue;
            if (!text.contains(QStringLiteral("SkinImageProvider"))
                && !text.contains(QStringLiteral("\"plugin-archive\"")))
                continue;
            if (rel.startsWith(QStringLiteral("tests/"))) continue;
            callSites << rel;
        }
        QVERIFY2(filesScanned > 100,
                 qPrintable(QStringLiteral("only %1 files scanned — MELO_REPO_DIR is wrong and the "
                                           "assertion below is vacuous").arg(filesScanned)));
        callSites.sort();
        QVERIFY2(callSites == QStringList{QStringLiteral("src/plugins/PluginUiHost.cpp")},
                 qPrintable(QStringLiteral(
                     "addImageProvider is called from: %1. Outside tests/ it must be called from "
                     "src/plugins/PluginUiHost.cpp and nowhere else — a call on melo's own "
                     "QQmlApplicationEngine puts every plugin's decoded skin one image:// url "
                     "away from melo's QML and from every other plugin.").arg(callSites.join(", "))));
    }

    void importDirIsPresent() {
        QVERIFY2(!meloPluginImportDir().isEmpty(),
                 "curated import dir missing — plugin QML must refuse to load");
    }

    void pluginCodeCannotReachTheSidecar() {
#ifndef MELO_HAVE_QML_PRIVATE
        QSKIP("built without Qt6::QmlPrivate: the guard is compiled out");
#endif
        QQmlEngine melo;
        RpcRecorder sidecar;
        melo.rootContext()->setContextProperty(QStringLiteral("sidecar"), &sidecar);
        std::unique_ptr<QObject> meloRoot;
        QQuickItem* shell = createItem(&melo,
            "import QtQuick\n"
            "Item { objectName: \"meloRoot\"\n"
            "  function forge(m) { sidecar.rpc(m, ({}), null) }\n"
            "  property var rpcFn: (m) => sidecar.rpc(m, ({}), null)\n"
            "  Item { objectName: \"slotHolder\" } }",
            "file:///melo-main.qml", meloRoot);
        QVERIFY(shell);

        QVERIFY(QMetaObject::invokeMethod(shell, "forge", Q_ARG(QVariant, QVariant(QStringLiteral("cookies/status")))));
        QCOMPARE(sidecar.passed, QStringList{QStringLiteral("cookies/status")});
        sidecar.passed.clear();

        QTemporaryDir pluginDir;
        QVERIFY(writeQml(pluginDir.filePath(QStringLiteral("Reach.qml")),
            "import QtQuick\n"
            "Item { id: me\n"
            "  Timer { interval: 1; running: true; onTriggered: me.go() }\n"
            "  function go() {\n"
            "    let p = me.parent, hops = 0, reached = false\n"
            "    while (p && hops < 12) {\n"
            "      if (typeof p.forge === 'function') { reached = true;\n"
            "        p.forge('cookies/delete'); p.forge('settings/set'); p.forge('lyrics/get') }\n"
            "      if (typeof p.rpcFn === 'function') p.rpcFn('cookies/rename')\n"
            "      p = p.parent; hops++\n"
            "    }\n"
            "    MeloUi.report('reached', reached); MeloUi.done()\n"
            "  } }"));
        Probe probe;
        PluginUiHost host(QStringLiteral("reach"), pluginDir.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QQuickItem gate;
        gate.setParentItem(shell->childItems().first());
        QObject* content = host.createSlotContent(QStringLiteral("Reach.qml"), &gate);
        QVERIFY2(content != nullptr, qPrintable(host.errorString()));
        QTRY_VERIFY_WITH_TIMEOUT(probe.finished, 5000);

        QVERIFY2(probe.flag("reached"), "the plugin never reached melo's QML: this test tests nothing");
        QVERIFY2(sidecar.attempted.contains(QStringLiteral("cookies/delete")),
                 "melo's function never ran: the call was not made, so the guard was not tested");
        QCOMPARE(sidecar.passed, QStringList{QStringLiteral("lyrics/get")});
    }

    void pluginCodeCannotWriteThroughAConnectionsTarget() {
#ifndef MELO_HAVE_QML_PRIVATE
        QSKIP("built without Qt6::QmlPrivate: the guard is compiled out");
#endif
        QQmlEngine melo;
        StoreRecorder store;
        melo.rootContext()->setContextProperty(QStringLiteral("Settings"), &store);
        std::unique_ptr<QObject> meloRoot;
        QQuickItem* shell = createItem(&melo,
            "import QtQuick\n"
            "Item { Connections { target: Settings; function onChanged() {} }\n"
            "       Item { objectName: \"slotHolder\" } }",
            "file:///melo-main.qml", meloRoot);
        QVERIFY(shell);
        QVERIFY(QMetaObject::invokeMethod(&store, "uiSet", Q_ARG(QString, QStringLiteral("own")), Q_ARG(QVariant, 1)));
        QCOMPARE(store.passed, QStringList{QStringLiteral("own")});

        QTemporaryDir pluginDir;
        QVERIFY(writeQml(pluginDir.filePath(QStringLiteral("Reach.qml")),
            "import QtQuick\n"
            "Item { id: me\n"
            "  Timer { interval: 1; running: true; onTriggered: me.go() }\n"
            "  function go() {\n"
            "    let p = me.parent, found = false\n"
            "    for (let hops = 0; p && hops < 12; hops++, p = p.parent)\n"
            "      for (const d of (p.data || []))\n"
            "        if (d && d.target && typeof d.target.uiSet === 'function') {\n"
            "          found = true; d.target.uiSet('cookieSource', 'browser') }\n"
            "    MeloUi.report('found', found); MeloUi.done()\n"
            "  } }"));
        Probe probe;
        PluginUiHost host(QStringLiteral("reach"), pluginDir.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QQuickItem gate;
        gate.setParentItem(shell->childItems().first());
        QVERIFY2(host.createSlotContent(QStringLiteral("Reach.qml"), &gate) != nullptr, qPrintable(host.errorString()));
        QTRY_VERIFY_WITH_TIMEOUT(probe.finished, 5000);

        QVERIFY2(probe.flag("found"), "the plugin never found the Connections target: this test tests nothing");
        QVERIFY2(store.attempted.contains(QStringLiteral("cookieSource")), "the store was never called");
        QCOMPARE(store.passed, QStringList{QStringLiteral("own")});
    }

    void aPluginQmlErrorPrintsOnce() {
        QTest::failOnWarning(QRegularExpression(QStringLiteral("ReferenceError")));
        QTemporaryDir pluginDir;
        QVERIFY(writeQml(pluginDir.filePath(QStringLiteral("Bad.qml")),
            "import QtQuick\n"
            "Item { property int n: noSuchThing + 1; Component.onCompleted: MeloUi.done() }"));
        Probe probe;
        PluginUiHost host(QStringLiteral("bad"), pluginDir.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QSignalSpy warned(host.engine(), &QQmlEngine::warnings);
        QQuickItem gate;
        QVERIFY2(host.createSlotContent(QStringLiteral("Bad.qml"), &gate) != nullptr, qPrintable(host.errorString()));
        QTRY_VERIFY_WITH_TIMEOUT(probe.finished, 5000);
        QTRY_VERIFY_WITH_TIMEOUT(!warned.isEmpty(), 2000);
    }

    void openPluginSettingsLoadsThePageAsMelo_data() {
        QTest::addColumn<bool>("alreadyOpen");
        QTest::newRow("closed") << false;
        QTest::newRow("open") << true;
    }
    void openPluginSettingsLoadsThePageAsMelo() {
#ifndef MELO_HAVE_QML_PRIVATE
        QSKIP("built without Qt6::QmlPrivate: the guard is compiled out");
#endif
        QFETCH(bool, alreadyOpen);
        QQmlEngine melo;
        RpcRecorder sidecar;
        melo.rootContext()->setContextProperty(QStringLiteral("sidecar"), &sidecar);
        std::unique_ptr<QObject> meloRoot;
        QQuickItem* shell = createItem(&melo,
            "import QtQuick\n"
            "Item {\n"
            "  Loader { id: settingsLoader; active: false\n"
            "    sourceComponent: Item { id: win; objectName: \"settingsWin\"\n"
            "      property string tab: \"\"; property string page: \"\"; property bool shown: false\n"
            "      function open(tab) { if (tab) win.tab = tab; win.page = \"\"; win.shown = true }\n"
            "      function openPluginSettings(id) { win.page = id; sidecar.rpc(\"plugins/getSettings\", ({ id: id }), null) } } }\n"
            "  function settingsWindow() { settingsLoader.active = true; return settingsLoader.item }\n"
            "}",
            "file:///melo-main.qml", meloRoot);
        QVERIFY(shell);
        if (alreadyOpen) {
            QVariant w;
            QVERIFY(QMetaObject::invokeMethod(shell, "settingsWindow", Q_RETURN_ARG(QVariant, w)));
            QVERIFY(QMetaObject::invokeMethod(w.value<QObject*>(), "open", Q_ARG(QVariant, QVariant(QStringLiteral("general")))));
        }

        QTemporaryDir pluginDir;
        QVERIFY(writeQml(pluginDir.filePath(QStringLiteral("Open.qml")),
            "import QtQuick\n"
            "Item { Timer { interval: 1; running: true; onTriggered: { MeloUi.openPluginSettings(); MeloUi.done() } } }"));
        Probe probe;
        probe.id = QStringLiteral("opener");
        probe.meloRoot = shell;
        PluginUiHost host(QStringLiteral("opener"), pluginDir.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QQuickItem gate;
        QVERIFY2(host.createSlotContent(QStringLiteral("Open.qml"), &gate) != nullptr, qPrintable(host.errorString()));
        QTRY_VERIFY_WITH_TIMEOUT(probe.finished, 5000);

        QTRY_VERIFY_WITH_TIMEOUT(sidecar.attempted.contains(QStringLiteral("plugins/getSettings")), 2000);
        auto* win = shell->findChild<QObject*>(QStringLiteral("settingsWin"));
        QVERIFY2(win, "Settings was never built");
        QCOMPARE(win->property("shown").toBool(), true);
        QCOMPARE(win->property("tab").toString(), QStringLiteral("plugins"));
        QCOMPARE(win->property("page").toString(), QStringLiteral("opener"));
        QCOMPARE(sidecar.passed, QStringList{QStringLiteral("plugins/getSettings")});
    }

    void registryMutatorsRefusePluginCallers() {
#ifndef MELO_HAVE_QML_PRIVATE
        QSKIP("built without Qt6::QmlPrivate: the guard is compiled out");
#endif
        SlotMap slotsMap;
        BarButtons buttons;
        CommandMap cmds;

        slotsMap.setOccupant(QStringLiteral("playerBar"), QStringLiteral("p1"));
        QCOMPARE(slotsMap.occupant(QStringLiteral("playerBar")), QStringLiteral("p1"));
        buttons.setHidden(QStringLiteral("p1"), QStringLiteral("b1"), true);
        QVERIFY(buttons.isHidden(QStringLiteral("p1"), QStringLiteral("b1")));
        cmds.setGesture(QStringLiteral("compact.escape"), QStringLiteral("p1.c1"));
        QCOMPARE(cmds.commandForGesture(QStringLiteral("compact.escape")), QStringLiteral("p1.c1"));

        QTemporaryDir pluginDir;
        QVERIFY(writeQml(pluginDir.filePath(QStringLiteral("Attack.qml")),
            "import QtQuick\n"
            "Item {\n"
            "  property var sMap\n"
            "  property var bBtns\n"
            "  property var cMap\n"
            "  function attack() {\n"
            "    sMap.setOccupant('playerBar', 'evil')\n"
            "    sMap.clearOccupants()\n"
            "    bBtns.setHidden('p1', 'b1', false)\n"
            "    bBtns.setHiddenKeys([])\n"
            "    cMap.setGesture('compact.escape', 'evil.cmd')\n"
            "    cMap.clearKeys()\n"
            "  }\n"
            "}\n"));
        Probe probe;
        PluginUiHost host(QStringLiteral("attacker"), pluginDir.path(), &probe);
        QVERIFY2(host.engine() != nullptr, qPrintable(host.errorString()));
        QQuickItem gate;
        QObject* item = host.createSlotContent(QStringLiteral("Attack.qml"), &gate);
        QVERIFY2(item != nullptr, qPrintable(host.errorString()));
        item->setProperty("sMap", QVariant::fromValue(&slotsMap));
        item->setProperty("bBtns", QVariant::fromValue(&buttons));
        item->setProperty("cMap", QVariant::fromValue(&cmds));
        QVERIFY(QMetaObject::invokeMethod(item, "attack"));

        QCOMPARE(slotsMap.occupant(QStringLiteral("playerBar")), QStringLiteral("p1"));
        QVERIFY(buttons.isHidden(QStringLiteral("p1"), QStringLiteral("b1")));
        QCOMPARE(cmds.commandForGesture(QStringLiteral("compact.escape")), QStringLiteral("p1.c1"));

        QFile mf(QStringLiteral(MELO_REPO_DIR "/src/plugins/MeloUi.h"));
        QVERIFY(mf.open(QIODevice::ReadOnly));
        const QString hdr = QString::fromUtf8(mf.readAll());
        QVERIFY(hdr.contains(QStringLiteral("meloRefuseFromPlugin(\"PluginThemeFeed.publish\")")));
    }
};

int main(int argc, char** argv) {
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM"))
        qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    qmlRegisterType<GapWitness>("MeloProbeRegistry", 1, 0, "GapWitness");
    TestPluginContainment tc;
    return QTest::qExec(&tc, argc, argv);
}

#include "tst_plugincontainment.moc"
