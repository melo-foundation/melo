#include <QtTest>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickItem>
#include <QDBusConnection>
#include <QDBusInterface>
#include <QDBusReply>
#include <QDir>
#include <QEnterEvent>
#include <QFile>
#include <QGuiApplication>
#include <QJSEngine>
#include <QJSValue>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QMetaObject>
#include <QMetaProperty>
#include <limits>
#include <QTemporaryDir>
#include <QWindow>
#include <memory>

#include "MeloUi.h"
#include "MeloUiArchives.h"
#include "PluginUiHost.h"
#include "PluginWindowHost.h"
#include "SpectrumSource.h"
#include "WindowController.h"

static const int kMainH = 80, kEqH = 116, kPlH = 60, kShadeH = 20;
static const int kStepW = 25, kStepH = 29;
static const int kEqMinH = 58;

struct PluginFixture {
    QTemporaryDir dir;
    std::unique_ptr<MeloUi> bridge;
    std::unique_ptr<PluginUiHost> ui;
    std::unique_ptr<PluginWindowHost> host;
    QJsonObject uiBlock;

    static QString title(const QString& id) {
        return QStringLiteral("melo-plugin-snapper-%1").arg(id);
    }

    bool prepare(WindowController* wc, SpectrumSource* spectrum) {
        if (!dir.isValid()) return false;
        QFile f(QDir(dir.path()).filePath(QStringLiteral("window.qml")));
        const QByteArray body = "import QtQuick\nRectangle { color: \"#202020\" }\n";
        if (!f.open(QIODevice::WriteOnly) || f.write(body) != body.size()) return false;
        f.close();

        bridge = std::make_unique<MeloUi>(QStringLiteral("snapper"), dir.path(),
                                          nullptr, nullptr, nullptr, nullptr, nullptr, nullptr);
        ui = std::make_unique<PluginUiHost>(QStringLiteral("snapper"), dir.path(), bridge.get());
        if (!ui->engine() || !ui->load(QString())) return false;
        host = std::make_unique<PluginWindowHost>(ui.get(), bridge.get(), nullptr, wc, spectrum);
        return true;
    }

    bool buildShipped(WindowController* wc, QString* why) {
        const QString path =
            QStringLiteral(MELO_TEST_FIXTURES "/skin-plugin/manifest.json");
        QFile mf(path);
        if (!mf.open(QIODevice::ReadOnly)) { *why = QStringLiteral("cannot read ") + path; return false; }
        QJsonParseError perr{};
        const QJsonDocument doc = QJsonDocument::fromJson(mf.readAll(), &perr);
        if (perr.error != QJsonParseError::NoError || !doc.isObject()) {
            *why = path + QStringLiteral(": ") + perr.errorString();
            return false;
        }
        QJsonObject block = doc.object().value(QStringLiteral("ui")).toObject();
        QJsonArray decls = block.value(QStringLiteral("windows")).toArray();
        if (decls.isEmpty()) { *why = path + QStringLiteral(": no ui.windows"); return false; }
        QJsonArray out;
        for (const QJsonValue& v : std::as_const(decls)) {
            QJsonObject d = v.toObject();
            if (!d.value(QStringLiteral("qml")).toString().endsWith(QStringLiteral(".qml"))) {
                *why = path + QStringLiteral(": a window declares no qml file");
                return false;
            }
            d.insert(QStringLiteral("qml"), QStringLiteral("window.qml"));
            out << d;
        }
        block.insert(QStringLiteral("windows"), out);
        if (!prepare(wc, nullptr)) { *why = QStringLiteral("fixture setup failed"); return false; }
        uiBlock = block;
        if (!host->build(uiBlock)) { *why = host->errorString(); return false; }
        return true;
    }

    bool build(WindowController* wc, bool cyclic = false, SpectrumSource* spectrum = nullptr,
               bool offGridPl = false, bool zeroMins = false,
               const QStringList& hidden = {}) {
        if (!prepare(wc, spectrum)) return false;

        auto win = [](const QString& id, int h, const QString& snapTo) {
            QJsonObject o{{QStringLiteral("id"), id},
                          {QStringLiteral("qml"), QStringLiteral("window.qml")},
                          {QStringLiteral("width"), 320},
                          {QStringLiteral("height"), h}};
            if (!snapTo.isEmpty()) o.insert(QStringLiteral("snapTo"), snapTo);
            return o;
        };
        QJsonObject main = win(QStringLiteral("main"), kMainH,
                               cyclic ? QStringLiteral("eq") : QString());
        main.insert(QStringLiteral("primary"), true);
        main.insert(QStringLiteral("shade"),
                    QJsonObject{{QStringLiteral("height"), kShadeH}});
        main.insert(QStringLiteral("resize"),
                    QJsonObject{{QStringLiteral("axes"), QStringLiteral("vh")},
                                {QStringLiteral("stepW"), kStepW},
                                {QStringLiteral("stepH"), kStepH},
                                {QStringLiteral("minWidth"), 320},
                                {QStringLiteral("minHeight"), kMainH}});
        QJsonObject eq = win(QStringLiteral("eq"), kEqH, QStringLiteral("main"));
        eq.insert(QStringLiteral("resize"),
                  zeroMins
                      ? QJsonObject{{QStringLiteral("axes"), QStringLiteral("vh")},
                                    {QStringLiteral("stepH"), kStepH},
                                    {QStringLiteral("stepW"), kStepW},
                                    {QStringLiteral("minWidth"), 0},
                                    {QStringLiteral("minHeight"), 0}}
                      : QJsonObject{{QStringLiteral("axes"), QStringLiteral("v")},
                                    {QStringLiteral("stepH"), kStepH},
                                    {QStringLiteral("minHeight"), kEqMinH}});
        QJsonObject pl = win(QStringLiteral("pl"), kPlH, QStringLiteral("eq"));
        if (offGridPl)
            pl.insert(QStringLiteral("resize"),
                      QJsonObject{{QStringLiteral("axes"), QStringLiteral("v")},
                                  {QStringLiteral("stepH"), kStepH},
                                  {QStringLiteral("minHeight"), kEqMinH}});
        QJsonArray decls;
        for (QJsonObject* w : {&main, &eq, &pl}) {
            if (hidden.contains(w->value(QStringLiteral("id")).toString()))
                w->insert(QStringLiteral("initial"), QStringLiteral("hidden"));
            decls << *w;
        }
        uiBlock = QJsonObject{
            {QStringLiteral("snap"), QJsonObject{{QStringLiteral("distance"), 10}}},
            {QStringLiteral("windows"), decls}};
        return host->build(uiBlock);
    }

    QWindow* window(const QString& id) const {
        for (QWindow* w : QGuiApplication::topLevelWindows())
            if (w->title() == title(id)) return w;
        return nullptr;
    }

    QJsonObject declOf(const QString& id) const {
        for (const QJsonValue& v : uiBlock.value(QStringLiteral("windows")).toArray())
            if (v.toObject().value(QStringLiteral("id")).toString() == id) return v.toObject();
        return {};
    }

    MeloUiWindow* facade(const QString& id) const {
        return qobject_cast<MeloUiWindow*>(bridge->window().value(id).value<QObject*>());
    }

    QSize sizeOf(const QString& id) const {
        QObject* f = bridge->window().value(id).value<QObject*>();
        return f ? QSize(f->property("width").toInt(), f->property("height").toInt()) : QSize();
    }

    QPoint at(const QString& id) const {
        QObject* f = bridge->window().value(id).value<QObject*>();
        return f ? QPoint(f->property("x").toInt(), f->property("y").toInt()) : QPoint();
    }
};

struct ScriptRun {
    QJSEngine js;
    QString error;

    struct FakeWin { qint64 pid; QString caption; int x, y, w, h; };

    bool run(const QString& script, const QList<FakeWin>& wins) {
        QString harness = QStringLiteral(
            "var calls = [];\n"
            "function callDBus() { calls.push(Array.prototype.slice.call(arguments)); }\n"
            "function mkWin(pid, caption, x, y, w, h) {\n"
            "  var hs = [], gs = [];\n"
            "  return { pid: pid, caption: caption, resize: false,\n"
            "           frameGeometry: { x: x, y: y, width: w, height: h },\n"
            "           frameGeometryChanged: { connect: function(f) { gs.push(f); } },\n"
            "           interactiveMoveResizeFinished: { connect: function(f) { hs.push(f); } },\n"
            "           armed: function() { return hs.length; },\n"
            "           geometryArmed: function() { return gs.length; },\n"
            "           move: function(nx, ny) {\n"
            "             this.frameGeometry = { x: nx, y: ny, width: this.frameGeometry.width,\n"
            "                                    height: this.frameGeometry.height };\n"
            "             for (var i = 0; i < gs.length; ++i) gs[i]();\n"
            "           },\n"
            "           fire: function() { for (var i = 0; i < hs.length; ++i) hs[i](); } };\n"
            "}\n"
            "var wins = [];\n"
            "var addedHandlers = [];\n"
            "var workspace = { windowList: function() { return wins; },\n"
            "                  windowAdded: { connect: function(f) { addedHandlers.push(f); } },\n"
            "                  cursorPos: { x: 0, y: 0 } };\n");
        for (const FakeWin& w : wins) {
            QString lit = QString::fromUtf8(QJsonDocument(QJsonArray{w.caption})
                                                .toJson(QJsonDocument::Compact))
                              .mid(1).chopped(1);
            lit.replace(QChar(0x2028), QLatin1String("\\u2028"));
            lit.replace(QChar(0x2029), QLatin1String("\\u2029"));
            harness += QStringLiteral("wins.push(mkWin(%1, %2, %3, %4, %5, %6));\n")
                           .arg(QString::number(w.pid), lit,
                                QString::number(w.x), QString::number(w.y),
                                QString::number(w.w), QString::number(w.h));
        }
        if (!eval(harness)) return false;
        return eval(script);
    }

    bool eval(const QString& code) {
        const QJSValue v = js.evaluate(code);
        if (v.isError()) {
            error = v.toString();
            return false;
        }
        return true;
    }

