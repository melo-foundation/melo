#include <QtTest>
#include "SlotMap.h"

class TstSlotMap : public QObject {
    Q_OBJECT
    static QHash<QString, QHash<QString, QString>> offers() {
        return {{QStringLiteral("winamp"),
                 {{QStringLiteral("eq"), QStringLiteral("ui/EqPanel.qml")}}},
                {QStringLiteral("other"),
                 {{QStringLiteral("eq"), QStringLiteral("ui/Other.qml")},
                  {QStringLiteral("visualizer"), QStringLiteral("ui/Vis.qml")}}}};
    }
private slots:
    void catalogIsTheShellsPlaces() {
        SlotMap m;
        const QStringList ids = m.slotIds();
        QVERIFY(ids.contains(QStringLiteral("eq")));
        QVERIFY(ids.contains(QStringLiteral("playerBar")));
        QVERIFY(ids.contains(QStringLiteral("background")));
        QVERIFY(!ids.contains(QStringLiteral("eqq")));
        QStringList sorted = ids;
        sorted.sort();
        QCOMPARE(ids, sorted);
    }
    void unboundIsMelosOwn() {
        SlotMap m;
        QCOMPARE(m.occupant(QStringLiteral("eq")), QString());
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QString());
    }
    void bindingAPluginGivesItsQml() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        QCOMPARE(m.occupant(QStringLiteral("eq")), QStringLiteral("winamp"));
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QStringLiteral("ui/EqPanel.qml"));
    }
    void laterBindWins() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("other"));
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QStringLiteral("ui/Other.qml"));
    }
    void bindingBuiltinLeavesTheOthers() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        m.setOccupant(QStringLiteral("visualizer"), QStringLiteral("other"));
        m.setOccupant(QStringLiteral("eq"), QString());
        QCOMPARE(m.occupant(QStringLiteral("eq")), QString());
        QCOMPARE(m.occupant(QStringLiteral("visualizer")), QStringLiteral("other"));
    }
    void hiddenIsItsOwnAnswer() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eq"), SlotMap::hiddenId());
        QCOMPARE(m.occupant(QStringLiteral("eq")), SlotMap::hiddenId());
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QString());
        QVERIFY(m.isHidden(QStringLiteral("eq")));
        QVERIFY(!m.isHidden(QStringLiteral("visualizer")));
    }
    void bindSurvivesAnOfferGoingAway() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        m.setOffers({});
        QCOMPARE(m.occupant(QStringLiteral("eq")), QStringLiteral("winamp"));
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QString());
        m.setOffers(offers());
        QCOMPARE(m.qmlFor(QStringLiteral("eq")), QStringLiteral("ui/EqPanel.qml"));
    }
    void aPluginThatDoesNotOfferThisSlotDrawsNothing() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("visualizer"), QStringLiteral("winamp"));
        QCOMPARE(m.qmlFor(QStringLiteral("visualizer")), QString());
    }
    void outsideTheCatalogIsNotAPlace() {
        SlotMap m;
        m.setOffers(offers());
        m.setOccupant(QStringLiteral("eqq"), QStringLiteral("winamp"));
        QCOMPARE(m.occupant(QStringLiteral("eqq")), QString());
        QCOMPARE(m.qmlFor(QStringLiteral("eqq")), QString());
    }
    void offersForOneSlot() {
        SlotMap m;
        m.setOffers(offers());
        QStringList eq = m.offersFor(QStringLiteral("eq"));
        eq.sort();
        QCOMPARE(eq, (QStringList{QStringLiteral("other"), QStringLiteral("winamp")}));
        QCOMPARE(m.offersFor(QStringLiteral("visualizer")),
                 (QStringList{QStringLiteral("other")}));
        QCOMPARE(m.offersFor(QStringLiteral("playerBar")), QStringList());
    }
    void changedFiresOnBindAndOnOffers() {
        SlotMap m;
        QSignalSpy spy(&m, &SlotMap::changed);
        m.setOffers(offers());
        QCOMPARE(spy.count(), 1);
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        QCOMPARE(spy.count(), 2);
        m.setOccupant(QStringLiteral("eq"), QStringLiteral("winamp"));
        QCOMPARE(spy.count(), 2);
        m.setOccupant(QStringLiteral("eqq"), QStringLiteral("winamp"));
        QCOMPARE(spy.count(), 2);
    }
};

QTEST_APPLESS_MAIN(TstSlotMap)
#include "tst_slotmap.moc"
