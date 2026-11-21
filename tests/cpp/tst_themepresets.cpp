#include <QtTest>
#include <QJsonArray>
#include <QJsonObject>
#include "ThemePresets.h"

// Wearing a preset: JSON Pointer edits, a colour preset's tints and refs,
// a transparency preset's settings keys, advanced entries and their `when`.
class TestThemePresets : public QObject {
    Q_OBJECT

    static QJsonObject themeWith(const QJsonObject& presets) {
        return QJsonObject{
            {"version", 12}, {"id", "t"}, {"name", "T"},
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"colour", "#000000"}}}},
            {"palette", QJsonObject{{"hover", "#222222"},
                                    {"text", QJsonObject{{"colour", "#eeeeee"}}},
                                    {"card", QJsonObject{{"layers", QJsonArray{QJsonObject{{"kind", "a"}}}}}},
                                    {"player", QJsonObject{{"layers", QJsonArray{QJsonObject{{"kind", "p0"}},
                                                                                 QJsonObject{{"kind", "p1"}}}}}}}},
            {"settings", QJsonObject{{"fontWeight", 400},
                                     {"opacity", QJsonObject{{"window", 1.0}, {"card", 0.65}}}}},
            {"presets", presets}};
    }

private slots:
    void pointerRoundTrip() {
        QJsonObject doc{{"a", QJsonObject{{"b", QJsonArray{1, 2}}}}};
        QCOMPARE(ThemePresets::pointerGet(doc, "/a/b/1").toInt(), 2);
        QVERIFY(ThemePresets::pointerGet(doc, "/a/x/y").isUndefined());
        QVERIFY(ThemePresets::pointerGet(doc, "/a/b/5").isUndefined());

        QVERIFY(ThemePresets::pointerAdd(doc, "/a/b/-", 3));
        QVERIFY(ThemePresets::pointerAdd(doc, "/a/b/0", 0));
        QCOMPARE(doc["a"].toObject()["b"].toArray(), (QJsonArray{0, 1, 2, 3}));

        QVERIFY(ThemePresets::pointerSet(doc, "/a/b/1", 10));
        QVERIFY(ThemePresets::pointerSet(doc, "/n/m", "deep"));   // creates /n
        QCOMPARE(doc["n"].toObject()["m"].toString(), QString("deep"));

        QVERIFY(ThemePresets::pointerSet(doc, "/k~1ey/x~0y", true));
        QVERIFY(doc["k/ey"].toObject()["x~y"].toBool());
        QVERIFY(ThemePresets::pointerGet(doc, "/k~1ey/x~0y").toBool());

        QVERIFY(ThemePresets::pointerRemove(doc, "/a/b/0"));
        QCOMPARE(doc["a"].toObject()["b"].toArray(), (QJsonArray{10, 2, 3}));
        QVERIFY(ThemePresets::pointerRemove(doc, "/n"));
        QVERIFY(!doc.contains("n"));
        QVERIFY(!ThemePresets::pointerRemove(doc, "/n"));
    }

    void coloursSetTintAndRefs() {
        QJsonObject theme{
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"colour", "#000000"}}}},
            {"palette", QJsonObject{{"hover", "#222222"},
                                    {"player", QJsonObject{{"params", QJsonObject{{"tints", QJsonArray{QJsonValue()}}}}}}}},
            {"settings", QJsonObject{{"fontWeight", 400}}}};
        const QJsonObject preset{
            {"tints", QJsonObject{{"ground", "#101010"}}},
            {"refs", QJsonObject{
                {"/hover", QJsonObject{{"id", "ground"}, {"l", 0.1}, {"c", 1}, {"h", 0}}},
                {"/player/params/tints/0", QJsonObject{{"id", "ground"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}};
        const QJsonObject out = ThemePresets::withColours(theme, preset);
        QCOMPARE(out["tints"].toArray()[0].toObject()["colour"].toString(), QString("#101010"));
        const QJsonObject hover = out["palette"].toObject()["hover"].toObject();
        QCOMPARE(hover["tint"].toObject()["l"].toDouble(), 0.1);
        QCOMPARE(hover["colour"].toString(), QString("#222222"));
        const QJsonObject stop = out["palette"].toObject()["player"].toObject()["params"].toObject()
                                     ["tints"].toArray()[0].toObject();
        QCOMPARE(stop["id"].toString(), QString("ground"));
        QVERIFY(!stop.contains("tint"));
        QCOMPARE(out["settings"], theme["settings"]);
    }

    void coloursSetShiftOnlyWhenGiven() {
        const QJsonObject theme{{"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"colour", "#000000"}},
                                                    QJsonObject{{"id", "ink"}, {"colour", "#ffffff"}}}},
                                {"shift", QJsonObject{{"l", 0.1}}}};
        const QJsonObject shift{{"l", 0.05}, {"c", 1}, {"h", 0}};
        const QJsonObject preset{{"tints", QJsonObject{
            {"ground", QJsonObject{{"colour", "#111111"}, {"shift", shift}}}, {"ink", "#eeeeee"}}}};
        const QJsonObject out = ThemePresets::withColours(theme, preset);
        const QJsonArray tints = out["tints"].toArray();
        QCOMPARE(tints[0].toObject()["colour"].toString(), QString("#111111"));
        QCOMPARE(tints[0].toObject()["shift"].toObject(), shift);
        QCOMPARE(tints[1].toObject()["colour"].toString(), QString("#eeeeee"));
        QVERIFY(!tints[1].toObject().contains("shift"));
        QCOMPARE(out["shift"], theme["shift"]);   // All colours stays
    }

    // a preset's tints are a merge patch by id: null takes one away, a named one is added
    void coloursTakeAwayAndAddTints() {
        const QJsonObject theme{{"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "system:window"}},
                                                    QJsonObject{{"id", "desktop-base"}, {"name", "Desktop base"}, {"colour", "system:base"}}}}};
        const QJsonObject dark{{"tints", QJsonObject{{"ground", "#0f0f0f"}, {"desktop-base", QJsonValue::Null},
                                                     {"extra", QJsonObject{{"name", "Brass"}, {"colour", "#c9761a"}}},
                                                     {"nameless", "#123456"}}}};
        const QJsonArray tints = ThemePresets::withColours(theme, dark)["tints"].toArray();
        QCOMPARE(tints.size(), 2);
        QCOMPARE(tints[0].toObject()["colour"].toString(), QString("#0f0f0f"));
        QCOMPARE(tints[1].toObject(), (QJsonObject{{"id", "extra"}, {"name", "Brass"}, {"colour", "#c9761a"}}));
    }

    // Save over a preset that takes a tint away: the theme loses it, the others add it back
    void wornAsOwnGivesTakenTintsBack() {
        const QJsonObject base{{"id", "desktop-base"}, {"name", "Desktop base"}, {"colour", "system:base"}};
        QJsonObject theme{
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "system:window"}}, base}},
            {"palette", QJsonObject{{"chrome", QJsonObject{{"colour", "#151515"}, {"tint", QJsonObject{{"id", "desktop-base"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}}},
            {"presets", QJsonObject{{"colours", QJsonArray{
                QJsonObject{{"id", "system"}, {"tints", QJsonObject{{"ground", "system:window"}, {"desktop-base", "system:base"}}}},
                QJsonObject{{"id", "dark"}, {"tints", QJsonObject{{"ground", "#0f0f0f"}, {"desktop-base", QJsonValue::Null}}},
                            {"refs", QJsonObject{{"/chrome", QJsonObject{{"id", "ground"}, {"l", 0.03}, {"dc", 0}, {"hue", 0}}}}}},
                QJsonObject{{"id", "plain"}}}}}}};
        const QJsonObject own = ThemePresets::wornAsOwn(theme, QJsonObject{{"colours", "dark"}});
        QCOMPARE(own["tints"].toArray().size(), 1);
        const QJsonArray presets = own["presets"].toObject()["colours"].toArray();
        QCOMPARE(presets[0].toObject()["tints"].toObject()["desktop-base"].toObject(),
                 (QJsonObject{{"name", "Desktop base"}, {"colour", "system:base"}}));
        QCOMPARE(presets[2].toObject()["tints"].toObject()["desktop-base"].toObject(),
                 (QJsonObject{{"name", "Desktop base"}, {"colour", "system:base"}}));
        // System worn over the saved theme has its tint again, the chrome following it
        const QJsonObject sys = ThemePresets::withColours(own, presets[0].toObject());
        QCOMPARE(sys["tints"].toArray().size(), 2);
        QCOMPARE(sys["palette"].toObject()["chrome"].toObject()["tint"].toObject()["id"].toString(), QString("desktop-base"));
        // and Save over System then takes it from Dark again
        const QJsonObject back = ThemePresets::wornAsOwn(own, QJsonObject{{"colours", "system"}});
        QCOMPARE(back["tints"].toArray().size(), 2);
        QVERIFY(back["presets"].toObject()["colours"].toArray()[1].toObject()["tints"].toObject()["desktop-base"].isNull());
    }

    static QString desk(const QString& v) { return v.startsWith("systemaccent") ? QStringLiteral("#3daee9") : QStringLiteral("#ff202020"); }
    static QJsonObject zero(const QString& id) { return {{"id", id}, {"l", 0}, {"c", 1}, {"h", 0}}; }

    // a stored list from before: slots on melo's desktop tints at no offset hold the desktop colour
    void storedDesktopTintsBecomeSlotColours() {
        const QJsonObject worn{
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "system:window"}}}},
            {"palette", QJsonObject{{"chrome", "system:base"}, {"card", "system:elevated"}, {"window", "#0f0f0f"}}}};
        const QJsonObject shift{{"l", 0.1}, {"c", 1}, {"h", 0}};
        const QJsonArray stored{
            QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "#0f0f0f"}},
            QJsonObject{{"id", "desktop-base"}, {"name", "Desktop base"}, {"colour", "system:base"}},
            QJsonObject{{"id", "desktop-elevated"}, {"name", "Desktop elevated"}, {"colour", "system:elevated"}, {"shift", shift}},
            QJsonObject{{"id", "desktop-border"}, {"name", "Desktop border"}, {"colour", "system:border"}},
            QJsonObject{{"id", "desktop-textSoft"}, {"name", "Desktop textSoft"}, {"colour", "system:textSoft"}},
            QJsonObject{{"id", "mine"}, {"name", "Rail"}, {"colour", "system:hover"}}};
        const QJsonObject over{
            {"menu", QJsonObject{{"colour", "#202020"}, {"tint", zero("desktop-base")}}},
            {"toast", QJsonObject{{"colour", "#303030"}, {"tint", QJsonObject{{"id", "desktop-border"}, {"l", 0.1}, {"dc", 0}, {"hue", 0}}}}},
            {"tooltip", QJsonObject{{"colour", "#202020"}, {"tint", zero("mine")}}},
            {"panel", QJsonObject{{"colour", "#202020"}, {"tint", zero("desktop-overlay")}}}};
        const ThemePresets::Stored out = ThemePresets::desktopColoursOnSlots(stored, over, worn, {}, desk);
        QStringList ids;
        for (const QJsonValue& v : out.tints) ids << v.toObject()["id"].toString();
        // shifted, followed at an offset, or named by you: kept
        QCOMPARE(ids, (QStringList{"ground", "desktop-elevated", "desktop-border", "mine"}));
        QCOMPARE(out.overrides["menu"].toString(), QString("system:base"));
        QCOMPARE(out.overrides["panel"].toString(), QString("system:overlay"));
        QCOMPARE(out.overrides["toast"], over["toast"]);
        QCOMPARE(out.overrides["tooltip"], over["tooltip"]);
        // the slot that followed the shifted tint still does
        QCOMPARE(out.overrides["card"].toObject()["tint"].toObject()["id"].toString(), QString("desktop-elevated"));
        QVERIFY(!out.overrides.contains("chrome"));
        // once is all
        const ThemePresets::Stored again = ThemePresets::desktopColoursOnSlots(out.tints, out.overrides, worn, {}, desk);
        QCOMPARE(again.tints, out.tints);
        QCOMPARE(again.overrides, out.overrides);
    }

    // a stored desktop accent the preset now gives fixed, at the same fallback, is that colour
    void storedDesktopAccentTakesTheFixedOne() {
        const QJsonObject dark{{"tints", QJsonObject{{"desktop", "#cc3333"}, {"t1", "#cc3333"}}}};
        const QJsonObject worn{{"tints", QJsonArray{QJsonObject{{"id", "desktop"}, {"name", "Accent"}, {"colour", "#cc3333"}}}}};
        const QJsonArray stored{
            QJsonObject{{"id", "desktop"}, {"name", "Accent"}, {"colour", "systemaccent:#cc3333"}},
            QJsonObject{{"id", "t1"}, {"name", "Mine"}, {"colour", "systemaccent:#cc3333"}}};
        const QJsonArray kept = ThemePresets::desktopColoursOnSlots(stored, {}, worn, dark, desk).tints;
        QCOMPARE(kept[0].toObject()["colour"].toString(), QString("#cc3333"));
        QCOMPARE(kept[1].toObject()["colour"].toString(), QString("systemaccent:#cc3333"));
        const QJsonObject other{{"tints", QJsonObject{{"desktop", "#4a9eff"}}}};
        QCOMPARE(ThemePresets::desktopColoursOnSlots(stored, {}, worn, other, desk).tints[0].toObject()["colour"].toString(),
                 QString("systemaccent:#cc3333"));
    }

    // a preset saved before: a ref onto a desktop tint the theme lacks sets the desktop colour
    void savedPresetSetsDesktopColours() {
        const QJsonObject theme{
            {"tints", QJsonArray{QJsonObject{{"id", "ground"}, {"name", "Ground"}, {"colour", "system:window"}}}},
            {"palette", QJsonObject{{"chrome", "system:base"}, {"card", "system:elevated"},
                                    {"menu", QJsonObject{{"colour", "system:overlay"}, {"source", "gloss"}}}}}};
        const QJsonObject saved{
            {"tints", QJsonObject{{"ground", "#0f0f0f"}, {"desktop-base", "system:base"}, {"desktop-border", "system:border"},
                                  {"desktop-overlay", QJsonValue::Null}, {"desktop-hover", "system:hover"}}},
            {"refs", QJsonObject{{"/chrome", zero("desktop-base")}, {"/menu", zero("desktop-base")},
                                 {"/card", QJsonObject{{"id", "desktop-hover"}, {"l", 0.1}, {"c", 1}, {"h", 0}}},
                                 {"/window", QJsonObject{{"id", "ground"}, {"l", 0.1}, {"c", 1}, {"h", 0}}}}}};
        const QJsonObject p = ThemePresets::desktopColoursInPreset(saved, theme, desk);
        QCOMPARE(p["tints"].toObject(), (QJsonObject{{"ground", "#0f0f0f"},
            {"desktop-hover", QJsonObject{{"name", "Desktop hover"}, {"colour", "system:hover"}}}}));
        QCOMPARE(p["refs"].toObject().keys(), (QStringList{"/palette/card", "/palette/window"}));
        const QJsonObject worn = ThemePresets::withAdvanced(ThemePresets::withColours(theme, p), p["advanced"].toArray(), "", "");
        QCOMPARE(worn["palette"].toObject()["chrome"].toString(), QString("system:base"));
        QCOMPARE(worn["palette"].toObject()["menu"].toObject(), (QJsonObject{{"colour", "system:base"}, {"source", "gloss"}}));
        QCOMPARE(worn["tints"].toArray().size(), 2);
        QCOMPARE(ThemePresets::desktopColoursInPreset(p, theme, desk), p);
    }

    void scopeRef() {
        const QJsonObject theme{{"scopes", QJsonObject{{"player", QJsonObject{{"Surface.Control.Button", "#4a3a5c"}}}}}};
        const QJsonObject ref{{"id", "ground"}, {"l", 0.2}, {"c", 1}, {"h", 0}};
        const QJsonObject out = ThemePresets::withColours(
            theme, QJsonObject{{"refs", QJsonObject{{"/scopes/player/Surface.Control.Button", ref}}}});
        const QJsonObject slot = out["scopes"].toObject()["player"].toObject()["Surface.Control.Button"].toObject();
        QCOMPARE(slot["tint"].toObject(), ref);
        QCOMPARE(slot["colour"].toString(), QString("#4a3a5c"));
        QVERIFY(!out.contains("palette"));
    }

    void transparencyWritesOnlyItsKeys() {
        const QJsonObject theme = themeWith({});
        const QJsonObject opacity{{"window", 0.35}, {"card", 0.2275}};
        const QJsonObject preset{{"id", "frosted"}, {"opacity", opacity}, {"blur", true},
                                 {"menuBlur", true}, {"fontWeight", 700}};
        const QJsonObject out = ThemePresets::withTransparency(theme, preset);
        const QJsonObject s = out["settings"].toObject();
        QCOMPARE(s["opacity"].toObject(), opacity);
        QCOMPARE(s["blur"].toBool(), true);
        QCOMPARE(s["menuBlur"].toBool(), true);
        QCOMPARE(s["fontWeight"].toInt(), 400);
        QVERIFY(!s.contains("id"));
        QCOMPARE(out["palette"], theme["palette"]);
        QCOMPARE(out["tints"], theme["tints"]);
    }

    void advancedWhen() {
        const QJsonObject theme = themeWith({});
        const QJsonArray entries{
            QJsonObject{{"set", QJsonObject{{"fontWeight", 500}}}},
            QJsonObject{{"when", QJsonObject{{"transparency", "clear"}}},
                        {"set", QJsonObject{{"/palette/text/effect", QJsonObject{{"kind", "outline"}}}}}},
            QJsonObject{{"when", QJsonObject{{"mode", "dark"}}},
                        {"add", QJsonObject{{"/palette/card/layers/-", QJsonObject{{"kind", "x"}}}}}},
            QJsonObject{{"remove", QJsonArray{"/palette/player/layers/1"}}}};

        const QJsonObject a = ThemePresets::withAdvanced(theme, entries, "clear", "light");
        QCOMPARE(a["settings"].toObject()["fontWeight"].toInt(), 500);
        const QJsonObject pa = a["palette"].toObject();
        QCOMPARE(pa["text"].toObject()["effect"].toObject()["kind"].toString(), QString("outline"));
        QCOMPARE(pa["card"], theme["palette"].toObject()["card"]);
        QCOMPARE(pa["player"].toObject()["layers"].toArray(), (QJsonArray{QJsonObject{{"kind", "p0"}}}));

        const QJsonObject b = ThemePresets::withAdvanced(theme, entries, "solid", "dark");
        const QJsonObject pb = b["palette"].toObject();
        QVERIFY(!pb["text"].toObject().contains("effect"));
        const QJsonArray cardLayers = pb["card"].toObject()["layers"].toArray();
        QCOMPARE(cardLayers.size(), 2);
        QCOMPARE(cardLayers[1].toObject()["kind"].toString(), QString("x"));

        // a list of transparency ids: any one of them holds
        const QJsonArray listed{QJsonObject{{"when", QJsonObject{{"transparency", QJsonArray{"frosted", "clear"}},
                                                                  {"mode", "light"}}},
                                            {"set", QJsonObject{{"fontWeight", 600}}}}};
        QCOMPARE(ThemePresets::withAdvanced(theme, listed, "clear", "light")["settings"].toObject()["fontWeight"].toInt(), 600);
        QCOMPARE(ThemePresets::withAdvanced(theme, listed, "clear", "dark")["settings"].toObject()["fontWeight"].toInt(), 400);
        QCOMPARE(ThemePresets::withAdvanced(theme, listed, "solid", "light")["settings"].toObject()["fontWeight"].toInt(), 400);
    }

    // the opacity map merges role by role, as a pointer or an older settings key
    void advancedMapMerges() {
        QJsonObject theme = themeWith({});
        QJsonObject st = theme["settings"].toObject();
        st["opacity"] = QJsonObject{{"window", 0.35}, {"card", 0.2275}};
        theme["settings"] = st;
        const QJsonArray entries{QJsonObject{{"set", QJsonObject{{"opacity", QJsonObject{{"card", 0.9}}}}}}};
        const QJsonObject op = ThemePresets::withAdvanced(theme, entries, "solid", "dark")["settings"].toObject()["opacity"].toObject();
        QCOMPARE(op, (QJsonObject{{"window", 0.35}, {"card", 0.9}}));
        // the theme has no map of its own: merged over the base given
        const QJsonObject base{{"opacity", QJsonObject{{"window", 1}, {"card", 1}}}};
        const QJsonObject d = ThemePresets::withAdvanced(themeWith({}), entries, "solid", "dark", base)["settings"].toObject()["opacity"].toObject();
        QCOMPARE(d, (QJsonObject{{"window", 1}, {"card", 0.9}}));
        const QJsonArray ptr{QJsonObject{{"set", QJsonObject{{"/settings/opacity", QJsonObject{{"card", 0.9}}}}}}};
        QCOMPARE(ThemePresets::withAdvanced(theme, ptr, "solid", "dark")["settings"].toObject()["opacity"].toObject(),
                 (QJsonObject{{"window", 0.35}, {"card", 0.9}}));
        // any other map is replaced
        const QJsonArray ins{QJsonObject{{"set", QJsonObject{{"/settings/insets", QJsonObject{{"page", 4}}}}}}};
        QJsonObject withInsets = theme;
        st["insets"] = QJsonObject{{"menu", 5}};
        withInsets["settings"] = st;
        QCOMPARE(ThemePresets::withAdvanced(withInsets, ins, "solid", "dark")["settings"].toObject()["insets"].toObject(),
                 (QJsonObject{{"page", 4}}));
    }

    // menuBlur is a bool; an older "on" reads as true, "off" as false
    void menuBlurIsABool() {
        QCOMPARE(ThemeFormat::menuBlurValue(QJsonValue("on")), QJsonValue(true));
        QCOMPARE(ThemeFormat::menuBlurValue(QJsonValue("off")), QJsonValue(false));
        QCOMPARE(ThemeFormat::menuBlurValue(QJsonValue(true)), QJsonValue(true));
        QCOMPARE(ThemeFormat::migrateSettings(QJsonObject{{"menuBlur", "on"}}), (QJsonObject{{"menuBlur", true}}));
        QJsonObject theme = themeWith({});
        theme["presets"] = QJsonObject{{"transparency", QJsonArray{QJsonObject{{"id", "f"}, {"menuBlur", "on"}}}}};
        QCOMPARE(ThemePresets::transparencyPresets(theme)[0].toObject()["menuBlur"], QJsonValue(true));
    }

    // every pointer starts at the theme; an older one reads as today's
    void pointersStartAtTheTheme() {
        QCOMPARE(ThemePresets::refPointer("/hover"), QStringLiteral("/palette/hover"));
        QCOMPARE(ThemePresets::refPointer("/palette/hover"), QStringLiteral("/palette/hover"));
        QCOMPARE(ThemePresets::refPointer("/scopes/player/button"), QStringLiteral("/scopes/player/button"));
        const QJsonArray old{QJsonObject{{"set", QJsonObject{{"fontWeight", 500}}}},
                             QJsonObject{{"when", QJsonObject{{"transparency", "solid"}, {"mode", "dark"}}},
                                         {"set", QJsonObject{{"/palette/text", "#ff0000"}}}}};
        const QJsonArray now = ThemePresets::currentAdvanced(old);
        QCOMPARE(now.size(), 3);
        QCOMPARE(now[0].toObject()["set"].toObject(), (QJsonObject{{"/settings/fontWeight", 500}}));
        QCOMPARE(now[1].toObject()["when"].toObject(), (QJsonObject{{"transparency", "solid"}, {"mode", "dark"}, {"effects", true}}));
        QCOMPARE(now[2].toObject()["when"].toObject(), (QJsonObject{{"effects", false}, {"mode", "dark"}}));
        QCOMPARE(ThemePresets::currentAdvanced(now), now);
    }

    // with Transparency effects off no transparency holds, and effects: false does
    void effectsInWhen() {
        const QJsonObject clear{{"transparency", "clear"}}, off{{"effects", false}}, on{{"effects", true}};
        QVERIFY(ThemePresets::holds(clear, "clear", "dark", true));
        QVERIFY(!ThemePresets::holds(clear, "clear", "dark", false));
        QVERIFY(ThemePresets::holds(off, "clear", "dark", false));
        QVERIFY(!ThemePresets::holds(off, "clear", "dark", true));
        QVERIFY(ThemePresets::holds(on, "clear", "dark", true));
        QVERIFY(ThemePresets::holds(QJsonObject{}, "clear", "dark", false));
        const QJsonObject theme = themeWith({});
        const QJsonArray entries{QJsonObject{{"when", off}, {"set", QJsonObject{{"/settings/fontWeight", 600}}}}};
        QCOMPARE(ThemePresets::withAdvanced(theme, entries, "frosted", "dark", {}, false)["settings"].toObject()["fontWeight"].toInt(), 600);
        QCOMPARE(ThemePresets::withAdvanced(theme, entries, "frosted", "dark", {}, true)["settings"].toObject()["fontWeight"].toInt(), 400);
    }

    // wear merges a map entry as the store does: over the base when the theme has no map
    void wearMergesOverBase() {
        QJsonObject theme = themeWith({});
        theme["presets"] = QJsonObject{{"colours", QJsonArray{QJsonObject{
            {"id", "dark"}, {"name", "Dark"}, {"mode", "dark"},
            {"advanced", QJsonArray{QJsonObject{{"set", QJsonObject{{"opacity", QJsonObject{{"card", 0.9}}}}}}}}}}}};
        const QJsonObject base{{"opacity", QJsonObject{{"window", 1}, {"card", 1}}}};
        const QJsonObject worn = ThemePresets::wear(theme, "dark", "", "dark", base);
        QCOMPARE(worn["settings"].toObject()["opacity"].toObject(), (QJsonObject{{"window", 1}, {"card", 0.9}}));
    }

    void wearOrder() {
        const QJsonObject presets{
            {"transparency", QJsonArray{QJsonObject{{"id", "frosted"}, {"name", "Frosted"},
                                                    {"opacity", QJsonObject{{"window", 0.35}, {"card", 0.2275}}}}}},
            {"colours", QJsonArray{QJsonObject{
                {"id", "dark"}, {"name", "Dark"}, {"mode", "dark"},
                {"tints", QJsonObject{{"ground", "#0f0f0f"}}},
                {"advanced", QJsonArray{QJsonObject{{"set", QJsonObject{{"/settings/opacity/window", 0.5}}}}}}}}},
            {"default", QJsonObject{{"colours", "dark"}, {"transparency", "frosted"}}}};
        const QJsonObject theme = themeWith(presets);
        const QJsonObject out = ThemePresets::wear(theme, "dark", "frosted", "dark");
        const QJsonObject op = out["settings"].toObject()["opacity"].toObject();
        QCOMPARE(op["window"].toDouble(), 0.5);
        QCOMPARE(op["card"].toDouble(), 0.2275);
        QCOMPARE(out["tints"].toArray()[0].toObject()["colour"].toString(), QString("#0f0f0f"));

        QCOMPARE(ThemePresets::defaults(theme)["colours"].toString(), QString("dark"));
        QCOMPARE(ThemePresets::findPreset(ThemePresets::colourPresets(theme), "dark")["name"].toString(), QString("Dark"));
        QVERIFY(ThemePresets::findPreset(ThemePresets::transparencyPresets(theme), "clear").isEmpty());
    }

    void unknownIdsSkip() {
        const QJsonObject theme = themeWith(QJsonObject{
            {"colours", QJsonArray{QJsonObject{{"id", "dark"}, {"tints", QJsonObject{{"ground", "#0f0f0f"}}}}}}});
        QCOMPARE(ThemePresets::wear(theme, "nope", "nope", "dark"), theme);
        QCOMPARE(ThemePresets::wear(theme, "", "", "dark"), theme);
        const QJsonObject bare{{"palette", QJsonObject{{"hover", "#222222"}}}};
        QCOMPARE(ThemePresets::colourPresets(bare), QJsonArray());
        QCOMPARE(ThemePresets::transparencyPresets(bare), QJsonArray());
        QCOMPARE(ThemePresets::defaults(bare), QJsonObject());
    }

    void transparencyKeysAreThePart() {
        QCOMPARE(ThemePresets::transparencyKeys(),
                 (QStringList{"opacity", "blur", "menuBlur", "glassContrast", "glassSaturation",
                              "videoOpacityMode", "videoOpacity", "visualizerOpacityMode", "visualizerOpacity"}));
    }

    static QJsonObject frosted() {
        return QJsonObject{{"opacity", QJsonObject{{"window", 0.35}, {"card", 0.2275}, {"menu", 0.65},
                                                   {"tooltip", 0.8}, {"dialog", 0.7}, {"scale", 3}}},
                           {"blur", true}, {"menuBlur", "on"}};
    }

    void amountKeepsRatios() {
        const double amount = (1 - 0.5) / (1 - 0.35);
        const auto d = ThemePresets::drawnTransparency(frosted(), amount, true);
        QVERIFY(qAbs(d.opacity["window"].toDouble() - 0.5) < 1e-9);
        QVERIFY(qAbs(d.opacity["card"].toDouble() - 0.325) < 1e-9);
        QCOMPARE(d.opacity["menu"].toDouble(), 0.65);
        QCOMPARE(d.opacity["dialog"].toDouble(), 0.7);
        QCOMPARE(d.opacity["scale"].toInt(), 3);   // not a surface role
        QVERIFY(qAbs(d.ground - 0.5) < 1e-9);
        QVERIFY(d.blur);
        QVERIFY(d.menuBlur);
    }

    void solidGroundUnchanged() {
        const QJsonObject op{{"window", 1.0}, {"card", 0.9}, {"menu", 0.6}};
        const auto d = ThemePresets::drawnTransparency(QJsonObject{{"opacity", op}, {"menuBlur", true}}, 1.8, true);
        QCOMPARE(d.opacity, op);
        QCOMPARE(d.ground, 1.0);
        QVERIFY(!d.blur);
        QVERIFY(d.menuBlur);
        // no window key reads as a ground of 1
        const QJsonObject noWindow{{"card", 0.4}};
        QCOMPARE(ThemePresets::drawnTransparency(QJsonObject{{"opacity", noWindow}}, 0.3, true).opacity, noWindow);
    }

    // a role in one scope scales as the role does; effects off puts a scoped menu at 1
    void scopedKeysScaleWithTheirRole() {
        const QJsonObject s{{"opacity", QJsonObject{{"window", 0.5}, {"card", 0.4}, {"card@home", 0.4}, {"menu@player", 0.3}}}};
        const auto d = ThemePresets::drawnTransparency(s, 0.5, true);
        QCOMPARE(d.opacity["card@home"].toDouble(), d.opacity["card"].toDouble());
        QVERIFY(d.opacity["card@home"].toDouble() != 0.4);
        QCOMPARE(d.opacity["menu@player"].toDouble(), 0.3);   // floating: left alone
        QCOMPARE(ThemePresets::drawnTransparency(s, 1, false).opacity["menu@player"].toDouble(), 1.0);
    }

    void windowZeroRule() {
        const QJsonObject s{{"opacity", QJsonObject{{"window", 0.0}, {"card", 0.4}, {"menu", 0.3}}}};
        const auto d = ThemePresets::drawnTransparency(s, 0.5, true);
        QCOMPARE(d.opacity["window"].toDouble(), 0.5);
        QCOMPARE(d.opacity["card"].toDouble(), 0.7);
        QCOMPARE(d.opacity["menu"].toDouble(), 0.3);
        const auto big = ThemePresets::drawnTransparency(s, 2, true);
        QCOMPARE(big.opacity["window"].toDouble(), 0.0);   // clamped 0 ... 1
        QCOMPARE(big.opacity["card"].toDouble(), 0.0);
        // effects off draws as amount 0: every non-floating surface at 1
        const auto off = ThemePresets::drawnTransparency(s, 1, false);
        QCOMPARE(off.opacity["window"].toDouble(), 1.0);
        QCOMPARE(off.opacity["card"].toDouble(), 1.0);
        QCOMPARE(off.opacity["menu"].toDouble(), 1.0);
        QCOMPARE(off.ground, 1.0);
    }

    void effectsOff() {
        const auto d = ThemePresets::drawnTransparency(frosted(), 1.5, false);
        QCOMPARE(d.opacity["window"].toDouble(), 1.0);
        QVERIFY(qAbs(d.opacity["card"].toDouble() - 0.65) < 1e-9);
        QCOMPARE(d.opacity["menu"].toDouble(), 1.0);
        QCOMPARE(d.opacity["tooltip"].toDouble(), 1.0);
        QCOMPARE(d.opacity["dialog"].toDouble(), 0.7);
        QCOMPARE(d.ground, 1.0);
        QVERIFY(!d.blur);
        QVERIFY(!d.menuBlur);
    }

    // Amount 1 leaves every map as authored, a ground below the clamp included
    void amountOneIsIdentity() {
        const QJsonObject thin{{"opacity", QJsonObject{{"window", 0.01}, {"card", 0.005}, {"menu", 0.4}}}};
        const QJsonObject none{{"opacity", QJsonObject{{"window", 0.0}, {"card", 0.3}, {"menu", 0.4}}}};
        for (const QJsonObject& s : {frosted(), thin, none}) {
            const auto d = ThemePresets::drawnTransparency(s, 1, true);
            const QJsonObject op = s["opacity"].toObject();
            for (const QString& k : op.keys())
                QVERIFY2(qAbs(d.opacity[k].toDouble() - op[k].toDouble()) < 1e-12, qPrintable(k));
            QVERIFY(qAbs(d.ground - op["window"].toDouble()) < 1e-12);
        }
    }

    void amountClamp() {
        const auto d = ThemePresets::drawnTransparency(frosted(), 2, true);
        QCOMPARE(d.ground, 0.05);
        QCOMPARE(d.opacity["window"].toDouble(), 0.05);
        QVERIFY(qAbs(d.opacity["card"].toDouble() - 0.2275 / 0.35 * 0.05) < 1e-9);
        // ratios above the ground stop at 1
        const QJsonObject s{{"opacity", QJsonObject{{"window", 0.5}, {"card", 0.9}}}};
        QCOMPARE(ThemePresets::drawnTransparency(s, 0, true).opacity["card"].toDouble(), 1.0);
    }
};

QTEST_GUILESS_MAIN(TestThemePresets)
#include "tst_themepresets.moc"