    QJsonArray calls() {
        const QJSValue v = js.evaluate(QStringLiteral("JSON.stringify(calls)"));
        return QJsonDocument::fromJson(v.toString().toUtf8()).array();
    }
    QJSValue value(const QString& expr) { return js.evaluate(expr); }
};

class TstWindowSnap : public QObject {
    Q_OBJECT

    static constexpr qint64 kPid = 4242;
    static QString svc() { return QStringLiteral("com.melo.Geometry.instance4242"); }
    static QString cap(const QString& id) {
        return QStringLiteral("melo-plugin-snapper-%1").arg(id);
    }

    static void report(WindowController* wc, const QString& caption, int x, int y,
                       int w = 320, int h = 80) {
        const bool sent = QMetaObject::invokeMethod(
            wc, "windowGeometry", Qt::DirectConnection,
            Q_ARG(QString, caption), Q_ARG(int, x), Q_ARG(int, y),
            Q_ARG(int, w), Q_ARG(int, h));
        QVERIFY2(sent, "WindowController::windowGeometry(QString,int,int,int,int) is not there");
    }

private slots:

    void theScriptReportsOnlyThisProcessesWindows() {
        ScriptRun r;
        QVERIFY2(r.run(WindowController::windowGeometryScript(
                           {cap("main"), cap("eq")}, kPid, svc()),
                       {{kPid, cap("main"), 100, 200, 320, kMainH},
                        {kPid + 1, cap("main"), 900, 900, 320, kMainH},
                        {kPid + 1, cap("eq"), 900, 900, 320, kEqH}}),
                 qPrintable(r.error));

        const QJsonArray calls = r.calls();
        QCOMPARE(calls.size(), 1);
        const QJsonArray c = calls.at(0).toArray();
        QCOMPARE(c.at(0).toString(), svc());
        QCOMPARE(c.at(1).toString(), QStringLiteral("/melo/geometry"));
        QCOMPARE(c.at(2).toString(), QStringLiteral("com.melo.Geometry"));
        QCOMPARE(c.at(3).toString(), QStringLiteral("ReportWindow"));
        QCOMPARE(c.size(), 5);
        QCOMPARE(c.at(4).toString(), cap("main") + QStringLiteral(",100,200,320,80"));

        QCOMPARE(r.value(QStringLiteral("wins[0].armed()")).toInt(), 1);
        QCOMPARE(r.value(QStringLiteral("wins[1].armed()")).toInt(), 0);
        QCOMPARE(r.value(QStringLiteral("wins[2].armed()")).toInt(), 0);
    }

    void aFinishedInteractiveMoveReportsTheNewGeometry() {
        ScriptRun r;
        QVERIFY2(r.run(WindowController::windowGeometryScript({cap("main")}, kPid, svc()),
                       {{kPid, cap("main"), 0, 0, 320, kMainH}}), qPrintable(r.error));
        QCOMPARE(r.calls().size(), 1);
        QVERIFY2(r.eval(QStringLiteral(
            "wins[0].frameGeometry = { x: 640, y: 480, width: 320, height: 80 };\n"
            "wins[0].fire();\n")), qPrintable(r.error));
        const QJsonArray calls = r.calls();
        QCOMPARE(calls.size(), 2);
        QCOMPARE(calls.at(1).toArray().at(4).toString(),
                 cap("main") + QStringLiteral(",640,480,320,80"));
    }

    void aWindowThatAppearsLaterIsArmedToo() {
        ScriptRun r;
        QVERIFY2(r.run(WindowController::windowGeometryScript(
                           {cap("main"), cap("eq")}, kPid, svc()), {}), qPrintable(r.error));
        QCOMPARE(r.calls().size(), 0);
        QVERIFY(r.value(QStringLiteral("addedHandlers.length")).toInt() > 0);
        QVERIFY2(r.eval(QStringLiteral(
            "var late = mkWin(%1, \"%2\", 7, 8, 320, 116);\n"
            "addedHandlers[0](late);\n"
            "var foreign = mkWin(%3, \"%2\", 1, 1, 320, 116);\n"
            "addedHandlers[0](foreign);\n"
            "var unwatched = mkWin(%1, \"melo\", 1, 1, 320, 116);\n"
            "addedHandlers[0](unwatched);\n")
            .arg(QString::number(kPid), cap("eq"), QString::number(kPid + 1))),
            qPrintable(r.error));
        const QJsonArray calls = r.calls();
        QCOMPARE(calls.size(), 1);
        QCOMPARE(calls.at(0).toArray().at(4).toString(),
                 cap("eq") + QStringLiteral(",7,8,320,116"));
        QCOMPARE(r.value(QStringLiteral("foreign.armed()")).toInt(), 0);
        QCOMPARE(r.value(QStringLiteral("unwatched.armed()")).toInt(), 0);
    }

    void aCaptionFromTheProtoypeChainIsNotWatched() {
        ScriptRun r;
        QVERIFY2(r.run(WindowController::windowGeometryScript({cap("main")}, kPid, svc()),
                       {{kPid, QStringLiteral("toString"), 1, 2, 3, 4},
                        {kPid, QStringLiteral("constructor"), 1, 2, 3, 4},
                        {kPid, QStringLiteral("hasOwnProperty"), 1, 2, 3, 4},
                        {kPid, cap("main"), 5, 6, 320, kMainH}}), qPrintable(r.error));
        const QJsonArray calls = r.calls();
        QCOMPARE(calls.size(), 1);
        QCOMPARE(calls.at(0).toArray().at(4).toString(),
                 cap("main") + QStringLiteral(",5,6,320,80"));
    }


    void everyFacadeMemberIsInTheDocs() {
        QFile f(QStringLiteral(MELO_REPO_DIR "/docs/plugins.md"));
        QVERIFY2(f.open(QIODevice::ReadOnly), "cannot read docs/plugins.md");
        const QString doc = QString::fromUtf8(f.readAll());

        QSet<QString> documented;
        static const QRegularExpression notWord(QStringLiteral("[^A-Za-z0-9_]"));
        auto take = [&](const QString& text) {
            for (const QString& tok : text.split(notWord, Qt::SkipEmptyParts))
                documented.insert(tok);
        };
        QString prose = doc;
        static const QRegularExpression fence(
            QStringLiteral("```[^\n]*\n(.*?)```"),
            QRegularExpression::DotMatchesEverythingOption);
        auto fences = fence.globalMatch(doc);
        while (fences.hasNext()) take(fences.next().captured(1));
        prose.remove(fence);
        static const QRegularExpression span(QStringLiteral("`([^`]+)`"));
        auto spans = span.globalMatch(prose);
        while (spans.hasNext()) take(spans.next().captured(1));

        struct Facade { const char* path; const QMetaObject* mo; };
        const QVector<Facade> facades{
            {"MeloUi",             &MeloUi::staticMetaObject},
            {"MeloUi.player",      &MeloUiPlayer::staticMetaObject},
            {"MeloUi.settings",    &MeloUiSettings::staticMetaObject},
            {"MeloUi.queue",       &MeloUiQueue::staticMetaObject},
            {"MeloUi.suggestions", &MeloUiSuggestions::staticMetaObject},
            {"MeloUi.eq",          &MeloUiEq::staticMetaObject},
            {"MeloUi.spectrum",    &MeloUiSpectrum::staticMetaObject},
            {"MeloUi.app",         &MeloUiApp::staticMetaObject},
            {"MeloUi.window.<id>", &MeloUiWindow::staticMetaObject},
            {"MeloUi.archives",    &MeloUiArchives::staticMetaObject},
            {"MeloUi.archives.get(...)", &MeloUiArchive::staticMetaObject},
        };

        QStringList missing;
        for (const Facade& fa : facades) {
            const QMetaObject* mo = fa.mo;
            for (int i = mo->propertyOffset(); i < mo->propertyCount(); ++i) {
                const QString n = QString::fromLatin1(mo->property(i).name());
                if (!documented.contains(n))
                    missing << QStringLiteral("%1.%2").arg(QLatin1String(fa.path), n);
            }
            for (int i = mo->methodOffset(); i < mo->methodCount(); ++i) {
                const QMetaMethod m = mo->method(i);
                if (m.methodType() != QMetaMethod::Method) continue;
                const QString n = QString::fromLatin1(m.name());
                if (!documented.contains(n))
                    missing << QStringLiteral("%1.%2()").arg(QLatin1String(fa.path), n);
            }
        }
        QVERIFY2(missing.isEmpty(),
                 qPrintable(QStringLiteral("undocumented, add to docs/plugins.md: ")
                                + missing.join(QStringLiteral(", "))));
    }

    void pluginGlueMovesTheGroupLiveButNeverMovesAnAncestor() {
        const QVariantList links{
            QVariantMap{{"leader", cap("main")}, {"follower", cap("eq")},
                        {"dx", 0}, {"dy", kMainH}},
            QVariantMap{{"leader", cap("main")}, {"follower", cap("pl")},
                        {"dx", 0}, {"dy", kMainH + kEqH}},
            QVariantMap{{"leader", cap("eq")}, {"follower", cap("pl")},
                        {"dx", 0}, {"dy", kEqH}},
        };
        ScriptRun r;
        QVERIFY2(r.run(WindowController::pluginWindowGlueScript(links, kPid),
                       {{kPid, cap("main"), 0, 0, 320, kMainH},
                        {kPid, cap("eq"), 0, kMainH, 320, kEqH},
                        {kPid, cap("pl"), 0, kMainH + kEqH, 320, kPlH}}),
                 qPrintable(r.error));

        QVERIFY2(r.eval(QStringLiteral("wins[0].move(500, 300);")), qPrintable(r.error));
        QCOMPARE(r.value(QStringLiteral("wins[1].frameGeometry.x")).toInt(), 500);
        QCOMPARE(r.value(QStringLiteral("wins[1].frameGeometry.y")).toInt(), 300 + kMainH);
        QCOMPARE(r.value(QStringLiteral("wins[2].frameGeometry.x")).toInt(), 500);
        QCOMPARE(r.value(QStringLiteral("wins[2].frameGeometry.y")).toInt(),
                 300 + kMainH + kEqH);

        QVERIFY2(r.eval(QStringLiteral("wins[1].move(700, 40);")), qPrintable(r.error));
        QCOMPARE(r.value(QStringLiteral("wins[0].frameGeometry.x")).toInt(), 500);
        QCOMPARE(r.value(QStringLiteral("wins[0].frameGeometry.y")).toInt(), 300);
        QCOMPARE(r.value(QStringLiteral("wins[2].frameGeometry.x")).toInt(), 700);
        QCOMPARE(r.value(QStringLiteral("wins[2].frameGeometry.y")).toInt(), 40 + kEqH);
    }

