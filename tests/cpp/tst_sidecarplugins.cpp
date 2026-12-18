#include <QJsonArray>
#include <QJsonObject>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QtTest>

#include "SidecarService.h"

class TestSidecarPlugins : public QObject {
    Q_OBJECT
private slots:
    void aBindingSeesTheNewList() {
        SidecarService s;
        QQmlEngine engine;
        engine.rootContext()->setContextProperty("sidecar", &s);
        QQmlComponent c(&engine);
        c.setData("import QtQml\nQtObject { property var list: sidecar.plugins\n"
                  "  property string state: list.length ? list[0].state : \"\" }", QUrl());
        std::unique_ptr<QObject> o(c.create());
        QVERIFY2(o, qPrintable(c.errorString()));
        s.setPlugins(QJsonArray{QJsonObject{{"id", "p"}, {"state", "stopped"}}});
        QCOMPARE(o->property("state").toString(), QStringLiteral("stopped"));
        s.setPlugins(QJsonArray{QJsonObject{{"id", "p"}, {"state", "running"}}});
        QCOMPARE(o->property("state").toString(), QStringLiteral("running"));
    }
};

QTEST_GUILESS_MAIN(TestSidecarPlugins)
#include "tst_sidecarplugins.moc"
