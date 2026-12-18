// SPDX-License-Identifier: GPL-3.0-or-later
#include <QtTest>
#include <QDBusConnection>
#include <QDBusContext>
#include <QDBusMessage>
#include <QDBusObjectPath>
#include <QWindow>

#include "PortalDialog.h"
#include "PortalParent.h"

bool meloRefuseFromPlugin(const char*) { return false; }

class FakeChooser : public QObject, protected QDBusContext {
    Q_OBJECT
    Q_CLASSINFO("D-Bus Interface", "org.freedesktop.portal.FileChooser")
public:
    QStringList methods, parents;
public slots:
    QDBusObjectPath OpenFile(const QString& parent, const QString&, const QVariantMap&) {
        return record(QStringLiteral("OpenFile"), parent);
    }
    QDBusObjectPath SaveFile(const QString& parent, const QString&, const QVariantMap&) {
        return record(QStringLiteral("SaveFile"), parent);
    }
private:
    QDBusObjectPath record(const QString& method, const QString& parent) {
        methods << method;
        parents << parent;
        return QDBusObjectPath(QStringLiteral("/org/freedesktop/portal/desktop/request/1_0/t%1").arg(methods.size()));
    }
};

class TitledPortal : public PortalDialog {
protected:
    QString parentHandle(QWindow* w) const override {
        return w ? QStringLiteral("test:") + w->title() : QString();
    }
};

class TstPortalParent : public QObject {
    Q_OBJECT
    FakeChooser chooser_;
    TitledPortal portal_;

    QStringList openAll() {
        chooser_.methods.clear();
        chooser_.parents.clear();
        portal_.openFile("f", "Open", "Audio", {"*.mp3"}, false);
        portal_.openFolder("d", "Folder");
        portal_.saveFile("s", "Save", "x.json", "Theme", {"*.json"});
        if (!QTest::qWaitFor([this] { return chooser_.parents.size() == 3; }, 3000)) return {};
        return chooser_.parents;
    }
    static void focus(QWindow* w) {
        w->show();
        w->requestActivate();
        QVERIFY(QTest::qWaitFor([w] { return QGuiApplication::focusWindow() == w; }, 3000));
    }

private slots:
    void initTestCase() {
        if (qEnvironmentVariableIsEmpty("MELO_PRIVATE_BUS"))
            QSKIP("needs the private bus (ctest runs it under dbus-run-session)");
        QDBusConnection bus = QDBusConnection::sessionBus();
        QVERIFY(bus.registerService(QStringLiteral("org.freedesktop.portal.Desktop")));
        QVERIFY(bus.registerObject(QStringLiteral("/org/freedesktop/portal/desktop"), &chooser_,
                                   QDBusConnection::ExportAllSlots));
    }

    void focusedWindowIsTheParent() {
        QWindow main;
        main.setTitle("melo");
        QWindow settings;
        settings.setTitle("melo settings");
        settings.setFlags(Qt::Dialog);
        settings.setTransientParent(&main);
        main.show();
        focus(&settings);
        QCOMPARE(portalParentWindow(), &settings);
        const QStringList want(3, QStringLiteral("test:melo settings"));
        QCOMPARE(openAll(), want);
        QCOMPARE(chooser_.methods, (QStringList{"OpenFile", "OpenFile", "SaveFile"}));
    }

    void popupHandsOverToItsWindow() {
        QWindow main;
        main.setTitle("melo");
        main.show();
        QWindow menu;
        menu.setTitle("menu");
        menu.setFlags(Qt::Popup | Qt::FramelessWindowHint);
        menu.setTransientParent(&main);
        focus(&menu);
        QCOMPARE(portalParentWindow(), &main);
        QCOMPARE(openAll(), QStringList(3, QStringLiteral("test:melo")));
    }
};

QTEST_MAIN(TstPortalParent)
#include "tst_portalparent.moc"
