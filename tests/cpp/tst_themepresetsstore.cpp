#include "shippedthemes.h"
#include <QtTest>
#include <cmath>
#include <cstring>
#include <QColor>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QDir>
#include <QFile>
#include <QJsonObject>
#include <QPalette>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QStyleHints>
#include <QTemporaryDir>
#include <QUrl>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemePresets.h"
#include "ThemeAssets.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"
#include <QtGui/private/qguiapplication_p.h>
#include <qpa/qplatformtheme.h>
#include <qpa/qwindowsysteminterface.h>
class FlipTheme : public QPlatformTheme {
    Qt::ColorScheme scheme_ = Qt::ColorScheme::Unknown;
public:
    Qt::ColorScheme colorScheme() const override { return scheme_; }
    void requestColorScheme(Qt::ColorScheme s) override {
        scheme_ = s;
        QWindowSystemInterface::handleThemeChange();
    }
};

class TestThemePresetsStore : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    static QByteArray qmlHeader() {
        return "import QtQuick\nimport \""
            + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml")).toString().toUtf8() + "\"\n";
    }
    QVariant live(const char* key) const { return store_->settings().value(QLatin1String(key)); }
    QString tone() const {
        const QVariantList ls = live("mediaFilter").toMap().value("layers").toList();
        return ls.isEmpty() ? QString() : ls.first().toMap().value("source").toString();
    }
    QVariantMap pal(const char* key) const { return store_->palette().value(QLatin1String(key)).toMap(); }
    QString colourOf(const char* key) const {
        const QVariant v = store_->palette().value(QLatin1String(key));
        return QColor(v.typeId() == QMetaType::QVariantMap ? v.toMap().value("colour").toString() : v.toString())
            .name(QColor::HexArgb);
    }
    QVariantMap stash(const QString& preset) const {
        return settings_->uiGet("presetEdits").toMap().value("modern").toMap().value(preset).toMap();
    }
    QVariantMap custom(const QString& slot) const {
        return settings_->uiGet("customColours").toMap().value("modern").toMap().value(slot).toMap();
    }
    QVariantMap customRow(const QString& row) const { return store_->colourCustoms().value(row).toMap(); }
    bool scheme(Qt::ColorScheme s) {
        QGuiApplication::styleHints()->setColorScheme(s);
        QWindowSystemInterface::flushWindowSystemEvents();
        return QGuiApplication::styleHints()->colorScheme() == s;
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QPalette p;
        p.setColor(QPalette::Window, QColor("#202326"));
        p.setColor(QPalette::WindowText, QColor("#fcfcfc"));
        p.setColor(QPalette::Base, QColor("#141618"));
        p.setColor(QPalette::Highlight, QColor("#3daee9"));
        QGuiApplication::setPalette(p);
        QGuiApplicationPrivate::platform_theme = new FlipTheme;
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
    }
    void init() {
        QStringList clear{"paletteOverrides", "tints", "themePresets", "presetEdits", "colourMode", "customColours",
                          "transparencyAmount", "transparencyEffects", "blurMode"};
        clear += ThemePresets::transparencyKeys();
        settings_->uiApply({}, clear);
        if (store_->activeId() != QLatin1String("modern")) store_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
    }

    void brutalistPaperReachesEverySurface_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("mode");
        QTest::addColumn<QString>("paper");
        for (const char* t : {"raw", "swiss", "brutalissimo", "concrete-raw", "signal"}) {
            for (const char* p : {"#fff0c0", "#fff6b0", "#e6f0ff"})
                QTest::newRow(qPrintable(QString("%1 light %2").arg(t, p))) << QString(t) << "light" << QString(p);
            for (const char* p : {"#101830", "#2a1020"})
                QTest::newRow(qPrintable(QString("%1 dark %2").arg(t, p))) << QString(t) << "dark" << QString(p);
        }
    }
    void brutalistPaperReachesEverySurface() {
        QFETCH(QString, id);
        if (!shippedTheme(id)) QSKIP("not in this tree");
        QFETCH(QString, mode);
        QFETCH(QString, paper);
        store_->setActive(id);
        store_->setColourMode(mode);
        store_->pickColour(mode, mode);
        const QVariantMap before = store_->palette();
        store_->pickCustomColours(mode);
        store_->setTint(QStringLiteral("ground"), paper);
        const QVariantMap after = store_->palette();
        const QColor end = mode == QLatin1String("light") ? QColor(Qt::white) : QColor(Qt::black);
        const auto colourOf = [](const QVariant& v) {
            return QColor(v.typeId() == QMetaType::QVariantMap ? v.toMap().value("colour").toString() : v.toString()); };
        const auto dist = [](const QColor& a, const QColor& b) {
            return std::hypot(a.redF() - b.redF(), a.greenF() - b.greenF(), a.blueF() - b.blueF()); };
        const double room = dist(QColor(paper), end);
        QStringList clamped;
        for (const char* r : {"window", "page", "chrome", "panel", "dialog", "menu", "card", "button", "input", "tabFace",
                              "iconFace", "roundFace", "checkBox", "toggleOff", "toggleKnob", "skeleton", "scrollbarTrack"}) {
            const QString k = QString::fromLatin1(r);
            if (!before.contains(k) || !after.contains(k)) continue;
            if (after.value(k).typeId() == QMetaType::QVariantMap && after.value(k).toMap().contains("layers")) continue;
            if (colourOf(after.value(k)).alpha() == 0) continue;
            if (dist(colourOf(after.value(k)), end) < 0.4 * room) clamped << k;
        }
        QVERIFY2(clamped.isEmpty(), qPrintable(id + " " + mode + ": washed to " + end.name() + " under Paper " + paper + ": " + clamped.join(", ")));
    }

    void concreteChromeFollowsSwatches_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("mode");
        QTest::addColumn<QString>("tint");
        for (const char* t : {"swiss", "concrete-raw"})
            for (const char* m : {"light", "dark"})
                for (const char* k : {"ink", "ground", "title"})
                    QTest::newRow(qPrintable(QString("%1 %2 %3").arg(t, m, k))) << QString(t) << QString(m) << QString(k);
    }
    void concreteChromeFollowsSwatches() {
        QFETCH(QString, id);
        if (!shippedTheme(id)) QSKIP("not in this tree");
        QFETCH(QString, mode);
        QFETCH(QString, tint);
        store_->setActive(id);
        store_->setColourMode(mode);
        store_->pickColour(mode, mode);
        const QVariantMap before = store_->palette();
        store_->pickCustomColours(mode);
        store_->setTint(tint, QStringLiteral("#e01010"));
        const QVariantMap after = store_->palette();
        const auto colourOf = [](const QVariant& v) {
            return QColor(v.typeId() == QMetaType::QVariantMap ? v.toMap().value("colour").toString() : v.toString()); };
        const QStringList bands{"title", "titleButton", "closeFace"};
        QStringList roles;
        if (tint == QLatin1String("title")) roles = bands;
        else if ((mode == QLatin1String("light")) != (tint == QLatin1String("ink"))) roles = QStringList{"titleGlyph", "close"};
        if (tint == QLatin1String("ink")) roles << "toast" << "tooltip" << "windowBorder";
        QStringList still;
        for (const QString& k : roles) {
            const QColor b = colourOf(before.value(k)), a = colourOf(after.value(k));
            if (a == b || a == QColor(Qt::black) || a == QColor(Qt::white)) still << k + " " + a.name();
        }
        QVERIFY2(still.isEmpty(), qPrintable(id + " " + mode + ", " + tint + " red: " + still.join(", ")));
    }

    void brutalissimoTitleTintMovesBarOnly_data() {
        QTest::addColumn<QString>("mode");
        QTest::addColumn<QString>("preset");
        QTest::newRow("light") << "light" << "light";
        QTest::newRow("dark") << "dark" << "dark";
        QTest::newRow("cyanotype") << "light" << "cyanotype";
    }
    void brutalissimoTitleTintMovesBarOnly() {
        SKIP_UNLESS_SHIPPED("brutalissimo");
        QFETCH(QString, mode);
        QFETCH(QString, preset);
        store_->setActive(QStringLiteral("brutalissimo"));
        store_->setColourMode(mode);
        store_->pickColour(mode, preset);
        QVariantMap titleTint;
        for (const QVariant& v : store_->tints()) {
            const QVariantMap m = v.toMap();
            if (m.value("id").toString() == QLatin1String("title")) titleTint = m;
        }
        QVERIFY2(!titleTint.isEmpty(), "Brutalissimo lacks the title tint");
        QCOMPARE(titleTint.value("name").toString(), QStringLiteral("Title bar"));
        const QString windowBefore = colourOf("window"), textBefore = colourOf("text");
        const QStringList faces{"title", "titleButton", "titleButtonHover", "titleButtonPress",
                                "titleButtonActive", "closeFace", "closeFaceHover"};
        QHash<QString, QString> before;
        for (const QString& role : faces) before[role] = colourOf(qPrintable(role));
        store_->pickCustomColours(mode);
        store_->setTint(QStringLiteral("title"), QStringLiteral("#c02040"));
        QCOMPARE(colourOf("window"), windowBefore);
        QCOMPARE(colourOf("text"), textBefore);
        for (const QString& role : faces)
            QVERIFY2(colourOf(qPrintable(role)) != before.value(role), qPrintable(preset + " " + role + " did not move"));
        if (preset == QLatin1String("agate"))
            QCOMPARE(pal("title").value("source").toString(), QStringLiteral("lucent"));
    }

    void layeredTintExposesResolvedChip() {
        SKIP_UNLESS_SHIPPED("brutalissimo");
        const auto tintById = [&](const QString& id) {
            for (const QVariant& v : store_->tints()) {
                const QVariantMap m = v.toMap();
                if (m.value("id").toString() == id) return m;
            }
            return QVariantMap{};
        };
        store_->setActive(QStringLiteral("brutalissimo"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->setTintEdit(QStringLiteral("accent"), {{QStringLiteral("layers"),
            QVariantList{QVariantMap{{QStringLiteral("source"), QStringLiteral("agate")}}}}});
        const QVariantMap ink = tintById(QStringLiteral("ink"));
        const QVariantMap accent = tintById(QStringLiteral("accent"));
        QCOMPARE(ink.value("chip").typeId(), QMetaType::QString);
        QCOMPARE(ink.value("chip").toString(), ink.value("colour").toString());
        QCOMPARE(accent.value("chip").typeId(), QMetaType::QVariantMap);
        const QVariantList agateLayers = accent.value("chip").toMap().value("layers").toList();
        QVERIFY(!agateLayers.isEmpty());
        QCOMPARE(agateLayers.first().toMap().value("source").toString(), QStringLiteral("agate"));

        store_->setTintEdit(QStringLiteral("ink"), {{QStringLiteral("layers"),
            QVariantList{QVariantMap{{QStringLiteral("source"), QStringLiteral("nebula")}}}}});
        const QVariantMap inkLayered = tintById(QStringLiteral("ink"));
        QCOMPARE(inkLayered.value("chip").typeId(), QMetaType::QVariantMap);
        QCOMPARE(inkLayered.value("chip").toMap().value("layers").toList().first().toMap().value("source").toString(),
                 QStringLiteral("nebula"));
        store_->setTintEdit(QStringLiteral("ink"), {{QStringLiteral("layers"), QVariantList{}}});
        QCOMPARE(tintById(QStringLiteral("ink")).value("chip").typeId(), QMetaType::QString);
        store_->discard();
    }

    void brutalistRedsIgnoreInk_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("mode");
        QTest::addColumn<QString>("danger");
        QTest::addColumn<QString>("close");
        QTest::newRow("raw light") << "raw" << "light" << "#ffd00000" << "#ffd00000";
        QTest::newRow("raw dark") << "raw" << "dark" << "#ffff4d4d" << "#ffff4d4d";
        QTest::newRow("brutalissimo light") << "brutalissimo" << "light" << "#ffd00000" << "#ffff4d4d";
        QTest::newRow("brutalissimo dark") << "brutalissimo" << "dark" << "#ffff4d4d" << "#ffff4d4d";
    }
    void brutalistRedsIgnoreInk() {
        QFETCH(QString, id);
        if (!shippedTheme(id)) QSKIP("not in this tree");
        QFETCH(QString, mode);
        QFETCH(QString, danger);
        QFETCH(QString, close);
        store_->setActive(id);
        store_->setColourMode(mode);
        store_->pickColour(mode, mode);
        QCOMPARE(colourOf("danger"), danger);
        QCOMPARE(colourOf("closeHover"), close);
        const QString text = colourOf("text");
        store_->pickCustomColours(mode);
        store_->setTint(QStringLiteral("ink"), QStringLiteral("#2050ff"));
        QVERIFY2(colourOf("text") != text, "Ink moved");
        QCOMPARE(colourOf("danger"), danger);
        QCOMPARE(colourOf("closeHover"), close);
        const QVariant scoped = store_->palette().value(QStringLiteral("closeHover@title.close"));
        if (scoped.isValid())
            QCOMPARE(QColor(scoped.typeId() == QMetaType::QVariantMap ? scoped.toMap().value("colour").toString() : scoped.toString())
                         .name(QColor::HexArgb), close);
    }

    void optionPicksRedrawAndStay() {
        SKIP_UNLESS_SHIPPED("swiss");
        QVERIFY(store_->themeOptions().isEmpty());
        store_->setActive(QStringLiteral("swiss"));
        const QVariantList opts = store_->themeOptions();
        QCOMPARE(opts.size(), 1);
        const QVariantMap art = opts.first().toMap();
        QCOMPARE(art.value("id").toString(), QStringLiteral("art"));
        QCOMPARE(art.value("value").toString(), QStringLiteral("palette"));
        QStringList media;
        for (const QVariant& v : art.value("values").toList()) if (v.toMap().value("media").toBool()) media << v.toMap().value("value").toString();
        QCOMPARE(media, (QStringList{"mono", "colour"}));
        QCOMPARE(tone(), QStringLiteral("tint"));
        QSignalSpy moved(store_, &ThemeStore::presetsChanged);
        store_->pickOption(QStringLiteral("art"), QStringLiteral("colour"));
        QVERIFY(moved.count() > 0);
        QCOMPARE(store_->themeOptions().first().toMap().value("value").toString(), QStringLiteral("colour"));
        QCOMPARE(tone(), QString());
        QCOMPARE(live("badgePlace").toString(), QStringLiteral("right"));
        QVERIFY(!live("typeRamp").toMap().contains(QStringLiteral("cardTitle")));
        QVERIFY(live("typeRamp").toMap().contains(QStringLiteral("pageTitle")));
        QCOMPARE(settings_->uiGet("themePresets").toMap().value("swiss").toMap().value("options").toMap()
                     .value("art").toString(), QStringLiteral("colour"));
        store_->pickOption(QStringLiteral("art"), QStringLiteral("nope"));
        QCOMPARE(tone(), QString());
        if (shippedTheme(QStringLiteral("concrete-raw"))) {
            store_->setActive(QStringLiteral("concrete-raw"));
            QVERIFY(store_->themeOptions().isEmpty());
        }
        store_->setActive(QStringLiteral("swiss"));
        QCOMPARE(tone(), QString());
        store_->pickOption(QStringLiteral("art"), QStringLiteral("mono"));
        QCOMPARE(tone(), QStringLiteral("tint"));
    }

    void freshWearsSystemSolid() {
        QCOMPARE(store_->colourMode(), QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("solid"));
        QCOMPARE(store_->lightPick(), QStringLiteral("system"));
        QCOMPARE(store_->darkPick(), QStringLiteral("system"));
        QVERIFY(!store_->dirty());
        QVERIFY(!store_->colourCustom());
        QVERIFY(!store_->transparencyCustom());
        QCOMPARE(live("groundLevel").toDouble(), 1.0);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        const QVariantList cp = store_->colourPresets();
        QVERIFY(cp.size() >= 9);
        const QVariantMap sys = cp.first().toMap();
        QCOMPARE(sys.value("id").toString(), QStringLiteral("system"));
        QCOMPARE(sys.value("mode").toString(), QStringLiteral("desktop"));
        QVERIFY(sys.value("builtIn").toBool());
        QCOMPARE(QColor(sys.value("swatch").toList().first().toString()), QColor("#202326"));
        QStringList tr;
        for (const QVariant& v : store_->transparencyPresets()) tr << v.toMap().value("id").toString();
        QCOMPARE(tr, (QStringList{"solid", "frosted", "clear"}));
    }

    void pickIsNotAnEdit() {
        QSignalSpy presets(store_, &ThemeStore::presetsChanged);
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QVERIFY(presets.count() > 0);
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QCOMPARE(store_->darkPick(), QStringLiteral("midnight"));
        QCOMPARE(colourOf("accent"), QStringLiteral("#ff4a9eff"));
        QVERIFY(!store_->dirty());
        QVERIFY(!store_->colourCustom());
        store_->pickTransparency(QStringLiteral("frosted"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("frosted"));
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 0.35);
        QCOMPARE(live("groundLevel").toDouble(), 0.35);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        QVERIFY(!store_->dirty());
        QVERIFY(!store_->transparencyCustom());
    }

    void editAddsCustomSwatch() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        const QString original = colourOf("text");
        QVERIFY(store_->colourCustoms().isEmpty());
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QVERIFY(store_->colourCustom());
        QVERIFY(store_->dirty());
        QVariantMap c = customRow("dark");
        QCOMPARE(c.value("id").toString(), QStringLiteral("custom"));
        QCOMPARE(c.value("name").toString(), QStringLiteral("Custom"));
        QVERIFY(c.value("picked").toBool());
        QVERIFY(!c.value("swatch").toList().isEmpty());
        QVERIFY(!store_->colourCustoms().contains("light"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(!store_->dirty());
        QCOMPARE(colourOf("text"), original);
        QVERIFY(stash("midnight").isEmpty());
        QCOMPARE(custom("dark").value("from").toString(), QStringLiteral("midnight"));
        QVERIFY(customRow("dark").contains("swatch"));
        QVERIFY(!customRow("dark").value("picked").toBool());
        const QString ground = colourOf("window");
        store_->pickCustomColours(QStringLiteral("dark"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#7a1f4a"));
        QCOMPARE(colourOf("window"), QStringLiteral("#ff7a1f4a"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QCOMPARE(colourOf("window"), ground);
        QCOMPARE(colourOf("text"), original);
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(colourOf("window"), QStringLiteral("#ff7a1f4a"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QCOMPARE(colourOf("text"), original);
        QVERIFY(!custom("dark").isEmpty());
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QVERIFY(!custom("dark").isEmpty());
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(store_->colourCustom());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QVERIFY(customRow("dark").value("picked").toBool());
        QVERIFY(custom("dark").isEmpty());
        store_->undo();
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(!custom("dark").isEmpty());
        store_->redo();
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(custom("dark").isEmpty());
        QCOMPARE(store_->colourCustoms().size(), 1);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QCOMPARE(custom("dark").value("from").toString(), QStringLiteral("rose"));
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ff00ff00"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));

        store_->pickTransparency(QStringLiteral("frosted"));
        QVariantMap op = live("opacity").toMap();
        op["card"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QVERIFY(store_->transparencyCustom());
        QVERIFY(store_->dirty());
        store_->pickTransparency(QStringLiteral("clear"));
        QVERIFY(!settings_->uiHas(QStringLiteral("opacity")));
        QVERIFY(!store_->transparencyCustom());
        QVERIFY(!store_->dirty());
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 0.75);
    }

    void transparencyEditsStashPerPreset() {
        store_->pickTransparency(QStringLiteral("frosted"));
        QVariantMap op = live("opacity").toMap();
        op["card"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setThemeSetting(QStringLiteral("blur"), false);
        QVERIFY(store_->transparencyCustom());
        store_->pickTransparency(QStringLiteral("clear"));
        QVERIFY(!store_->transparencyCustom());
        QVERIFY(!settings_->uiHas(QStringLiteral("opacity")));
        QCOMPARE(stash("frosted").value("transparency").toMap().value("blur"), QVariant(false));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QVERIFY(!stash("frosted").value("transparency").toMap().isEmpty());
        store_->pickTransparency(QStringLiteral("frosted"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("frosted"));
        QVERIFY(store_->transparencyCustom());
        QVERIFY(store_->dirty());
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.5);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        QVERIFY(stash("frosted").isEmpty());
        store_->undo();
        QCOMPARE(store_->wornTransparency(), QStringLiteral("clear"));
        QVERIFY(!store_->transparencyCustom());
        QVERIFY(!stash("frosted").value("transparency").toMap().isEmpty());
        store_->redo();
        QCOMPARE(store_->wornTransparency(), QStringLiteral("frosted"));
        QVERIFY(store_->transparencyCustom());
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.5);
        store_->pickTransparency(QStringLiteral("frosted"));
        QVERIFY(!store_->transparencyCustom());
        QVERIFY(stash("frosted").isEmpty());
    }

    void autoFlipKeepsEdits() {
        QVERIFY2(scheme(Qt::ColorScheme::Dark), "the scheme flips through setColorScheme");
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light-blue"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setColourMode(QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QVERIFY(store_->colourCustom());
        QVERIFY(scheme(Qt::ColorScheme::Light));
        QCOMPARE(store_->wornColour(), QStringLiteral("light-blue"));
        QVERIFY(!store_->colourCustom());
        QCOMPARE(live("fontWeight").toInt(), 500);
        QVERIFY(scheme(Qt::ColorScheme::Dark));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(store_->colourCustom());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QCOMPARE(live("fontWeight").toInt(), 400);
    }

    void savedLightSwatchIsListedUnderLight() {
        QVERIFY2(scheme(Qt::ColorScheme::Dark), "the scheme flips through setColorScheme");
        store_->setColourMode(QStringLiteral("auto"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        const QString id = store_->saveColourPreset(QStringLiteral("Paper"), QStringLiteral("light"));
        QVERIFY(!id.isEmpty());
        QCOMPARE(presetRow(store_->colourPresets(), id).value("mode").toString(), QStringLiteral("light"));
        QCOMPARE(store_->lightPick(), id);
        QCOMPARE(store_->darkPick(), QStringLiteral("midnight"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), id);
        QVERIFY(!store_->colourCustom());
        QVERIFY(store_->colourCustoms().isEmpty());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->setColourMode(QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        store_->pickColour(QStringLiteral("light"), id);
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), id);
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->deletePreset(QStringLiteral("colours"), id);
    }

    void customPerRow() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        store_->setColourMode(QStringLiteral("light"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(customRow("dark").value("picked").toBool());
        QVERIFY(!store_->colourCustoms().contains("light"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#0000ff"));
        QVERIFY(customRow("light").value("picked").toBool());
        QVERIFY(customRow("dark").value("picked").toBool());
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(store_->colourMode(), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QVERIFY(custom("light").value("worn").toBool());
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(!custom("light").value("worn").toBool());
        QVERIFY(!custom("light").isEmpty());
        QVERIFY(customRow("dark").value("picked").toBool());
        store_->setColourMode(QStringLiteral("dark"));
        QVERIFY(store_->colourCustom());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
    }

    void oneKindHasOneCustom() {
        const QString night = oneKindDark();
        store_->setActive(night);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("ember"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QVERIFY(customRow(QString()).value("picked").toBool());
        store_->setColourMode(QStringLiteral("light"));
        QVERIFY(store_->colourCustom());
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("moss"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(!customRow(QString()).value("picked").toBool());
        store_->pickCustomColours(QString());
        QCOMPARE(store_->wornColour(), QStringLiteral("ember"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(night);
        QVERIFY(!settings_->uiGet("customColours").toMap().contains(night));
    }

    void customStaysWithItsTheme() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        const QString night = oneKindDark();
        store_->setActive(night);
        QVERIFY(!store_->colourCustom());
        QVERIFY(store_->colourCustoms().isEmpty());
        store_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(!store_->colourCustom());
        QVERIFY(!customRow("dark").value("picked").toBool());
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->discard();
        QVERIFY(!store_->colourCustom());
        QVERIFY(store_->colourCustoms().isEmpty());
        QVERIFY(settings_->uiGet("customColours").toMap().value("modern").toMap().isEmpty());
        store_->deleteTheme(night);
    }

    void renamedBuiltInsFollow() {
        settings_->uiApply({{"themeRecents", QStringList{"raw-concrete", "modern", "concrete", "swiss"}},
                            {"themePresets", QVariantMap{{"concrete", QVariantMap{{"colours", "dark"}}}}},
                            {"barMain", "raw-concrete-bar"},
                            {"activeThemeId", "raw-concrete"}}, {});
        QCOMPARE(settings_->uiGet("activeThemeId").toString(), QStringLiteral("brutalissimo"));
        QCOMPARE(store_->activeId(), QStringLiteral("brutalissimo"));
        QCOMPARE(settings_->uiGet("themeRecents").toStringList(), (QStringList{"brutalissimo", "modern", "swiss"}));
        QCOMPARE(settings_->uiGet("themePresets").toMap().value("swiss").toMap().value("colours").toString(), QStringLiteral("dark"));
        QVERIFY(!settings_->uiGet("themePresets").toMap().contains("concrete"));
        QCOMPARE(settings_->uiGet("barMain").toString(), QStringLiteral("brutalissimo-bar"));
        QVERIFY(!store_->partsOfTheme(QStringLiteral("raw-concrete")).isEmpty());
        if (shippedTheme(QStringLiteral("swiss")))
            QVERIFY(!store_->partsOfTheme(QStringLiteral("concrete")).isEmpty());
        settings_->uiApply({}, {"themeRecents", "barMain"});
    }
    void olderStashesBecomeCustom() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light-blue"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        const QString original = colourOf("text");
        const QVariantMap red{{"paletteOverrides", QVariantMap{{"text", "#ff0000"}}}};
        const QVariantMap blue{{"paletteOverrides", QVariantMap{{"text", "#0000ff"}}}};
        const QVariantMap glass{{"transparency", QVariantMap{{"blur", false}}}};
        settings_->uiSet("presetEdits", QVariantMap{{"modern", QVariantMap{
            {"rose", red}, {"light-blue", blue}, {"frosted", glass}}}});
        QTRY_VERIFY(stash("rose").isEmpty());
        QVERIFY(stash("light-blue").isEmpty());
        QCOMPARE(stash("frosted"), glass);
        QCOMPARE(custom("dark").value("from").toString(), QStringLiteral("rose"));
        QVERIFY(!customRow("dark").value("picked").toBool());
        QCOMPARE(custom("light").value("from").toString(), QStringLiteral("light-blue"));
        QVERIFY(customRow("light").value("picked").toBool());
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(!store_->colourCustom());
        QCOMPARE(colourOf("text"), original);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QVERIFY(colourOf("text") != QStringLiteral("#ffff0000"));
        store_->pickCustomColours(QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->setColourMode(QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), QStringLiteral("light-blue"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ff0000ff"));
    }

    void desktopPresetIgnoresFlip() {
        QVERIFY2(scheme(Qt::ColorScheme::Dark), "the scheme flips through setColorScheme");
        store_->setColourMode(QStringLiteral("auto"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("system"));
        QCOMPARE(store_->lightPick(), QStringLiteral("system"));
        QCOMPARE(store_->darkPick(), QStringLiteral("system"));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QVERIFY(scheme(Qt::ColorScheme::Light));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QVERIFY(scheme(Qt::ColorScheme::Dark));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
    }

    void effectsOffDropsClearOnlyEntries() {
        const QString classic = store_->importTheme(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/modern-classic/theme.json"));
        QVERIFY(!classic.isEmpty());
        store_->setActive(classic);
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("clear"));
        QCOMPARE(pal("text").value("effect").toMap().value("kind").toString(), QStringLiteral("outline"));
        QCOMPARE(live("menuBlur").toBool(), true);
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 0.65);
        settings_->uiSet(QStringLiteral("transparencyEffects"), false);
        QVERIFY(pal("text").value("effect").toMap().value("kind").toString() != QLatin1String("outline"));
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 1.0);
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 1.0);
        QCOMPARE(live("menuBlur").toBool(), false);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        QVERIFY(!store_->dirty());
        settings_->uiSet(QStringLiteral("transparencyEffects"), true);
        QCOMPARE(pal("text").value("effect").toMap().value("kind").toString(), QStringLiteral("outline"));
        QCOMPARE(live("menuBlur").toBool(), true);
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 0.65);
    }

    void osReducedForcesOff() {
        const QString classic = store_->importTheme(QStringLiteral(MELO_SOURCE_DIR "/extras/themes/modern-classic/theme.json"));
        QVERIFY(!classic.isEmpty());
        store_->setActive(classic);
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("clear"));
        QVERIFY(!store_->effectsForced());
        QSignalSpy spy(store_, &ThemeStore::presetsChanged);
        store_->setOsReducedTransparency(true);
        QVERIFY(store_->effectsForced());
        QVERIFY(spy.count() >= 1);
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 1.0);
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 1.0);
        QCOMPARE(live("menuBlur").toBool(), false);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        QVERIFY(pal("text").value("effect").toMap().value("kind").toString() != QLatin1String("outline"));
        QVERIFY(settings_->uiGet(QStringLiteral("transparencyEffects"), true).toBool());
        QVERIFY(!store_->dirty());
        store_->setOsReducedTransparency(false);
        QVERIFY(!store_->effectsForced());
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 0.65);
        QCOMPARE(live("menuBlur").toBool(), true);
        QCOMPARE(pal("text").value("effect").toMap().value("kind").toString(), QStringLiteral("outline"));
    }

    void blurFollowsTheGlobalMode() {
        store_->pickTransparency(QStringLiteral("frosted"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        settings_->uiSet(QStringLiteral("blurMode"), QStringLiteral("always"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("always"));
        QVERIFY(!store_->dirty());
        store_->setThemeSetting(QStringLiteral("blur"), false);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        QVERIFY(store_->transparencyCustom());
        QVERIFY(store_->dirty());
        store_->pickTransparency(QStringLiteral("solid"));
        QVERIFY(!settings_->uiHas(QStringLiteral("blur")));
        QVERIFY(!store_->transparencyCustom());
        QCOMPARE(settings_->uiGet("blurMode").toString(), QStringLiteral("always"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->pickTransparency(QStringLiteral("frosted"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->pickTransparency(QStringLiteral("frosted"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("always"));
    }

    void saveAsCarriesTheWornPresets() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QString id = store_->saveThemeAs(QStringLiteral("Saved"), {});
        QVERIFY(!id.isEmpty());
        QCOMPARE(store_->activeId(), id);
        const QJsonObject file = themeFile(id);
        const QJsonObject fs = file["settings"].toObject();
        QCOMPARE(fs["blur"].toBool(), true);
        QCOMPARE(fs["opacity"].toObject()["window"].toDouble(), 0.35);
        QVERIFY(!file["palette"].toObject().isEmpty());
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 0.35);
        QCOMPARE(colourOf("accent"), QStringLiteral("#ff4a9eff"));
        const QString path = dir_.path() + "/live.melotheme";
        QVERIFY(store_->exportLive(path));
        QCOMPARE(readJson(path)["settings"].toObject()["blur"].toBool(), true);
        store_->deleteTheme(id);
    }

    void saveAsLightIsALightTheme() {
        const qsizetype had = store_->colourPresets().size();
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        const QString id = store_->saveThemeAs(QStringLiteral("Lit"), {{"mode", "light"}});
        QVERIFY(!id.isEmpty());
        const QVariantList cp = store_->colourPresets();
        QCOMPARE(cp.size(), had + 1);
        const QVariantMap lit = presetRow(cp, store_->wornColour());
        QCOMPARE(lit.value("mode").toString(), QStringLiteral("light"));
        QCOMPARE(lit.value("name").toString(), QStringLiteral("Lit"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(colourOf("accent"), QStringLiteral("#ff4a9eff"));
        QVERIFY(!store_->dirty());
        store_->setActive(QStringLiteral("modern"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        const QString again = store_->saveThemeAs(QStringLiteral("Night"), {{"mode", "dark"}});
        QCOMPARE(store_->colourPresets().size(), had);
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(!store_->dirty());
        store_->deleteTheme(again);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void saveAsKeepsEveryScheme_data() {
        QTest::addColumn<QString>("id");
        QTest::addColumn<QString>("mode");
        for (const char* t : {"brutalissimo", "modern", "gel", "hifi"})
            for (const char* m : {"light", "dark"}) QTest::newRow(qPrintable(QString("%1 %2").arg(t, m))) << QString(t) << QString(m);
    }
    void saveAsKeepsEveryScheme() {
        QFETCH(QString, id);
        QFETCH(QString, mode);
        if (!shippedTheme(id)) QSKIP("not in this tree");
        store_->setActive(id);
        store_->setColourMode(mode);
        const QVariantList shipped = store_->colourPresets();
        QVERIFY(shipped.size() > 1);
        QHash<QString, QVariantMap> drawn, set;
        for (const QVariant& v : shipped) {
            const QString pid = v.toMap().value("id").toString(), kind = v.toMap().value("mode").toString();
            if (kind != QLatin1String("light") && kind != QLatin1String("dark")) continue;
            store_->pickColour(kind, pid);
            drawn.insert(pid, store_->palette());
            set.insert(pid, store_->settings());
        }
        store_->setColourMode(mode);
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        const QString mine = store_->saveColourPreset(QStringLiteral("Mine"), mode);
        QVERIFY(!mine.isEmpty());
        QString saved;
        const auto tidy = qScopeGuard([&] {
            store_->setActive(id);
            store_->deletePreset(QStringLiteral("colours"), mine);
            store_->setActive(QStringLiteral("modern"));
            if (!saved.isEmpty()) store_->deleteTheme(saved);
        });
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(store_->colourCustom());
        const QString name = store_->activeName() + QStringLiteral(" 5");
        const QVariantMap pre = store_->settings();
        saved = store_->saveThemeAs(name, {{"mode", mode}});
        QVERIFY(!saved.isEmpty());
        QVERIFY2(differing(store_->settings(), pre).isEmpty(), qPrintable(differing(store_->settings(), pre).join(", ")));
        QCOMPARE(store_->activeId(), saved);
        QVERIFY(!store_->dirty());
        QCOMPARE(colourOf("text"), QStringLiteral("#ff00ff00"));
        const QVariant tileText = store_->themeSaved(saved).value("palette").toMap().value("text");
        QCOMPARE(QColor(tileText.typeId() == QMetaType::QVariantMap ? tileText.toMap().value("colour").toString() : tileText.toString())
                     .name(QColor::HexArgb), QStringLiteral("#ff00ff00"));
        const QVariantList cp = store_->colourPresets();
        QStringList names;
        for (const QVariant& v : cp) names << v.toMap().value("name").toString();
        for (const QVariant& v : shipped)
            QVERIFY2(names.contains(v.toMap().value("name").toString()), qPrintable(v.toMap().value("name").toString() + " missing: " + names.join(", ")));
        QVERIFY2(names.contains(QStringLiteral("Mine")), qPrintable(names.join(", ")));
        QCOMPARE(names.count(name), 1);
        QCOMPARE(cp.size(), shipped.size() + 2);
        const QVariantMap worn = presetRow(cp, store_->wornColour());
        QCOMPARE(worn.value("name").toString(), name);
        QCOMPARE(worn.value("mode").toString(), mode);
        const QJsonObject presets = themeFile(saved).value("presets").toObject();
        QCOMPARE(presets.value("colours").toArray().size(), cp.size());
        QCOMPARE(presets.value("default").toObject().value(mode).toString(), store_->wornColour());
        for (auto it = drawn.constBegin(); it != drawn.constEnd(); ++it) {
            QString pid;
            const QString want = presetRow(shipped, it.key()).value("name").toString();
            for (const QVariant& v : cp) if (v.toMap().value("name").toString() == want) pid = v.toMap().value("id").toString();
            store_->pickColour(presetRow(cp, pid).value("mode").toString(), pid);
            QCOMPARE(store_->wornColour(), pid);
            QVERIFY2(unbaked(store_->palette()) == unbaked(it.value()), qPrintable(want + " draws differently"));
            QVERIFY2(differing(store_->settings(), set.value(it.key())).isEmpty(),
                     qPrintable(want + ": " + differing(store_->settings(), set.value(it.key())).join(", ")));
        }
    }

    void savedOverSavedKeepsTintLayers() {
        SKIP_UNLESS_SHIPPED("signal");
        store_->setActive(QStringLiteral("signal"));
        store_->setColourMode(QStringLiteral("light"));
        const QJsonArray layers{QJsonObject{{"source", "prism"}},
                                QJsonObject{{"source", "plasma"}, {"mask", "core"}, {"params", QJsonObject{{"scale", 4.57}}}}};
        store_->setTintLayers(QStringLiteral("ground"), layers.toVariantList());
        const QString a = store_->saveColourPreset(QStringLiteral("A"), QStringLiteral("light"));
        const QVariant button = store_->palette().value("button");
        QVERIFY(button.toMap().contains("layers"));
        store_->setNodeColour(QStringLiteral("control"), QStringLiteral("card"), QString(), QStringLiteral("#6e82a088"), {}, 1);
        QVERIFY(store_->colourCustom());
        const QString b = store_->saveColourPreset(QStringLiteral("B"), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), b);
        QCOMPARE(store_->palette().value("button"), button);
        store_->deletePreset(QStringLiteral("colours"), b);
        store_->deletePreset(QStringLiteral("colours"), a);
        store_->setActive(QStringLiteral("modern"));
    }

    void groundLevelFeedsMaster() {
        store_->pickTransparency(QStringLiteral("frosted"));
        settings_->uiSet(QStringLiteral("transparencyAmount"), (1 - 0.5) / (1 - 0.35));
        QVERIFY(qAbs(live("groundLevel").toDouble() - 0.5) < 1e-9);
        QVERIFY(qAbs(live("opacity").toMap().value("window").toDouble() - 0.5) < 1e-9);
        QVERIFY(!store_->dirty());
    }

    void undoRestoresPick() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        QVERIFY(store_->canUndo());
        store_->undo();
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(store_->colourCustom());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        store_->pickTransparency(QStringLiteral("frosted"));
        store_->undo();
        QCOMPARE(store_->wornTransparency(), QStringLiteral("solid"));
    }

    void pickInTheOtherRowSwitchesMode() {
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), QStringLiteral("light"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QCOMPARE(store_->colourMode(), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QVERIFY(!store_->dirty());
        store_->undo();
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), QStringLiteral("light"));
        QCOMPARE(store_->darkPick(), QStringLiteral("dark"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("system"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));

        QVERIFY(scheme(Qt::ColorScheme::Dark));
        store_->setColourMode(QStringLiteral("auto"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QCOMPARE(store_->colourMode(), QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light-blue"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->lightPick(), QStringLiteral("light-blue"));
        QCOMPARE(store_->wornColour(), QStringLiteral("light-blue"));
        store_->undo();
        QCOMPARE(store_->colourMode(), QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));

        const QString night = oneKindDark();
        QVERIFY(!night.isEmpty());
        store_->setActive(night);
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("ember"));
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), QStringLiteral("ember"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(night);
    }

    void appearanceTintsAreTheWornPresets() {
        const auto shown = [this] {
            QStringList out;
            for (const QVariant& v : store_->tints()) {
                const QVariantMap t = v.toMap();
                if (t.value("places").toInt() > 0 && !t.value("derived").toBool()) out << t.value("name").toString();
            }
            return out;
        };
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QCOMPARE(shown(), (QStringList{"Background", "Text", "Accent"}));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        QVERIFY(!shown().isEmpty());
        for (const QString& n : shown()) QVERIFY2(!n.startsWith(QLatin1String("Desktop ")), qPrintable(n));
    }

    QStringList tintIds() const {
        QStringList out;
        for (const QVariant& v : store_->tints()) out << v.toMap().value("id").toString();
        return out;
    }
    void onlySystemFollowsTheDesktop() {
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QCOMPARE(tintIds(), (QStringList{"ground", "ink", "desktop"}));
        for (const QVariant& v : store_->tints()) {
            const QVariantMap t = v.toMap();
            QVERIFY2(t.value("places").toInt() > 0, qPrintable(t.value("name").toString()));
            QVERIFY2(!t.value("follows").toString().isEmpty(), qPrintable(t.value("name").toString()));
        }
        QCOMPARE(store_->tints().first().toMap().value("follows").toString(), QStringLiteral("Desktop window"));
        QCOMPARE(colourOf("chrome"), QStringLiteral("#ff141618"));
        store_->setColourMode(QStringLiteral("dark"));
        for (const QVariant& p : store_->colourPresets()) {
            const QString id = p.toMap().value("id").toString();
            if (id == QLatin1String("system") || id == QLatin1String("custom")) continue;
            store_->pickColour(QStringLiteral("dark"), id);
            QCOMPARE(tintIds(), (QStringList{"ground", "ink", "desktop"}));
            for (const QVariant& v : store_->tints()) {
                const QVariantMap t = v.toMap();
                QVERIFY2(t.value("places").toInt() > 0, qPrintable(id + QLatin1Char(' ') + t.value("name").toString()));
                QVERIFY2(!t.value("desktop").toBool(), qPrintable(id + QLatin1Char(' ') + t.value("name").toString()));
            }
        }
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("system"));
        QCOMPARE(store_->tints().size(), 3);
    }
    void tintPlacesMatchTheCount() {
        for (const QVariant& v : store_->tints()) {
            const QVariantMap t = v.toMap();
            const QVariantList list = store_->tintPlaces(t.value("id").toString());
            QCOMPARE(list.size(), t.value("places").toInt());
            for (const QVariant& e : list) {
                const QVariantMap m = e.toMap();
                QCOMPARE(ThemeFormat::selectorKey(m.value("node").toString(), m.value("part").toString(),
                                                  m.value("scope").toString()), m.value("key").toString());
            }
        }
        QVERIFY(store_->tintPlaces(QStringLiteral("no-such-tint")).isEmpty());
    }
    void releaseTintPlaceHandsItBack() {
        const QVariantList tints = store_->tints();
        QVERIFY(!tints.isEmpty());
        const QString id = tints.first().toMap().value("id").toString();
        const QVariantList before = store_->tintPlaces(id);
        QVERIFY(!before.isEmpty());
        const QVariantMap p = before.first().toMap();
        const QString node = p.value("node").toString(), scope = p.value("scope").toString(), part = p.value("part").toString();
        const QString was = store_->nodeValue(node, scope, part).value("colour").toString();
        store_->releaseTintPlace(node, scope, part, id);
        const QVariantList after = store_->tintPlaces(id);
        QVERIFY(after.size() < before.size());
        for (const QVariant& v : after) QVERIFY(v.toMap().value("key") != p.value("key"));
        QCOMPARE(store_->nodeValue(node, scope, part).value("colour").toString(), was);
        store_->undo();
        QCOMPARE(store_->tintPlaces(id).size(), before.size());

        const QString role = QStringLiteral("danger");
        const QVariantMap dv = store_->nodeValue(role, QString(), QString());
        QVERIFY(dv.value("tint").toString() != id);
        store_->assignNodeTint(role, QString(), QString(), id, 0);
        QCOMPARE(store_->nodeValue(role, QString(), QString()).value("tint").toString(), id);
        store_->releaseTintPlace(role, QString(), QString(), id);
        const QVariantMap back = store_->nodeValue(role, QString(), QString());
        QVERIFY(back.value("tint").toString() != id);
        QCOMPARE(back.value("colour").toString(), dv.value("colour").toString());
        QCOMPARE(back.value("edited").toBool(), dv.value("edited").toBool());
        QCOMPARE(store_->tintPlaces(id).size(), before.size());
    }
    void desktopRoleOverAPlainLook() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->setPaletteColor(QStringLiteral("chrome"), QStringLiteral("system:base"));
        QCOMPARE(colourOf("chrome"), QStringLiteral("#ff141618"));
        QCOMPARE(tintIds(), (QStringList{"ground", "ink", "desktop"}));
        QCOMPARE(settings_->uiGet("paletteOverrides").toMap().value("chrome").toString(), QStringLiteral("system:base"));
        QPalette p = QGuiApplication::palette();
        p.setColor(QPalette::Base, QColor("#305070"));
        QGuiApplication::setPalette(p);
        QTRY_COMPARE(colourOf("chrome"), QStringLiteral("#ff305070"));
        store_->setAllShift(0.1, 1, 0, QStringLiteral("shift"));
        QVERIFY(colourOf("chrome") != QStringLiteral("#ff305070"));
        store_->setAllShift(0, 1, 0, QStringLiteral("shift"));
        p.setColor(QPalette::Base, QColor("#141618"));
        QGuiApplication::setPalette(p);
        QTRY_COMPARE(colourOf("chrome"), QStringLiteral("#ff141618"));
        const QString id = store_->saveColourPreset(QStringLiteral("Base Chrome"), QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        store_->pickColour(QStringLiteral("dark"), id);
        QCOMPARE(colourOf("chrome"), QStringLiteral("#ff141618"));
        QCOMPARE(tintIds(), (QStringList{"ground", "ink", "desktop"}));
        store_->deletePreset(QStringLiteral("colours"), id);
    }
    void olderDesktopTintsBecomeSlotColours() {
        const auto role = [](const char* r, const char* name) {
            return QJsonObject{{"id", QStringLiteral("desktop-") + QLatin1String(r)}, {"name", QLatin1String(name)},
                               {"colour", QStringLiteral("system:") + QLatin1String(r)}};
        };
        const auto zero = [](const char* id) {
            return QVariantMap{{"colour", "#202020"}, {"tint", QVariantMap{{"id", QLatin1String(id)}, {"l", 0}, {"c", 1}, {"h", 0}}}};
        };
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        QHash<QString, QString> drawn;
        for (const char* k : {"chrome", "panel", "menu", "border", "textSoft", "window", "text", "accent", "card"}) drawn[k] = colourOf(k);
        QJsonObject elevated = role("elevated", "Desktop elevated");
        elevated["shift"] = QJsonObject{{"l", 0.05}, {"c", 1}, {"h", 0}};
        QJsonArray list{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "system:window"}},
                        QJsonObject{{"id", "ink"}, {"name", "Text"}, {"colour", "system:text"}},
                        QJsonObject{{"id", "desktop"}, {"name", "Accent"}, {"colour", "system:accent"}},
                        role("base", "Desktop base"), elevated, role("overlay", "Desktop overlay"),
                        role("borderStrong", "Desktop borderStrong"), role("hover", "Rail")};
        settings_->uiApply({{QStringLiteral("tints"), list.toVariantList()},
                            {QStringLiteral("paletteOverrides"), QVariantMap{{"tooltip", zero("desktop-base")}, {"scrollbar", zero("desktop-hover")}}},
                            {QStringLiteral("tintsModel"), 1}}, {});
        QTRY_COMPARE(settings_->uiGet("tintsModel").toInt(), 3);
        QCOMPARE(tintIds(), (QStringList{"ground", "ink", "desktop", "desktop-elevated", "desktop-hover"}));
        const QVariantMap over = settings_->uiGet("paletteOverrides").toMap();
        QCOMPARE(over.value("tooltip").toString(), QStringLiteral("system:base"));
        QCOMPARE(over.value("scrollbar").toMap().value("tint").toMap().value("id").toString(), QStringLiteral("desktop-hover"));
        for (const char* k : {"card", "dialog", "player"})
            QCOMPARE(over.value(QLatin1String(k)).toMap().value("tint").toMap().value("id").toString(), QStringLiteral("desktop-elevated"));
        QVERIFY(colourOf("card") != drawn.value("card"));
        for (const char* k : {"chrome", "panel", "menu", "border", "textSoft", "window", "text", "accent"})
            QCOMPARE(colourOf(k), drawn.value(QLatin1String(k)));
        settings_->uiApply({}, {QStringLiteral("tints"), QStringLiteral("paletteOverrides")});
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        settings_->uiApply({{QStringLiteral("customColours"), QVariantMap{{"modern", QVariantMap{{"light", QVariantMap{
            {"from", "light"}, {"paletteOverrides", QVariantMap{{"chrome", zero("desktop-base")}}},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#0f0f0f"}},
                                 QJsonObject{{"id", "ink"}, {"name", "Text"}, {"colour", "#e0e0e0"}},
                                 QJsonObject{{"id", "desktop"}, {"name", "Accent"}, {"colour", "#cc3333"}},
                                 role("base", "Desktop base"), role("overlay", "Desktop overlay")}.toVariantList()}}}}}}},
                            {QStringLiteral("tintsModel"), 2}}, {});
        QTRY_COMPARE(settings_->uiGet("tintsModel").toInt(), 3);
        QCOMPARE(custom("light").value("tints").toList().size(), 3);
        QCOMPARE(custom("light").value("paletteOverrides").toMap().value("chrome").toString(), QStringLiteral("system:base"));
        settings_->uiApply({}, {QStringLiteral("tints"), QStringLiteral("paletteOverrides"), QStringLiteral("customColours")});
    }
    void olderSavedPresetSetsDesktopColours() {
        const QJsonObject body{
            {"mode", "dark"},
            {"tints", QJsonObject{{"ground", "#0f0f0f"}, {"ink", "#e0e0e0"}, {"desktop", "#cc3333"},
                                  {"desktop-base", "system:base"}, {"desktop-overlay", QJsonValue::Null}}},
            {"refs", QJsonObject{{"/chrome", QJsonObject{{"id", "desktop-base"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}};
        QDir().mkpath(dir_.path() + "/presets/colours/modern");
        QFile f(presetFile("colours", "modern", "old-base"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(QJsonObject{{"id", "old-base"}, {"name", "Old Base"}, {"kind", "colours"}, {"body", body}}).toJson());
        f.close();
        ThemeStore again(settings_);
        again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        again.setColourMode(QStringLiteral("dark"));
        again.pickColour(QStringLiteral("dark"), QStringLiteral("old-base"));
        QCOMPARE(again.wornColour(), QStringLiteral("old-base"));
        QCOMPARE(QColor(again.palette().value("chrome").toString()).name(QColor::HexArgb), QStringLiteral("#ff141618"));
        QCOMPARE(again.tints().size(), 3);
        QFile::remove(f.fileName());
    }
    void unnamedRolesTakeTheMaster() {
        const QJsonObject theme{
            {"version", 12}, {"name", "Master"},
            {"palette", QJsonObject{{"window", "#101418"}, {"title", "#202428"}, {"card", "#303438"},
                                    {"text", "#eeeeee"}}},
            {"settings", QJsonObject{{"opacityScale", 0.6}, {"glassBlur", "focus"},
                                     {"opacity", QJsonObject{{"window", 0.6}, {"card", 0.5}, {"menu", 0.9}}}}}};
        const QString path = dir_.path() + "/master.json";
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(theme).toJson());
        f.close();
        const QString id = store_->importTheme(path);
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        QVariantMap op = live("opacity").toMap();
        QCOMPARE(op.value("title").toDouble(), 0.6);
        QCOMPARE(op.value("window").toDouble(), 0.6);
        QCOMPARE(op.value("card").toDouble(), 0.5);
        QCOMPARE(op.value("menu").toDouble(), 0.9);
        QVERIFY(!op.contains("page"));
        settings_->uiSet(QStringLiteral("transparencyAmount"), 0.5);
        op = live("opacity").toMap();
        QVERIFY(qAbs(op.value("title").toDouble() - 0.8) < 1e-9);
        QVERIFY(qAbs(op.value("card").toDouble() - 0.5 / 0.6 * 0.8) < 1e-9);
        QCOMPARE(store_->authoredSetting("opacity").toMap().value("title").toDouble(), 0.6);
        QVERIFY(!store_->authoredSettings().contains("opacityScale"));
        QVERIFY(!store_->dirty());
        store_->deleteTheme(id);
    }

    void authoredEditsSurviveDrawing() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        settings_->uiSet(QStringLiteral("transparencyAmount"), 0.5);
        settings_->uiSet(QStringLiteral("transparencyEffects"), false);
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 1.0);
        QVariantMap m = store_->authoredSetting("opacity").toMap();
        QCOMPARE(m.value("window").toDouble(), 0.35);
        m["card"] = 0.3;
        store_->setThemeSetting(QStringLiteral("opacity"), m);
        const QVariantMap a = store_->authoredSetting("opacity").toMap();
        QCOMPARE(a.value("window").toDouble(), 0.35);
        QCOMPARE(a.value("menu").toDouble(), 0.65);
        QCOMPARE(a.value("tooltip").toDouble(), 1.0);
        QCOMPARE(a.value("card").toDouble(), 0.3);
        QVERIFY(!store_->authoredSettings().contains("glassBlur"));
        QCOMPARE(store_->authoredSettings().value("blur").toBool(), true);
        settings_->uiSet(QStringLiteral("transparencyEffects"), true);
        settings_->uiSet(QStringLiteral("transparencyAmount"), 1.0);
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 0.35);
        QCOMPARE(live("opacity").toMap().value("menu").toDouble(), 0.65);
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.3);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
    }

    void paletteFlipKeepsEdits() {
        QVERIFY(scheme(Qt::ColorScheme::Unknown));
        const QPalette dark = QGuiApplication::palette();
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light-blue"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setColourMode(QStringLiteral("auto"));
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QPalette light = dark;
        light.setColor(QPalette::Window, QColor("#eff0f1"));
        light.setColor(QPalette::WindowText, QColor("#232627"));
        light.setColor(QPalette::Base, QColor("#ffffff"));
        QGuiApplication::setPalette(light);
        QTRY_VERIFY(!store_->colourCustom());
        QCOMPARE(store_->wornColour(), QStringLiteral("light-blue"));
        QCOMPARE(custom("dark").value("paletteOverrides").toMap().value("text").toString(), QStringLiteral("#ff0000"));
        QVERIFY(customRow("dark").value("picked").toBool());
        QVERIFY(colourOf("text") != QStringLiteral("#ffff0000"));
        QGuiApplication::setPalette(dark);
        QTRY_VERIFY(store_->colourCustom());
        QCOMPARE(store_->wornColour(), QStringLiteral("midnight"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QVERIFY(scheme(Qt::ColorScheme::Dark));
    }

    void presetsMoveWithTheFile() {
        QSignalSpy spy(store_, &ThemeStore::presetsChanged);
        emit store_->themesChanged();
        QTRY_VERIFY(spy.count() > 0);
    }

    void alphaGoesIntoTheRef() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const QVariantMap before = store_->nodeValue(QStringLiteral("accentHover"), {}, {});
        QVERIFY(before.value("slots").toList().value(0).toMap().value("ref").toMap().contains("a"));
        store_->setNodeColour(QStringLiteral("accentHover"), {}, {}, QStringLiteral("#80335577"));
        const QVariantMap over = settings_->uiGet("paletteOverrides").toMap();
        const QVariantMap ref = over.value("accentHover").toMap().value("tint").toMap();
        QVERIFY2(qAbs(ref.value("a").toDouble() - 128 / 255.0) < 0.01, qPrintable(QString::number(ref.value("a").toDouble())));
        QCOMPARE(QColor(colourOf("accentHover")).alpha(), 128);
    }

private:
    QString presetFile(const QString& kind, const QString& theme, const QString& id) const {
        return dir_.path() + "/presets/" + kind + "/" + theme + "/" + id + ".json";
    }
    static QVariant unbaked(const QVariant& v) {
        if (v.typeId() == QMetaType::QVariantList) {
            QVariantList l = v.toList();
            for (QVariant& e : l) e = unbaked(e);
            return l;
        }
        if (v.typeId() != QMetaType::QVariantMap) return v;
        QVariantMap m = v.toMap();
        m.remove(QStringLiteral("src"));
        for (auto it = m.begin(); it != m.end(); ++it) it.value() = unbaked(it.value());
        return m;
    }
    static QStringList differing(const QVariantMap& a, const QVariantMap& b) {
        QStringList out;
        for (auto k = b.constBegin(); k != b.constEnd(); ++k) if (unbaked(a.value(k.key())) != unbaked(k.value())) out << k.key();
        for (auto k = a.constBegin(); k != a.constEnd(); ++k) if (!b.contains(k.key())) out << k.key();
        return out;
    }
    QVariantMap presetRow(const QVariantList& list, const QString& id) const {
        for (const QVariant& v : list) if (v.toMap().value("id").toString() == id) return v.toMap();
        return {};
    }
    QJsonObject themeFile(const QString& id) const {
        QFile f(dir_.path() + "/themes/" + id + ".json");
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    QString oneKindDark() {
        const QJsonObject tint{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}};
        QJsonArray cps;
        for (const char* id : {"dusk", "ember", "moss"})
            cps.append(QJsonObject{{"id", id}, {"name", QString::fromLatin1(id)}, {"mode", "dark"},
                                   {"tints", QJsonObject{{"ground", id == QByteArray("dusk") ? "#202030" : id == QByteArray("ember") ? "#302020" : "#203020"}}}});
        return importJson(QJsonObject{
            {"version", 12}, {"name", "Night"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#202030"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#202030"}, {"tint", tint}}}, {"text", "#eeeeee"}}},
            {"presets", QJsonObject{{"colours", cps}, {"default", QJsonObject{{"colours", "dusk"}}}}}});
    }
    QString importJson(const QJsonObject& theme) {
        const QString path = dir_.path() + "/import.json";
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return {};
        f.write(QJsonDocument(theme).toJson());
        f.close();
        return store_->importTheme(path);
    }
    int advancedCount() const { return store_->advancedEntries().size(); }
    QVariantMap advancedAt(int i) const { return store_->advancedEntries().value(i).toMap(); }

private slots:
    void switchBackDrawsTheSavedPick_data() {
        QTest::addColumn<QString>("mode");
        QTest::addColumn<QString>("via");
        QTest::addColumn<bool>("saved");
        for (const char* m : {"dark", "auto"})
            for (const char* v : {"gel", "hifi"})
                for (bool s : {false, true})
                    QTest::addRow("%s from %s%s", m, v, s ? " saved" : "") << QString(m) << QString(v) << s;
    }
    void switchBackDrawsTheSavedPick() {
        QFETCH(QString, mode);
        QFETCH(QString, via);
        QFETCH(bool, saved);
        QVERIFY(scheme(Qt::ColorScheme::Dark));
        store_->setColourMode(mode);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QVariantMap palette = store_->palette(), drawn = store_->settings();
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("system"));
        store_->pickTransparency(QStringLiteral("solid"));
        store_->setActive(via);
        if (saved) {
            QVariantMap picks = settings_->uiGet("themePresets").toMap();
            picks["modern"] = QVariantMap{{"dark", "rose"}, {"light", "system"}, {"transparency", "frosted"}};
            settings_->uiApply({{"themePresets", picks}}, {});
        } else {
            store_->setActive(QStringLiteral("modern"));
            store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
            store_->pickTransparency(QStringLiteral("frosted"));
            store_->setActive(via);
        }
        store_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->darkPick(), QStringLiteral("rose"));
        QCOMPARE(store_->wornColour(), QStringLiteral("rose"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("frosted"));
        QCOMPARE(store_->palette(), palette);
        QCOMPARE(store_->settings(), drawn);
    }

    void colourPresetsFollowWhatTheyShow() {
        const QVariantList first = store_->colourPresets();
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QCOMPARE(store_->colourPresets(), first);
        const QString id = store_->saveColourPreset(QStringLiteral("Cache Test"), QStringLiteral("dark"));
        QCOMPARE(presetRow(store_->colourPresets(), id).value("name").toString(), QStringLiteral("Cache Test"));
        store_->renamePreset(QStringLiteral("colours"), id, QStringLiteral("Cache Two"));
        QCOMPARE(presetRow(store_->colourPresets(), id).value("name").toString(), QStringLiteral("Cache Two"));
        store_->setPresetMode(id, QStringLiteral("light"));
        QCOMPARE(presetRow(store_->colourPresets(), id).value("mode").toString(), QStringLiteral("light"));
        store_->deletePreset(QStringLiteral("colours"), id);
        QVERIFY(presetRow(store_->colourPresets(), id).isEmpty());
        store_->setActive(QStringLiteral("gel"));
        QVERIFY(presetRow(store_->colourPresets(), QStringLiteral("midnight")).isEmpty());
        QVERIFY(!store_->colourPresets().isEmpty());
        store_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->colourPresets(), first);
        const QPalette was = QGuiApplication::palette();
        QPalette moved = was;
        moved.setColor(QPalette::Window, QColor("#405060"));
        QGuiApplication::setPalette(moved);
        QCOMPARE(QColor(presetRow(store_->colourPresets(), QStringLiteral("system")).value("swatch").toList().first().toString()),
                 QColor("#405060"));
        QGuiApplication::setPalette(was);
        QCOMPARE(store_->colourPresets(), first);
    }

    void saveAsPresetWearsIt() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#203040"));
        QVERIFY(store_->colourCustom());
        const QString ground = colourOf("window");
        const QString id = store_->saveColourPreset(QStringLiteral("Night Owl"), QStringLiteral("dark"));
        QCOMPARE(id, QStringLiteral("night-owl"));
        QCOMPARE(store_->wornColour(), id);
        QCOMPARE(store_->darkPick(), id);
        QVERIFY(!store_->colourCustom());
        QVERIFY(!store_->dirty());
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QCOMPARE(colourOf("window"), ground);
        const QVariantList cp = store_->colourPresets();
        QCOMPARE(cp.last().toMap().value("id").toString(), id);
        QVERIFY(!cp.last().toMap().value("builtIn").toBool());
        QCOMPARE(cp.last().toMap().value("mode").toString(), QStringLiteral("dark"));
        QVERIFY(presetRow(cp, QStringLiteral("midnight")).value("builtIn").toBool());
        QVERIFY(stash(QStringLiteral("midnight")).isEmpty());
        const QJsonObject file = readJson(presetFile("colours", "modern", id));
        QCOMPARE(file["kind"].toString(), QStringLiteral("colours"));
        QCOMPARE(file["name"].toString(), QStringLiteral("Night Owl"));
        QCOMPARE(file["body"].toObject()["mode"].toString(), QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QVERIFY(colourOf("text") != QStringLiteral("#ffff0000"));
        store_->pickColour(QStringLiteral("dark"), id);
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QCOMPARE(colourOf("window"), ground);
        QVERIFY(!store_->dirty());
        {
            ThemeStore again(settings_);
            again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            QCOMPARE(presetRow(again.colourPresets(), id).value("name").toString(), QStringLiteral("Night Owl"));
        }

        store_->pickTransparency(QStringLiteral("frosted"));
        settings_->uiSet(QStringLiteral("transparencyAmount"), 0.5);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QVERIFY(store_->transparencyCustom());
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Mist"));
        QCOMPARE(tid, QStringLiteral("mist"));
        QCOMPARE(store_->wornTransparency(), tid);
        QVERIFY(!store_->transparencyCustom());
        QVERIFY(!store_->dirty());
        QCOMPARE(store_->authoredSetting("opacity").toMap().value("card").toDouble(), 0.5);
        QCOMPARE(store_->authoredSetting("opacity").toMap().value("window").toDouble(), 0.35);
        QCOMPARE(store_->authoredSetting("blur").toBool(), true);
        QVERIFY(QFile::exists(presetFile("transparency", "modern", tid)));
        QCOMPARE(store_->transparencyPresets().last().toMap().value("id").toString(), tid);
        QCOMPARE(store_->saveTransparencyPreset(QStringLiteral("Mist")), QStringLiteral("mist-2"));

        store_->deletePreset(QStringLiteral("colours"), id);
        store_->deletePreset(QStringLiteral("transparency"), tid);
        store_->deletePreset(QStringLiteral("transparency"), QStringLiteral("mist-2"));
        QVERIFY(!QFile::exists(presetFile("colours", "modern", id)));
        QVERIFY(presetRow(store_->colourPresets(), id).isEmpty());
    }

    void userThemePresetsGoInItsFile() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Plain"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101418"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101418"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"text", "#eeeeee"}}}});
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        store_->setColourMode(QStringLiteral("dark"));
        QVERIFY(store_->colourPresets().isEmpty());
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#402020"));
        const QString pid = store_->saveColourPreset(QStringLiteral("Red"), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), pid);
        QVERIFY(!store_->dirty());
        QCOMPARE(colourOf("window"), QStringLiteral("#ff402020"));
        const QJsonObject file = themeFile(id);
        const QJsonArray list = file["presets"].toObject()["colours"].toArray();
        QCOMPARE(list.size(), 2);
        QCOMPARE(list[0].toObject()["name"].toString(), QStringLiteral("Plain"));
        QCOMPARE(list[1].toObject()["id"].toString(), pid);
        QVERIFY(!QFile::exists(presetFile("colours", id, pid)));
        store_->pickColour(QStringLiteral("dark"), list[0].toObject()["id"].toString());
        QCOMPARE(colourOf("window"), QStringLiteral("#ff101418"));
        QVERIFY(!presetRow(store_->colourPresets(), pid).value("builtIn").toBool());
        store_->setDefaultPreset(QStringLiteral("colours"), pid);
        QCOMPARE(themeFile(id)["presets"].toObject()["default"].toObject()["colours"].toString(), pid);
        store_->renamePreset(QStringLiteral("colours"), pid, QStringLiteral("Brick"));
        QCOMPARE(presetRow(store_->colourPresets(), pid).value("name").toString(), QStringLiteral("Brick"));
        QCOMPARE(themeFile(id)["presets"].toObject()["colours"].toArray()[1].toObject()["name"].toString(), QStringLiteral("Brick"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void builtInPresetsNotRenamable() {
        store_->renamePreset(QStringLiteral("colours"), QStringLiteral("midnight"), QStringLiteral("Night"));
        QCOMPARE(presetRow(store_->colourPresets(), QStringLiteral("midnight")).value("name").toString(), QStringLiteral("Midnight"));
        store_->deletePreset(QStringLiteral("colours"), QStringLiteral("midnight"));
        QVERIFY(!presetRow(store_->colourPresets(), QStringLiteral("midnight")).isEmpty());
        store_->setPresetMode(QStringLiteral("midnight"), QStringLiteral("light"));
        QCOMPARE(presetRow(store_->colourPresets(), QStringLiteral("midnight")).value("mode").toString(), QStringLiteral("dark"));
        store_->renamePreset(QStringLiteral("transparency"), QStringLiteral("frosted"), QStringLiteral("Ice"));
        QCOMPARE(presetRow(store_->transparencyPresets(), QStringLiteral("frosted")).value("name").toString(), QStringLiteral("Frosted"));
        store_->deletePreset(QStringLiteral("transparency"), QStringLiteral("frosted"));
        QVERIFY(!presetRow(store_->transparencyPresets(), QStringLiteral("frosted")).isEmpty());
        store_->setDefaultPreset(QStringLiteral("colours"), QStringLiteral("rose"));
        QCOMPARE(store_->wornColour(), QStringLiteral("system"));
        store_->setColourMode(QStringLiteral("dark"));
        const QString id = store_->saveColourPreset(QStringLiteral("Mine"), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), id);
        store_->renamePreset(QStringLiteral("colours"), id, QStringLiteral("Ours"));
        QCOMPARE(presetRow(store_->colourPresets(), id).value("name").toString(), QStringLiteral("Ours"));
        QFile f(presetFile("colours", "modern", id));
        QVERIFY(f.open(QIODevice::ReadOnly));
        QCOMPARE(QJsonDocument::fromJson(f.readAll()).object()["name"].toString(), QStringLiteral("Ours"));
        f.close();
        store_->setPresetMode(id, QStringLiteral("light"));
        QCOMPARE(presetRow(store_->colourPresets(), id).value("mode").toString(), QStringLiteral("light"));
        QCOMPARE(store_->lightPick(), id);
        QCOMPARE(store_->colourMode(), QStringLiteral("light"));
        QCOMPARE(store_->wornColour(), id);
        QCOMPARE(store_->darkPick(), QStringLiteral("dark"));
        store_->deletePreset(QStringLiteral("colours"), id);
    }

    void deleteWornFallsBackKeepingEdits() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("midnight"));
        const QString id = store_->saveColourPreset(QStringLiteral("Doomed"), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), id);
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(store_->colourCustom());
        store_->deletePreset(QStringLiteral("colours"), id);
        QVERIFY(!QFile::exists(presetFile("colours", "modern", id)));
        QCOMPARE(store_->wornColour(), QStringLiteral("dark"));
        QCOMPARE(store_->darkPick(), QStringLiteral("dark"));
        QVERIFY(store_->colourCustom());
        QVERIFY(store_->dirty());
        QCOMPARE(colourOf("text"), QStringLiteral("#ff00ff00"));

        store_->pickTransparency(QStringLiteral("clear"));
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Gone"));
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.4;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->deletePreset(QStringLiteral("transparency"), tid);
        QCOMPARE(store_->wornTransparency(), QStringLiteral("solid"));
        QVERIFY(store_->transparencyCustom());
        QCOMPARE(store_->authoredSetting("opacity").toMap().value("card").toDouble(), 0.4);
    }

    void updatePresetTakesTheEdits() {
        store_->setColourMode(QStringLiteral("dark"));
        const QString id = store_->saveColourPreset(QStringLiteral("Draft"), QStringLiteral("dark"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#123456"));
        QVERIFY(store_->colourCustom());
        store_->updatePreset(QStringLiteral("colours"), id);
        QVERIFY(!store_->colourCustom());
        QCOMPARE(colourOf("text"), QStringLiteral("#ff123456"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#654321"));
        store_->updatePreset(QStringLiteral("colours"), QStringLiteral("rose"));
        QVERIFY(store_->colourCustom());
        store_->deletePreset(QStringLiteral("colours"), id);
    }

    void recordAdvancedMakesEntry() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const int before = advancedCount();
        QSignalSpy rec(store_, &ThemeStore::recordAdvancedChanged);
        store_->setRecordAdvanced(true);
        QVERIFY(store_->recordAdvanced());
        QCOMPARE(rec.count(), 1);
        store_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#336699"));
        QCOMPARE(advancedCount(), before + 1);
        const QVariantMap e = advancedAt(before);
        QCOMPARE(e.value("set").toMap().value("/palette/card").toString(), QStringLiteral("#336699"));
        QVERIFY(!settings_->uiGet("paletteOverrides").toMap().contains("card"));
        QCOMPARE(stash("dark").value("advanced").toList().size(), before + 1);
        QCOMPARE(colourOf("card"), QStringLiteral("#ff336699"));
        QVERIFY(store_->colourCustom());
        QVERIFY(store_->dirty());
        store_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#446688"));
        QCOMPARE(advancedCount(), before + 1);
        QCOMPARE(colourOf("card"), QStringLiteral("#ff446688"));
        store_->setThemeSetting(QStringLiteral("fontWeight"), 600);
        QCOMPARE(advancedCount(), before + 2);
        QCOMPARE(advancedAt(before + 1).value("set").toMap().value("/settings/fontWeight").toInt(), 600);
        QVERIFY(!settings_->uiHas(QStringLiteral("fontWeight")));
        QCOMPARE(live("fontWeight").toInt(), 600);
        store_->setNodeColour(QStringLiteral("text"), {}, {}, QStringLiteral("#ddeeff"));
        QCOMPARE(advancedCount(), before + 3);
        QVERIFY(advancedAt(before + 2).value("set").toMap().firstKey().startsWith("/palette/"));
        QCOMPARE(colourOf("text"), QStringLiteral("#ffddeeff"));
        store_->setRecordAdvanced(false);
        store_->setPaletteColor(QStringLiteral("border"), QStringLiteral("#ff0000"));
        QCOMPARE(advancedCount(), before + 3);
        QVERIFY(settings_->uiGet("paletteOverrides").toMap().contains("border"));
        store_->discard();
        QCOMPARE(advancedCount(), before);
        QVERIFY(!store_->dirty());
    }

    void mediaFilterSavesWithAPalette() {
        if (!shippedTheme(QStringLiteral("swiss"))) QSKIP("not in this tree");
        store_->setActive(QStringLiteral("swiss"));
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        store_->setRecordAdvanced(true);
        const QVariantMap filt{{"layers", QVariantList{QVariantMap{{"source", "posterize"}, {"params", QVariantMap{{"levels", 3}}}}}},
                               {"on", QVariantList{"art"}}};
        store_->setThemeSetting(QStringLiteral("mediaFilter"), filt);
        QVERIFY(!settings_->uiHas(QStringLiteral("mediaFilter")));
        const QString id = store_->saveColourPreset(QStringLiteral("Filtered"), QStringLiteral("light"));
        QVERIFY(!id.isEmpty());
        store_->setRecordAdvanced(false);
        const auto drawn = [&] { return QJsonValue::fromVariant(live("mediaFilter")); };
        store_->pickColour(QStringLiteral("light"), QStringLiteral("moss"));
        QCOMPARE(drawn().toObject()["layers"].toArray()[0].toObject()["source"].toString(), QStringLiteral("dither"));
        store_->pickColour(QStringLiteral("light"), id);
        QCOMPARE(drawn(), QJsonValue::fromVariant(filt));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        QCOMPARE(drawn().toObject()["layers"].toArray()[0].toObject()["source"].toString(), QStringLiteral("tint"));
        store_->deletePreset(QStringLiteral("colours"), id);
        store_->discard();
    }

    void mediaFilterEditIsThePalettes() {
        if (!shippedTheme(QStringLiteral("swiss"))) QSKIP("not in this tree");
        store_->setActive(QStringLiteral("swiss"));
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("poster-yellow"));
        QVERIFY(!store_->recordAdvanced());
        const QVariantMap filt{{"layers", QVariantList{QVariantMap{{"source", "posterize"}, {"params", QVariantMap{{"levels", 3}}}}}},
                               {"on", QVariantList{"art"}}};
        const auto drawn = [&] { return QJsonValue::fromVariant(live("mediaFilter")); };
        const QJsonValue theirs = drawn();
        store_->setThemeSetting(QStringLiteral("mediaFilter"), filt);
        QVERIFY(!settings_->uiHas(QStringLiteral("mediaFilter")));
        QCOMPARE(drawn(), QJsonValue::fromVariant(filt));
        QVERIFY(store_->colourCustom());
        store_->pickColour(QStringLiteral("light"), QStringLiteral("sky"));
        QCOMPARE(drawn(), theirs);
        store_->pickCustomColours(QStringLiteral("light"));
        QCOMPARE(drawn(), QJsonValue::fromVariant(filt));
        const QString id = store_->saveColourPreset(QStringLiteral("Posterized"), QStringLiteral("light"));
        QVERIFY(!id.isEmpty());
        store_->pickColour(QStringLiteral("light"), QStringLiteral("sky"));
        store_->pickColour(QStringLiteral("light"), id);
        QCOMPARE(drawn(), QJsonValue::fromVariant(filt));
        store_->deletePreset(QStringLiteral("colours"), id);
        store_->discard();
    }

    void artRowOffersThePalettesArt() {
        if (!shippedTheme(QStringLiteral("swiss"))) QSKIP("not in this tree");
        store_->setActive(QStringLiteral("swiss"));
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("looseleaf"));
        const auto first = [&] {
            const QJsonArray ls = QJsonValue::fromVariant(live("mediaFilter")).toObject()["layers"].toArray();
            return ls.isEmpty() ? QString() : ls[0].toObject()["source"].toString();
        };
        QCOMPARE(first(), QStringLiteral("dither"));
        store_->pickOption(QStringLiteral("art"), QStringLiteral("mono"));
        QCOMPARE(first(), QStringLiteral("tint"));
        store_->pickOption(QStringLiteral("art"), QStringLiteral("colour"));
        QCOMPARE(first(), QString());
        store_->pickOption(QStringLiteral("art"), QStringLiteral("palette"));
        QCOMPARE(first(), QStringLiteral("dither"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        QCOMPARE(first(), QStringLiteral("tint"));
    }

    void whenEditApplies() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("solid"));
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        store_->setThemeSetting(QStringLiteral("fontWeight"), 600);
        store_->setRecordAdvanced(false);
        QCOMPARE(live("fontWeight").toInt(), 600);
        store_->setAdvancedWhen(before, {{"transparency", "clear"}});
        QCOMPARE(advancedAt(before).value("when").toMap().value("transparency").toString(), QStringLiteral("clear"));
        QCOMPARE(live("fontWeight").toInt(), 400);
        store_->pickTransparency(QStringLiteral("clear"));
        QCOMPARE(live("fontWeight").toInt(), 600);
        settings_->uiSet(QStringLiteral("transparencyEffects"), false);
        QCOMPARE(live("fontWeight").toInt(), 400);
        settings_->uiSet(QStringLiteral("transparencyEffects"), true);
        store_->setAdvancedWhen(before, {{"transparency", QVariantList{"frosted", "clear"}}, {"mode", "light"}});
        QCOMPARE(live("fontWeight").toInt(), 400);
        store_->setAdvancedWhen(before, {{"mode", "dark"}});
        QCOMPARE(live("fontWeight").toInt(), 600);
        QVERIFY(!advancedAt(before).value("when").toMap().contains("transparency"));
        store_->setAdvancedWhen(before, {});
        QVERIFY(!advancedAt(before).contains("when"));
        store_->removeAdvanced(before);
        QCOMPARE(advancedCount(), before);
        QCOMPARE(live("fontWeight").toInt(), 400);
        QVERIFY(!store_->colourCustom());
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        QCOMPARE(live("fontWeight").toInt(), 500);
        store_->setAdvancedWhen(0, {{"mode", "dark"}});
        QCOMPARE(live("fontWeight").toInt(), 400);
        QVERIFY(store_->colourCustom());
        store_->undo();
        QCOMPARE(live("fontWeight").toInt(), 500);
        QVERIFY(!store_->colourCustom());
    }

    void oneKindBesideDesktop() {
        const QJsonObject tint{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}};
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Daylight"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#eeeeee"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#eeeeee"}, {"tint", tint}}}, {"text", "#111111"}}},
            {"presets", QJsonObject{
                {"colours", QJsonArray{
                    QJsonObject{{"id", "desk"}, {"name", "Desk"}, {"mode", "desktop"}, {"tints", QJsonObject{{"ground", "system:window"}}}},
                    QJsonObject{{"id", "paper"}, {"name", "Paper"}, {"mode", "light"}, {"tints", QJsonObject{{"ground", "#f4ecd8"}}}},
                    QJsonObject{{"id", "snow"}, {"name", "Snow"}, {"mode", "light"}, {"tints", QJsonObject{{"ground", "#fafafa"}}}}}},
                {"default", QJsonObject{{"colours", "desk"}}}}}});
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("desk"));
        QCOMPARE(store_->wornColour(), QStringLiteral("desk"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("snow"));
        QCOMPARE(store_->colourMode(), QStringLiteral("dark"));
        QCOMPARE(store_->wornColour(), QStringLiteral("snow"));
        QCOMPARE(colourOf("window"), QStringLiteral("#fffafafa"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void saveKeepsPresetEffectsOutOfTheTheme() {
        const QJsonObject card{{"colour", "#202020"}, {"layers", QJsonArray{QJsonObject{{"colour", "#303030"}}}}};
        const QJsonObject theme{
            {"version", 12}, {"name", "Layered"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"card", card}, {"text", "#eeeeee"}}},
            {"presets", QJsonObject{
                {"colours", QJsonArray{QJsonObject{
                    {"id", "base"}, {"name", "Base"}, {"mode", "dark"}, {"tints", QJsonObject{{"ground", "#141414"}}},
                    {"advanced", QJsonArray{QJsonObject{{"add", QJsonObject{{"/palette/card/layers/-", QJsonObject{{"colour", "#404040"}}}}}},
                                            QJsonObject{{"set", QJsonObject{{"fontWeight", 600}}}}}}}}},
                {"default", QJsonObject{{"colours", "base"}}}}}};
        const QString id = importJson(theme);
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        store_->setColourMode(QStringLiteral("dark"));
        const QJsonObject before = themeFile(id);
        QCOMPARE(store_->wornColour(), QStringLiteral("base"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#182028"));
        store_->setThemeSetting(QStringLiteral("cornerStyle"), QStringLiteral("squared"));
        QVERIFY(store_->dirty());
        QVERIFY(store_->saveActive());
        QVERIFY(!store_->dirty());
        const QJsonObject after = themeFile(id);
        QCOMPARE(after["palette"], before["palette"]);
        QCOMPARE(after["tints"], before["tints"]);
        QVERIFY(!after["settings"].toObject().contains("fontWeight"));
        QCOMPARE(after["settings"].toObject()["cornerStyle"].toString(), QStringLiteral("squared"));
        QCOMPARE(ThemePresets::findPreset(ThemePresets::colourPresets(after), QStringLiteral("base")),
                 ThemePresets::findPreset(ThemePresets::colourPresets(before), QStringLiteral("base")));
        const QString saved = store_->wornColour();
        QVERIFY(saved != QLatin1String("base"));
        const QJsonObject preset = ThemePresets::findPreset(ThemePresets::colourPresets(after), saved);
        QCOMPARE(preset["name"].toString(), QStringLiteral("Base 2"));
        QCOMPARE(preset["mode"].toString(), QStringLiteral("dark"));
        QCOMPARE(preset["tints"].toObject()["ground"].toString(), QStringLiteral("#182028"));
        const QJsonObject worn = ThemePresets::wear(after, saved, {}, QStringLiteral("dark"));
        QCOMPARE(worn["palette"].toObject()["card"].toObject()["layers"].toArray().size(), 2);
        QCOMPARE(store_->themeEntry(QStringLiteral("card")).toMap().value("layers").toList().size(), 2);
        QCOMPARE(colourOf("text"), QStringLiteral("#ffff0000"));
        QCOMPARE(colourOf("window"), QStringLiteral("#ff182028"));
        QCOMPARE(live("fontWeight").toInt(), 600);
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(store_->saveActive());
        const QJsonObject again = themeFile(id);
        QCOMPARE(again["palette"], before["palette"]);
        QCOMPARE(ThemePresets::findPreset(ThemePresets::colourPresets(again), store_->wornColour())["name"].toString(),
                 QStringLiteral("Base 3"));
        QCOMPARE(ThemePresets::wear(again, store_->wornColour(), {}, QStringLiteral("dark"))["palette"].toObject()["card"]
                     .toObject()["layers"].toArray().size(), 2);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void saveWithoutPresetsWritesTheTheme() {
        const QString id = importJson(QJsonObject{{"version", 12}, {"name", "Bare"},
                                                  {"palette", QJsonObject{{"window", "#101010"}, {"text", "#eeeeee"}}}});
        store_->setActive(id);
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        QVERIFY(store_->saveActive());
        QCOMPARE(QColor(themeFile(id)["palette"].toObject()["text"].toString()), QColor("#ff0000"));
        QVERIFY(!store_->dirty());
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void recordingKeepsAPointerPalette() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Pointer"}, {"palette", QJsonObject{}}, {"parts", QJsonObject{{"palette", "hifi"}}},
            {"presets", QJsonObject{{"colours", QJsonArray{QJsonObject{{"id", "own"}, {"name", "Own"}, {"mode", "dark"}}}}}}});
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        QVERIFY(themeFile(id)["palette"].toObject().isEmpty());
        const QString text = colourOf("text");
        store_->setRecordAdvanced(true);
        store_->setPaletteColor(QStringLiteral("card"), QStringLiteral("#336699"));
        store_->setRecordAdvanced(false);
        QCOMPARE(colourOf("card"), QStringLiteral("#ff336699"));
        QCOMPARE(colourOf("text"), text);
        QVERIFY(!store_->palette().value("window").toString().isEmpty() || store_->palette().contains("window"));
        QVERIFY(store_->saveActive());
        const QJsonObject file = themeFile(id);
        QVERIFY(file["palette"].toObject().isEmpty());
        QCOMPARE(file["parts"].toObject()["palette"].toString(), QStringLiteral("hifi"));
        QCOMPARE(colourOf("card"), QStringLiteral("#ff336699"));
        QCOMPARE(colourOf("text"), text);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void recordingRefusesBulkWriters() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const int before = advancedCount();
        const int tints = store_->tints().size();
        store_->setRecordAdvanced(true);
        QCOMPARE(store_->suggestTints(), 0);
        store_->deleteTint(QStringLiteral("ink"));
        QCOMPARE(store_->tints().size(), tints);
        store_->previewTakeParts(QStringLiteral("hifi"), {QStringLiteral("palette")});
        store_->endTakeParts(true, QStringLiteral("hifi"), {QStringLiteral("palette")});
        store_->applyThemeParts(QStringLiteral("hifi"), {QStringLiteral("window")});
        QCOMPARE(advancedCount(), before);
        QVERIFY(settings_->uiGet("paletteOverrides").toMap().isEmpty());
        QVERIFY(!store_->dirty());
        store_->setRecordAdvanced(false);
    }

private:
    QJsonObject presetOfFile(const QJsonObject& file, const char* kind, const QString& id) const {
        return ThemePresets::findPreset(file["presets"].toObject()[QLatin1String(kind)].toArray(), id);
    }
private slots:
    void presetBodiesSkipAdvanced() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Haze"));
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        const double card = op.value("card").toDouble();
        op["card"] = 0.9;
        store_->setRecordAdvanced(true);
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.9);
        store_->updatePreset(QStringLiteral("transparency"), tid);
        QCOMPARE(readJson(presetFile("transparency", "modern", tid))["body"].toObject()["opacity"].toObject()["card"].toDouble(), card);
        store_->discard();
        store_->deletePreset(QStringLiteral("transparency"), tid);

        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Conditional"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"text", "#eeeeee"}}},
            {"presets", QJsonObject{{"colours", QJsonArray{QJsonObject{
                {"id", "base"}, {"name", "Base"}, {"mode", "dark"}, {"tints", QJsonObject{{"ground", "#141414"}}},
                {"advanced", QJsonArray{QJsonObject{{"when", QJsonObject{{"mode", "dark"}}},
                                                    {"set", QJsonObject{{"/tints/0/colour", "#ff0000"}}}}}}}}}}}});
        store_->setActive(id);
        QCOMPARE(colourOf("window"), QStringLiteral("#ffff0000"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(store_->saveActive());
        QCOMPARE(presetOfFile(themeFile(id), "colours", "base")["tints"].toObject()["ground"].toString(), QStringLiteral("#141414"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void deletePresetKeepsToItsKind() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Dark"));
        QCOMPARE(tid, QStringLiteral("dark"));
        store_->deletePreset(QStringLiteral("transparency"), tid);
        QCOMPARE(store_->darkPick(), QStringLiteral("dark"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("solid"));
        settings_->uiSet(QStringLiteral("themePresets"), QVariantMap{{"modern", QVariantMap{{"light", "light"}}}});
        QCOMPARE(store_->darkPick(), QStringLiteral("dark"));
    }

    void saveOverTheDefaultWritesTheTheme() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Defaulted"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}}},
            {"settings", QJsonObject{{"opacity", QJsonObject{{"window", 1}, {"card", 1}}}}},
            {"presets", QJsonObject{
                {"colours", QJsonArray{QJsonObject{{"id", "base"}, {"name", "Base"}, {"mode", "dark"}},
                                       QJsonObject{{"id", "alt"}, {"name", "Alt"}, {"mode", "dark"}}}},
                {"transparency", QJsonArray{QJsonObject{{"id", "solid"}, {"name", "Solid"}, {"opacity", QJsonObject{{"window", 1}, {"card", 1}}}},
                                            QJsonObject{{"id", "glass"}, {"name", "Glass"}, {"opacity", QJsonObject{{"window", 0.5}, {"card", 0.5}}}}}},
                {"default", QJsonObject{{"colours", "base"}, {"dark", "base"}, {"transparency", "solid"}}}}}});
        store_->setActive(id);
        store_->setColourMode(QStringLiteral("dark"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#203040"));
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.8;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QVERIFY(store_->saveActive());
        QJsonObject file = themeFile(id);
        QCOMPARE(file["tints"].toArray()[0].toObject()["colour"].toString(), QStringLiteral("#101010"));
        QVERIFY(!presetOfFile(file, "colours", "base").contains("tints"));
        QCOMPARE(presetOfFile(file, "colours", store_->wornColour())["tints"].toObject()["ground"].toString(), QStringLiteral("#203040"));
        QCOMPARE(file["settings"].toObject()["opacity"].toObject()["card"].toDouble(), 0.8);
        QCOMPARE(presetOfFile(file, "transparency", "solid")["opacity"].toObject()["card"].toDouble(), 0.8);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("alt"));
        store_->pickTransparency(QStringLiteral("glass"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#405060"));
        op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.3;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QVERIFY(store_->saveActive());
        file = themeFile(id);
        QCOMPARE(file["tints"].toArray()[0].toObject()["colour"].toString(), QStringLiteral("#101010"));
        QCOMPARE(file["settings"].toObject()["opacity"].toObject()["card"].toDouble(), 0.8);
        QVERIFY(!presetOfFile(file, "colours", "alt").contains("tints"));
        QCOMPARE(presetOfFile(file, "colours", store_->wornColour())["name"].toString(), QStringLiteral("Alt 2"));
        QCOMPARE(presetOfFile(file, "colours", store_->wornColour())["tints"].toObject()["ground"].toString(), QStringLiteral("#405060"));
        QCOMPARE(presetOfFile(file, "transparency", "glass")["opacity"].toObject()["card"].toDouble(), 0.3);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void scopedOpacityRoundTrips() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Scoped"},
            {"palette", QJsonObject{{"window", "#101010"}, {"card", "#202020"}}},
            {"settings", QJsonObject{{"opacity", QJsonObject{{"window", 1}, {"card", 1}}}}}});
        store_->setActive(id);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card@home"] = 0.4;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QCOMPARE(store_->settings()["opacity"].toMap()["card@home"].toDouble(), 0.4);
        QVERIFY(store_->saveActive());
        QCOMPARE(themeFile(id)["settings"].toObject()["opacity"].toObject()["card@home"].toDouble(), 0.4);
        store_->setActive(QStringLiteral("modern"));
        store_->setActive(id);
        QCOMPARE(store_->authoredSetting("opacity").toMap()["card@home"].toDouble(), 0.4);
        QCOMPARE(store_->authoredSetting("opacity").toMap()["card"].toDouble(), 1.0);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void tintAlphaReachesItsPlaces() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Faded"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"card", QJsonObject{{"colour", "#101010"},
                                                         {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"dc", 0}, {"hue", 0}}}}},
                                    {"window", "#000000"}}}});
        store_->setActive(id);
        const auto alphaOf = [this] { return QColor(store_->palette()["card"].toString()).alphaF(); };
        QCOMPARE(alphaOf(), 1.0);
        store_->previewTint(QStringLiteral("ground"), QStringLiteral("#80101010"));
        QVERIFY(std::abs(alphaOf() - 0.5) < 0.01);
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#80101010"));
        QCOMPARE(store_->tints()[0].toMap()["colour"].toString(), QStringLiteral("#80101010"));
        QVERIFY(std::abs(alphaOf() - 0.5) < 0.01);
        QVERIFY(store_->saveActive());
        store_->setActive(QStringLiteral("modern"));
        store_->setActive(id);
        QVERIFY(std::abs(alphaOf() - 0.5) < 0.01);
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#101010"));
        QCOMPARE(alphaOf(), 1.0);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void assigningToATintWithAlphaKeepsTheLook() {
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Glassy"},
            {"tints", QJsonArray{QJsonObject{{"id", "half"}, {"name", "Half"}, {"colour", "#80c03030"}},
                                 QJsonObject{{"id", "none"}, {"name", "None"}, {"colour", "#003060c0"}}}},
            {"palette", QJsonObject{{"window", "#000000"}, {"card", "#60336699"}, {"accent", "#ffc9a227"},
                                    {"border", "#a0408040"}}}});
        store_->setActive(id);
        const auto col = [this](const char* r) { return QColor(store_->palette()[r].toString()); };
        const auto same = [](const QColor& a, const QColor& b) {
            return std::abs(a.alpha() - b.alpha()) <= 1 && std::abs(a.red() - b.red()) <= 1
                && std::abs(a.green() - b.green()) <= 1 && std::abs(a.blue() - b.blue()) <= 1; };
        const QColor card0 = col("card"), accent0 = col("accent"), border0 = col("border");
        store_->assignNodeTint("card", "", "", "half", 0);
        QVERIFY2(same(col("card"), card0), qPrintable(col("card").name(QColor::HexArgb)));
        store_->assignNodeTint("accent", "", "", "half", 0);
        QCOMPARE(col("accent").alpha(), 128);
        QVERIFY(same(QColor(col("accent").red(), col("accent").green(), col("accent").blue()), QColor(accent0.red(), accent0.green(), accent0.blue())));
        store_->assignNodeTint("border", "", "", "none", 0);
        QCOMPARE(col("border").alpha(), 0);
        QVERIFY(store_->saveActive());
        store_->setActive(QStringLiteral("modern"));
        store_->setActive(id);
        QVERIFY2(same(col("card"), card0), qPrintable(col("card").name(QColor::HexArgb)));
        QCOMPARE(col("accent").alpha(), 128);
        store_->setTint(QStringLiteral("half"), QStringLiteral("#ffc03030"));
        QVERIFY(std::abs(col("card").alphaF() - card0.alphaF() * 2) < 0.01);
        QCOMPARE(col("accent").alpha(), 255);
        store_->setTint(QStringLiteral("none"), QStringLiteral("#ff3060c0"));
        QCOMPARE(col("border").alpha(), border0.alpha());
        store_->undo();
        store_->undo();
        QVERIFY2(same(col("card"), card0), qPrintable(col("card").name(QColor::HexArgb)));
        QCOMPARE(col("border").alpha(), 0);
        store_->redo();
        QVERIFY(std::abs(col("card").alphaF() - card0.alphaF() * 2) < 0.01);
        QVERIFY(store_->saveActive());
        store_->setActive(QStringLiteral("modern"));
        store_->setActive(id);
        QVERIFY(std::abs(col("card").alphaF() - card0.alphaF() * 2) < 0.01);
        QCOMPARE(col("accent").alpha(), 255);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void presetFileIdsAreChecked() {
        const QString dir = dir_.path() + "/presets/colours/modern";
        QDir().mkpath(dir);
        const auto put = [&dir](const QString& file, const QString& id) {
            QFile f(dir + "/" + file);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"id", id}, {"name", id}, {"kind", "colours"},
                                              {"body", QJsonObject{{"mode", "dark"}}}}).toJson());
        };
        put("x.json", "../x");
        put("y.json", "z");
        put("good.json", "good");
        {
            ThemeStore again(settings_);
            again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            QStringList ids;
            for (const QVariant& v : again.colourPresets()) ids << v.toMap().value("id").toString();
            QVERIFY(ids.contains("good"));
            QVERIFY(!ids.contains("../x"));
            QVERIFY(!ids.contains("z"));
        }
        for (const char* n : {"x.json", "y.json", "good.json"}) QFile::remove(dir + "/" + n);
    }

    void builtInFirstPresetDefaultSurvives() {
        const QString root = dir_.path() + "/bundled";
        QDir().mkpath(root + "/plainbi");
        {
            QFile f(root + "/plainbi/theme.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{
                {"version", 12}, {"name", "Plain BI"},
                {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
                {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                               {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}}}}).toJson());
        }
        store_->addBundledThemes(root);
        store_->setActive(QStringLiteral("plainbi"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#302010"));
        const QString pid = store_->saveColourPreset(QStringLiteral("Amber"), QStringLiteral("dark"));
        QCOMPARE(pid, QStringLiteral("amber"));
        const QString own = store_->colourPresets().first().toMap().value("id").toString();
        QVERIFY(own != pid);
        QVariantMap picks = settings_->uiGet("themePresets").toMap();
        picks.remove("plainbi");
        settings_->uiSet("themePresets", picks);
        {
            ThemeStore again(settings_);
            again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            again.addBundledThemes(root);
            again.setActive(QStringLiteral("plainbi"));
            QCOMPARE(again.wornColour(), own);
            const QString path = dir_.path() + "/plainbi-export.melotheme";
            QVERIFY(again.exportTheme(QStringLiteral("plainbi"), path));
            const QJsonObject x = readJson(path);
            QCOMPARE(x["presets"].toObject()["default"].toObject()["colours"].toString(), own);
            QCOMPARE(x["presets"].toObject()["colours"].toArray().size(), 2);
        }
        store_->deletePreset(QStringLiteral("colours"), pid);
        store_->setActive(QStringLiteral("modern"));
    }

    void pointerThemeTintsAndShift() {
        const QString src = importJson(QJsonObject{
            {"version", 12}, {"name", "Lender"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"shift", QJsonObject{{"l", 0.05}, {"c", 1}, {"h", 0}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"text", "#eeeeee"}}}});
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Borrower"}, {"palette", QJsonObject{}}, {"parts", QJsonObject{{"palette", src}}},
            {"presets", QJsonObject{{"colours", QJsonArray{QJsonObject{{"id", "own"}, {"name", "Own"}, {"mode", "dark"}}}}}}});
        store_->setActive(id);
        store_->setColourMode(QStringLiteral("dark"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#405060"));
        QVERIFY(store_->saveActive());
        const QJsonObject file = themeFile(id);
        QVERIFY(!presetOfFile(file, "colours", "own").contains("tints"));
        QCOMPARE(presetOfFile(file, "colours", store_->wornColour())["tints"].toObject()["ground"].toString(), QStringLiteral("#405060"));
        QVERIFY(!file.contains("shift"));
        QVERIFY(file["palette"].toObject().isEmpty());
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
        store_->deleteTheme(src);
    }

    void staleAdvancedIndexDoesNothing() {
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        const QVariantMap first = advancedAt(0), second = advancedAt(1);
        const int n = advancedCount();
        store_->removeAdvanced(0, first);
        QCOMPARE(advancedCount(), n - 1);
        store_->removeAdvanced(0, first);
        QCOMPARE(advancedCount(), n - 1);
        store_->setAdvancedWhen(0, {{"mode", "dark"}}, first);
        QCOMPARE(advancedAt(0).value("when"), second.value("when"));
        store_->discard();
    }

    void deletePresetIsOneStep() {
        store_->setColourMode(QStringLiteral("dark"));
        const QString id = store_->saveColourPreset(QStringLiteral("Once"), QStringLiteral("dark"));
        store_->setRecordAdvanced(true);
        store_->setThemeSetting(QStringLiteral("fontWeight"), 600);
        store_->setRecordAdvanced(false);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("rose"));
        QCOMPARE(custom("dark").value("from").toString(), id);
        store_->pickColour(QStringLiteral("dark"), id);
        const QVariant picks = settings_->uiGet("themePresets");
        store_->deletePreset(QStringLiteral("colours"), id);
        QVERIFY(stash(id).isEmpty());
        QVERIFY(settings_->uiGet("themePresets") != picks);
        QVERIFY(store_->canUndo());
        store_->undo();
        QCOMPARE(settings_->uiGet("themePresets"), picks);
    }

    void authoredReadsSkipAdvanced() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Base glass"));
        const double card = store_->authoredSetting("opacity").toMap().value("card").toDouble();
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        store_->setRecordAdvanced(true);
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        QCOMPARE(live("opacity").toMap().value("card").toDouble() > card, true);
        QVariantMap row = store_->authoredSetting("opacity").toMap();
        QCOMPARE(row.value("card").toDouble(), card);
        row["window"] = 0.4;
        store_->setThemeSetting(QStringLiteral("opacity"), row);
        QCOMPARE(settings_->uiGet("opacity").toMap().value("card").toDouble(), card);
        store_->updatePreset(QStringLiteral("transparency"), tid);
        const QJsonObject body = readJson(presetFile("transparency", "modern", tid))["body"].toObject();
        QCOMPARE(body["opacity"].toObject()["card"].toDouble(), card);
        QCOMPARE(body["opacity"].toObject()["window"].toDouble(), 0.4);
        store_->discard();
        store_->deletePreset(QStringLiteral("transparency"), tid);
    }

    void ownColoursFollowDefaultColours() {
        const QJsonObject ground{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}};
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Slots"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"}, {"tint", ground}}}}},
            {"presets", QJsonObject{
                {"colours", QJsonArray{QJsonObject{{"id", "sys"}, {"name", "Sys"}, {"mode", "desktop"}},
                                       QJsonObject{{"id", "lt"}, {"name", "Lt"}, {"mode", "light"}, {"tints", QJsonObject{{"ground", "#eeeeee"}}}},
                                       QJsonObject{{"id", "dk"}, {"name", "Dk"}, {"mode", "dark"}, {"tints", QJsonObject{{"ground", "#202020"}}}}}},
                {"default", QJsonObject{{"colours", "sys"}, {"light", "lt"}, {"dark", "dk"}}}}}});
        store_->setActive(id);
        const QJsonValue tints = themeFile(id)["tints"];
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("lt"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#ddeeff"));
        QVERIFY(store_->saveActive());
        QCOMPARE(themeFile(id)["tints"], tints);
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dk"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#302010"));
        QVERIFY(store_->saveActive());
        QCOMPARE(themeFile(id)["tints"], tints);
        QCOMPARE(presetOfFile(themeFile(id), "colours", "dk")["tints"].toObject()["ground"].toString(), QStringLiteral("#202020"));
        QCOMPARE(presetOfFile(themeFile(id), "colours", store_->wornColour())["tints"].toObject()["ground"].toString(), QStringLiteral("#302010"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void builtInDefaultFileKeepsToItsKind() {
        store_->setColourMode(QStringLiteral("dark"));
        const QString cid = store_->saveColourPreset(QStringLiteral("Solid"), QStringLiteral("dark"));
        QCOMPARE(cid, QStringLiteral("solid"));
        QFile f(dir_.path() + "/presets/colours/modern/_default.json");
        if (f.open(QIODevice::ReadOnly)) QVERIFY(!QJsonDocument::fromJson(f.readAll()).object().contains("transparency"));
        f.close();
        const QString other = store_->saveColourPreset(QStringLiteral("Clear"), QStringLiteral("dark"));
        QCOMPARE(other, QStringLiteral("clear"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(QJsonObject{{"transparency", "clear"}, {"colours", "solid"}}).toJson());
        f.close();
        const QVariant picks = settings_->uiGet("themePresets");
        settings_->uiApply({}, {"themePresets"});
        {
            ThemeStore again(settings_);
            again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            QCOMPARE(again.wornTransparency(), QStringLiteral("solid"));
            QCOMPARE(again.wornColour(), QStringLiteral("solid"));
        }
        QFile::remove(dir_.path() + "/presets/colours/modern/_default.json");
        settings_->uiSet("themePresets", picks);
        store_->deletePreset(QStringLiteral("colours"), cid);
        store_->deletePreset(QStringLiteral("colours"), other);
    }

private:
    QString importBackgroundPreset() {
        const QString path = dir_.path() + "/bg-preset.json";
        QFile f(path);
        if (!f.open(QIODevice::WriteOnly)) return {};
        f.write(QJsonDocument(QJsonObject{{"kind", "background"}, {"name", "Plain"},
                                          {"body", QJsonObject{{"background", QJsonObject{{"type", "none"}, {"blur", 7}}}}}}).toJson());
        f.close();
        return store_->importPreset(path);
    }
    void recordCardAndBackground() {
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        QVariantMap bg = store_->authoredSetting("background").toMap();
        bg["fromEntry"] = 1;
        store_->setRecordAdvanced(true);
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setThemeSetting(QStringLiteral("background"), bg);
        store_->setRecordAdvanced(false);
    }
private slots:
    void applyPresetSkipsAdvanced() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const double card = store_->authoredSetting("opacity").toMap().value("card").toDouble();
        recordCardAndBackground();
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.9);
        const QString pid = importBackgroundPreset();
        QVERIFY(!pid.isEmpty());
        store_->applyPreset(QStringLiteral("background"), pid);
        QCOMPARE(store_->authoredSetting("opacity").toMap().value("card").toDouble(), card);
        QVERIFY(!settings_->uiHas("opacity"));
        QVERIFY(!settings_->uiGet("background").toMap().contains("fromEntry"));
        store_->discard();
        store_->deletePreset(QStringLiteral("background"), pid);
    }

    void slotLayoutRecords() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        store_->setSlotLayout(QStringLiteral("barMain"), QStringLiteral("strip"));
        store_->setRecordAdvanced(false);
        QVERIFY(!settings_->uiHas(QStringLiteral("barMain")));
        QCOMPARE(advancedCount(), before + 1);
        QCOMPARE(advancedAt(before).value("set").toMap().value("/settings/barMain").toString(), QStringLiteral("strip"));
        QCOMPARE(live("barMain").toString(), QStringLiteral("strip"));
        store_->discard();
    }

    void applyPresetRecords() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QString pid = importBackgroundPreset();
        QVERIFY(!pid.isEmpty());
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        store_->applyPreset(QStringLiteral("background"), pid);
        store_->setRecordAdvanced(false);
        QVERIFY(!settings_->uiHas("background"));
        QVERIFY(!settings_->uiHas("opacity"));
        QVERIFY(advancedCount() > before);
        QJsonObject set;
        for (const QVariant& v : store_->advancedEntries()) {
            const QJsonObject s = QJsonObject::fromVariantMap(v.toMap()).value("set").toObject();
            for (auto it = s.begin(); it != s.end(); ++it) set[it.key()] = it.value();
        }
        QCOMPARE(set["/settings/background"].toObject()["blur"].toInt(), 7);
        QCOMPARE(live("background").toMap().value("blur").toInt(), 7);
        store_->discard();
        store_->deletePreset(QStringLiteral("background"), pid);
    }

    void authoredMovesUnderAPin() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("clear"));
        const QVariantMap clear = store_->authoredSettings();
        store_->pickTransparency(QStringLiteral("frosted"));
        const QVariantMap frosted = store_->authoredSettings();
        QVERIFY(clear.value("opacity") != frosted.value("opacity"));
        QJsonObject pin;
        for (const QString& k : ThemePresets::transparencyKeys())
            if (frosted.contains(k)) pin[k] = QJsonValue::fromVariant(frosted.value(k));
        QVariantMap op = clear.value("opacity").toMap();
        const QVariantMap fop = frosted.value("opacity").toMap();
        for (auto it = fop.constBegin(); it != fop.constEnd(); ++it) op[it.key()] = it.value();
        pin["opacity"] = QJsonObject::fromVariantMap(op);
        const QVariantList adv{QVariantMap{{"set", pin.toVariantMap()}}};
        settings_->uiSet("presetEdits", QVariantMap{{"modern", QVariantMap{{"dark", QVariantMap{{"advanced", adv}}}}}});
        const QVariantMap drawn = store_->settings();
        QSignalSpy spy(store_, &ThemeStore::settingsChanged);
        store_->pickTransparency(QStringLiteral("clear"));
        QCOMPARE(store_->settings(), drawn);
        QVERIFY(spy.count() > 0);
        QCOMPARE(store_->authoredSetting("opacity"), clear.value("opacity"));
    }

    void recordOneRoleWritesOneRole() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QCOMPARE(advancedCount(), before + 1);
        QCOMPARE(advancedAt(before).value("set").toMap(),
                 (QVariantMap{{"/settings/opacity", QVariantMap{{"card", 0.9}}}}));
        op = store_->authoredSetting("opacity").toMap();
        op["window"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QCOMPARE(advancedCount(), before + 1);
        QCOMPARE(advancedAt(before).value("set").toMap(),
                 (QVariantMap{{"/settings/opacity", QVariantMap{{"card", 0.9}, {"window", 0.5}}}}));
        store_->setRecordAdvanced(false);
        QVERIFY(!settings_->uiHas("opacity"));
        store_->discard();
    }

    void mergeEntryFollowsTransparency() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("clear"));
        const QVariantMap clear = live("opacity").toMap();
        store_->pickTransparency(QStringLiteral("frosted"));
        store_->setRecordAdvanced(true);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        store_->pickTransparency(QStringLiteral("clear"));
        const QVariantMap now = live("opacity").toMap();
        QCOMPARE(now.value("card").toDouble(), 0.9);
        QVERIFY(clear.value("window") != op.value("window"));
        for (auto it = clear.constBegin(); it != clear.constEnd(); ++it)
            if (it.key() != QLatin1String("card")) QCOMPARE(now.value(it.key()), it.value());
        store_->discard();
    }

    void recordKeepsOtherOpacityEdits() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["window"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QVERIFY(store_->transparencyCustom());
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        QCOMPARE(advancedCount(), before + 1);
        QCOMPARE(advancedAt(before).value("set").toMap(), (QVariantMap{{"/settings/opacity", QVariantMap{{"card", 0.9}}}}));
        QCOMPARE(settings_->uiGet("opacity").toMap().value("window").toDouble(), 0.5);
        QVERIFY(!settings_->uiGet("opacity").toMap().contains("card"));
        QVERIFY(store_->transparencyCustom());
        QCOMPARE(live("opacity").toMap().value("window").toDouble(), 0.5);
        QCOMPARE(live("opacity").toMap().value("card").toDouble(), 0.9);
        store_->discard();
    }

    void roleBackDropsFromEntry() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const int before = advancedCount();
        store_->setRecordAdvanced(true);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        const QVariant card = op.value("card");
        op["card"] = 0.9;
        op["window"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QCOMPARE(advancedCount(), before + 1);
        op = store_->authoredSetting("opacity").toMap();
        op["card"] = card;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        QCOMPARE(advancedAt(before).value("set").toMap(), (QVariantMap{{"/settings/opacity", QVariantMap{{"window", 0.5}}}}));
        op = store_->authoredSetting("opacity").toMap();
        op["window"] = 0.35;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        QCOMPARE(advancedCount(), before);
        QVERIFY(!settings_->uiHas("opacity"));
        QVERIFY(!store_->colourCustom());
        store_->discard();
    }

    void recordedMapSurvivesSave() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Mist"));
        const QString cid = store_->saveColourPreset(QStringLiteral("Dusk"), QStringLiteral("dark"));
        QFile tf(presetFile("transparency", "modern", tid));
        QVERIFY(tf.open(QIODevice::ReadOnly));
        const QJsonObject tBody = QJsonDocument::fromJson(tf.readAll()).object();
        tf.close();
        QFile cf(presetFile("colours", "modern", cid));
        QVERIFY(cf.open(QIODevice::ReadOnly));
        const QJsonValue tints = QJsonDocument::fromJson(cf.readAll()).object()["body"].toObject()["tints"];
        cf.close();
        store_->setRecordAdvanced(true);
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.9;
        op.remove("toast");
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        store_->setRecordAdvanced(false);
        const QVariantMap drawn = live("opacity").toMap();
        QVERIFY(!drawn.contains("toast"));
        QCOMPARE(drawn.value("card").toDouble(), 0.9);
        store_->updatePreset(QStringLiteral("colours"), cid);
        QVERIFY(!store_->colourCustom());
        QCOMPARE(live("opacity").toMap(), drawn);
        {
            ThemeStore again(settings_);
            again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            QCOMPARE(again.wornColour(), cid);
            QCOMPARE(again.settings().value("opacity").toMap(), drawn);
        }
        QVERIFY(cf.open(QIODevice::ReadOnly));
        QCOMPARE(QJsonDocument::fromJson(cf.readAll()).object()["body"].toObject()["tints"], tints);
        cf.close();
        QVERIFY(tf.open(QIODevice::ReadOnly));
        QCOMPARE(QJsonDocument::fromJson(tf.readAll()).object(), tBody);
        tf.close();
        store_->discard();
        store_->deletePreset(QStringLiteral("colours"), cid);
        store_->deletePreset(QStringLiteral("transparency"), tid);
    }

