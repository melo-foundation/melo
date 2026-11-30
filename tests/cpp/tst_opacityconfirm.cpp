// KWin opacity confirmation (OpacityConfirm.h): what is sent again, when, and how often.
#include <QtTest>
#include <cmath>
#include "OpacityConfirm.h"

using C = OpacityConfirm;

class TstOpacityConfirm : public QObject {
    Q_OBJECT
    static double gone() { return std::nan(""); }
private slots:
    void confirmedByItsReport() {
        C c;
        const QHash<QString, double> want{{"melo", 1}, {"melo-mini", 0}};
        const quint64 g = c.sent({"melo", "melo-mini"}, 0, true);
        QList<C::Note> notes;
        QVERIFY(c.reported(g, {{"melo", 1}, {"melo-mini", 0}}, want, &notes).isEmpty());
        QVERIFY(notes.isEmpty());
        QVERIFY(c.confirmed("melo") && c.confirmed("melo-mini"));
        QCOMPARE(c.nextDueMs(10), -1);
        QVERIFY(c.due(10000, want, &notes).isEmpty());
    }
    void noAnswerIsSentAgainThenGivenUp() {
        C c;
        const QHash<QString, double> want{{"melo", 1}};
        c.sent({"melo"}, 0, true);
        QList<C::Note> notes;
        QVERIFY(c.due(C::kConfirmMs - 1, want, &notes).isEmpty());
        QCOMPARE(c.nextDueMs(100), C::kConfirmMs - 100);
        qint64 t = C::kConfirmMs;
        int resends = 0;
        for (;;) {
            const QStringList again = c.due(t, want, &notes);
            if (again.isEmpty()) break;
            QCOMPARE(again, QStringList{"melo"});
            ++resends;
            // not due again until a send's wait has passed, even before the send goes out
            QVERIFY(c.due(t + 1, want, nullptr).isEmpty());
            c.sent(again, t + 5, false);
            t += 5 + C::kConfirmMs;
        }
        QCOMPARE(resends, C::kTries - 1);
        QCOMPARE(notes.last().kind, C::GaveUp);
        QVERIFY(c.confirmed("melo"));
    }
    void recoveryIsNoted() {
        C c;
        const QHash<QString, double> want{{"melo", 1}};
        c.sent({"melo"}, 0, true);
        QList<C::Note> notes;
        QCOMPARE(c.due(C::kConfirmMs, want, &notes), QStringList{"melo"});
        const quint64 g = c.sent({"melo"}, C::kConfirmMs, false);
        QVERIFY(c.reported(g, {{"melo", 1}}, want, &notes).isEmpty());
        QCOMPARE(notes.last().kind, C::Recovered);
        QVERIFY(c.confirmed("melo"));
    }
    void mismatchIsSentAgain() {
        C c;
        const QHash<QString, double> want{{"melo", 1}};
        const quint64 g = c.sent({"melo"}, 0, true);
        QList<C::Note> notes;
        QCOMPARE(c.reported(g, {{"melo", 0}}, want, &notes), QStringList{"melo"});
        QCOMPARE(notes.first().kind, C::Mismatch);
        QCOMPARE(notes.first().got, 0.0);
    }
    void olderReportWaitsForTheNewer() {
        C c;
        QHash<QString, double> want{{"melo", 0}};
        const quint64 g1 = c.sent({"melo"}, 0, true);
        want["melo"] = 1;
        const quint64 g2 = c.sent({"melo"}, 10, true);
        QList<C::Note> notes;
        // the newer one is still on its way: the older report decides nothing
        QVERIFY(c.reported(g1, {{"melo", 0}}, want, &notes).isEmpty());
        QVERIFY(!c.confirmed("melo"));
        QVERIFY(c.reported(g2, {{"melo", 1}}, want, &notes).isEmpty());
        QVERIFY(c.confirmed("melo"));
        QVERIFY(notes.isEmpty());
    }
    void olderScriptRunningLastIsSentAgain() {
        C c;
        QHash<QString, double> want{{"melo", 0}};
        const quint64 g1 = c.sent({"melo"}, 0, true);
        want["melo"] = 1;
        const quint64 g2 = c.sent({"melo"}, 10, true);
        QList<C::Note> notes;
        QVERIFY(c.reported(g2, {{"melo", 1}}, want, &notes).isEmpty());
        QCOMPARE(c.reported(g1, {{"melo", 0}}, want, &notes), QStringList{"melo"});
        QCOMPARE(notes.last().kind, C::Stale);
    }
    void missingWindowConfirms() {
        C c;
        const QHash<QString, double> want{{"melo-video", 0}};
        const quint64 g = c.sent({"melo-video"}, 0, true);
        QVERIFY(c.reported(g, {{"melo-video", gone()}}, want, nullptr).isEmpty());
        QVERIFY(c.confirmed("melo-video"));
    }
    void freshRequestResetsTries() {
        C c;
        const QHash<QString, double> want{{"melo", 1}};
        c.sent({"melo"}, 0, true);
        for (int i = 0; i < C::kTries - 2; ++i) {
            QVERIFY(!c.due(qint64(i + 1) * C::kConfirmMs * 2, want, nullptr).isEmpty());
            c.sent({"melo"}, qint64(i + 1) * C::kConfirmMs * 2, false);
        }
        c.sent({"melo"}, 100000, true);
        int resends = 0;
        qint64 t = 100000 + C::kConfirmMs;
        while (!c.due(t, want, nullptr).isEmpty()) { ++resends; c.sent({"melo"}, t, false); t += C::kConfirmMs; }
        QCOMPARE(resends, C::kTries - 1);
    }
    void otherCaptionsUntouched() {
        C c;
        const QHash<QString, double> want{{"melo", 1}, {"melo-mini", 0}};
        c.sent({"melo", "melo-mini"}, 0, true);
        const quint64 g2 = c.sent({"melo"}, 10, true);
        QVERIFY(c.reported(g2, {{"melo", 1}}, want, nullptr).isEmpty());
        QVERIFY(!c.confirmed("melo-mini"));
        QCOMPARE(c.due(C::kConfirmMs, want, nullptr), QStringList{"melo-mini"});
    }
};

QTEST_APPLESS_MAIN(TstOpacityConfirm)
#include "tst_opacityconfirm.moc"
