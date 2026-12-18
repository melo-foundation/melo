#include <QtTest>
#include "Occupancy.h"

class TstOccupancy : public QObject {
    Q_OBJECT
    static Occupancy actions() {
        return Occupancy({QStringLiteral("play"), QStringLiteral("pause"),
                          QStringLiteral("toggleCompact")});
    }
private slots:
    void unoccupiedIsEmpty() {
        Occupancy o = actions();
        QCOMPARE(o.occupant(QStringLiteral("play")), QString());
    }
    void laterWins() {
        Occupancy o = actions();
        o.set(QStringLiteral("play"), QStringLiteral("alpha"));
        o.set(QStringLiteral("play"), QStringLiteral("beta"));
        QCOMPARE(o.occupant(QStringLiteral("play")), QStringLiteral("beta"));
        QCOMPARE(o.occupant(QStringLiteral("pause")), QString());
    }
    void outsideTheCatalogIsNotAThing() {
        Occupancy o = actions();
        QVERIFY(!o.knows(QStringLiteral("queue.add")));
        o.set(QStringLiteral("queue.add"), QStringLiteral("x"));
        QCOMPARE(o.occupant(QStringLiteral("queue.add")), QString());
    }
    void clearRestoresEveryBuiltin() {
        Occupancy o = actions();
        o.set(QStringLiteral("play"), QStringLiteral("x"));
        o.set(QStringLiteral("toggleCompact"), QStringLiteral("y"));
        o.clear();
        QCOMPARE(o.occupant(QStringLiteral("play")), QString());
        QCOMPARE(o.occupant(QStringLiteral("toggleCompact")), QString());
    }
    void settingNothingVacates() {
        Occupancy o = actions();
        o.set(QStringLiteral("play"), QStringLiteral("x"));
        o.set(QStringLiteral("pause"), QStringLiteral("y"));
        o.set(QStringLiteral("play"), QString());
        QCOMPARE(o.occupant(QStringLiteral("play")), QString());
        QCOMPARE(o.occupant(QStringLiteral("pause")), QStringLiteral("y"));
    }
    void catalogIsClosedAtConstruction() {
        Occupancy o = actions();
        QVERIFY(o.knows(QStringLiteral("toggleCompact")));
        QVERIFY(!o.knows(QStringLiteral("Play")));
    }
};

QTEST_APPLESS_MAIN(TstOccupancy)
#include "tst_occupancy.moc"