private:
    static QJsonObject readJson(const QString& path) {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) return {};
        const QByteArray bytes = f.readAll();
        return ThemeAssets::looksLikeArchive(bytes) ? ThemeAssets::readArchive(bytes).theme
                                                    : QJsonDocument::fromJson(bytes).object();
    }
    QVariantMap drawn() const {
        QVariantMap out;
        const QVariantMap p = store_->palette();
        for (auto it = p.begin(); it != p.end(); ++it) {
            if (it.key().startsWith('@')) continue;
            const QJsonValue v = QJsonValue::fromVariant(it.value());
            out[it.key()] = QString::fromUtf8(QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact));
        }
        return out;
    }

private slots:
    void exportCarriesPresets() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("frosted"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#203040"));
        store_->setTintShift(QStringLiteral("ink"), 0.05, 1.2, 10);
        const QString cid = store_->saveColourPreset(QStringLiteral("Dusk"), QStringLiteral("dark"));
        QVariantMap op = store_->authoredSetting("opacity").toMap();
        op["card"] = 0.5;
        store_->setThemeSetting(QStringLiteral("opacity"), op);
        const QString tid = store_->saveTransparencyPreset(QStringLiteral("Mist"));
        QCOMPARE(store_->wornColour(), cid);
        QCOMPARE(store_->wornTransparency(), tid);
        const QString path = dir_.path() + "/modern-export.melotheme";
        QVERIFY(store_->exportTheme(QStringLiteral("modern"), path));
        const QJsonObject x = readJson(path);
        const QJsonObject presets = x["presets"].toObject();
        QCOMPARE(presets["colours"].toArray().size(), store_->colourPresets().size());
        const QJsonObject dusk = ThemePresets::findPreset(presets["colours"].toArray(), cid);
        QVERIFY(!dusk.isEmpty());
        QVERIFY(dusk["tints"].toObject()["ink"].toObject().contains("shift"));
        const QJsonObject mist = ThemePresets::findPreset(presets["transparency"].toArray(), tid);
        QCOMPARE(mist["opacity"].toObject()["card"].toDouble(), 0.5);
        QCOMPARE(presets["default"].toObject(),
                 (QJsonObject{{"colours", cid}, {"light", store_->lightPick()}, {"dark", cid}, {"transparency", tid}}));
        for (const QJsonValue& v : x["tints"].toArray()) {
            const QJsonObject t = v.toObject();
            const QJsonValue want = dusk["tints"].toObject().value(t["id"].toString());
            if (want.isUndefined()) continue;
            QCOMPARE(t["colour"], want.isObject() ? want.toObject()["colour"] : want);
        }
        QCOMPARE(x["settings"].toObject()["opacity"].toObject(), mist["opacity"].toObject());

        const QString id = store_->importTheme(path);
        QVERIFY(!id.isEmpty());
        QCOMPARE(ThemePresets::colourPresets(themeFile(id)).size(), presets["colours"].toArray().size());
        for (const QString& p : {QStringLiteral("system"), QStringLiteral("light"), QStringLiteral("midnight"), cid}) {
            const QString kind = p == QLatin1String("light") ? QStringLiteral("light") : QStringLiteral("dark");
            store_->setActive(QStringLiteral("modern"));
            store_->setColourMode(kind);
            store_->pickColour(kind, p);
            const QVariantMap want = drawn();
            store_->setActive(id);
            store_->setColourMode(kind);
            store_->pickColour(kind, p);
            QCOMPARE(store_->wornColour(), p);
            const QVariantMap got = drawn();
            for (auto it = want.begin(); it != want.end(); ++it)
                QVERIFY2(got.value(it.key()) == it.value(),
                         qPrintable(p + " " + it.key() + ": " + it.value().toString() + " became " + got.value(it.key()).toString()));
        }
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
        store_->deletePreset(QStringLiteral("colours"), cid);
        store_->deletePreset(QStringLiteral("transparency"), tid);
        store_->setColourMode(QStringLiteral("light"));
        const QString night = oneKindDark();
        QVERIFY(!night.isEmpty());
        QVariantMap all = settings_->uiGet("themePresets").toMap();
        all[night] = QVariantMap{{"dark", "moss"}};
        settings_->uiSet("themePresets", all);
        QVERIFY(store_->exportTheme(night, dir_.path() + "/night-light.melotheme"));
        const QString hid = store_->importTheme(dir_.path() + "/night-light.melotheme");
        QVERIFY(!hid.isEmpty());
        const QJsonObject h = ThemePresets::defaults(themeFile(hid));
        QCOMPARE(h["colours"].toString(), QStringLiteral("moss"));
        QCOMPARE(h["light"].toString(), QStringLiteral("moss"));
        store_->deleteTheme(hid);
        store_->deleteTheme(night);
        all.remove(night);
        settings_->uiSet("themePresets", all);
    }

    void exportLiveCarriesEdits() {
        store_->setColourMode(QStringLiteral("light"));
        store_->pickColour(QStringLiteral("light"), QStringLiteral("light"));
        store_->pickTransparency(QStringLiteral("clear"));
        store_->setTint(QStringLiteral("ground"), QStringLiteral("#f0e0d0"));
        QVERIFY(store_->colourCustom());
        const QVariantMap want = drawn();
        const QVariantMap wantOpacity = live("opacity").toMap();
        QCOMPARE(live("fontWeight").toInt(), 500);
        const QString path = dir_.path() + "/live-export.melotheme";
        QVERIFY(store_->exportLive(path));
        const QJsonObject x = readJson(path);
        const QJsonObject def = ThemePresets::defaults(x);
        QCOMPARE(def["colours"].toString(), QStringLiteral("light"));
        QCOMPARE(def["transparency"].toString(), QStringLiteral("clear"));
        const QJsonObject light = ThemePresets::findPreset(ThemePresets::colourPresets(x), QStringLiteral("light"));
        QCOMPARE(light["tints"].toObject()["ground"].toString(), QStringLiteral("#f0e0d0"));
        const QJsonObject xs = x["settings"].toObject();
        for (auto it = xs.begin(); it != xs.end(); ++it)
            if (!ThemePresets::transparencyKeys().contains(it.key()) && !it.key().startsWith(QLatin1String("bar")))
                QVERIFY2(it.value() == QJsonValue::fromVariant(store_->authoredSetting(it.key())), qPrintable(it.key()));
        QVERIFY(xs["fontWeight"].toInt() != 500);
        store_->discard();
        const QString id = store_->importTheme(path);
        QVERIFY(!id.isEmpty());
        store_->setActive(id);
        QCOMPARE(store_->wornColour(), QStringLiteral("light"));
        QCOMPARE(store_->wornTransparency(), QStringLiteral("clear"));
        QVERIFY(!store_->dirty());
        const QVariantMap got = drawn();
        for (auto it = want.begin(); it != want.end(); ++it)
            QVERIFY2(got.value(it.key()) == it.value(),
                     qPrintable(it.key() + ": " + it.value().toString() + " became " + got.value(it.key()).toString()));
        QCOMPARE(live("opacity").toMap(), wantOpacity);
        QCOMPARE(live("fontWeight").toInt(), 500);
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void exportLivePaletteIsOwn() {
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("system"));
        QCOMPARE(store_->builtInMatching(QStringLiteral("palette")), QString());
        const QString path = dir_.path() + "/live-system.melotheme";
        QVERIFY(store_->exportLive(path));
        const QJsonObject x = readJson(path);
        QVERIFY(!x["parts"].toObject().contains("palette"));
        QVERIFY(!x["palette"].toObject().isEmpty());
        store_->setActive(QStringLiteral("modern"));
        borrowedPaletteTravels(true);
    }
    void exportThemeBorrowedPalette() { borrowedPaletteTravels(false); }

