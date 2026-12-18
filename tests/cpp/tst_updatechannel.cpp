#include <QTest>
#include "UpdateChannel.h"

using namespace updatechannel;

class TestUpdateChannel : public QObject {
    Q_OBJECT
private slots:
    void semverOrder_data() {
        QTest::addColumn<QString>("lower");
        QTest::addColumn<QString>("higher");
        QTest::newRow("pre-release below its release") << "0.6.0-preview" << "0.6.0";
        QTest::newRow("release below the next pre-release") << "0.5.1" << "0.6.0-preview";
        QTest::newRow("patch") << "0.6.0" << "0.6.1";
        QTest::newRow("minor beats patch") << "0.5.9" << "0.6.0";
        QTest::newRow("numeric identifiers by value") << "0.6.0-preview.2" << "0.6.0-preview.10";
        QTest::newRow("numeric below alphanumeric") << "1.0.0-1" << "1.0.0-alpha";
        QTest::newRow("alphanumeric by ASCII") << "1.0.0-alpha" << "1.0.0-beta";
        QTest::newRow("more identifiers higher") << "1.0.0-alpha" << "1.0.0-alpha.1";
        QTest::newRow("leading v") << "v0.6.0-preview" << "v0.6.0";
    }
    void semverOrder() {
        QFETCH(QString, lower);
        QFETCH(QString, higher);
        QCOMPARE(compare(lower, higher), -1);
        QCOMPARE(compare(higher, lower), 1);
    }
    void buildMetadataDoesNotCount() {
        QCOMPARE(compare("0.6.0+git20261211.abc1234", "0.6.0"), 0);
        QCOMPARE(compare("0.6.0-preview+1", "0.6.0-preview+2"), 0);
        QVERIFY(!parse("0.6").valid());
        QVERIFY(!parse("preview").valid());
    }
    void prerelease() {
        QVERIFY(isPrerelease("0.6.0-preview"));
        QVERIFY(!isPrerelease("0.6.0"));
        QVERIFY(!isPrerelease("0.6.0+git1"));
        QVERIFY(!isPrerelease(""));
    }
    void lines() {
        QCOMPARE(line(QVersionNumber(0, 6, 3)), QVersionNumber(0, 6));
        QCOMPARE(line(QVersionNumber(1, 2, 3)), QVersionNumber(1));
    }
    void releaseVersions() {
        QCOMPARE(releaseVersion("alpha-6"), QStringLiteral("0.6.0"));
        QCOMPARE(releaseVersion("alpha-6.2"), QStringLiteral("0.6.2"));
        QCOMPARE(releaseVersion("v1.2.3"), QStringLiteral("1.2.3"));
        QCOMPARE(releaseVersion("v1.2"), QStringLiteral("1.2.0"));
        QCOMPARE(releaseVersion("preview", "melo 0.6.0-preview"), QStringLiteral("0.6.0-preview"));
        QCOMPARE(releaseVersion("preview", "Preview (melo 0.6.0-preview)"), QStringLiteral("0.6.0-preview"));
        QCOMPARE(releaseVersion("preview", "Preview: melo 0.6.0-preview."), QStringLiteral("0.6.0-preview"));
        QCOMPARE(releaseVersion("nightly", "Nightly"), QString());
    }

    void previewMovesToTheMainLine() {
        QVERIFY(leavesPreview("0.6.0-preview", "0.6.0"));
        QVERIFY(leavesPreview("0.6.0-preview", "0.6.1"));
        QVERIFY(leavesPreview("0.6.0-preview", "0.7.0"));
        QVERIFY(!leavesPreview("0.6.0-preview", "0.5.1"));
        QVERIFY(!leavesPreview("0.6.0-preview", "0.6.0-rc"));
        QVERIFY(!leavesPreview("0.6.0-preview", ""));
        QVERIFY(!leavesPreview("0.6.0", "0.7.0"));
    }
    void previewFollowsItsLine() {
        QVERIFY(previewOffered("0.6.0-preview", 1000, "0.6.0-preview", 2000));
        QVERIFY(!previewOffered("0.6.0-preview", 2000, "0.6.0-preview", 2000));
        QVERIFY(!previewOffered("0.6.0-preview", 3000, "0.6.0-preview", 2000));
        QVERIFY(!previewOffered("0.6.0-preview", 1000, "0.7.0-preview", 2000));
        QVERIFY(!previewOffered("1.0.0-preview", 1000, "2.0.0-preview", 2000));
        QVERIFY(previewOffered("1.0.0-preview", 1000, "1.1.0-preview", 2000));
        QVERIFY(!previewOffered("0.6.0-preview", 1000, "", 2000));
    }
    void stableNeverSeesPreviews() {
        QVERIFY(!previewOffered("0.6.0", 1000, "0.6.0-preview", 2000));
        QVERIFY(!previewOffered("0.5.1", 1000, "0.6.0-preview", 2000));
    }
};

QTEST_GUILESS_MAIN(TestUpdateChannel)
#include "tst_updatechannel.moc"