    void pluginGlueDoesNotFightResizeAndArmsLateWindows() {
        const QVariantList links{
            QVariantMap{{"leader", cap("main")}, {"follower", cap("eq")},
                        {"dx", 0}, {"dy", kMainH}},
        };
        ScriptRun r;
        QVERIFY2(r.run(WindowController::pluginWindowGlueScript(links, kPid),
                       {{kPid, cap("main"), 0, 0, 320, kMainH}}), qPrintable(r.error));
        QVERIFY(r.value(QStringLiteral("addedHandlers.length")).toInt() > 0);
        QVERIFY2(r.eval(QStringLiteral(
            "var late = mkWin(%1, \"%2\", 900, 900, 320, 116);\n"
            "addedHandlers[0](late);\n")
            .arg(QString::number(kPid), cap("eq"))), qPrintable(r.error));
        QCOMPARE(r.value(QStringLiteral("late.frameGeometry.x")).toInt(), 0);
        QCOMPARE(r.value(QStringLiteral("late.frameGeometry.y")).toInt(), kMainH);

        QVERIFY2(r.eval(QStringLiteral(
            "wins[0].resize = true; wins[0].move(50, 60);\n")), qPrintable(r.error));
        QCOMPARE(r.value(QStringLiteral("late.frameGeometry.x")).toInt(), 0);
        QVERIFY2(r.eval(QStringLiteral(
            "wins[0].resize = false; wins[0].fire();\n")), qPrintable(r.error));
        QCOMPARE(r.value(QStringLiteral("late.frameGeometry.x")).toInt(), 50);
        QCOMPARE(r.value(QStringLiteral("late.frameGeometry.y")).toInt(), 60 + kMainH);
    }

    void ahostileCaptionDoesNotBreakTheScript_data() {
        QTest::addColumn<QString>("caption");
        QTest::newRow("line separator U+2028")
            << QStringLiteral("melo-plugin-a%1main").arg(QChar(0x2028));
        QTest::newRow("paragraph separator U+2029")
            << QStringLiteral("melo-plugin-a%1main").arg(QChar(0x2029));
        QTest::newRow("arg marker") << QStringLiteral("%1-%2");
        QTest::newRow("double quote") << QStringLiteral("a\"b");
        QTest::newRow("backslash") << QStringLiteral("a\\b");
        QTest::newRow("newline") << QStringLiteral("a\nb");
        QTest::newRow("comma") << QStringLiteral("a,b");
        QTest::newRow("brace") << QStringLiteral("}); evil(); ({");
    }

    void ahostileCaptionDoesNotBreakTheScript() {
        QFETCH(QString, caption);
        const QString script = WindowController::windowGeometryScript({caption}, kPid, svc());
        QVERIFY2(script.contains(QStringLiteral("w.pid !== 4242")),
                 qPrintable(QStringLiteral("no pid guard in:\n%1").arg(script)));
        QVERIFY(!script.contains(QChar(0x2028)));
        QVERIFY(!script.contains(QChar(0x2029)));

        ScriptRun r;
        QVERIFY2(r.run(script, {{kPid, caption, 11, 22, 320, 80}}), qPrintable(r.error));
        const QJsonArray calls = r.calls();
        QCOMPARE(calls.size(), 1);
        QCOMPARE(calls.at(0).toArray().at(4).toString(),
                 caption + QStringLiteral(",11,22,320,80"));
    }

    void theOneStringPayloadIsParsedOrDropped_data() {
        QTest::addColumn<QString>("payload");
        QTest::addColumn<bool>("ok");
        QTest::addColumn<QString>("caption");
        QTest::addColumn<int>("x");
        QTest::addColumn<int>("y");
        QTest::addColumn<int>("w");
        QTest::addColumn<int>("h");

        QTest::newRow("ordinary") << QStringLiteral("melo-plugin-a-main,10,20,320,80")
                                  << true << QStringLiteral("melo-plugin-a-main") << 10 << 20 << 320 << 80;
        QTest::newRow("negative") << QStringLiteral("cap,-5,-600,320,80")
                                  << true << QStringLiteral("cap") << -5 << -600 << 320 << 80;
        QTest::newRow("decimals") << QStringLiteral("cap,810.0,242.5,275.0,116.0")
                                  << true << QStringLiteral("cap") << 810 << 242 << 275 << 116;
        QTest::newRow("comma in the caption") << QStringLiteral("a,b,1,2,3,4")
                                  << true << QStringLiteral("a,b") << 1 << 2 << 3 << 4;
        QTest::newRow("too few fields") << QStringLiteral("cap,1,2,3") << false << QString() << 0 << 0 << 0 << 0;
        QTest::newRow("empty") << QString() << false << QString() << 0 << 0 << 0 << 0;
        QTest::newRow("no caption") << QStringLiteral(",1,2,3,4") << false << QString() << 0 << 0 << 0 << 0;
        QTest::newRow("x is not a number") << QStringLiteral("cap,x,2,3,4") << false << QString() << 0 << 0 << 0 << 0;
        QTest::newRow("h is not a number") << QStringLiteral("cap,1,2,3,undefined") << false << QString() << 0 << 0 << 0 << 0;
        QTest::newRow("nothing but commas") << QStringLiteral(",,,,") << false << QString() << 0 << 0 << 0 << 0;
    }

    void theOneStringPayloadIsParsedOrDropped() {
        QFETCH(QString, payload);
        QFETCH(bool, ok);
        GeometryReceiver rx;
        QSignalSpy spy(&rx, &GeometryReceiver::windowReported);
        rx.ReportWindow(payload);
        QCOMPARE(spy.count(), ok ? 1 : 0);
        if (!ok) return;
        QFETCH(QString, caption);
        QFETCH(int, x); QFETCH(int, y); QFETCH(int, w); QFETCH(int, h);
        const QList<QVariant> a = spy.at(0);
        QCOMPARE(a.at(0).toString(), caption);
        QCOMPARE(a.at(1).toInt(), x);
        QCOMPARE(a.at(2).toInt(), y);
        QCOMPARE(a.at(3).toInt(), w);
        QCOMPARE(a.at(4).toInt(), h);
    }

    void theMainWindowReportStillParsesTheSameWay() {
        GeometryReceiver rx;
        QSignalSpy reported(&rx, &GeometryReceiver::reported);
        QSignalSpy perWindow(&rx, &GeometryReceiver::windowReported);
        QSignalSpy started(&rx, &GeometryReceiver::resizeStarted);
        rx.Report(QStringLiteral("810,242,275,116,1"));
        QCOMPARE(reported.count(), 1);
        QCOMPARE(reported.at(0), (QList<QVariant>{810, 242, 275, 116, true}));
        QCOMPARE(perWindow.count(), 0);
        rx.Report(QStringLiteral("start"));
        QCOMPARE(started.count(), 1);

        QSignalSpy moved(&rx, &GeometryReceiver::moveStarted);
        rx.Report(QStringLiteral("startMove"));
        QCOMPARE(moved.count(), 1);
        QCOMPARE(started.count(), 1);
        QCOMPARE(reported.count(), 1);
    }

    void theMainReportCarriesTheMiniBarsPlace() {
        GeometryReceiver rx;
        QSignalSpy reported(&rx, &GeometryReceiver::reported);
        QSignalSpy mini(&rx, &GeometryReceiver::miniReported);
        rx.Report(QStringLiteral("810,242,275,116,1,640,900"));
        QCOMPARE(reported.count(), 1);
        QCOMPARE(reported.at(0), (QList<QVariant>{810, 242, 275, 116, true}));
        QCOMPARE(mini.count(), 1);
        QCOMPARE(mini.at(0), (QList<QVariant>{640, 900}));
        rx.Report(QStringLiteral("810,242,275,116,0"));
        QCOMPARE(mini.count(), 1);
        rx.Report(QStringLiteral("810,242,275,116,0,x,900"));
        QCOMPARE(mini.count(), 1);
        QCOMPARE(reported.count(), 3);
    }

    void theReportArrivesOverDbusAsOneStringAndOnlyAsOneString() {
        if (!QDBusConnection::sessionBus().isConnected())
            QSKIP("no session bus");
        WindowController wc;
        QSignalSpy spy(&wc, &WindowController::windowGeometry);
        QDBusInterface self(QDBusConnection::sessionBus().baseService(),
                            QStringLiteral("/melo/geometry"),
                            QStringLiteral("com.melo.Geometry"),
                            QDBusConnection::sessionBus());
        QVERIFY(self.isValid());
        QDBusReply<void> one = self.call(QStringLiteral("ReportWindow"),
                                         QStringLiteral("melo-plugin-a-main,10,20,320,80"));
        QVERIFY2(one.isValid(), qPrintable(one.error().message()));
        QTRY_COMPARE(spy.count(), 1);
        QCOMPARE(spy.at(0).at(0).toString(), QStringLiteral("melo-plugin-a-main"));
        QCOMPARE(spy.at(0).at(1).toInt(), 10);
        QCOMPARE(spy.at(0).at(4).toInt(), 80);

        QDBusReply<void> many = self.call(QStringLiteral("ReportWindow"),
                                          QStringLiteral("melo-plugin-a-main"),
                                          10.0, 20.0, 320.0, 80.0);
        QVERIFY(!many.isValid());
        QCOMPARE(spy.count(), 1);
    }

