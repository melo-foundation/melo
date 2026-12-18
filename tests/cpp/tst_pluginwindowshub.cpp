#include <QtTest>
#include <QVariantList>
#include "PluginWindowsHub.h"
#include "PluginWindowHost.h"

class TstHub : public QObject {
    Q_OBJECT
private slots:
    void emptyHubHasNoOpacityEntries() {
        PluginWindowsHub hub;
        QCOMPARE(hub.opacityEntries().size(), 0);
        QVERIFY(hub.isEmpty());
    }
};
QTEST_MAIN(TstHub)
#include "tst_pluginwindowshub.moc"
