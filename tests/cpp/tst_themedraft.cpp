#include <QtTest>
#include <QSignalSpy>
#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonArray>
#include <QJsonObject>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QTemporaryDir>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemeAssets.h"
#include "ThemeStore.h"

// The draft: every look edit is an edit of the active theme, Save keeps it,
// a switch drops it, Export carries it; size and behaviour are never in it.
// A real ThemeStore over a temp MELO_CONFIG_DIR.
class TestThemeDraft : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    QString themes() const { return dir_.path() + "/themes"; }
    static QJsonObject read(const QString& path) {
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) return {};
        const QByteArray bytes = f.readAll();
        // an export is an archive; read its theme.json
        return ThemeAssets::looksLikeArchive(bytes) ? ThemeAssets::readArchive(bytes).theme
                                                    : QJsonDocument::fromJson(bytes).object();
    }
    static void write(const QString& path, const QJsonObject& o) {
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(o).toJson());
    }
    static QJsonObject theme(const QString& id, const QJsonObject& settings) {
        return QJsonObject{{"version", ThemeFormat::kThemeVersion}, {"id", id}, {"name", id},
                           {"palette", QJsonObject{{"window", "#101010"}, {"text", "#eeeeee"}}},
                           {"settings", settings}};
    }
    static constexpr const char* kEditorKeys[] = { "radii", "typeRamp", "tabularFigures", "motion", "focusRingWidth",
        "focusRingOffset", "toggleTrackHeight", "toggleKnobSize", "menuRowHeight", "selectedWeight", "tabLineHeight",
        "tabLineInset", "tabLineRadius", "inputFocus", "pageActions" };
    QVariant live(const char* key) const { return store_->settings().value(QLatin1String(key)); }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QVERIFY(QDir().mkpath(themes()));
        write(themes() + "/bare.json", theme("bare", {}));
        write(themes() + "/sized.json", theme("sized", {{"uiScale", 0.8}, {"fadeMode", "fade"},
                                                        {"cardArtCorners", "square"}}));
        write(themes() + "/probed.json", theme("probed", {{"x-probe", 7}, {"probeUnknown", 3}}));
        write(themes() + "/radii.json", theme("radii", {{"radii", QJsonObject{{"card", 4}, {"medium", 5}}}}));
        // a theme of its own per editor key and test: the store reads the folder once
        for (const char* k : kEditorKeys) {
            write(themes() + "/e-" + QLatin1String(k) + ".json", theme(QStringLiteral("e-") + QLatin1String(k), {}));
            write(themes() + "/u-" + QLatin1String(k) + ".json", theme(QStringLiteral("u-") + QLatin1String(k), {}));
        }
        {
            QJsonObject t = theme("shadowed", {});
            QJsonObject pal = t["palette"].toObject();
            pal["card::shadow"] = QJsonObject{{"layers", QJsonArray{QJsonObject{{"dy", 2}, {"blur", 4}, {"colour", "#40000000"}}}}};
            t["palette"] = pal;
            write(themes() + "/shadowed.json", t);
        }
        write(themes() + "/ramp.json", theme("ramp", {{"typeRamp", QJsonObject{{"body", QJsonObject{{"size", 14}}}}},
                                                      {"tabularFigures", true}, {"fontWeight", 900}}));
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
    }

    void anEditToAMissingPartIsAnEdit() {
        store_->setActive(QStringLiteral("bare"));
        QCOMPARE(store_->activeId(), QStringLiteral("bare"));
        QVERIFY(!store_->dirty());
        store_->setThemeSetting(QStringLiteral("cardArtCorners"), QStringLiteral("round"));
        QVERIFY(store_->dirty());
        QVERIFY(store_->partDirty(QStringLiteral("controls")));
    }

    void saveAddsThePart() {
        QVERIFY(store_->saveActive());
        QVERIFY(!store_->dirty());
        const QJsonObject f = read(themes() + "/bare.json");
        QCOMPARE(f["settings"].toObject()["cardArtCorners"].toString(), QStringLiteral("round"));
        QVERIFY(store_->partsOfTheme(QStringLiteral("bare")).contains(QStringLiteral("controls")));
    }

    void exportLiveCarriesTheEdit() {
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#ff0000"));
        store_->setThemeSetting(QStringLiteral("glassContrast"), 1.4);
        QVERIFY(store_->dirty());
        const QString path = dir_.path() + "/live.melotheme";
        QVERIFY(store_->exportLive(path));
        const QJsonObject f = read(path);
        QCOMPARE(f["palette"].toObject()["text"].toString(), QStringLiteral("#ff0000"));
        QCOMPARE(f["settings"].toObject()["glassContrast"].toDouble(), 1.4);
        // the saved file is untouched and it imports
        QCOMPARE(read(themes() + "/bare.json")["palette"].toObject()["text"].toString(), QStringLiteral("#eeeeee"));
        QVERIFY(!store_->importTheme(path).isEmpty());
    }

    void exportLiveCarriesAnArrangedBar() {
        QVariantMap doc = store_->layoutDoc(QStringLiteral("rows"));
        doc["height"] = 99;
        store_->setLayoutOverride(QStringLiteral("barMain"), doc);
        QVERIFY(store_->dirty());
        const QString path = dir_.path() + "/live-bar.melotheme";
        QVERIFY(store_->exportLive(path));
        const QJsonObject f = read(path);
        const QString lid = f["settings"].toObject()["barMain"].toString();
        QCOMPARE(f["bars"].toObject()[lid].toObject()["doc"].toObject()["height"].toInt(), 99);
    }

    void aSwitchLeavesNoEditBehind() {
        store_->setActive(QStringLiteral("sized"));
        QVERIFY(!store_->dirty());
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barMain")));
        QCOMPARE(live("cardArtCorners").toString(), QStringLiteral("square"));
        store_->setActive(QStringLiteral("bare"));
        QCOMPARE(live("cardArtCorners").toString(), QStringLiteral("round"));
        // glassContrast was an edit on bare, never saved: the default again
        store_->setActive(QStringLiteral("sized"));
        QCOMPARE(live("glassContrast").toDouble(), 1.0);
        QVERIFY(!store_->dirty());
    }

    // An arrangement's edit, undo, redo and clear each tell what draws a slot once,
    // and never re-key the themes' tiles: themesChanged costs 90 ms a scrub change
    void anArrangementMovesTheLayoutsNotTheThemes() {
        store_->setActive(QStringLiteral("bare"));
        const QString slot = QStringLiteral("barNp");
        QSignalSpy themes(store_, &ThemeStore::themesChanged), layouts(store_, &ThemeStore::layoutsChanged);
        const int gen = store_->layoutsGen();
        QVariantMap doc = store_->layoutDoc(QStringLiteral("centre"));
        doc["centreScrub"] = QStringLiteral("edge");
        store_->setLayoutOverride(slot, doc);
        QVERIFY(store_->hasLayoutOverride(slot));
        QCOMPARE(layouts.count(), 1); QCOMPARE(store_->layoutsGen(), gen + 1);
        doc["centreScrub"] = QStringLiteral("under");
        store_->setLayoutOverride(slot, doc);
        QCOMPARE(layouts.count(), 2);
        store_->undo();
        QCOMPARE(store_->layoutOverride(slot).value(QStringLiteral("centreScrub")).toString(), QStringLiteral("edge"));
        QCOMPARE(layouts.count(), 3);
        store_->redo();
        QCOMPARE(store_->layoutOverride(slot).value(QStringLiteral("centreScrub")).toString(), QStringLiteral("under"));
        QCOMPARE(layouts.count(), 4);
        store_->clearLayoutOverride(slot);
        QVERIFY(!store_->hasLayoutOverride(slot));
        QCOMPARE(layouts.count(), 5);
        store_->clearLayoutOverride(slot);   // nothing to clear moves nothing
        QCOMPARE(layouts.count(), 5);
        QCOMPARE(themes.count(), 0);
        store_->discard();
    }

    // An arranged bar identical to its layout is no edit.
    void anIdenticalArrangementIsNoEdit() {
        store_->setActive(QStringLiteral("bare"));
        const QString slot = QStringLiteral("barMain");
        store_->setLayoutOverride(slot, store_->layoutDoc(QStringLiteral("rows")));
        QVERIFY(!store_->hasLayoutOverride(slot));
        QVERIFY(!store_->layoutSlotDirty(slot));
        QVERIFY(!store_->dirty());
        store_->clearLayoutOverride(slot);
    }

    // Player's Theme's own drops the arranged bars along with the slot keys.
    void discardingThePlayerDropsArrangedBars() {
        store_->setActive(QStringLiteral("bare"));
        QVariantMap doc = store_->layoutDoc(QStringLiteral("rows"));
        doc["height"] = 99;
        store_->setLayoutOverride(QStringLiteral("barNp"), doc);
        store_->setThemeSetting(QStringLiteral("barMini"), QStringLiteral("strip"));
        QVERIFY(store_->partDirty(QStringLiteral("player")));
        store_->discardPart(QStringLiteral("player"));
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barNp")));
        QVERIFY(!store_->partDirty(QStringLiteral("player")));
        QVERIFY(!store_->dirty());
    }

    // Reset: the theme's own layout for one slot, in one undo step.
    void resettingASlotIsOneStep() {
        store_->setActive(QStringLiteral("bare"));
        const QString slot = QStringLiteral("barMain");
        QVERIFY(!store_->layoutSlotDirty(slot));
        store_->setSlotLayout(slot, QStringLiteral("strip"));
        QVERIFY(store_->layoutSlotDirty(slot));
        QVariantMap doc = store_->layoutDoc(QStringLiteral("strip"));
        doc["height"] = 61;
        store_->setLayoutOverride(slot, doc);
        QVERIFY(store_->hasLayoutOverride(slot));
        store_->resetLayoutSlot(slot);
        QVERIFY(!store_->hasLayoutOverride(slot));
        QVERIFY(!store_->layoutSlotDirty(slot));
        QCOMPARE(live("barMain").toString(), QStringLiteral("rows"));
        store_->undo();
        QVERIFY(store_->hasLayoutOverride(slot));
        QCOMPARE(live("barMain").toString(), QStringLiteral("strip"));
        store_->resetLayoutSlot(slot);
        QVERIFY(!store_->dirty());
    }

    // a pick of what the slot already draws is no undo step
    void anUnchangedSlotPickIsNoStep() {
        store_->setActive(QStringLiteral("bare"));
        const QString slot = QStringLiteral("barMain");
        store_->setThemeSetting(QStringLiteral("cardArtCorners"), QStringLiteral("round"));
        QVERIFY(store_->canUndo());
        store_->resetLayoutSlot(slot);
        store_->setSlotLayout(slot, QStringLiteral("rows"));
        store_->undo();
        QVERIFY(!store_->dirty());   // the one undo took the corners edit, not an empty step
    }

    void sizeAndBehaviourAreNotTheTheme() {
        store_->setThemeSetting(QStringLiteral("uiScale"), 1.3);
        store_->setThemeSetting(QStringLiteral("fadeMode"), QStringLiteral("off"));
        QVERIFY(!store_->dirty());
        store_->setActive(QStringLiteral("bare"));
        store_->setActive(QStringLiteral("sized"));
        QCOMPARE(live("uiScale").toDouble(), 1.3);
        QCOMPARE(live("fadeMode").toString(), QStringLiteral("off"));
        QVERIFY(!store_->partsOfTheme(QStringLiteral("sized")).contains(QStringLiteral("size")));
    }

    // an x- key reaches the drawn settings, from the theme and from ui; another unknown key does not
    void anXKeyReachesTheDrawnSettings() {
        store_->setActive(QStringLiteral("probed"));
        QCOMPARE(live("x-probe").toInt(), 7);
        QVERIFY(!store_->settings().contains(QStringLiteral("probeUnknown")));
        settings_->uiSet(QStringLiteral("x-probe"), 9);
        QTRY_COMPARE(live("x-probe").toInt(), 9);
        settings_->uiApply({}, {QStringLiteral("x-probe")});
        QTRY_COMPARE(live("x-probe").toInt(), 7);
        store_->setActive(QStringLiteral("bare"));
        QVERIFY(!store_->settings().contains(QStringLiteral("x-probe")));
    }

    // radii is the window part's; a theme without it draws none, so no tile key moves
    void radiiReachTheDrawnSettings() {
        store_->setActive(QStringLiteral("radii"));
        const QVariantMap r = live("radii").toMap();
        QCOMPARE(r.value("card").toInt(), 4);
        QCOMPARE(r.value("medium").toInt(), 5);
        QVERIFY(store_->partsOfTheme(QStringLiteral("radii")).contains(QStringLiteral("window")));
        store_->setActive(QStringLiteral("bare"));
        QVERIFY(!store_->settings().contains(QStringLiteral("radii")));
    }

    // typeRamp and tabularFigures are the type part's; a theme without them draws none
    void typeRampReachesTheDrawnSettings() {
        store_->setActive(QStringLiteral("ramp"));
        QCOMPARE(live("typeRamp").toMap().value("body").toMap().value("size").toInt(), 14);
        QCOMPARE(live("tabularFigures").toBool(), true);
        QCOMPARE(live("fontWeight").toInt(), 900);
        QVERIFY(store_->partsOfTheme(QStringLiteral("ramp")).contains(QStringLiteral("type")));
        store_->setActive(QStringLiteral("bare"));
        QVERIFY(!store_->settings().contains(QStringLiteral("typeRamp")));
        QVERIFY(!store_->settings().contains(QStringLiteral("tabularFigures")));
    }

    // each key an editor row writes is an edit, and Save puts it in its part
    void editorKeysSaveIntoTheirParts_data() {
        QTest::addColumn<QString>("key");
        QTest::addColumn<QVariant>("value");
        QTest::addColumn<QString>("part");
        QTest::newRow("radii") << "radii" << QVariant(QVariantMap{{"card", 12}}) << "window";
        QTest::newRow("typeRamp") << "typeRamp" << QVariant(QVariantMap{{"body", QVariantMap{{"size", 13}}}}) << "type";
        QTest::newRow("tabularFigures") << "tabularFigures" << QVariant(true) << "type";
        QTest::newRow("motion") << "motion" << QVariant(QVariantMap{{"fast", 90}}) << "controls";
        QTest::newRow("focusRingWidth") << "focusRingWidth" << QVariant(3) << "controls";
        QTest::newRow("focusRingOffset") << "focusRingOffset" << QVariant(2) << "controls";
        QTest::newRow("toggleTrackHeight") << "toggleTrackHeight" << QVariant(14) << "controls";
        QTest::newRow("toggleKnobSize") << "toggleKnobSize" << QVariant(10) << "controls";
        QTest::newRow("menuRowHeight") << "menuRowHeight" << QVariant(32) << "controls";
        QTest::newRow("selectedWeight") << "selectedWeight" << QVariant("bold") << "controls";
        QTest::newRow("tabLineHeight") << "tabLineHeight" << QVariant(3) << "controls";
        QTest::newRow("tabLineInset") << "tabLineInset" << QVariant(4) << "controls";
        QTest::newRow("tabLineRadius") << "tabLineRadius" << QVariant(1) << "controls";
        QTest::newRow("inputFocus") << "inputFocus" << QVariant("ring") << "controls";
        QTest::newRow("pageActions") << "pageActions" << QVariant("primary") << "controls";
    }
    void editorKeysSaveIntoTheirParts() {
        QFETCH(QString, key);
        QFETCH(QVariant, value);
        QFETCH(QString, part);
        const QString id = QStringLiteral("e-") + key;
        store_->setActive(id);
        QVERIFY(!store_->dirty());
        store_->setThemeSetting(key, value);
        QVERIFY(store_->dirty());
        QVERIFY(store_->partDirty(part));
        QVERIFY(store_->saveActive());
        const QJsonObject s = read(themes() + "/" + id + ".json")["settings"].toObject();
        QCOMPARE(s.value(key).toVariant(), QJsonValue::fromVariant(value).toVariant());
        QVERIFY(store_->partsOfTheme(id).contains(part));
    }
    // a key put back to unset is no edit, and Save writes nothing for it
    void anUnsetKeyPutBackIsNoEdit_data() { editorKeysSaveIntoTheirParts_data(); }
    void anUnsetKeyPutBackIsNoEdit() {
        QFETCH(QString, key);
        QFETCH(QVariant, value);
        const QString id = QStringLiteral("u-") + key;
        store_->setActive(id);
        const QVariant before = store_->authoredSetting(key);
        store_->setThemeSetting(key, value);
        store_->setThemeSetting(key, store_->themeValue(key));
        QVERIFY(!store_->dirty());
        QCOMPARE(store_->authoredSetting(key), before);
        store_->setThemeSetting(QStringLiteral("cardArtCorners"), QStringLiteral("round"));
        QVERIFY(store_->saveActive());
        const QJsonObject s = read(themes() + "/" + id + ".json")["settings"].toObject();
        QVERIFY2(!s.contains(key), QJsonDocument(s).toJson(QJsonDocument::Compact).constData());
    }

    // null on a key the theme sets is an edit of it, kept as an override
    void nullOnASetKeyStaysAnOverride() {
        store_->setActive(QStringLiteral("sized"));
        QVERIFY(!store_->dirty());
        store_->setThemeSetting(QStringLiteral("cardArtCorners"), QVariant());
        QVERIFY(settings_->uiHas(QStringLiteral("cardArtCorners")));
        QVERIFY(store_->dirty());
        store_->setActive(QStringLiteral("bare"));
        store_->setActive(QStringLiteral("sized"));
    }
    // a key only the defaults set is left as written
    void nullOnADefaultsKeyIsLeftAlone() {
        store_->setActive(QStringLiteral("u-radii"));
        store_->setThemeSetting(QStringLiteral("glassContrast"), QVariant());
        QVERIFY(settings_->uiHas(QStringLiteral("glassContrast")));
        store_->setActive(QStringLiteral("bare"));
    }
    // a shadow of no layers is "none" and ends the chain; null drops the edit
    void aShadowOfNoLayersIsNone() {
        store_->setActive(QStringLiteral("shadowed"));
        auto layers = [this](const char* k) { return store_->palette().value(QLatin1String(k)).toMap().value("layers").toList().size(); };
        QCOMPARE(layers("card::shadow"), 1);
        store_->setNode(QStringLiteral("card"), {}, QStringLiteral("shadow"), QVariantMap{{"layers", QVariantList{}}});
        QCOMPARE(layers("card::shadow"), 0);
        QCOMPARE(layers("cardHover::shadow"), 0);
        // a null override removes the key it names: here, the theme's own shadow
        store_->setNode(QStringLiteral("card"), {}, QStringLiteral("shadow"), QVariant());
        QVERIFY(!store_->palette().contains(QStringLiteral("card::shadow")));
        // dropping the edit gives the theme's back
        store_->discardRoles({QStringLiteral("card::shadow")}, false);
        QCOMPARE(layers("card::shadow"), 1);
        QVERIFY(!store_->dirty());
        store_->setActive(QStringLiteral("bare"));
    }

    // ownSettingKeys names what the theme or ui sets, not what the defaults fill
    void ownKeysAreTheThemesAndUis() {
        store_->setActive(QStringLiteral("sized"));
        const QVariantMap own = store_->ownSettingKeys();
        QVERIFY(own.value(QStringLiteral("cardArtCorners")).toBool());
        QVERIFY(!own.contains(QStringLiteral("tabHeight")));
        QVERIFY(store_->settings().contains(QStringLiteral("tabHeight")));
        settings_->uiSet(QStringLiteral("tabHeight"), 30);
        QTRY_VERIFY(store_->ownSettingKeys().value(QStringLiteral("tabHeight")).toBool());
        settings_->uiApply({}, {QStringLiteral("tabHeight")});
        QTRY_VERIFY(!store_->ownSettingKeys().contains(QStringLiteral("tabHeight")));
    }

    void saveAsWritesWhatIsOnScreen() {
        store_->setActive(QStringLiteral("bare"));
        store_->setPaletteColor(QStringLiteral("window"), QStringLiteral("#203040"));
        const QString id = store_->saveThemeAs(QStringLiteral("bare 2"), {});
        QVERIFY(!id.isEmpty());
        QCOMPARE(store_->activeId(), id);
        QVERIFY(!store_->dirty());
        const QJsonObject f = read(themes() + "/" + id + ".json");
        QCOMPARE(f["palette"].toObject()["window"].toString(), QStringLiteral("#203040"));
        QVERIFY(!f["settings"].toObject().contains("uiScale"));
        QVERIFY(!f["settings"].toObject().contains("fadeMode"));
    }

    // a rename keeps the id, the file, the worn theme and its unsaved edits
    void renameKeepsTheWornThemeAndItsEdits() {
        store_->setActive(QStringLiteral("sized"));
        store_->setPaletteColor(QStringLiteral("text"), QStringLiteral("#00ff00"));
        QVERIFY(store_->dirty());
        store_->renameTheme(QStringLiteral("sized"), QStringLiteral("  Renamed  "));
        QCOMPARE(store_->activeId(), QStringLiteral("sized"));
        QCOMPARE(store_->activeName(), QStringLiteral("Renamed"));
        QVERIFY(store_->dirty());
        const QJsonObject f = read(themes() + "/sized.json");
        QCOMPARE(f["name"].toString(), QStringLiteral("Renamed"));
        QCOMPARE(f["palette"].toObject()["text"].toString(), QStringLiteral("#eeeeee"));
        bool listed = false;
        for (const QVariant& t : store_->themes())
            if (t.toMap()["id"] == "sized") listed = t.toMap()["name"] == "Renamed";
        QVERIFY(listed);
        store_->renameTheme(QStringLiteral("sized"), QStringLiteral(" "));
        QCOMPARE(store_->activeName(), QStringLiteral("Renamed"));
        store_->discard();
    }

    // QML bindings hear themesChanged before C++ connections: the list they read is already new
    void aBindingReadsTheRenamedList() {
        QQmlEngine engine;
        QQmlComponent c(&engine);
        c.setData("import QtQml\nQtObject { property var store\n"
                  "readonly property string n: store ? store.themes.filter(t => t.id === 'bare')[0].name : '' }",
                  QUrl());
        std::unique_ptr<QObject> o(c.createWithInitialProperties({{"store", QVariant::fromValue(store_)}}));
        QVERIFY2(o, qPrintable(c.errorString()));
        QCOMPARE(o->property("n").toString(), QStringLiteral("bare"));
        store_->renameTheme(QStringLiteral("bare"), QStringLiteral("Bound"));
        QCOMPARE(o->property("n").toString(), QStringLiteral("Bound"));
    }
};

QTEST_MAIN(TestThemeDraft)
#include "tst_themedraft.moc"