    void theFirstReportForAWindowDoesNotMoveTheGroup() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.window(QStringLiteral("main"))->position(), QPoint(0, 0));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));

        report(&wc, cap("main"), 500, 300);
        QTest::qWait(300);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));
        QCOMPARE(fx.bridge->window().value(QStringLiteral("main"))
                     .value<QObject*>()->property("x").toInt(), 500);
    }

    void aReportedUserDragCarriesTheDockedGroup() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
        QCOMPARE(fx.bridge->window().value(QStringLiteral("main"))
                     .value<QObject*>()->property("y").toInt(), 300);
    }

    void aMoveNeverResizesTheWindowBeingMovedAtFractionalScale() {
        WindowController wc;
        PluginFixture fx;
        QString why;
        QVERIFY2(fx.buildShipped(&wc, &why), qPrintable(why));
        const double scale = 1.3;
        fx.host->setScale(scale);

        fx.facade(QStringLiteral("eq"))->show();
        fx.facade(QStringLiteral("playlist"))->show();
        QTest::qWait(250);
        QWindow* pl = fx.window(QStringLiteral("playlist"));
        report(&wc, cap("playlist"), pl->x(), pl->y());
        QTest::qWait(250);

        QJsonObject plDecl;
        for (const QJsonValue& v : fx.uiBlock.value(QStringLiteral("windows")).toArray())
            if (v.toObject().value(QStringLiteral("id")).toString() == QLatin1String("playlist"))
                plDecl = v.toObject();
        QVERIFY2(!plDecl.isEmpty(), "the shipped manifest has no playlist window");
        auto quantisedAtScale = [&](const QSize& physical) {
            const QSize logical(qRound(physical.width() / scale),
                                qRound(physical.height() / scale));
            const QSize p = PluginWindowHost::quantiseSize(plDecl, logical);
            return QSize(qMax(1, qRound(p.width() * scale)),
                         qMax(1, qRound(p.height() * scale)));
        };

        const QSize settled = pl->size();
        const QSize nudged(settled.width(), settled.height() - 20);
        QVERIFY2(quantisedAtScale(nudged) != settled,
                 "the nudge does not cross a step — this row cannot fail");

        fx.host->startPluginWindowDrag(QStringLiteral("playlist"));
        pl->resize(nudged);
        QTest::qWait(50);
        QCOMPARE(pl->size(), nudged);

        report(&wc, cap("playlist"), pl->x() + 400, pl->y() + 250);
        QTest::qWait(300);

        QCOMPARE(pl->size(), settled);
    }

    void aFinishedWaylandDragCarriesTheGroupWithoutWaitingToSettle() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);

        report(&wc, cap("main"), 500, 300);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
    }

    void aCompositorEchoOfOurOwnPlacementDoesNotMoveTheGroup() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(500, 300 + kMainH + kEqH));

        report(&wc, cap("eq"), 501, 300 + kMainH);
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(501, 300 + kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(500, 300 + kMainH + kEqH));
    }

    void aUserDragOfAWindowWeJustPlacedStillCarriesTheGroup() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        report(&wc, cap("main"), 500, 300);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(500, 300 + kMainH + kEqH));

        fx.host->setActive(true, false);
        fx.facade(QStringLiteral("eq"))->startDrag();
        report(&wc, cap("eq"), 800, 400);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(800, 400));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(800, 400 + kEqH));
    }

    void aDragReportedBeforeMelosOwnMovesDrainIsNotLost() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
    }

    void aSecondDragMovesTheGroupByTheSecondDeltaOnly() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));

        report(&wc, cap("main"), 510, 310);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(510, 310 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(510, 310 + kMainH + kEqH));
    }

    void aDragEndingNearTheDockSnapsFlushAndOneEndingFarDoesNot() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("eq"), 3, kMainH + 4, 320, kEqH);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));

        report(&wc, cap("eq"), 700, 40, 320, kEqH);
        QTRY_COMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(700, 40 + kEqH));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(700, 40));
        report(&wc, cap("main"), 0, 200);
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(700, 40));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
    }

    void aReportForACaptionTheHostDoesNotOwnChangesNothing() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        for (const QString& c : {QStringLiteral("melo"), QStringLiteral("melo-mini"),
                                 QStringLiteral("melo-plugin-snapper-nosuch"),
                                 QStringLiteral("melo-plugin-other-main"),
                                 QStringLiteral("MELO-PLUGIN-SNAPPER-MAIN"), QString()})
            report(&wc, c, 900, 900);
        QTest::qWait(300);
        QCOMPARE(fx.window(QStringLiteral("main"))->position(), QPoint(0, 0));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));
    }

    void aReportThatRepeatsThePositionIsNotADrag() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        for (int i = 0; i < 5; ++i) report(&wc, cap("main"), 0, 0, 320, kMainH + i);
        QTest::qWait(300);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));

        report(&wc, cap("main"), 500, 300);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
        report(&wc, cap("eq"), 500, 300 + kMainH, 320, kEqH + 7);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
    }

    void aSnapToCycleTerminates() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc, true),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        QElapsedTimer t;
        t.start();
        report(&wc, cap("main"), 400, 400);
        QTest::qWait(400);
        QVERIFY2(t.elapsed() < 4000, qPrintable(QStringLiteral("took %1ms").arg(t.elapsed())));
        QCOMPARE(fx.at(QStringLiteral("main")), QPoint(400, 400));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(400, 400 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(400, 400 + kMainH + kEqH));
    }

    void aFacadeNotificationNeverFiresInsideTheShellsOwnUpdate() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QSignalSpy spy(fx.facade(QStringLiteral("main")), &MeloUiWindow::changed);
        QVERIFY(spy.isValid());
        spy.clear();

        fx.host->setActive(true, false);
        QCOMPARE(fx.host->opacityEntries().at(0).toMap()
                     .value(QStringLiteral("opacity")).toDouble(), 1.0);
        QCOMPARE(spy.count(), 0);
        QTRY_VERIFY(spy.count() > 0);
    }

    void destroyingTheHostFromANotificationHandlerIsSurvivable() {
        WindowController wc;
        auto fx = std::make_unique<PluginFixture>();
        QVERIFY2(fx->build(&wc), qPrintable(fx->host ? fx->host->errorString()
                                                     : QStringLiteral("fixture setup failed")));
        PluginWindowHost* host = fx->host.release();
        int handled = 0;
        for (const QString& id : { QStringLiteral("main"), QStringLiteral("eq") })
            connect(fx->facade(id), &MeloUiWindow::changed, this, [&handled, &host] {
                if (++handled > 1) return;
                delete host;
                host = nullptr;
            });
        host->setActive(true, false);
        QTRY_COMPARE(handled, 1);
        QTest::qWait(50);
        QCOMPARE(handled, 1);
        QVERIFY(host == nullptr);
        fx->ui.reset();
        fx->bridge.reset();
    }

    void shadingAWindowReSeatsTheGroupDockedBelowIt() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));

        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kShadeH);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kShadeH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kShadeH + kEqH));

        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kMainH);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH + kEqH));

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("main"), 200, 300);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(200, 300 + kMainH));
    }

    void aSideDockedWindowIsNotMovedByAShade() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("eq"), 316, 3, 320, kEqH);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(320, 0));

        const QPoint plBefore = fx.window(QStringLiteral("pl"))->position();
        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kShadeH);
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(320, 0));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), plBefore);
    }

    void aWindowDeclaredHiddenSpendsNoHeightInTheChain() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc, false, nullptr, false,
                          false, {QStringLiteral("eq")}),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.facade(QStringLiteral("eq"))->visible(), false);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH));
    }

    void hidingAndShowingAWindowReSeatsTheGroupDockedBelowIt() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));

        fx.facade(QStringLiteral("eq"))->hide();
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(), QPoint(0, kMainH));

        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));

        fx.facade(QStringLiteral("eq"))->hide();
        fx.facade(QStringLiteral("pl"))->hide();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        fx.facade(QStringLiteral("pl"))->show();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("main"), 200, 300);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(200, 300 + kMainH + kEqH));
    }

    void aSideDockedWindowCollapsesOntoAHiddenTarget() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("pl"), 316, kMainH + 3, 320, kPlH);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(320, kMainH));

        fx.facade(QStringLiteral("eq"))->hide();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(320, kMainH));
    }

    void aWindowDockedAboveItsTargetMovesForItsOwnVisibility() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("pl"), 3, kMainH - kPlH + 3, 320, kPlH);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH - kPlH));

        fx.facade(QStringLiteral("pl"))->hide();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH));
        fx.facade(QStringLiteral("pl"))->show();
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH - kPlH));
    }

    void leavingMiniModeDoesNotCollapseTheChain() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        fx.host->setActive(true, false);
        const QPoint eqAt = fx.at(QStringLiteral("eq")), plAt = fx.at(QStringLiteral("pl"));
        QCOMPARE(plAt, QPoint(0, kMainH + kEqH));

        fx.host->setActive(false, false);
        fx.facade(QStringLiteral("main"))->toggleShade();
        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.at(QStringLiteral("eq")), eqAt);
        QCOMPARE(fx.at(QStringLiteral("pl")), plAt);

        fx.host->setActive(true, false);
        QCOMPARE(fx.at(QStringLiteral("eq")), eqAt);
        QCOMPARE(fx.at(QStringLiteral("pl")), plAt);
    }

    void aBackedWindowBlursBehindItsShape() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY(fx.prepare(&wc, nullptr));
        QQmlEngine melo;
        int made = 0;
        fx.host->setBackingFactory([&](const QString& kind) -> QQuickItem* {
            ++made;
            QQmlComponent c(&melo);
            c.setData("import QtQuick\nRectangle { color: \"red\"; property string kind; property bool glass: true; "
                      "property real contrast: 1; property real saturation: 1 }\n", QUrl());
            auto* item = qobject_cast<QQuickItem*>(c.create());
            if (item) item->setProperty("kind", kind);
            return item;
        });
        auto win = [](const QString& id, const QString& backing) {
            QJsonObject o{{QStringLiteral("id"), id}, {QStringLiteral("qml"), QStringLiteral("window.qml")},
                          {QStringLiteral("width"), 440}, {QStringLiteral("height"), 150}};
            if (!backing.isEmpty()) o.insert(QStringLiteral("backing"), backing);
            return o;
        };
        QJsonObject pass = win(QStringLiteral("pass"), QStringLiteral("menu"));
        pass.insert(QStringLiteral("primary"), true);
        {
            QFile f(QDir(fx.dir.path()).filePath(QStringLiteral("clear.qml")));
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write("import QtQuick\nItem { Rectangle { x: 200; y: 60; width: 40; height: 30; color: \"#00ff00\" } }\n");
        }
        pass.insert(QStringLiteral("qml"), QStringLiteral("clear.qml"));
        const QJsonArray decls{pass, win(QStringLiteral("plain"), QString())};
        QVERIFY2(fx.host->build(QJsonObject{{QStringLiteral("windows"), decls}}),
                 qPrintable(fx.host->errorString()));
        fx.host->setActive(true, false);
        QCOMPARE(made, 1);
        QQuickItem* backing = fx.host->backingItem(QStringLiteral("pass"));
        QVERIFY(backing);
        QCOMPARE(backing->property("kind").toString(), QStringLiteral("menu"));
        QVERIFY(!fx.host->backingItem(QStringLiteral("plain")));
        QTRY_VERIFY(fx.window(QStringLiteral("pass")) && fx.window(QStringLiteral("pass"))->isVisible());
        QTRY_VERIFY(fx.host->backingBlurOn(QStringLiteral("pass")));
        QCOMPARE(fx.host->backingBlurRegion(QStringLiteral("pass")), QRegion(0, 0, 440, 150));
        QVERIFY(!fx.host->backingBlurOn(QStringLiteral("plain")));
        {
            auto* qw = qobject_cast<QQuickWindow*>(fx.window(QStringLiteral("pass")));
            QVERIFY(qw);
            const QImage img = qw->grabWindow();
            QCOMPARE(QColor(img.pixel(5, 5)), QColor("#ff0000"));
            QCOMPARE(QColor(img.pixel(220, 75)), QColor("#00ff00"));
        }

        backing->setProperty("glass", false);
        QVERIFY(!fx.host->backingBlurOn(QStringLiteral("pass")));
        backing->setProperty("glass", true);
        QVERIFY(fx.host->backingBlurOn(QStringLiteral("pass")));

        fx.facade(QStringLiteral("pass"))->setShape(QVariantList{QVariantList{10, 0, 430, 0, 430, 150, 10, 150}});
        QCOMPARE(fx.host->backingBlurRegion(QStringLiteral("pass")), QRegion(10, 0, 420, 150));

        fx.host->setActive(false, false);
        QVERIFY(!fx.host->backingBlurOn(QStringLiteral("pass")));
    }

    void aBackingFollowsThePointer() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY(fx.prepare(&wc, nullptr));
        QQmlEngine melo;
        fx.host->setBackingFactory([&](const QString& kind) -> QQuickItem* {
            QQmlComponent c(&melo);
            c.setData("import QtQuick\nItem { property string kind; property bool hovered: false; "
                      "readonly property bool glass: hovered; property real contrast: 1; property real saturation: 1 }\n", QUrl());
            auto* item = qobject_cast<QQuickItem*>(c.create());
            if (item) item->setProperty("kind", kind);
            return item;
        });
        const QJsonObject o{{QStringLiteral("id"), QStringLiteral("pass")}, {QStringLiteral("qml"), QStringLiteral("window.qml")},
                            {QStringLiteral("width"), 440}, {QStringLiteral("height"), 150},
                            {QStringLiteral("backing"), QStringLiteral("window")}, {QStringLiteral("primary"), true}};
        QVERIFY2(fx.host->build(QJsonObject{{QStringLiteral("windows"), QJsonArray{o}}}),
                 qPrintable(fx.host->errorString()));
        fx.host->setActive(true, false);
        QTRY_VERIFY(fx.window(QStringLiteral("pass")) && fx.window(QStringLiteral("pass"))->isVisible());
        QWindow* w = fx.window(QStringLiteral("pass"));
        QVERIFY(!fx.host->backingBlurOn(QStringLiteral("pass")));
        QEnterEvent enter(QPointF(20, 20), QPointF(20, 20), QPointF(20, 20));
        QCoreApplication::sendEvent(w, &enter);
        QVERIFY(fx.host->backingItem(QStringLiteral("pass"))->property("hovered").toBool());
        QVERIFY(fx.host->backingBlurOn(QStringLiteral("pass")));
        QEvent leave(QEvent::Leave);
        QCoreApplication::sendEvent(w, &leave);
        QVERIFY(!fx.host->backingBlurOn(QStringLiteral("pass")));
    }

    void theShippedManifestIsTheOneTheShellReads() {
        WindowController wc;
        PluginFixture fx;
        QString why;
        QVERIFY2(fx.buildShipped(&wc, &why), qPrintable(why));

        QCOMPARE(fx.sizeOf(QStringLiteral("main")), QSize(275, 116));
        QCOMPARE(fx.sizeOf(QStringLiteral("eq")), QSize(275, 116));
        QCOMPARE(fx.sizeOf(QStringLiteral("playlist")), QSize(275, 232));
        const QWindow* pl = fx.window(QStringLiteral("playlist"));
        QCOMPARE(pl->minimumHeight(), 116);
        QCOMPARE(pl->minimumWidth(), 275);
        QCOMPARE(pl->maximumWidth(), (1 << 24) - 1);
        QCOMPARE(pl->maximumHeight(), (1 << 24) - 1);

        QCOMPARE(fx.facade(QStringLiteral("main"))->visible(), true);
        QCOMPARE(fx.facade(QStringLiteral("eq"))->visible(), false);
        QCOMPARE(fx.facade(QStringLiteral("playlist"))->visible(), false);

        QCOMPARE(fx.at(QStringLiteral("playlist")), QPoint(0, 116));
        fx.facade(QStringLiteral("playlist"))->show();
        QCOMPARE(fx.at(QStringLiteral("playlist")), QPoint(0, 116));
        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, 116));
        QCOMPARE(fx.at(QStringLiteral("playlist")), QPoint(0, 232));
        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), 14);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, 14));
        QCOMPARE(fx.at(QStringLiteral("playlist")), QPoint(0, 14 + 116));
    }

    void aDockedChainIsOneGroupWithOffsetsInDeclarationOrder() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        const auto groups = fx.host->windowGroups();
        QCOMPARE(groups.size(), 1);
        QCOMPARE(groups[0].ids, (QStringList{"main", "eq", "pl"}));
        QCOMPARE(groups[0].origin, QPoint(0, 0));
        QCOMPARE(groups[0].size, QSize(320, kMainH + kEqH + kPlH));
        QCOMPARE(groups[0].offset.value("main"), QPoint(0, 0));
        QCOMPARE(groups[0].offset.value("eq"), QPoint(0, kMainH));
        QCOMPARE(groups[0].offset.value("pl"), QPoint(0, kMainH + kEqH));
    }

    void detachingAChildSplitsTheGroupAndKeepsItsOwnSubtree() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);
        report(&wc, cap("eq"), 700, 40);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(700, 40 + kEqH));

        const auto groups = fx.host->windowGroups();
        QCOMPARE(groups.size(), 2);
        QCOMPARE(groups[0].ids, (QStringList{"main"}));
        QCOMPARE(groups[0].size, QSize(320, kMainH));
        QCOMPARE(groups[1].ids, (QStringList{"eq", "pl"}));
        QCOMPARE(groups[1].origin, QPoint(700, 40));
        QCOMPARE(groups[1].size, QSize(320, kEqH + kPlH));
        QCOMPARE(groups[1].offset.value("eq"), QPoint(0, 0));
        QCOMPARE(groups[1].offset.value("pl"), QPoint(0, kEqH));
    }

    void aHiddenPanelStaysInTheGroupAndSpendsNoExtent() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        fx.facade(QStringLiteral("pl"))->hide();
        QTest::qWait(250);

        const auto groups = fx.host->windowGroups();
        QCOMPARE(groups.size(), 1);
        QVERIFY2(groups[0].ids.contains(QStringLiteral("pl")),
                 "a hidden panel left the group it is still attached to");
        QCOMPARE(groups[0].size, QSize(320, kMainH + kEqH));
    }

    void aDockedGroupIsOneMappedWindowSizedToTheBox() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QTest::qWait(250);

        QEXPECT_FAIL("", "applyGroups() is not wired yet", Abort);

        int mapped = 0;
        for (const QString& id : {QStringLiteral("main"), QStringLiteral("eq"),
                                  QStringLiteral("pl")})
            if (fx.window(id)->isVisible()) ++mapped;
        QCOMPARE(mapped, 1);
        QVERIFY2(fx.window(QStringLiteral("main"))->isVisible(),
                 "the host is the first member in declaration order");
        QCOMPARE(fx.window(QStringLiteral("main"))->size(),
                 QSize(320, kMainH + kEqH + kPlH));
    }

    void groupingDoesNotChangeAnyGeometryTheFacadesReport() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QTest::qWait(250);

        struct Expect { const char* id; QPoint at; QSize size; };
        const Expect rows[] = {
            {"main", QPoint(0, 0),                 QSize(320, kMainH)},
            {"eq",   QPoint(0, kMainH),            QSize(320, kEqH)},
            {"pl",   QPoint(0, kMainH + kEqH),     QSize(320, kPlH)},
        };
        for (const Expect& e : rows) {
            MeloUiWindow* f = fx.facade(QString::fromLatin1(e.id));
            QVERIFY2(f, e.id);
            QCOMPARE(QPoint(f->x(), f->y()), e.at);
            QCOMPARE(QSize(f->width(), f->height()), e.size);
        }
    }

    void aDetachedSubgroupSurvivesDismissAndSilence() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("main"), 300, 200);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(300, 200 + kMainH + kEqH));
        report(&wc, cap("eq"), 700, 40);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(700, 40 + kEqH));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(700, 40));

        const QPoint mainAt = fx.at(QStringLiteral("main"));
        const QPoint eqAt = fx.at(QStringLiteral("eq"));
        const QPoint plAt = fx.at(QStringLiteral("pl"));

        fx.host->dismissWindows();
        QTest::qWait(200);
        fx.facade(QStringLiteral("main"))->show();
        fx.facade(QStringLiteral("eq"))->show();
        fx.facade(QStringLiteral("pl"))->show();
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("main")), mainAt);
        QCOMPARE(fx.at(QStringLiteral("eq")), eqAt);
        QCOMPARE(fx.at(QStringLiteral("pl")), plAt);

        fx.host->setActive(false, false);
        fx.host->setActive(true, false);
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("main")), mainAt);
        QCOMPARE(fx.at(QStringLiteral("eq")), eqAt);
        QCOMPARE(fx.at(QStringLiteral("pl")), plAt);
    }

    void pluginScaleChangesWindowsContentAndDockingAsOneGeometry() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QObject::connect(fx.bridge->appObj(), &MeloUiApp::scaleRequested, fx.host.get(),
                         &PluginWindowHost::setScale);
        fx.bridge->appObj()->setScale(1.25);

        QCOMPARE(fx.sizeOf(QStringLiteral("main")), QSize(400, 100));
        QCOMPARE(fx.sizeOf(QStringLiteral("eq")), QSize(400, 145));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, 100));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, 245));

        auto* quickMain = qobject_cast<QQuickWindow*>(fx.window(QStringLiteral("main")));
        QVERIFY(quickMain);
        QQuickItem* gate = quickMain->contentItem()->childItems().value(0);
        QVERIFY(gate);
        QQuickItem* pluginRoot = gate->childItems().value(0);
        QVERIFY(pluginRoot);
        QCOMPARE(pluginRoot->scale(), 1.25);
        QCOMPARE(pluginRoot->size(), QSizeF(320, kMainH));

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, 100);
        report(&wc, cap("pl"), 0, 245);
        QTest::qWait(200);
        report(&wc, cap("eq"), 12, 112);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(0, 100));

        fx.host->setActive(true, false);
        fx.facade(QStringLiteral("main"))->setShape(QVariantList{
            QVariantList{0, 0, 320, 0, 320, kMainH, 0, kMainH}
        });
        QCOMPARE(fx.window(QStringLiteral("main"))->mask(), QRegion(0, 0, 400, 100));

        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), 25);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, 25));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, 170));
    }

    void shippedWinampWindowsPaintWithoutEnteringCompact() {
        WindowController wc;
        PluginFixture fx;
        QString why;
        QVERIFY2(fx.buildShipped(&wc, &why), qPrintable(why));
        QCOMPARE(fx.facade(QStringLiteral("main"))->visible(), true);
        QCOMPARE(fx.facade(QStringLiteral("eq"))->visible(), false);
        QCOMPARE(int(fx.host->resizeGrabEdges(QStringLiteral("main"))), 0);
        bool mainOn = false;
        for (const QVariant& v : fx.host->opacityEntries()) {
            const QVariantMap m = v.toMap();
            if (m.value(QStringLiteral("title")).toString().endsWith(QStringLiteral("-main")))
                mainOn = m.value(QStringLiteral("opacity")).toDouble() == 1.0;
        }
        QVERIFY2(mainOn, "shipped main window is silent after build — still gated on mini");

        fx.facade(QStringLiteral("eq"))->show();
        QCOMPARE(fx.facade(QStringLiteral("eq"))->visible(), true);
        bool eqOn = false;
        for (const QVariant& v : fx.host->opacityEntries()) {
            const QVariantMap m = v.toMap();
            if (m.value(QStringLiteral("title")).toString().contains(QStringLiteral("-eq")))
                eqOn = m.value(QStringLiteral("opacity")).toDouble() == 1.0;
        }
        QVERIFY(eqOn);
    }

    void aFirstReportIsNotAdoptedForAWindowMeloHasAlreadyPlaced() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 850, 509, 320, kEqH);
        report(&wc, cap("pl"), 850, 537, 320, kPlH);
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));
        QCOMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(0, kMainH));

        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.window(QStringLiteral("eq"))->position(), QPoint(500, 300 + kMainH));
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(500, 300 + kMainH + kEqH));
    }

    void watchWindowGeometryIsNotReachableFromQml() {
        const QMetaObject* mo = &WindowController::staticMetaObject;
        QCOMPARE(mo->indexOfMethod("watchWindowGeometry(QStringList)"), -1);
        QCOMPARE(mo->indexOfMethod("setPluginWindowGlue(QVariantList)"), -1);
        QVERIFY(mo->indexOfMethod("reportMainGeometry()") >= 0);
        QVERIFY(mo->indexOfMethod("applyMainPosition(int,int)") >= 0);
        QCOMPARE(mo->indexOfMethod("windowGeometryScript(QStringList,qint64,QString)"), -1);
        QCOMPARE(mo->indexOfMethod("pluginWindowGlueScript(QVariantList,qint64)"), -1);
    }

    void theOpacitySetIsStillOneBatchForEveryWindow() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        fx.host->setActive(true, false);
        const QVariantList on = fx.host->opacityEntries();
        QCOMPARE(on.size(), 3);
        for (const QVariant& v : on) QCOMPARE(v.toMap().value(QStringLiteral("opacity")).toDouble(), 1.0);
        QStringList titles;
        for (const QVariant& v : on) titles << v.toMap().value(QStringLiteral("title")).toString();
        QCOMPARE(titles, fx.host->windowTitles());

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("main"), 300, 300);
        QTest::qWait(300);
        QCOMPARE(fx.host->opacityEntries().size(), 3);
        fx.host->setActive(false, false);
        const QVariantList off = fx.host->opacityEntries();
        QCOMPARE(off.size(), 3);
        for (const QVariant& v : off) QCOMPARE(v.toMap().value(QStringLiteral("opacity")).toDouble(), 0.0);
    }

    void aHostIsLiveAfterBuildWithoutAMiniToggle() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        const QVariantList ops = fx.host->opacityEntries();
        QCOMPARE(ops.size(), 3);
        for (const QVariant& v : ops)
            QCOMPARE(v.toMap().value(QStringLiteral("opacity")).toDouble(), 1.0);
        QCOMPARE(int(fx.host->resizeGrabEdges(QStringLiteral("eq"))),
                 int(Qt::BottomEdge));
        fx.host->setActive(false, false);
        QCOMPARE(int(fx.host->resizeGrabEdges(QStringLiteral("eq"))), 0);
        for (const QVariant& v : fx.host->opacityEntries())
            QCOMPARE(v.toMap().value(QStringLiteral("opacity")).toDouble(), 0.0);
    }

    void theFftRequestFollowsPluginWindowVisibility() {
        WindowController wc;
        SpectrumSource spectrum;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc, false, &spectrum),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        QCOMPARE(spectrum.owners().size(), 1);
        QVERIFY(spectrum.running());

        fx.host->setActive(false, false);
        QVERIFY2(!spectrum.running(), "silencing the host left the FFT on");
        QVERIFY(spectrum.owners().isEmpty());

        fx.host->setActive(true, false);
        QCOMPARE(spectrum.owners().size(), 1);
        QVERIFY(spectrum.running());
        QVERIFY(!spectrum.owners().contains(QStringLiteral("background")));

        for (const QString& id : {QStringLiteral("main"), QStringLiteral("eq"),
                                  QStringLiteral("pl")})
            fx.host->setPluginWindowShown(id, false);
        QVERIFY2(!spectrum.running(), "hidden plugin windows pinned the FFT on");

        fx.host->setPluginWindowShown(QStringLiteral("eq"), true);
        QVERIFY(spectrum.running());

        fx.host->setPluginWindowShown(QStringLiteral("main"), true);
        fx.host->setPluginWindowShown(QStringLiteral("pl"), true);
        QCOMPARE(spectrum.owners().size(), 1);
        for (const QString& id : {QStringLiteral("main"), QStringLiteral("eq"),
                                  QStringLiteral("pl")})
            fx.host->setPluginWindowShown(id, false);
        QVERIFY2(!spectrum.running(), "three shows and three hides left a hold — "
                                      "the request is being counted, not keyed");
        fx.host->setPluginWindowShown(QStringLiteral("main"), true);
        QVERIFY(spectrum.running());

        fx.host->setActive(false, false);
        QVERIFY2(!spectrum.running(), "silencing the host left the FFT on");
        QVERIFY(spectrum.owners().isEmpty());
    }

    void asecondHostCannotReleaseTheFirstHostsKey() {
        WindowController wc;
        SpectrumSource spectrum;

        PluginFixture first;
        QVERIFY2(first.build(&wc, false, &spectrum),
                 qPrintable(first.host ? first.host->errorString()
                                       : QStringLiteral("fixture setup failed")));
        first.host->setActive(true, false);
        QVERIFY(spectrum.running());
        const QStringList held = spectrum.owners();
        QCOMPARE(held.size(), 1);

        PluginFixture second;
        QVERIFY2(second.build(&wc, false, &spectrum),
                 qPrintable(second.host ? second.host->errorString()
                                        : QStringLiteral("fixture setup failed")));
        QVERIFY2(spectrum.running(), "a second host's build() released the first "
                                     "host's hold — the key is shared");
        QCOMPARE(spectrum.owners().size(), 2);

        second.host->setActive(false, false);
        QVERIFY2(spectrum.running(), "the second host's release took the first's too");
        QCOMPARE(spectrum.owners(), held);
        first.host->setActive(false, false);
        QVERIFY(!spectrum.running());
    }

    void aDestroyedHostReleasesTheFftWithoutDisturbingTheBackground() {
        WindowController wc;
        SpectrumSource spectrum;
        spectrum.request(QStringLiteral("background"), true);

        auto fx = std::make_unique<PluginFixture>();
        QVERIFY2(fx->build(&wc, false, &spectrum),
                 qPrintable(fx->host ? fx->host->errorString()
                                     : QStringLiteral("fixture setup failed")));
        fx->host->setActive(true, false);
        QCOMPARE(spectrum.owners().size(), 2);
        QVERIFY(spectrum.owners().contains(QStringLiteral("background")));

        spectrum.request(QStringLiteral("background"), false);
        QVERIFY2(spectrum.running(), "melo's background switched the FFT off under "
                                     "a plugin that still wants it");

        fx.reset();
        QVERIFY2(!spectrum.running(), "a destroyed host left the FFT running");
        QVERIFY(spectrum.owners().isEmpty());
    }