private:
    void borrowedPaletteTravels(bool live) {
        const QString lender = importJson(QJsonObject{
            {"version", 12}, {"name", "Lender"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#101010"}}}},
            {"palette", QJsonObject{{"window", QJsonObject{{"colour", "#101010"},
                                                           {"tint", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"text", "#eeeeee"}}}});
        const QString id = importJson(QJsonObject{
            {"version", 12}, {"name", "Borrower"}, {"palette", QJsonObject{}}, {"parts", QJsonObject{{"palette", lender}}},
            {"presets", QJsonObject{{"colours", QJsonArray{QJsonObject{
                {"id", "own"}, {"name", "Own"}, {"mode", "dark"}, {"tints", QJsonObject{{"ground", "#203040"}}},
                {"advanced", QJsonArray{QJsonObject{{"add", QJsonObject{{"/palette/card", "#ff0000"}}}}}}}}}}}});
        store_->setActive(id);
        QCOMPARE(colourOf("card"), QStringLiteral("#ffff0000"));
        const QVariantMap want = drawn();
        const QString path = dir_.path() + (live ? "/borrow-live.melotheme" : "/borrow-theme.melotheme");
        QVERIFY(live ? store_->exportLive(path) : store_->exportTheme(id, path));
        const QJsonObject y = readJson(path);
        QVERIFY(!y["parts"].toObject().contains("palette"));
        QVERIFY(y["palette"].toObject().contains("window"));
        QCOMPARE(y["palette"].toObject()["text"].toString(), QStringLiteral("#eeeeee"));
        QVERIFY(!y["palette"].toObject().contains("card"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
        store_->deleteTheme(lender);
        const QString again = store_->importTheme(path);
        QVERIFY(!again.isEmpty());
        store_->setActive(again);
        const QVariantMap got = drawn();
        for (const char* k : {"window", "text", "card"})
            QVERIFY2(got.value(k) == want.value(k), qPrintable(QString::fromLatin1(k) + ": " + want.value(k).toString()
                                                               + " became " + got.value(k).toString()));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(again);
    }

private slots:
    void importV11FoldsScale() {
        const QString id = importJson(QJsonObject{
            {"version", 11}, {"name", "Old Glass"},
            {"palette", QJsonObject{{"window", "#101010"}, {"chrome", "#202020"}, {"card", "#303030"},
                                    {"player", "#404040"}, {"menu", "#505050"}, {"text", "#eeeeee"}}},
            {"settings", QJsonObject{{"opacityScale", 0.5}, {"glassBlur", "focus"}, {"visualizerOpacityMode", "master"},
                                     {"opacity", QJsonObject{{"window", 0.8}, {"card", 0.6}, {"menu", 0.7}}}}}});
        QVERIFY(!id.isEmpty());
        const QJsonObject s = themeFile(id)["settings"].toObject();
        const QJsonObject op = s["opacity"].toObject();
        QCOMPARE(op["window"].toDouble(), 0.8);
        QCOMPARE(op["card"].toDouble(), 0.6);
        QCOMPARE(op["menu"].toDouble(), 0.7);
        QCOMPARE(op["chrome"].toDouble(), 0.5);
        QCOMPARE(op["player"].toDouble(), 0.5);
        QVERIFY(!op.contains("tooltip"));
        QVERIFY(!s.contains("opacityScale"));
        QVERIFY(!s.contains("glassBlur"));
        QCOMPARE(s["blur"].toBool(), true);
        QCOMPARE(s["visualizerOpacityMode"].toString(), QStringLiteral("custom"));
        QCOMPARE(s["visualizerOpacity"].toDouble(), 0.5);
        QVERIFY(!themeFile(id).contains("presets"));
        store_->deleteTheme(id);
    }

    void archiveRoundTrip() {
        store_->setActive(QStringLiteral("hifi"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("blue-vfd"));
        const QString path = dir_.path() + "/hifi-export.melotheme";
        QVERIFY(store_->exportTheme(QStringLiteral("hifi"), path));
        QFile f(path);
        QVERIFY(f.open(QIODevice::ReadOnly));
        QVERIFY(f.read(2) == "PK");
        f.close();
        const QString id = store_->importTheme(path);
        QVERIFY(!id.isEmpty());
        const QJsonObject file = themeFile(id);
        QStringList ids;
        for (const QJsonValue& v : ThemePresets::colourPresets(file)) ids << v.toObject()["id"].toString();
        QCOMPARE(ids, (QStringList{"amber", "amber-light", "blue-vfd", "blue-vfd-light", "green-vfd", "green-vfd-light"}));
        QCOMPARE(ThemePresets::defaults(file)["colours"].toString(), QStringLiteral("blue-vfd"));
        const QVariantMap want = drawn();
        store_->setActive(id);
        QCOMPARE(store_->wornColour(), QStringLiteral("blue-vfd"));
        QCOMPARE(drawn().value("accent"), want.value("accent"));
        QCOMPARE(drawn().value("text"), want.value("text"));
        store_->setActive(QStringLiteral("modern"));
        store_->deleteTheme(id);
    }

    void takeColoursInAPaletteIsWearingIt_data() {
        QTest::addColumn<QString>("source");
        QTest::addColumn<QString>("preset");
        QTest::addColumn<QString>("wearer");
        QTest::newRow("gel graphite onto hifi") << "gel" << "graphite" << "hifi";
        QTest::newRow("gel aqua dark onto modern") << "gel" << "aqua-dark" << "modern";
        QTest::newRow("hifi amber onto gel") << "hifi" << "amber" << "gel";
        QTest::newRow("hifi green light onto swiss") << "hifi" << "green-vfd-light" << "swiss";
        QTest::newRow("modern midnight onto gel") << "modern" << "midnight" << "gel";
        QTest::newRow("modern sepia onto raw") << "modern" << "sepia" << "raw";
    }
    void takeColoursInAPaletteIsWearingIt() {
        QFETCH(QString, source);
        QFETCH(QString, preset);
        QFETCH(QString, wearer);
        if (!shippedTheme(wearer)) QSKIP("not in this tree");
        const auto settled = [&] {
            QVariantMap was = store_->palette();
            for (int quiet = 0, n = 0; quiet < 3 && n < 50; ++n) {
                QTest::qWait(100);
                const QVariantMap now = store_->palette();
                quiet = now == was ? quiet + 1 : 0;
                was = now;
            }
            return was;
        };
        store_->setActive(source);
        QString mode;
        for (const QVariant& v : store_->colourPresetsOf(source))
            if (v.toMap().value("id").toString() == preset) mode = v.toMap().value("mode").toString();
        QVERIFY(!mode.isEmpty());
        store_->setColourMode(mode);
        store_->pickColour(mode, preset);
        QCOMPARE(store_->wornColour(), preset);
        const QVariantMap want = settled();
        store_->setActive(wearer);
        store_->discard();
        QVERIFY(store_->palette() != want);
        store_->endTakeParts(true, source, {QStringLiteral("palette:") + preset});
        const QVariantMap took = settled();
        QStringList differ;
        for (auto it = want.constBegin(); it != want.constEnd(); ++it)
            if (took.value(it.key()) != it.value()) differ << it.key();
        QVERIFY2(differ.isEmpty(), qPrintable(differ.join(", ")));
        store_->discard();
    }
    void tileMenuListsEachPalette() {
        const QString two = importJson(QJsonObject{
            {"version", 12}, {"name", "Two"},
            {"tints", QJsonArray{QJsonObject{{"id", "hue"}, {"name", "Hue"}, {"colour", "#ff0000"}}}},
            {"palette", QJsonObject{{"accent", QJsonObject{{"colour", "#ff0000"},
                                                           {"tint", QJsonObject{{"id", "hue"}, {"l", 0.0}, {"dc", 0.0}}}}}}},
            {"presets", QJsonObject{
                {"colours", QJsonArray{
                    QJsonObject{{"id", "ash"}, {"name", "Ash"}, {"mode", "dark"}, {"tints", QJsonObject{{"hue", "#00ff00"}}}},
                    QJsonObject{{"id", "birch"}, {"name", "Birch"}, {"mode", "dark"}, {"tints", QJsonObject{{"hue", "#0000ff"}}}}}},
                {"default", QJsonObject{{"colours", "birch"}}}}}});
        const QString one = importJson(QJsonObject{
            {"version", 12}, {"name", "One"}, {"palette", QJsonObject{{"accent", "#123456"}}},
            {"presets", QJsonObject{{"colours", QJsonArray{QJsonObject{{"id", "only"}, {"name", "Only"}, {"mode", "dark"}}}}}}});
        const QString none = importJson(QJsonObject{{"version", 12}, {"name", "None"}, {"palette", QJsonObject{{"accent", "#654321"}}}});
        QVERIFY(!two.isEmpty() && !one.isEmpty() && !none.isEmpty());

        QQmlEngine engine;
        engine.rootContext()->setContextProperty(QStringLiteral("ThemeBackend"), store_);
        QQmlComponent c(&engine);
        c.setData(qmlHeader() + "QtObject {\n"
                  "function colours(id) { return AppearanceDraft.tileRows(id, null, () => {}, false, () => {})"
                  ".find(r => r.label === 'Colours') }\n"
                  "function names(id) { const r = colours(id); return r && r.sub === true ? r.rows.map(x => x.label) : [] }\n"
                  "function plain(id) { const r = colours(id); return !!r && r.sub !== true && typeof r.act === 'function' }\n"
                  "function take(id, i) { colours(id).rows[i].act() }\n"
                  "}", QUrl());
        std::unique_ptr<QObject> o(c.create());
        QVERIFY2(o, qPrintable(c.errorString()));
        const auto names = [&](const QString& id) {
            QVariant r;
            QMetaObject::invokeMethod(o.get(), "names", Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id));
            return r.toStringList();
        };
        const auto plain = [&](const QString& id) {
            QVariant r;
            QMetaObject::invokeMethod(o.get(), "plain", Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id));
            return r.toBool();
        };
        QCOMPARE(names(two), (QStringList{"Birch", "Ash"}));
        QCOMPARE(names(QStringLiteral("gel")).first(), QStringLiteral("Aqua"));
        QCOMPARE(names(QStringLiteral("gel")).size(), 12);
        QVERIFY(plain(one));
        QVERIFY(plain(none));
        QVERIFY(names(one).isEmpty());

        store_->setActive(QStringLiteral("brutalissimo"));
        store_->discard();
        QMetaObject::invokeMethod(o.get(), "take", Q_ARG(QVariant, two), Q_ARG(QVariant, 1));
        QCOMPARE(colourOf("accent"), QStringLiteral("#ff00ff00"));
        QMetaObject::invokeMethod(o.get(), "take", Q_ARG(QVariant, two), Q_ARG(QVariant, 0));
        QCOMPARE(colourOf("accent"), QStringLiteral("#ff0000ff"));
        store_->discard();
        store_->setActive(QStringLiteral("modern"));
        for (const QString& id : {two, one, none}) store_->deleteTheme(id);
    }

    void filterColoursTakeTheAllColoursShift() {
        store_->setActive(QStringLiteral("brutalissimo"));
        store_->discard();
        const QString tint = store_->addTint(QStringLiteral("#2a60c8"), QStringLiteral("Blue"));
        QVERIFY(!tint.isEmpty());
        const QVariantMap ref = store_->tintRef(tint, QStringLiteral("#3070d0")).value("ref").toMap();
        QVERIFY(!ref.isEmpty());
        QQmlEngine engine;
        engine.rootContext()->setContextProperty(QStringLiteral("ThemeBackend"), store_);
        QQmlComponent c(&engine);
        c.setData(qmlHeader() + "QtObject {\n"
                  "property var ref\n"
                  "function pal() { return Theme.paletteColours({ count: 2, pal: ['#c8402a', '#f2ede0'] })[0].toString() }\n"
                  "function end() { return Theme.tintEndColour('#c8402a', 'text').toString() }\n"
                  "function written() { return Theme.tintEndColour('#c8402a', 'text', true).toString() }\n"
                  "function follows() { return Theme.tintEndColour({ colour: '#3070d0', tint: ref }, 'text').toString() }\n"
                  "function code() { return Theme.mediaArtCode }\n"
                  "function preview() { Theme.previewMedia('mediaFilter', { layers: [{ source: 'palette', params: { count: 2, pal: ['#c8402a', '#f2ede0'] } }], on: ['art'] }) }\n"
                  "function done() { Theme.endMediaPreview() }\n"
                  "}", QUrl());
        std::unique_ptr<QObject> o(c.createWithInitialProperties({{"ref", ref}}));
        QVERIFY2(o, qPrintable(c.errorString()));
        const auto call = [&](const char* fn) {
            QVariant r;
            QMetaObject::invokeMethod(o.get(), fn, Q_RETURN_ARG(QVariant, r));
            return r.toString();
        };
        const auto hue = [](const QString& c) { return ThemeFormat::lchOf(ThemeFormat::parseHex(QColor(c).name(QColor::HexArgb))).h; };
        const QString followsBefore = call("follows");
        QCOMPARE(call("pal"), QStringLiteral("#c8402a"));
        QCOMPARE(call("end"), QStringLiteral("#c8402a"));
        call("preview");
        const QString codeBefore = call("code");
        QVERIFY2(codeBefore.contains(QStringLiteral("@c8402a")), qPrintable(codeBefore));
        store_->setAllShift(0, 1, -142, QStringLiteral("shift"));
        for (const char* fn : {"pal", "end", "follows"}) {
            const QString before = std::strcmp(fn, "follows") == 0 ? followsBefore : QStringLiteral("#c8402a");
            const QString now = call(fn);
            QVERIFY2(now != before, fn);
            const double turn = std::fmod(hue(now) - hue(before) + 540.0, 360.0) - 180.0;
            QVERIFY2(std::abs(turn + 142) < 4, qPrintable(QStringLiteral("%1: %2 to %3, %4°").arg(fn, before, now).arg(turn)));
        }
        QCOMPARE(call("written"), QStringLiteral("#c8402a"));
        const QString codeAfter = call("code");
        QVERIFY2(codeAfter != codeBefore && codeAfter.contains(QLatin1Char('@') + call("pal").mid(1)), qPrintable(codeAfter));
        call("done");
        store_->setAllShift(0, 1, 0, QStringLiteral("shift"));
        QCOMPARE(call("pal"), QStringLiteral("#c8402a"));
        store_->deleteTint(tint);
        store_->discard();
        store_->setActive(QStringLiteral("modern"));
    }

    std::unique_ptr<QObject> tileMenu(QQmlEngine& engine) {
        engine.rootContext()->setContextProperty(QStringLiteral("ThemeBackend"), store_);
        QQmlComponent c(&engine);
        c.setData(qmlHeader() + "QtObject {\n"
                  "function rows(id) { return AppearanceDraft.tileRows(id, null, () => {}, false, () => {}) }\n"
                  "function labels(id) { return rows(id).map(r => (r.heading ? '#' : '') + r.label) }\n"
                  "function under(id, head) { const r = rows(id), out = []; let i = r.findIndex(x => x.heading && x.label === head);\n"
                  "  if (i < 0) return out; for (++i; i < r.length && !r[i].heading && !r[i].rule; ++i) out.push(r[i].label); return out }\n"
                  "function act(id, head, label) { const r = rows(id); let i = head ? r.findIndex(x => x.heading && x.label === head) : -1;\n"
                  "  for (++i; i < r.length; ++i) if (r[i].label === label) { r[i].act(); return true } return false }\n"
                  "function glyphs(id) { return rows(id).filter(r => r.glyph === 'revert' && typeof r.glyphAct === 'function').map(r => r.label) }\n"
                  "function revert(id, label) { const r = rows(id).find(x => x.label === label && x.glyph); if (!r) return false; r.glyphAct(); return true }\n"
                  "}", QUrl());
        std::unique_ptr<QObject> o(c.create());
        if (!o) qWarning() << c.errorString();
        return o;
    }
    QStringList call(QObject* o, const char* fn, const QString& id, const QString& head = {}) {
        QVariant r;
        if (head.isNull()) QMetaObject::invokeMethod(o, fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id));
        else QMetaObject::invokeMethod(o, fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id), Q_ARG(QVariant, head));
        return r.toStringList();
    }
    bool revert(QObject* o, const QString& id, const QString& label) {
        QVariant r;
        QMetaObject::invokeMethod(o, "revert", Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id), Q_ARG(QVariant, label));
        return r.toBool();
    }
    bool act(QObject* o, const QString& id, const QString& head, const QString& label) {
        QVariant r;
        QMetaObject::invokeMethod(o, "act", Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, id), Q_ARG(QVariant, head), Q_ARG(QVariant, label));
        return r.toBool();
    }
    static QStringList borderSettingKeys() {
        return {"windowBorder", "windowBorderWidth", "borderSides", "borderLeft", "borderTop", "borderRight", "borderBottom",
                "borderOuterWidth", "borderInnerWidth", "borderSoftOuter", "borderSoftInner", "borderSoftBands", "borderSoftCurve",
                "windowFrame", "borderMaximized", "rowEdge", "rowEdgeWidth", "checkboxBorder"};
    }
    static QStringList borderRoles() {
        return {"border", "borderStrong", "menuRule", "titleButtonBorder", "titleButtonBorderHover", "windowBorder",
                "windowBorderInner", "windowBorderOuter", "windowBorderLight", "checkBoxBorder", "checkBoxInner"};
    }

    void takeBordersFromGel() {
        QVERIFY(store_->partsOfTheme(QStringLiteral("gel")).contains(QStringLiteral("borders")));
        const auto authored = [&] { return store_->authoredSettings(); };
        store_->setActive(QStringLiteral("gel"));
        const QVariantMap gelSet = authored();
        QMap<QString, QString> gelLines;
        for (const QString& r : borderRoles()) gelLines[r] = colourOf(qPrintable(r));
        store_->setActive(QStringLiteral("modern"));
        const QVariantMap before = authored();
        const QVariantMap palBefore = store_->palette();

        store_->endTakeParts(true, QStringLiteral("gel"), {QStringLiteral("borders")});
        const QVariantMap after = authored();
        QStringList moved;
        for (const QString& k : before.keys() + after.keys())
            if (before.value(k) != after.value(k) && !moved.contains(k)) moved << k;
        for (const QString& k : moved) QVERIFY2(borderSettingKeys().contains(k), qPrintable(k));
        for (const QString& k : borderSettingKeys()) QCOMPARE(after.value(k), gelSet.value(k));
        QVERIFY(moved.contains(QStringLiteral("windowFrame")));
        for (const QString& r : borderRoles()) QCOMPARE(colourOf(qPrintable(r)), gelLines.value(r));
        const QVariantMap palAfter = store_->palette();
        for (const QString& k : palBefore.keys() + palAfter.keys()) {
            if (palBefore.value(k) == palAfter.value(k)) continue;
            const QString role = k.section(QLatin1Char('@'), 0, 0).section(QStringLiteral("::"), 0, 0);
            QVERIFY2(k.contains(QStringLiteral("::edge")) || borderRoles().contains(role)
                     || ThemeFormat::roleClass(role) == QLatin1String("Lines")
                     || role == QLatin1String("focusRing"), qPrintable(k));
        }
        QCOMPARE(colourOf("accent"), QColor(palBefore.value("accent").toString()).name(QColor::HexArgb));
        QCOMPARE(store_->editedParts(QStringLiteral("modern")).contains(QStringLiteral("borders")), true);
        store_->discard();
    }
    void tileMenuTakesBorders() {
        QQmlEngine engine;
        auto o = tileMenu(engine);
        QVERIFY(o);
        QVERIFY(call(o.get(), "under", QStringLiteral("gel"), QStringLiteral("Take")).contains(QStringLiteral("Borders")));
        QVERIFY(act(o.get(), QStringLiteral("gel"), QStringLiteral("Take"), QStringLiteral("Borders")));
        QCOMPARE(live("borderSides").toBool(), true);
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        store_->discard();
    }
    void tileMenuUneditedIsUnchanged() {
        QQmlEngine engine;
        auto o = tileMenu(engine);
        QVERIFY(o);
        const QStringList l = call(o.get(), "labels", QStringLiteral("modern"));
        QCOMPARE(l.first(), QStringLiteral("Wear whole theme"));
        QCOMPARE(l.at(1), QStringLiteral("Take parts…"));
        QCOMPARE(l.at(2), QStringLiteral("#Take"));
        QVERIFY(!l.contains(QStringLiteral("Revert")));
        QVERIFY(call(o.get(), "glyphs", QStringLiteral("modern")).isEmpty());
        QCOMPARE(call(o.get(), "labels", QStringLiteral("gel")).first(), QStringLiteral("Wear whole theme"));
        QVERIFY(call(o.get(), "glyphs", QStringLiteral("gel")).isEmpty());
    }
    void tileMenuReverts() {
        QQmlEngine engine;
        auto o = tileMenu(engine);
        QVERIFY(o);
        const QString accent = colourOf("accent");
        const QVariant font = store_->authoredSetting(QStringLiteral("font"));
        store_->setPaletteColor(QStringLiteral("accent"), QStringLiteral("#ff1188"));
        store_->setThemeSetting(QStringLiteral("font"), QStringLiteral("Serif"));
        QVERIFY(store_->dirty());
        QStringList l = call(o.get(), "labels", QStringLiteral("modern"));
        QCOMPARE(l.first(), QStringLiteral("Revert"));
        QVERIFY(!l.contains(QStringLiteral("Wear whole theme")));
        QCOMPARE(call(o.get(), "glyphs", QStringLiteral("modern")), (QStringList{"Colours", "Font"}));
        QCOMPARE(call(o.get(), "under", QStringLiteral("modern"), QStringLiteral("Take")).first(), QStringLiteral("Colours"));
        QCOMPARE(call(o.get(), "labels", QStringLiteral("gel")).first(), QStringLiteral("Wear whole theme"));

        QVERIFY(revert(o.get(), QStringLiteral("modern"), QStringLiteral("Colours")));
        QCOMPARE(colourOf("accent"), accent);
        QCOMPARE(store_->authoredSetting(QStringLiteral("font")).toString(), QStringLiteral("Serif"));
        QCOMPARE(call(o.get(), "glyphs", QStringLiteral("modern")), (QStringList{"Font"}));

        store_->setPaletteColor(QStringLiteral("accent"), QStringLiteral("#ff1188"));
        store_->setThemeSetting(QStringLiteral("windowBorderWidth"), 6);
        store_->setThemeSetting(QStringLiteral("windowRadius"), 11);
        QCOMPARE(call(o.get(), "glyphs", QStringLiteral("modern")), (QStringList{"Colours", "Window", "Borders", "Font"}));
        QVERIFY(revert(o.get(), QStringLiteral("modern"), QStringLiteral("Borders")));
        QCOMPARE(store_->authoredSetting(QStringLiteral("windowBorderWidth")), store_->themeValue(QStringLiteral("windowBorderWidth")));
        QCOMPARE(store_->authoredSetting(QStringLiteral("windowRadius")).toInt(), 11);
        QCOMPARE(colourOf("accent"), QStringLiteral("#ffff1188"));
        QCOMPARE(store_->authoredSetting(QStringLiteral("font")).toString(), QStringLiteral("Serif"));
        QVERIFY(!call(o.get(), "glyphs", QStringLiteral("modern")).contains(QStringLiteral("Borders")));

        QVERIFY(act(o.get(), QStringLiteral("modern"), QString(), QStringLiteral("Revert")));
        QVERIFY(!store_->dirty());
        QCOMPARE(colourOf("accent"), accent);
        QCOMPARE(store_->authoredSetting(QStringLiteral("font")), font);
        QCOMPARE(call(o.get(), "labels", QStringLiteral("modern")).first(), QStringLiteral("Wear whole theme"));
        QVERIFY(store_->canUndo());
        store_->undo();
        QVERIFY(store_->dirty());
        QCOMPARE(colourOf("accent"), QStringLiteral("#ffff1188"));
        QCOMPARE(store_->authoredSetting(QStringLiteral("windowRadius")).toInt(), 11);
        store_->discard();
    }
    void tileMenuRevertsOnItsOwnTileOnly() {
        QQmlEngine engine;
        auto o = tileMenu(engine);
        QVERIFY(o);
        const auto clean = [&](const QString& id) {
            const QStringList l = call(o.get(), "labels", id);
            return l.first() == QLatin1String("Wear whole theme") && !l.contains(QStringLiteral("Revert"))
                   && call(o.get(), "glyphs", id).isEmpty();
        };
        store_->setPaletteColor(QStringLiteral("accent"), QStringLiteral("#ff1188"));
        store_->setThemeSetting(QStringLiteral("font"), QStringLiteral("Serif"));
        store_->setThemeSetting(QStringLiteral("windowBorderWidth"), 6);
        QCOMPARE(call(o.get(), "glyphs", QStringLiteral("modern")), (QStringList{"Colours", "Window", "Borders", "Font"}));
        for (const QString& id : shippedThemes({QStringLiteral("gel"), QStringLiteral("hifi"), QStringLiteral("brutalissimo"), QStringLiteral("swiss")}))
            QVERIFY2(clean(id), qPrintable(id));
        store_->setActive(QStringLiteral("gel"));
        QCOMPARE(store_->editedParts(QStringLiteral("modern")), (QStringList{"palette"}));
        QVERIFY(!store_->dirty());
        QVERIFY(clean(QStringLiteral("modern")));
        QVERIFY(clean(QStringLiteral("gel")));
        store_->setActive(QStringLiteral("modern"));
        QCOMPARE(call(o.get(), "labels", QStringLiteral("modern")).first(), QStringLiteral("Revert"));
        QCOMPARE(call(o.get(), "glyphs", QStringLiteral("modern")), (QStringList{"Colours"}));
        QVERIFY(clean(QStringLiteral("gel")));
        QVERIFY(act(o.get(), QStringLiteral("modern"), QString(), QStringLiteral("Revert")));
        QVERIFY(store_->editedParts(QStringLiteral("modern")).isEmpty());
        QVERIFY(clean(QStringLiteral("modern")));
    }

    void switchBackToIdenticalThemeNotifies() {
        const QVariantMap beforePal = store_->palette();
        const QVariantMap beforeSet = store_->settings();
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        QCOMPARE(store_->activeName(), QStringLiteral("Modern"));
        QCOMPARE(store_->activeBuiltIn(), true);

        QSignalSpy themeMoved(store_, &ThemeStore::themeChanged);
        QSignalSpy presetsMoved(store_, &ThemeStore::presetsChanged);
        const QString copyId = store_->saveThemeAs(QStringLiteral("Modern 2"), {{QStringLiteral("mode"), store_->drawnKind()}});
        QVERIFY(!copyId.isEmpty());
        QVERIFY(copyId != QLatin1String("modern"));
        QCOMPARE(store_->activeId(), copyId);
        QCOMPARE(store_->activeName(), QStringLiteral("Modern 2"));
        QCOMPARE(store_->activeBuiltIn(), false);
        QCOMPARE(store_->palette(), beforePal);
        QCOMPARE(store_->settings(), beforeSet);
        QVERIFY(themeMoved.count() > 0);
        QVERIFY(presetsMoved.count() > 0);

        themeMoved.clear();
        presetsMoved.clear();
        store_->setActive(QStringLiteral("modern"));
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        QCOMPARE(store_->activeName(), QStringLiteral("Modern"));
        QCOMPARE(store_->activeBuiltIn(), true);
        QVERIFY(themeMoved.count() > 0);
        QVERIFY(presetsMoved.count() > 0);

        themeMoved.clear();
        presetsMoved.clear();
        store_->setActive(copyId);
        QCOMPARE(store_->activeId(), copyId);
        QCOMPARE(store_->activeName(), QStringLiteral("Modern 2"));
        QCOMPARE(store_->activeBuiltIn(), false);
        QVERIFY(themeMoved.count() > 0);
        QVERIFY(presetsMoved.count() > 0);

        themeMoved.clear();
        presetsMoved.clear();
        store_->deleteTheme(copyId);
        QCOMPARE(store_->activeId(), QStringLiteral("modern"));
        QCOMPARE(store_->activeName(), QStringLiteral("Modern"));
        QCOMPARE(store_->activeBuiltIn(), true);
        QVERIFY(themeMoved.count() > 0);
        QVERIFY(presetsMoved.count() > 0);
    }

    void transparentTintEnablesGlassBlur() {
        store_->setActive(QStringLiteral("modern"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        store_->pickTransparency(QStringLiteral("solid"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));

        store_->previewTintEdit(QStringLiteral("ground"), {{QStringLiteral("colour"), QStringLiteral("#800f0f0f")}});
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        store_->endPreview();
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));

        store_->setTintEdit(QStringLiteral("ground"), {{QStringLiteral("colour"), QStringLiteral("#800f0f0f")}});
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        settings_->uiSet(QStringLiteral("blurMode"), QStringLiteral("always"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("always"));
        settings_->uiSet(QStringLiteral("transparencyEffects"), false);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        settings_->uiSet(QStringLiteral("transparencyEffects"), true);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("always"));
        store_->setThemeSetting(QStringLiteral("blur"), false);
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->discard();
        settings_->uiSet(QStringLiteral("blurMode"), QStringLiteral("focus"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));

        const QVariantList halfLayer{QVariantMap{{QStringLiteral("opacity"), 0.5}}};
        store_->previewTintEdit(QStringLiteral("ground"), {{QStringLiteral("layers"), halfLayer}});
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        store_->endPreview();
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->setTintEdit(QStringLiteral("ground"), {{QStringLiteral("layers"), halfLayer}});
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("focus"));
        store_->discard();
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));

        store_->pickTransparency(QStringLiteral("clear"));
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->previewTintEdit(QStringLiteral("ground"), {{QStringLiteral("colour"), QStringLiteral("#800f0f0f")}});
        QCOMPARE(live("glassBlur").toString(), QStringLiteral("off"));
        store_->endPreview();
        store_->pickTransparency(QStringLiteral("solid"));
    }

    void desktopPresetModeAndAdvancedEffectsAndOwnKeys() {
        store_->setActive(QStringLiteral("modern"));
        store_->setColourMode(QStringLiteral("auto"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("dark"));
        const QString userTheme = store_->saveThemeAs(QStringLiteral("Parity User"), {});
        QVERIFY(!userTheme.isEmpty());
        QCOMPARE(store_->activeId(), userTheme);

        const QString pid = store_->saveColourPreset(QStringLiteral("Desk"), QStringLiteral("desktop"));
        QVERIFY(!pid.isEmpty());
        auto modeOf = [&](const QString& id) {
            for (const QVariant& v : store_->colourPresets())
                if (v.toMap().value("id").toString() == id) return v.toMap().value("mode").toString();
            return QString();
        };
        QCOMPARE(modeOf(pid), QStringLiteral("desktop"));
        QCOMPARE(store_->lightPick(), pid);
        QCOMPARE(store_->darkPick(), pid);
        store_->setPresetMode(pid, QStringLiteral("light"));
        QCOMPARE(modeOf(pid), QStringLiteral("light"));
        store_->setPresetMode(pid, QStringLiteral("desktop"));
        QCOMPARE(modeOf(pid), QStringLiteral("desktop"));
        QCOMPARE(store_->lightPick(), pid);
        QCOMPARE(store_->darkPick(), pid);

        store_->setRecordAdvanced(true);
        store_->setPaletteColor(QStringLiteral("accent"), QStringLiteral("#112233"));
        store_->setPaletteColor(QStringLiteral("border"), QStringLiteral("#445566"));
        store_->setRecordAdvanced(false);
        const QVariantList adv0 = store_->advancedEntries();
        QVERIFY(!adv0.isEmpty());
        const int idx = adv0.last().toMap().value("index").toInt();
        store_->setAdvancedWhen(idx, QVariantMap{{QStringLiteral("mode"), QStringLiteral("dark")},
                                                 {QStringLiteral("effects"), false}}, adv0.last().toMap());
        const QVariantMap afterWhen = store_->advancedEntries().at(idx).toMap();
        QCOMPARE(afterWhen.value("when").toMap().value("mode").toString(), QStringLiteral("dark"));
        QCOMPARE(afterWhen.value("when").toMap().value("effects").toBool(), false);
        const QString firstPtr = afterWhen.value("set").toMap().keys().first();
        const int beforeCount = afterWhen.value("set").toMap().size();
        store_->removeAdvancedPointer(idx, QStringLiteral("set"), firstPtr, afterWhen);
        if (beforeCount > 1) {
            const QVariantMap afterRm = store_->advancedEntries().at(idx).toMap();
            QCOMPARE(afterRm.value("set").toMap().size(), beforeCount - 1);
            QVERIFY(!afterRm.value("set").toMap().contains(firstPtr));
        } else {
            QCOMPARE(store_->advancedEntries().size(), adv0.size() - 1);
        }

        store_->setPaletteColor(QStringLiteral("own.panelGlow"), QStringLiteral("#3366ff"));
        QVERIFY(store_->ownKeys().contains(QStringLiteral("own.panelGlow")));
        QVERIFY(store_->renameOwnKey(QStringLiteral("own.panelGlow"), QStringLiteral("own.deckGlow")));
        QVERIFY(!store_->ownKeys().contains(QStringLiteral("own.panelGlow")));
        QVERIFY(store_->ownKeys().contains(QStringLiteral("own.deckGlow")));
        store_->removeOwnKey(QStringLiteral("own.deckGlow"));
        QVERIFY(!store_->ownKeys().contains(QStringLiteral("own.deckGlow")));

        store_->deleteTheme(userTheme);
    }
};

QTEST_MAIN(TestThemePresetsStore)
#include "tst_themepresetsstore.moc"
