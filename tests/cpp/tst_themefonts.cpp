#include "shippedthemes.h"
#include <QtTest>
#include <algorithm>
#include <QDir>
#include <QFontDatabase>
#include <QTemporaryDir>
#include "BundledFonts.h"
#include "PreviewStore.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeStore.h"

// The bundled fonts: the default loads at start, the others when a theme's
// `font` resolves to them; a list and `monospace` resolve as Theme.fontFamily
// and Theme.fontMissing read them.
class TestThemeFonts : public QObject {
    Q_OBJECT
    QTemporaryDir dir_;

    static QStringList loadedLike(const QString& prefix) {
        QStringList out;
        for (const QString& f : BundledFonts::loaded())
            if (f.startsWith(prefix)) out << f;
        return out;
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
    }

    void startLoadsOnlyTheDefault() {
        QCOMPARE(BundledFonts::loadAtStart({QStringLiteral(MELO_SOURCE_DIR "/assets/fonts")}), 7);
        QVERIFY(BundledFonts::loaded().contains("Red Hat Display"));
        for (const char* f : {"Selawik", "Noto", "Inter"})
            QVERIFY2(loadedLike(QString::fromLatin1(f)).isEmpty(), f);
    }

    // the pickers list the bundled families before they load
    void thePickerListsTheBundledFamilies() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        const QStringList fams = store.fontFamilies();
        for (const char* f : {"Red Hat Display", "Selawik", "Noto Sans", "Inter", "Inter Display"})
            QVERIFY2(fams.contains(QString::fromLatin1(f)), f);
        QStringList unique = fams;
        QCOMPARE(unique.removeDuplicates(), 0);
        QVERIFY(std::is_sorted(fams.begin(), fams.end(), [](const QString& a, const QString& b) {
            return a.compare(b, Qt::CaseInsensitive) < 0; }));
        QVERIFY(loadedLike("Selawik").isEmpty());
    }

    void aThemeNamingSelawikLoadsSelawikOnly() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        // bundled counts as here before it loads
        for (const char* f : {"Selawik", "Noto Sans", "Inter", "Inter Display"})
            QVERIFY2(store.hasFont(QString::fromLatin1(f)), f);
        QVERIFY(loadedLike("Selawik").isEmpty());
        QCOMPARE(store.resolveFont("No Such Family 7f3a, Selawik, Inter"), QStringLiteral("Selawik"));
        QVERIFY(BundledFonts::loaded().contains("Selawik"));
        QVERIFY(loadedLike("Noto").isEmpty());
        QVERIFY(loadedLike("Inter").isEmpty());
    }

    // a tile key names the family without loading it
    void aTileKeyLoadsNothing() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        const bool bundled = shippedTheme(QStringLiteral("swiss"));
        const QString swissId = bundled
            ? QStringLiteral("swiss")
            : store.importTheme(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/swiss/theme.json"));
        QVERIFY(!swissId.isEmpty());
        PreviewStore previews(&store);
        QVERIFY(!previews.key(swissId, 1, 0, 0).isEmpty());
        QVERIFY(loadedLike("Inter").isEmpty());
        QCOMPARE(store.resolveFont("Inter Display", false), QStringLiteral("Inter Display"));
        QVERIFY(loadedLike("Inter").isEmpty());
        if (!bundled) store.deleteTheme(swissId);
    }

    // the worn theme's bundled family loads at start, and nothing reloads after
    void theWornThemesFontLoadsAtStart() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        const bool bundled = shippedTheme(QStringLiteral("swiss"));
        const QString swissId = bundled
            ? QStringLiteral("swiss")
            : store.importTheme(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/swiss/theme.json"));
        QVERIFY(!swissId.isEmpty());
        store.setActive(swissId);
        QCOMPARE(store.settings().value("font").toString(), QStringLiteral("Inter Display"));
        QVERIFY(loadedLike("Inter").isEmpty());
        store.loadWornFont();
        QVERIFY(BundledFonts::loaded().contains("Inter Display"));
        QVERIFY(!BundledFonts::loaded().contains("Inter"));
        QSignalSpy changed(qGuiApp, &QGuiApplication::fontDatabaseChanged);
        QCOMPARE(store.resolveFont(store.settings().value("font").toString()), QStringLiteral("Inter Display"));
        QCOMPARE(changed.count(), 0);
        if (!bundled) store.deleteTheme(swissId);
    }

    // pointing at a theme loads its bundled font, and only that
    void pointingAtAThemeLoadsItsFont() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        const int before = BundledFonts::loaded().size();
        store.prefetchFont(QStringLiteral("modern"));
        store.prefetchFont(QStringLiteral("no-such-theme"));
        QCOMPARE(BundledFonts::loaded().size(), before);
        QVERIFY(!BundledFonts::loaded().contains("Inter"));
        store.prefetchFont(QStringLiteral("hifi"));
        QVERIFY(BundledFonts::loaded().contains("Inter"));
        QVERIFY(loadedLike("Noto").isEmpty());
    }

    // a family the system has is never loaded from the bundle
    void aSystemFamilyStaysTheSystems() {
        const int id = QFontDatabase::addApplicationFont(
            QStringLiteral(MELO_SOURCE_DIR "/assets/fonts/NotoSans-Regular.ttf"));
        QVERIFY(id >= 0);
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        QCOMPARE(store.resolveFont("Noto Sans"), QStringLiteral("Noto Sans"));
        QVERIFY(!BundledFonts::loaded().contains("Noto Sans"));
    }

    void eachBundledFamilyLoadsWhenNamed() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        for (const char* f : {"Inter", "Inter Display"}) {
            const QString fam = QString::fromLatin1(f);
            QCOMPARE(store.resolveFont(fam), fam);
            QVERIFY2(BundledFonts::loaded().contains(fam), f);
            QVERIFY2(QFontDatabase::families().contains(fam), f);
        }
    }

    void aFontResolvesItsFallbackList() {
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        // a plain string as before
        QCOMPARE(store.resolveFont("Red Hat Display"), QStringLiteral("Red Hat Display"));
        QVERIFY(!store.hasFont("No Such Family 7f3a"));
        QCOMPARE(store.resolveFont("No Such Family 7f3a"), QStringLiteral("Red Hat Display"));
        // a list: the first available
        QVERIFY(store.hasFont("No Such Family 7f3a, Selawik, Inter"));
        QCOMPARE(store.resolveFont("No Such Family 7f3a, Selawik, Inter"), QStringLiteral("Selawik"));
        QVERIFY(!store.hasFont("No Such Family 7f3a, Nor This 7f3a"));
        QCOMPARE(store.resolveFont("No Such Family 7f3a, Nor This 7f3a"), QStringLiteral("Red Hat Display"));
        // monospace: the system fixed font
        const QString fixed = QFontDatabase::systemFont(QFontDatabase::FixedFont).family();
        QVERIFY(!fixed.isEmpty());
        QVERIFY(store.hasFont("monospace"));
        QCOMPARE(store.resolveFont("monospace"), fixed);
        QCOMPARE(store.resolveFont("No Such Mono 7f3a, monospace"), fixed);
    }
};

QTEST_MAIN(TestThemeFonts)
#include "tst_themefonts.moc"