private:
    static QJsonObject mkDecl(int w, int h, const QString& axes,
                            int stepW, int stepH, int minW, int minH) {
        QJsonObject d{{QStringLiteral("id"), QStringLiteral("x")},
                      {QStringLiteral("width"), w}, {QStringLiteral("height"), h}};
        if (axes.isEmpty()) return d;
        QJsonObject r{{QStringLiteral("axes"), axes}};
        if (stepW > 0) r.insert(QStringLiteral("stepW"), stepW);
        if (stepH > 0) r.insert(QStringLiteral("stepH"), stepH);
        if (minW > 0) r.insert(QStringLiteral("minWidth"), minW);
        if (minH > 0) r.insert(QStringLiteral("minHeight"), minH);
        d.insert(QStringLiteral("resize"), r);
        return d;
    }

private slots:

    void theResizeBlockIsTheGridAWindowSnapsTo_data() {
        QTest::addColumn<QJsonObject>("decl");
        QTest::addColumn<QSize>("req");
        QTest::addColumn<QSize>("want");

        const QJsonObject pl = mkDecl(275, 232, QStringLiteral("v"), 0, 29, 0, 116);
        QTest::newRow("the declared size is already permitted") << pl << QSize(275, 232) << QSize(275, 232);
        QTest::newRow("a step up")     << pl << QSize(275, 261) << QSize(275, 261);
        QTest::newRow("just under a step") << pl << QSize(275, 246) << QSize(275, 232);
        QTest::newRow("just over the midpoint") << pl << QSize(275, 247) << QSize(275, 261);
        QTest::newRow("a whisker over") << pl << QSize(275, 233) << QSize(275, 232);
        QTest::newRow("a whisker under") << pl << QSize(275, 231) << QSize(275, 232);
        QTest::newRow("under the minimum") << pl << QSize(275, 100) << QSize(275, 116);
        QTest::newRow("zero")     << pl << QSize(275, 0) << QSize(275, 116);
        QTest::newRow("negative") << pl << QSize(275, -400) << QSize(275, 116);
        QTest::newRow("a width on a v-only window") << pl << QSize(900, 232) << QSize(275, 232);
        QTest::newRow("a narrower width too") << pl << QSize(10, 232) << QSize(275, 232);

        const QJsonObject fixed = mkDecl(320, 80, QString(), 0, 0, 0, 0);
        QTest::newRow("no resize block") << fixed << QSize(900, 900) << QSize(320, 80);

        const QJsonObject h = mkDecl(320, 80, QStringLiteral("h"), 25, 29, 320, 80);
        QTest::newRow("h: the width steps")  << h << QSize(355, 900) << QSize(345, 80);
        QTest::newRow("h: the height is pinned") << h << QSize(320, 900) << QSize(320, 80);

        const QJsonObject vh = mkDecl(320, 80, QStringLiteral("vh"), 25, 29, 320, 80);
        QTest::newRow("vh: both move")  << vh << QSize(370, 140) << QSize(370, 138);

        const QJsonObject nostep = mkDecl(320, 80, QStringLiteral("v"), 0, 0, 0, 100);
        QTest::newRow("no step: any height above the minimum") << nostep << QSize(320, 137) << QSize(320, 137);
        QTest::newRow("no step: the minimum still holds") << nostep << QSize(320, 4) << QSize(320, 100);

        const QJsonObject offset = mkDecl(320, 100, QStringLiteral("v"), 0, 29, 0, 100);
        QTest::newRow("the minimum is itself permitted") << offset << QSize(320, 100) << QSize(320, 100);
        QTest::newRow("and the grid runs from it") << offset << QSize(320, 130) << QSize(320, 129);

        QTest::newRow("an axes value the shell does not know")
            << mkDecl(320, 80, QStringLiteral("diagonal"), 25, 29, 0, 0) << QSize(900, 900) << QSize(320, 80);
    }

    void theResizeBlockIsTheGridAWindowSnapsTo() {
        QFETCH(QJsonObject, decl);
        QFETCH(QSize, req);
        QFETCH(QSize, want);
        QCOMPARE(PluginWindowHost::quantiseSize(decl, req), want);
        QCOMPARE(PluginWindowHost::quantiseSize(decl, want), want);
    }

    void anAbsurdSizeStaysOnTheGridInsteadOfOverflowing() {
        const QJsonObject pl = mkDecl(275, 232, QStringLiteral("v"), 0, 29, 0, 116);
        for (const int h : {1 << 20, 1 << 30, std::numeric_limits<int>::max()}) {
            const QSize got = PluginWindowHost::quantiseSize(pl, QSize(275, h));
            QVERIFY2(got.height() >= 116, qPrintable(QStringLiteral("h=%1 gave %2")
                                                         .arg(h).arg(got.height())));
            QCOMPARE((got.height() - 116) % 29, 0);
            QVERIFY2(got.height() < (1 << 24),
                     qPrintable(QStringLiteral("h=%1 gave %2, which QWindow cannot take")
                                    .arg(h).arg(got.height())));
            QCOMPARE(PluginWindowHost::quantiseSize(pl, got), got);
        }
    }

    void aSizeTheCompositorOffersIsCorrectedToTheGrid() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QWindow* eq = fx.window(QStringLiteral("eq"));
        QCOMPARE(eq->height(), kEqH);

        eq->resize(320, kEqH + 20);
        QTRY_COMPARE(eq->height(), kEqH + kStepH);
        eq->resize(320, kEqH - 21);
        QTRY_COMPARE(eq->height(), kEqH - kStepH);
        eq->resize(320, 10);
        QTRY_COMPARE(eq->height(), kEqMinH);
        QTRY_COMPARE(fx.facade(QStringLiteral("eq"))->height(), kEqMinH);
    }

    void aSizeConfigureThatRidesAlongWithAMoveNeverChangesTheSize() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("eq"), 0, kMainH);
        fx.host->setActive(true, false);
        fx.facade(QStringLiteral("eq"))->startDrag();

        QWindow* eq = fx.window(QStringLiteral("eq"));
        QCOMPARE(eq->height(), kEqH);
        eq->resize(320, kEqH + 20);
        QCoreApplication::processEvents();
        QCOMPARE(eq->height(), kEqH + 20);
        QTest::qWait(300);
        QCOMPARE(eq->height(), kEqH + 20);
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(0, kMainH + kEqH));

        report(&wc, cap("eq"), 0, kMainH);
        QTRY_COMPARE(eq->height(), kEqH);
        QTest::qWait(300);
        QCOMPARE(eq->height(), kEqH);
        QCOMPARE(fx.window(QStringLiteral("pl"))->position(),
                 QPoint(0, kMainH + kEqH));
    }

    void anAxisTheManifestDidNotFreeIsPutBack() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QWindow* eq = fx.window(QStringLiteral("eq"));
        eq->resize(600, kEqH);
        QTRY_COMPARE(eq->width(), 320);
        QCOMPARE(eq->height(), kEqH);
        eq->resize(600, kEqH + kStepH);
        QTRY_COMPARE(eq->width(), 320);
        QCOMPARE(eq->height(), kEqH + kStepH);
    }

    void aWindowWithNoResizeBlockIsFixed() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QWindow* pl = fx.window(QStringLiteral("pl"));
        QCOMPARE(pl->minimumSize(), QSize(320, kPlH));
        QCOMPARE(pl->maximumSize(), QSize(320, kPlH));
        pl->resize(400, 400);
        QTRY_COMPARE(pl->size(), QSize(320, kPlH));

        QWindow* eq = fx.window(QStringLiteral("eq"));
        QCOMPARE(eq->minimumSize(), QSize(320, kEqMinH));
        QCOMPARE(eq->maximumSize().width(), 320);
        QVERIFY(eq->maximumSize().height() > kEqH * 10);
    }

    void growingAWindowReSeatsTheGroupDockedBelowIt() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));

        fx.window(QStringLiteral("eq"))->resize(320, kEqH + 2 * kStepH);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH + 2 * kStepH));
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH));

        fx.window(QStringLiteral("eq"))->resize(320, kEqH);
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));

        fx.window(QStringLiteral("main"))->resize(320, kMainH + kStepH);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH + kStepH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kStepH + kEqH));

        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("main"), 400, 200);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(400, 200 + kMainH + kStepH));
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(400, 200 + kMainH + kStepH + kEqH));
    }

    void aSideDockedWindowIsNotMovedByAResize() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        report(&wc, cap("eq"), 316, 3, 320, kEqH);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(320, 0));
        QTest::qWait(200);

        fx.window(QStringLiteral("main"))->resize(320, kMainH + kStepH);
        QTest::qWait(300);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(320, 0));

        fx.window(QStringLiteral("main"))->resize(320 + kStepW, kMainH + kStepH);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(320 + kStepW, 0));
    }

    void aReflowDoesNotSwallowADragWaitingOnItsSettle() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        report(&wc, cap("main"), 0, 0);
        report(&wc, cap("eq"), 0, kMainH);
        report(&wc, cap("pl"), 0, kMainH + kEqH);
        QTest::qWait(200);

        fx.window(QStringLiteral("eq"))->resize(320, kEqH + kStepH);
        QTest::qWait(60);
        report(&wc, cap("main"), 500, 300);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(500, 300 + kMainH));
        QTRY_COMPARE(fx.at(QStringLiteral("pl")), QPoint(500, 300 + kMainH + kEqH + kStepH));
    }

    void shadingAResizableWindowKeepsTheShadeHeight() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        fx.window(QStringLiteral("main"))->resize(320, kMainH + kStepH);
        QTRY_COMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH + kStepH));

        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kShadeH);
        QTest::qWait(200);
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kShadeH);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kShadeH));
        QCOMPARE(fx.window(QStringLiteral("main"))->minimumSize(), QSize(320, kShadeH));
        QCOMPARE(fx.window(QStringLiteral("main"))->maximumSize(), QSize(320, kShadeH));

        fx.facade(QStringLiteral("main"))->toggleShade();
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kMainH + kStepH);
        QCOMPARE(fx.at(QStringLiteral("eq")), QPoint(0, kMainH + kStepH));
        QCOMPARE(fx.window(QStringLiteral("main"))->minimumSize(), QSize(320, kMainH));
        QVERIFY(fx.window(QStringLiteral("main"))->maximumSize().height() > kMainH * 10);
    }

    void aDeclaredSizeOffItsOwnGridOpensOnTheGrid() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc, false, nullptr, true),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        QCOMPARE(fx.sizeOf(QStringLiteral("pl")).height(), kEqMinH);
        QCOMPARE(fx.at(QStringLiteral("pl")), QPoint(0, kMainH + kEqH));
        QCOMPARE(fx.sizeOf(QStringLiteral("main")).height(), kMainH);
        QCOMPARE(fx.sizeOf(QStringLiteral("eq")).height(), kEqH);
    }

    void theGrabbableEdgesAreTheAxesTheManifestFreed_data() {
        QTest::addColumn<QJsonObject>("decl");
        QTest::addColumn<int>("edges");
        QTest::newRow("v")  << mkDecl(275, 232, QStringLiteral("v"), 0, 29, 0, 116)
                            << int(Qt::BottomEdge);
        QTest::newRow("h")  << mkDecl(320, 80, QStringLiteral("h"), 25, 0, 320, 0)
                            << int(Qt::RightEdge);
        QTest::newRow("vh") << mkDecl(320, 80, QStringLiteral("vh"), 25, 29, 0, 0)
                            << int(Qt::BottomEdge | Qt::RightEdge);
        QTest::newRow("no resize block")
            << mkDecl(320, 80, QString(), 0, 0, 0, 0) << 0;
        QTest::newRow("an axes value the shell does not know")
            << mkDecl(320, 80, QStringLiteral("diagonal"), 25, 29, 0, 0) << 0;
    }

    void theGrabbableEdgesAreTheAxesTheManifestFreed() {
        QFETCH(QJsonObject, decl);
        QFETCH(int, edges);
        QCOMPARE(int(PluginWindowHost::resizeEdges(decl)), edges);
        QVERIFY(!(PluginWindowHost::resizeEdges(decl) & (Qt::TopEdge | Qt::LeftEdge)));
    }

    void aGrabIsRefusedForAWindowThatCannotBeResizedNow() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        const QString main = QStringLiteral("main"), eq = QStringLiteral("eq"),
                      pl = QStringLiteral("pl");
        fx.host->setActive(false, false);
        QCOMPARE(int(fx.host->resizeGrabEdges(main)), 0);
        QCOMPARE(int(fx.host->resizeGrabEdges(eq)), 0);

        fx.host->setActive(true, false);
        QCOMPARE(int(fx.host->resizeGrabEdges(main)), int(Qt::BottomEdge | Qt::RightEdge));
        QCOMPARE(int(fx.host->resizeGrabEdges(eq)), int(Qt::BottomEdge));
        QCOMPARE(int(fx.host->resizeGrabEdges(pl)), 0);

        fx.host->setPluginWindowShown(eq, false);
        QCOMPARE(int(fx.host->resizeGrabEdges(eq)), 0);
        fx.host->setPluginWindowShown(eq, true);
        QCOMPARE(int(fx.host->resizeGrabEdges(eq)), int(Qt::BottomEdge));

        fx.facade(main)->toggleShade();
        QCOMPARE(int(fx.host->resizeGrabEdges(main)), 0);
        fx.facade(main)->toggleShade();
        QCOMPARE(int(fx.host->resizeGrabEdges(main)), int(Qt::BottomEdge | Qt::RightEdge));

        QCOMPARE(int(fx.host->resizeGrabEdges(QStringLiteral("nosuch"))), 0);
    }

    void theAdvertisedLimitsAreTheLimitsTheQuantiserEnforces() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc), qPrintable(fx.host ? fx.host->errorString()
                                                   : QStringLiteral("fixture setup failed")));
        for (const QString& id : {QStringLiteral("main"), QStringLiteral("eq"),
                                  QStringLiteral("pl")}) {
            QWindow* w = fx.window(id);
            QVERIFY(w);
            const QJsonObject decl = fx.declOf(id);
            const QSize lo = w->minimumSize(), hi = w->maximumSize();
            QCOMPARE(PluginWindowHost::quantiseSize(decl, lo), lo);
            constexpr int kUnset = (1 << 24) - 1;
            const QSize told(hi.width() == kUnset ? lo.width() : hi.width(),
                             hi.height() == kUnset ? lo.height() : hi.height());
            QCOMPARE(PluginWindowHost::quantiseSize(decl, told), told);
            QCOMPARE(PluginWindowHost::quantiseSize(
                         decl, QSize(lo.width() - 1, lo.height() - 1)), lo);
        }
    }

    void aZeroMinimumIsNoMinimumToBothReadings() {
        WindowController wc;
        PluginFixture fx;
        QVERIFY2(fx.build(&wc, false, nullptr,
                          false, true),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        const QJsonObject decl = fx.declOf(QStringLiteral("eq"));
        const QSize lo = fx.window(QStringLiteral("eq"))->minimumSize();
        QCOMPARE(lo, QSize(320, kEqH));
        QCOMPARE(PluginWindowHost::quantiseSize(decl, lo), lo);
        QCOMPARE(PluginWindowHost::quantiseSize(decl, QSize(1, 1)), lo);
    }

    void theWindowFacadeAsksForAResizeAndNeverNamesOne() {
        const QMetaObject* mo = &MeloUiWindow::staticMetaObject;
        QVERIFY(mo->indexOfMethod("startResize()") >= 0);
        QVERIFY(mo->indexOfMethod("startDrag()") >= 0);
        for (const char* sig : {"resize(int,int)", "setWidth(int)", "setHeight(int)",
                                "setSize(QSize)", "resize(QSize)"})
            QVERIFY2(mo->indexOfMethod(sig) == -1,
                     qPrintable(QStringLiteral("MeloUiWindow::%1 lets a plugin name a size")
                                    .arg(QLatin1String(sig))));
        for (const char* name : {"x", "y", "width", "height"}) {
            const int i = mo->indexOfProperty(name);
            QVERIFY(i >= 0);
            QVERIFY2(!mo->property(i).isWritable(),
                     qPrintable(QStringLiteral("MeloUiWindow.%1 is writable")
                                    .arg(QLatin1String(name))));
        }
    }

    void aHostWithNoArbiterIsInert() {
        WindowController wc;
        SpectrumSource spectrum;
        spectrum.request(QStringLiteral("background"), true);

        PluginFixture fx;
        QVERIFY2(fx.build(&wc),
                 qPrintable(fx.host ? fx.host->errorString()
                                    : QStringLiteral("fixture setup failed")));
        fx.host->setActive(true, false);
        fx.host->setPluginWindowShown(QStringLiteral("main"), false);
        fx.host->setActive(false, false);
        QCOMPARE(spectrum.owners(), QStringList{QStringLiteral("background")});
        QVERIFY(spectrum.running());
        spectrum.request(QStringLiteral("background"), false);
    }

    void inputMaskPreservesShapeAndPressFilterPassesEventsThrough() {
        WindowController wc;
        QQuickWindow win;
        win.resize(300, 200);
        const QRegion shape(10, 10, 280, 180);
        win.setProperty("meloShape", QVariant::fromValue(shape));

        wc.setInputEnabled(&win, false);
        QCOMPARE(win.property("meloInputOff").toBool(), true);
        QCOMPARE(win.mask(), QRegion(-100, -100, 1, 1));

        wc.setInputEnabled(&win, true);
        QCOMPARE(win.property("meloInputOff").toBool(), false);
        QCOMPARE(win.mask(), shape);

        wc.setInputRegion(&win, 20, 30, 100, 50);
        QCOMPARE(win.property("meloInputOff").toBool(), true);
        QCOMPARE(win.mask(), QRegion(20, 30, 100, 50));

        QMouseEvent press(QEvent::MouseButtonPress, QPointF(50, 20), QPointF(50, 20),
                          Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
        QMouseEvent release(QEvent::MouseButtonRelease, QPointF(50, 20), QPointF(50, 20),
                            Qt::LeftButton, Qt::NoButton, Qt::NoModifier);
        QMouseEvent syntheticRelease(QEvent::MouseButtonRelease, QPointF(50, 20), QPointF(50, 20),
                                     Qt::NoButton, Qt::NoButton, Qt::NoModifier);
        QCoreApplication::sendEvent(&win, &press);
        QCoreApplication::sendEvent(&win, &release);
        QCoreApplication::sendEvent(&win, &press);
        QCoreApplication::sendEvent(&win, &syntheticRelease);

        QQuickWindow prebuilt;
        prebuilt.resize(420, 400);
        wc.setInputEnabled(&prebuilt, false);
        QCOMPARE(prebuilt.property("meloInputOff").toBool(), true);
        QCOMPARE(prebuilt.mask(), QRegion(-100, -100, 1, 1));
    }
};

int main(int argc, char** argv) {
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM"))
        qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    TstWindowSnap tc;
    return QTest::qExec(&tc, argc, argv);
}

#include "tst_windowsnap.moc"
