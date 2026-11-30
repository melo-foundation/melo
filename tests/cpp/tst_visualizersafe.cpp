// Tests for the visualizer GL crash marker: written before context creation,
// removed after N good frames, gates the visualizer if left over with the same driver.
#include <QtTest>
#include <QTemporaryDir>
#include "VisualizerSafe.h"

class TstVisualizerSafe : public QObject {
    Q_OBJECT

private slots:
    void driverIdRoundTrip() {
        VisualizerSafe::DriverId id{"NVIDIA Corporation", "NVIDIA GeForce RTX 3080", "4.6.0 NVIDIA 535.98"};
        const QString s = id.toString();
        QVERIFY(s.contains("NVIDIA"));
        QVERIFY(s.contains("RTX 3080"));
        const VisualizerSafe::DriverId back = VisualizerSafe::DriverId::fromString(s);
        QCOMPARE(back.vendor, id.vendor);
        QCOMPARE(back.renderer, id.renderer);
        QCOMPARE(back.version, id.version);
        QVERIFY(back == id);
        QVERIFY(!(back != id));
    }

    void unknownDriverId() {
        const VisualizerSafe::DriverId empty;
        QVERIFY(empty.vendor.isEmpty());
        QCOMPARE(empty.toString(), QStringLiteral("unknown"));
        const VisualizerSafe::DriverId parsed = VisualizerSafe::DriverId::fromString("unknown");
        QVERIFY(parsed.vendor.isEmpty());
        QVERIFY(empty == parsed);
    }

    void noMarkerIsClean() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        const VisualizerSafe::DriverId unf = VisualizerSafe::unfinished(dir.path());
        QVERIFY(unf.vendor.isEmpty());
        VisualizerSafe::DriverId current{"Intel", "Mesa Intel HD Graphics", "4.6 Mesa 23.1"};
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), current));
    }

    void markerWithSameDriverDisables() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId driver{"AMD", "Radeon RX 6800", "4.6.0 Mesa 23.1"};
        
        // Simulate a crash: begin, set driver, but never clear
        VisualizerSafe::begin(dir.path());
        VisualizerSafe::setDriver(dir.path(), driver);
        
        // Next start: same driver should disable
        QVERIFY(VisualizerSafe::shouldDisable(dir.path(), driver));
        const VisualizerSafe::DriverId unf = VisualizerSafe::unfinished(dir.path());
        QCOMPARE(unf.vendor, driver.vendor);
        QCOMPARE(unf.renderer, driver.renderer);
    }

    void markerWithDifferentDriverRetries() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId oldDriver{"Intel", "Intel HD Graphics", "4.6 Mesa 22.0"};
        VisualizerSafe::DriverId newDriver{"Intel", "Intel HD Graphics", "4.6 Mesa 23.1"};
        
        // Crashed with old driver
        VisualizerSafe::begin(dir.path());
        VisualizerSafe::setDriver(dir.path(), oldDriver);
        
        // Next start: different driver version allows retry
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), newDriver));
    }

    void unknownMarkerDisables() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        
        // Crashed before GL queried
        VisualizerSafe::begin(dir.path());
        // Never called setDriver
        
        // Debug: check what was written
        const QString path = VisualizerSafe::markerPath(dir.path());
        QVERIFY2(QFile::exists(path), qPrintable("Marker file should exist at " + path));
        
        const VisualizerSafe::DriverId unf = VisualizerSafe::unfinished(dir.path());
        QVERIFY2(unf.vendor.isEmpty(), "unfinished vendor should be empty for 'unknown' marker");
        QCOMPARE(unf.toString(), QStringLiteral("unknown"));
        
        // Next start: should disable with any driver
        VisualizerSafe::DriverId anyDriver{"NVIDIA", "GeForce GTX 1060", "4.6.0"};
        QVERIFY(VisualizerSafe::shouldDisable(dir.path(), anyDriver));
    }

    void clearedMarkerAllowsNextStart() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId driver{"Mesa", "llvmpipe", "4.5 Mesa 23.1"};
        
        // Start, succeed
        VisualizerSafe::begin(dir.path());
        VisualizerSafe::setDriver(dir.path(), driver);
        VisualizerSafe::cleared(dir.path());
        
        // Next start: clean, allows visualizer
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), driver));
    }

    void workflow() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId driver{"Test", "Test Device", "1.0"};
        
        // First start: no marker, visualizer runs
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), driver));
        VisualizerSafe::begin(dir.path());
        VisualizerSafe::setDriver(dir.path(), driver);
        // Simulate N good frames
        VisualizerSafe::cleared(dir.path());
        
        // Second start: clean
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), driver));
        VisualizerSafe::begin(dir.path());
        // Simulate a crash before setDriver
        
        // Third start: crashed creating context, disable
        QVERIFY(VisualizerSafe::shouldDisable(dir.path(), driver));
    }

    void preProbeUnknownMarkerCheck() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId driver{"NVIDIA", "RTX 4070", "4.6.0"};

        // No marker: safe to probe GL
        QVERIFY(!VisualizerSafe::hasUnknownMarker(dir.path()));

        // Crashed before GL could be queried ("unknown" marker): skip GL probe
        VisualizerSafe::begin(dir.path());
        QVERIFY(VisualizerSafe::hasUnknownMarker(dir.path()));

        // Known driver written: not an unknown marker, so GL probe runs to detect driver updates
        VisualizerSafe::setDriver(dir.path(), driver);
        QVERIFY(!VisualizerSafe::hasUnknownMarker(dir.path()));
        QVERIFY(VisualizerSafe::shouldDisable(dir.path(), driver));

        // Cleared: safe to probe GL again
        VisualizerSafe::cleared(dir.path());
        QVERIFY(!VisualizerSafe::hasUnknownMarker(dir.path()));
    }

    void cleanShutdownClearsBeforeGoodFrames() {
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        VisualizerSafe::DriverId driver{"AMD", "Radeon RX 7900", "4.6.0"};

        // Paused or brief peek: begin + setDriver, then clean shutdown clears marker
        VisualizerSafe::begin(dir.path());
        VisualizerSafe::setDriver(dir.path(), driver);
        QVERIFY(QFile::exists(VisualizerSafe::markerPath(dir.path())));
        VisualizerSafe::cleared(dir.path());
        QVERIFY(!QFile::exists(VisualizerSafe::markerPath(dir.path())));
        QVERIFY(!VisualizerSafe::hasUnknownMarker(dir.path()));
        QVERIFY(!VisualizerSafe::shouldDisable(dir.path(), driver));
    }
};

QTEST_MAIN(TstVisualizerSafe)
#include "tst_visualizersafe.moc"
