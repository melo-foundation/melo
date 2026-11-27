#include <QtTest>
#include <QJsonObject>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSet>
#include "ThemeFormat.h"
#include "ThemeParts.h"

static QJsonObject obj(const char* json) { return QJsonDocument::fromJson(json).object(); }
static QJsonObject fileObj(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
}
static QByteArray text(const QJsonValue& v) { return QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact); }
static QJsonArray rowsOf(const QJsonObject& doc) { return ThemeFormat::panelLayout(doc)["rows"].toArray(); }
#define STACKED(fixture) ThemeFormat::stackLayout(fileObj(QFINDTESTDATA("data/bar-v12/" fixture)))

// The theme format's pure pieces: the role lists, the opacityScale fold the
// built-ins go through, and how a theme's parts are taken and resolved.
class TestThemeFormat : public QObject {
    Q_OBJECT

private slots:
    // `font`: one family, or a fallback list where the first available wins;
    // `monospace` is the system fixed font.
    void fontTakesAFallbackListOrMonospace() {
        const QSet<QString> here{"Red Hat Display", "Inter", "Selawik"};
        const auto has = [&](const QString& f) { return here.contains(f); };
        const QString fixed = QStringLiteral("DejaVu Sans Mono");
        // a plain string: itself when there, nothing when not
        QCOMPARE(ThemeFormat::pickFont("Red Hat Display", has, fixed), QStringLiteral("Red Hat Display"));
        QCOMPARE(ThemeFormat::pickFont("Segoe UI", has, fixed), QString());
        QCOMPARE(ThemeFormat::pickFont("", has, fixed), QString());
        // a list: the first that is there
        QCOMPARE(ThemeFormat::pickFont("Segoe UI, Selawik, Inter", has, fixed), QStringLiteral("Selawik"));
        QCOMPARE(ThemeFormat::pickFont("'Segoe UI', \"Inter\"", has, fixed), QStringLiteral("Inter"));
        QCOMPARE(ThemeFormat::pickFont("Segoe UI, Aptos", has, fixed), QString());
        // monospace: the fixed family, wherever it stands
        QCOMPARE(ThemeFormat::pickFont("monospace", has, fixed), fixed);
        QCOMPARE(ThemeFormat::pickFont("Liberation Mono, monospace", has, fixed), fixed);
        QCOMPARE(ThemeFormat::pickFont("Inter, monospace", has, fixed), QStringLiteral("Inter"));
        QCOMPARE(ThemeFormat::fontList(" Segoe UI ,, 'Noto Sans', monospace"),
                 (QStringList{"Segoe UI", "Noto Sans", "monospace"}));
    }

    // A role's opacity is absolute, so opacityScale is multiplied into every
    // non-floating surface role once.
    void opacityScaleFoldsIntoTheMap() {
        const QJsonObject in{{"opacityScale", 0.5},
                             {"opacity", QJsonObject{{"window", 1.0}, {"card", 0.6},
                                                     {"panel", 1.0}, {"text", 1.0}}}};
        const QJsonObject s = ThemeFormat::foldOpacityScale(in);
        const QJsonObject op = s["opacity"].toObject();
        QCOMPARE(op["window"].toDouble(), 0.5);
        QCOMPARE(op["card"].toDouble(), 0.3);
        QCOMPARE(op["panel"].toDouble(), 1.0);   // floating: over content, never scaled
        QCOMPARE(op["text"].toDouble(), 1.0);    // ink is not a surface
        QCOMPARE(s["opacityScale"].toDouble(), 0.5);   // what the master slider shows
    }

    // partsPatch: a part taken comes from the theme, cleared where the theme
    // is silent; a part kept is written down from the current settings.
    void partsTakenComeFromTheThemeAndPartsKeptStay() {
        const QJsonObject theme{{"windowRadius", 12}, {"fontWeight", 500}};
        const QJsonObject current{{"windowRadius", 4}, {"cornerStyle", "rounded"}, {"fontWeight", 400}, {"font", "Inter"}};
        const QJsonObject pp = ThemeFormat::partsPatch(theme, current, {"windowRadius", "cornerStyle"}, {"fontWeight", "font"});
        const QJsonObject patch = pp["patch"].toObject();
        QCOMPARE(patch["windowRadius"].toInt(), 12);         // taken, from the theme
        QVERIFY(!patch.contains("cornerStyle"));              // taken, the theme is silent: cleared
        QCOMPARE(pp["clear"].toArray().size(), 1);
        QCOMPARE(pp["clear"].toArray()[0].toString(), QStringLiteral("cornerStyle"));
        QCOMPARE(patch["fontWeight"].toInt(), 400);          // kept: what is, not the theme's 500
        QCOMPARE(patch["font"].toString(), QStringLiteral("Inter"));
    }
    // a built-in without `inputFocus` is whole: unset is edge
    void aBuiltInMayLeaveInputFocusUnset() {
        QJsonObject settings;
        for (const char* k : kAppearanceKeys) settings.insert(QLatin1String(k), 1);
        settings.remove(QStringLiteral("inputFocus"));
        QStringList problems;
        ThemeFormat::normalisedBuiltIn(QJsonObject{{"settings", settings}}, &problems);
        for (const QString& p : problems) QVERIFY2(!p.contains(QLatin1String("inputFocus")), qPrintable(p));
        const QJsonObject pp = ThemeFormat::partsPatch(QJsonObject{{"inputFocus", "underline"}}, QJsonObject{}, {"inputFocus"}, {});
        QCOMPARE(pp["patch"].toObject()["inputFocus"].toString(), QStringLiteral("underline"));
        bool inControls = false;
        for (const char* k : kControlsKeys) inControls = inControls || QLatin1String(k) == QLatin1String("inputFocus");
        QVERIFY(inControls);
    }
    // a built-in without `pageActions` is whole: unset is secondary
    void aBuiltInMayLeavePageActionsUnset() {
        QJsonObject settings;
        for (const char* k : kAppearanceKeys) settings.insert(QLatin1String(k), 1);
        settings.remove(QStringLiteral("pageActions"));
        QStringList problems;
        ThemeFormat::normalisedBuiltIn(QJsonObject{{"settings", settings}}, &problems);
        for (const QString& p : problems) QVERIFY2(!p.contains(QLatin1String("pageActions")), qPrintable(p));
        const QJsonObject pp = ThemeFormat::partsPatch(QJsonObject{{"pageActions", "primary"}}, QJsonObject{}, {"pageActions"}, {});
        QCOMPARE(pp["patch"].toObject()["pageActions"].toString(), QStringLiteral("primary"));
        bool inControls = false;
        for (const char* k : kControlsKeys) inControls = inControls || QLatin1String(k) == QLatin1String("pageActions");
        QVERIFY(inControls);
    }
    // a built-in without the word and separator keys is whole: unset is today's look
    void aBuiltInMayLeaveTextKeysUnset_data() {
        QTest::addColumn<QString>("key");
        QTest::addColumn<QJsonValue>("value");
        QTest::newRow("tabActiveWeight") << QStringLiteral("tabActiveWeight") << QJsonValue(700);
        QTest::newRow("windowButtons") << QStringLiteral("windowButtons") << QJsonValue(QStringLiteral("text"));
        QTest::newRow("tabSeparator") << QStringLiteral("tabSeparator") << QJsonValue(QStringLiteral("|"));
        QTest::newRow("chipSeparator") << QStringLiteral("chipSeparator") << QJsonValue(QStringLiteral("/"));
    }
    void aBuiltInMayLeaveTextKeysUnset() {
        QFETCH(QString, key);
        QFETCH(QJsonValue, value);
        QJsonObject settings;
        for (const char* k : kAppearanceKeys) settings.insert(QLatin1String(k), 1);
        settings.remove(key);
        QStringList problems;
        ThemeFormat::normalisedBuiltIn(QJsonObject{{"settings", settings}}, &problems);
        for (const QString& p : problems) QVERIFY2(!p.contains(key), qPrintable(p));
        const QJsonObject pp = ThemeFormat::partsPatch(QJsonObject{{key, value}}, QJsonObject{}, {key}, {});
        QCOMPARE(pp["patch"].toObject()[key], value);
        bool inControls = false;
        for (const char* k : kControlsKeys) inControls = inControls || QLatin1String(k) == key;
        QVERIFY(inControls);
    }
    void takingEveryPartIsTheWholeTheme() {
        const QJsonObject theme{{"a", 1}, {"b", 2}};
        const QJsonObject pp = ThemeFormat::partsPatch(theme, QJsonObject{{"a", 9}, {"c", 3}}, {"a", "b", "c"}, {});
        QCOMPARE(pp["patch"].toObject()["a"].toInt(), 1);
        QCOMPARE(pp["patch"].toObject()["b"].toInt(), 2);
        QCOMPARE(pp["clear"].toArray()[0].toString(), QStringLiteral("c"));
    }
    // A theme has the parts it sets, plus those it points at in another theme.
    void aThemeHasThePartsItSetsOrPointsAt() {
        QMap<QString, QStringList> keys{{"window", {"windowRadius", "cornerStyle"}}, {"type", {"font", "fontWeight"}},
                                        {"background", {"background"}}, {"palette", {}}};
        const QJsonObject rose{{"id", "rose"}, {"palette", QJsonObject{{"accent", "#f08"}}},
                               {"settings", QJsonObject{{"font", "Inter"}}}};
        const QJsonObject mine{{"id", "mine"}, {"palette", QJsonObject{}},
                               {"settings", QJsonObject{{"windowRadius", 12}}},
                               {"parts", QJsonObject{{"type", "rose"}, {"palette", "rose"}, {"background", "rose"}}}};
        auto lookup = [&](const QString& id) { return id == QLatin1String("rose") ? rose : QJsonObject{}; };
        QCOMPARE(ThemeFormat::partsOf(rose, keys, lookup), (QStringList{"palette", "type"}));
        // mine: window of its own, type and palette through rose, background pointed at a part rose lacks
        QCOMPARE(ThemeFormat::partsOf(mine, keys, lookup), (QStringList{"palette", "window", "type"}));
        const QJsonObject rs = ThemeFormat::resolvedSettings(mine, keys, lookup);
        QCOMPARE(rs["windowRadius"].toInt(), 12);
        QCOMPARE(rs["font"].toString(), QStringLiteral("Inter"));
        QCOMPARE(ThemeFormat::resolvedPalette(mine, lookup)["accent"].toString(), QStringLiteral("#f08"));
        // a pointer to a theme that is gone: the part is absent
        const QJsonObject lost{{"id", "lost"}, {"palette", QJsonObject{}}, {"parts", QJsonObject{{"type", "nope"}}}};
        QVERIFY(ThemeFormat::partsOf(lost, keys, lookup).isEmpty());
    }
    // visualizerBg reads as the visualizer's mode: transparent is the master,
    // anything else opaque; a mode already there wins
    void theOldVisualizerKeyIsTheMode() {
        using ThemeFormat::migrateSettings;
        QCOMPARE(migrateSettings({{"visualizerBg", "transparent"}})["visualizerOpacityMode"].toString(), QStringLiteral("master"));
        QCOMPARE(migrateSettings({{"visualizerBg", "solid"}})["visualizerOpacityMode"].toString(), QStringLiteral("opaque"));
        QCOMPARE(migrateSettings({{"visualizerBg", "#202020"}})["visualizerOpacityMode"].toString(), QStringLiteral("opaque"));
        const QJsonObject both = migrateSettings({{"visualizerBg", "transparent"}, {"visualizerOpacityMode", "custom"}});
        QCOMPARE(both["visualizerOpacityMode"].toString(), QStringLiteral("custom"));
        QVERIFY(!both.contains("visualizerBg"));
        // with the part's keys: a settings object without any drops it
        const QStringList part{"opacityScale", "glassBlur"};
        QCOMPARE(migrateSettings({{"visualizerBg", "transparent"}, {"glassBlur", "off"}}, part)["visualizerOpacityMode"].toString(),
                 QStringLiteral("master"));
        const QJsonObject bare = migrateSettings({{"visualizerBg", "transparent"}, {"font", "Inter"}}, part);
        QVERIFY(!bare.contains("visualizerBg"));
        QVERIFY(!bare.contains("visualizerOpacityMode"));
        // nothing to migrate: untouched
        const QJsonObject plain{{"font", "Inter"}};
        QCOMPARE(migrateSettings(plain), plain);
    }
    // artTone reads as the media filter's one layer, and a preset's pointer to it the same way
    void theArtToneIsTheMediaFilter() {
        using ThemeFormat::migrateSettings;
        const QJsonObject grey = migrateSettings({{"artTone", "grey"}});
        QVERIFY(!grey.contains("artTone"));
        QCOMPARE(grey["mediaFilter"].toObject()["layers"].toArray().first().toObject()["source"].toString(), QStringLiteral("grey"));
        const QJsonObject tint = migrateSettings({{"artTone", "tint"}, {"artDark", "accent"}});
        const QJsonObject layer = tint["mediaFilter"].toObject()["layers"].toArray().first().toObject();
        QCOMPARE(layer["source"].toString(), QStringLiteral("tint"));
        QCOMPARE(layer["params"].toObject()["dark"].toString(), QStringLiteral("accent"));
        QCOMPARE(layer["params"].toObject()["light"].toString(), QStringLiteral("window"));
        QVERIFY(!tint.contains("artDark"));
        const QJsonObject colour = migrateSettings({{"artTone", "colour"}, {"font", "Inter"}});
        QCOMPARE(colour, (QJsonObject{{"font", "Inter"}}));
        // a filter already there wins
        const QJsonObject both = migrateSettings({{"artTone", "grey"}, {"mediaFilter", QJsonObject{{"layers", QJsonArray{}}}}});
        QVERIFY(both["mediaFilter"].toObject()["layers"].toArray().isEmpty());
        const QJsonObject set = ThemeFormat::migratePresetSet({{"/settings/artTone", "colour"}, {"/settings/badgePlace", "right"}});
        QCOMPARE(set["/settings/mediaFilter"].toObject()["layers"].toArray().size(), 0);
        QCOMPARE(set["/settings/badgePlace"].toString(), QStringLiteral("right"));
        QVERIFY(!set.contains("/settings/artTone"));
    }
    void theRoleListIsTheFormats() {
        // a surface is a role of that type in the table; the 27 of format 12 are among them
        const QStringList roles = ThemeFormat::surfaceRoles();
        QCOMPARE(ThemeFormat::legacySurfaceRoles().size(), 27);
        for (const QString& r : ThemeFormat::legacySurfaceRoles()) QVERIFY2(roles.contains(r), qPrintable(r));
        for (const QString& r : roles) QVERIFY(ThemeFormat::isSurfaceRole(r));
        for (const char* r : {"tabFace", "row", "badge", "checkBox", "titleButton"}) QVERIFY(ThemeFormat::isSurfaceRole(QLatin1String(r)));
        for (const char* r : {"text", "accent", "sliderFill", "border", "sliderKnob", "Surface"}) QVERIFY(!ThemeFormat::isSurfaceRole(QLatin1String(r)));
        for (const char* f : {"panel", "dialog", "menu", "toast", "tooltip"})
            QVERIFY(ThemeFormat::isFloatingRole(QLatin1String(f)));
        QVERIFY(!ThemeFormat::isFloatingRole(QStringLiteral("card")));
    }
    // the ground over the background becomes the background showing through it
    void theGroundOverTheBackgroundBecomesItsOpacity() {
        const QJsonObject bg{{"type", "orbs"}, {"opacity", 0.8}};
        QJsonObject over{{"windowOverBackground", true}, {"background", bg},
                         {"opacity", QJsonObject{{"window", 0.75}}}};
        ThemeFormat::migrateGroundOrder(over, QJsonObject{{"window", "#101010"}});
        QVERIFY(!over.contains("windowOverBackground"));
        QCOMPARE(over["background"].toObject()["opacity"].toDouble(), 0.8 * 0.25);
        // the colour's own alpha, when the window has no opacity of its own
        QJsonObject alpha{{"windowOverBackground", true}, {"background", bg}};
        ThemeFormat::migrateGroundOrder(alpha, QJsonObject{{"window", QJsonObject{{"colour", "#80101010"}}}});
        QVERIFY(qAbs(alpha["background"].toObject()["opacity"].toDouble() - 0.8 * (1 - 128.0 / 255)) < 1e-6);
        // under, or with nothing to show: only the key goes
        QJsonObject under{{"windowOverBackground", false}, {"background", bg}};
        ThemeFormat::migrateGroundOrder(under, {});
        QCOMPARE(under, (QJsonObject{{"background", bg}}));
        QJsonObject none{{"windowOverBackground", true}, {"background", QJsonObject{{"type", "none"}}}};
        ThemeFormat::migrateGroundOrder(none, {});
        QCOMPARE(none, (QJsonObject{{"background", QJsonObject{{"type", "none"}}}}));
        QJsonObject plain{{"font", "Inter"}};
        ThemeFormat::migrateGroundOrder(plain, {});
        QCOMPARE(plain, (QJsonObject{{"font", "Inter"}}));
    }
    // All colours reaches colours inside a list or a CSS gradient
    void aShiftReachesColoursInsideStrings() {
        ThemeFormat::Shift s; s.h = 180;
        const QString list = ThemeFormat::shiftAll(QJsonValue("#ff0000,#00ff00"), s).toString();
        QCOMPARE(list.count(QLatin1Char(',')), 1);
        QVERIFY(!list.contains("#ff0000"));
        const QString css = ThemeFormat::shiftAll(QJsonValue("linear-gradient(135deg, #ff0000 0%, #0000ff 100%)"), s).toString();
        QVERIFY(css.startsWith("linear-gradient(135deg, #"));
        QVERIFY(css.contains(" 0%") && css.contains(" 100%"));
        QVERIFY(!css.contains("#ff0000"));
        QCOMPARE(ThemeFormat::shiftAll(QJsonValue("theme"), s).toString(), QStringLiteral("theme"));
        QCOMPARE(ThemeFormat::shiftAll(QJsonValue("Red Hat #1"), s).toString(), QStringLiteral("Red Hat #1"));
    }
    // A row with a role is a panel holding its cells: the row keeps its height and side pads
    void royalesDisplayRowBecomesAPanel() {
        const QJsonObject doc = fileObj(QFINDTESTDATA("data/royale-player.json"));
        QVERIFY(!doc.isEmpty());
        const QJsonArray cells = doc["rows"].toArray()[0].toObject()["cells"].toArray();
        QJsonObject want = obj(R"({"height": 17, "pad": 10, "cells": [ { "type": "panel", "flex": 1, "look": "display",
            "text": "displayInk", "shape": "rect", "rows": [ { "height": 17, "gap": 8, "cells": [] } ] } ]})");
        QJsonObject panel = want["cells"].toArray()[0].toObject();
        QJsonArray prow = panel["rows"].toArray();
        QJsonObject r0 = prow[0].toObject(); r0["cells"] = cells; prow[0] = r0; panel["rows"] = prow;
        want["cells"] = QJsonArray{panel};
        QCOMPARE(text(rowsOf(doc)[0]), text(want));
    }
    // A backing run is a panel of its cells, the plate its look; the cells after it stay
    void royalesPlateBecomesACirclesPanel() {
        const QJsonObject doc = fileObj(QFINDTESTDATA("data/royale-player.json"));
        QVERIFY(!doc.isEmpty());
        const QJsonArray was = doc["rows"].toArray()[2].toObject()["cells"].toArray();
        QJsonArray run;
        for (int i = 0; i < 3; ++i) {
            QJsonObject c = was[i].toObject();
            for (const char* k : {"backing", "backingPad", "backingNeck"}) c.remove(QLatin1String(k));
            run << c;
        }
        QJsonObject panel = obj(R"({"type": "panel", "look": "transportPlate", "shape": "circles", "inset": -1, "neck": 200})");
        panel["rows"] = QJsonArray{QJsonObject{{"height", 34}, {"gap", 5}, {"cells", run}}};
        QJsonArray cells{panel};
        for (int i = 3; i < was.size(); ++i) cells << was[i];
        const QJsonObject want{{"height", 34}, {"gap", 5}, {"cells", cells}};
        QCOMPARE(text(rowsOf(doc)[2]), text(want));
    }
    // A box plate's pad, drop and tail are the look's insets; the run's outer gaps and flex are the panel's
    void aBoxPlateKeepsItsMargins() {
        const QJsonObject doc = obj(R"({"rows": [ { "cells": [
            { "type": "spacer", "w": 20, "gap": 3, "backing": "accent", "backingShape": "round", "backingRadius": 5,
              "backingPad": 4, "backingDrop": 2 },
            { "type": "spacer", "flex": 1, "centre": true, "backing": "accent", "backingPad": 4 },
            { "type": "spacer", "flex": 2, "gapAfter": 7, "backing": "accent", "backingTail": 6 },
            { "type": "spacer", "w": 9 } ] } ]})");
        const QJsonObject want = obj(R"({"cells": [
            { "type": "panel", "look": "accent", "shape": "round", "corners": 5, "inset": -4, "insetBottom": -6,
              "insetRight": -10, "gap": 3, "gapAfter": 7, "flex": 3, "centre": true,
              "rows": [ { "height": 24, "cells": [ { "type": "spacer", "w": 20 }, { "type": "spacer", "flex": 1 },
                                                    { "type": "spacer", "flex": 2 } ] } ] },
            { "type": "spacer", "w": 9 } ]})");
        QCOMPARE(text(rowsOf(doc)[0]), text(want));
        // two runs of other roles side by side are two panels
        const QJsonObject two = obj(R"({"rows": [ { "cells": [ { "type": "spacer", "backing": "a" },
                                                                { "type": "spacer", "backing": "b" } ] } ]})");
        const QJsonArray got = rowsOf(two)[0].toObject()["cells"].toArray();
        QCOMPARE(got.size(), 2);
        QCOMPARE(got[1].toObject()["look"].toString(), QStringLiteral("b"));
        // the tail is the last word on it
        const QJsonObject tails = obj(R"({"rows": [ { "cells": [ { "type": "spacer", "backing": "a", "backingTail": 9 },
                                                                  { "type": "spacer", "backing": "a", "backingTail": 30 } ] } ]})");
        QCOMPARE(rowsOf(tails)[0].toObject()["cells"].toArray()[0].toObject()["tail"].toDouble(), 30.0);
    }
    // Hi-Fi's screen and readout are edge rows: each a panel the bar's height
    void hifisEdgeRowsBecomeFillPanels() {
        const QJsonObject theme = fileObj(QFINDTESTDATA("data/hifi-today/theme.json"));
        const QJsonObject doc = theme["layouts"].toObject()["hifi-deck"].toObject();
        QVERIFY(!doc.isEmpty());
        const QJsonArray rows = rowsOf(doc);
        QCOMPARE(text(rows[0]), text(obj(R"({"height": 100, "at": "bottom", "padLeft": 13, "padRight": 136,
            "cells": [ { "type": "panel", "flex": 1, "h": "fill", "look": "vfd", "rows": [] } ]})")));
        const QJsonArray cells = doc["rows"].toArray()[1].toObject()["cells"].toArray();
        QJsonObject inner = obj(R"({"at": "bottom", "height": 100, "padTop": 51, "padBottom": 109})");
        inner["cells"] = cells;
        QJsonObject panel = obj(R"({"type": "panel", "flex": 1, "h": "fill", "text": "vfdInk"})");
        panel["rows"] = QJsonArray{inner};
        QJsonObject want = obj(R"({"height": 100, "at": "bottom", "padLeft": 25, "padRight": 148})");
        want["cells"] = QJsonArray{panel};
        QCOMPARE(text(rows[1]), text(want));
        for (int i = 2; i < rows.size(); ++i) QCOMPARE(text(rows[i]), text(doc["rows"].toArray()[i]));
    }
    // A stacked row with a role and no cells collapsed and never drew
    void anEmptyStackedRoleRowLosesItsRole() {
        const QJsonObject doc = obj(R"({"rows": [ { "height": 30, "gap": 4, "role": "accent", "radius": 3, "roleTop": 2,
            "roleBottom": 2, "roleLeft": 1, "roleRight": 1, "ink": "text", "cells": [] } ]})");
        QCOMPARE(text(rowsOf(doc)[0]), text(obj(R"({"height": 30, "gap": 4, "cells": []})")));
    }
    // A row's radius rounds its panel, its insets the look's; a stacked row's pads go inside
    void aRoundedRowIsARoundPanel() {
        const QJsonObject doc = obj(R"({"rows": [ { "height": 30, "role": "accent", "radius": 6, "roleTop": 3,
            "roleBottom": 5, "roleLeft": 7, "roleRight": 11, "padTop": 2, "padBottom": 1, "padLeft": 4,
            "cells": [ { "type": "spacer", "w": 20 } ] } ]})");
        QCOMPARE(text(rowsOf(doc)[0]), text(obj(R"({"height": 30, "padLeft": 4, "cells": [ { "type": "panel", "flex": 1,
            "look": "accent", "shape": "round", "corners": 6, "insetTop": 3, "insetBottom": 5, "insetLeft": 7,
            "insetRight": 11, "rows": [ { "height": 30, "padTop": 2, "padBottom": 1,
            "cells": [ { "type": "spacer", "w": 20 } ] } ] } ]})")));
    }
    void variantsAreReadToo() {
        const QJsonObject doc = obj(R"({"rows": [], "variants": [ { "maxWidth": 500, "rows": [ { "role": "accent",
            "cells": [ { "type": "spacer", "w": 20, "backing": "b" } ] } ] } ]})");
        const QJsonObject v = ThemeFormat::panelLayout(doc)["variants"].toArray()[0].toObject();
        QCOMPARE(v["maxWidth"].toInt(), 500);
        QCOMPARE(text(v["rows"].toArray()[0]), text(obj(R"({"cells": [ { "type": "panel", "flex": 1, "look": "accent",
            "rows": [ { "cells": [ { "type": "panel", "look": "b", "shape": "circles",
            "rows": [ { "height": 24, "cells": [ { "type": "spacer", "w": 20 } ] } ] } ] } ] } ]})")));
    }
    // panels' own rows are read too; what comes out reads back the same
    void aPanelDocumentComesBackEqual() {
        const QJsonObject nested = obj(R"({"rows": [ { "cells": [ { "type": "panel", "rows": [ { "ink": "link",
            "cells": [ { "type": "spacer", "w": 20 } ] } ] } ] } ]})");
        const QJsonObject inner = rowsOf(nested)[0].toObject()["cells"].toArray()[0].toObject()["rows"].toArray()[0].toObject();
        QCOMPARE(inner["cells"].toArray()[0].toObject()["text"].toString(), QStringLiteral("link"));
        QVERIFY(!inner.contains("ink"));
        for (const char* f : {"data/royale-player.json", "data/hifi-today/theme.json"}) {
            QJsonObject d = fileObj(QFINDTESTDATA(f));
            if (d.contains("layouts")) d = d["layouts"].toObject()["hifi-deck"].toObject();
            const QJsonObject once = ThemeFormat::panelLayout(d);
            QCOMPARE(text(ThemeFormat::panelLayout(once)), text(once));
        }
        for (const QString& id : ThemeFormat::builtInLayoutIds()) {
            const QJsonObject b = ThemeFormat::builtInLayout(id);
            QCOMPARE(text(ThemeFormat::panelLayout(b)), text(b));
        }
    }

    // ---- rows as stacks ----
    // A stacked row is an across child of a down root; a negative gap is the row's
    void aStackedRowIsAnAcrossChild() {
        const QJsonObject s = STACKED("rows.json");
        QJsonObject root = s; root.remove("items");
        QCOMPARE(text(root), text(obj(R"({"height": 77, "dir": "down", "gap": 4,
            "padLeft": 12, "padRight": 12, "justify": "centre", "offset": 2})")));
        const QJsonArray items = s["items"].toArray();
        QCOMPARE(text(items[0]), text(obj(R"({"type": "panel", "dir": "across", "gap": 8, "maxH": 28, "items": [
            { "type": "thumb", "width": 48, "height": 28 }, { "type": "title", "width": "fill", "lines": 2 } ]})")));
        QCOMPARE(text(items[1]), text(obj(R"({"type": "panel", "dir": "across", "gap": 8, "maxH": 24, "items": [
            { "type": "play", "size": 22 }, { "type": "scrub", "width": "fill", "height": 24 }, { "type": "button", "id": "queue" } ]})")));
    }
    void aSingleCentredRowIsTheBar() {
        const QJsonObject s = ThemeFormat::stackLayout(ThemeFormat::builtInLayout("strip"));
        QCOMPARE(s["dir"].toString(), QStringLiteral("across"));
        QCOMPARE(s["gap"].toDouble(), 6.0);
        QVERIFY(!s.contains("justify") && !s.contains("rows") && !s.contains("vcenter"));
        const QJsonArray items = s["items"].toArray();
        QCOMPARE(items.size(), 12);
        QCOMPARE(text(items[1]), text(obj(R"({"type": "title", "width": "fill", "lines": 1, "artist": "inline", "gapBefore": 8})")));
    }
    // a root row with its own pad spans the bar's sides and pads itself
    void aRowsOwnPadReachesTheSides() {
        const QJsonObject s = ThemeFormat::stackLayout(fileObj(QFINDTESTDATA("data/royale-player.json")));
        QCOMPARE(text(s["items"].toArray()[0]), text(obj(R"({"type": "panel", "dir": "across", "gap": 8, "maxH": 17,
            "reach": "sides", "padLeft": 10, "padRight": 10, "items": [ { "type": "panel", "width": "fill", "look": "display",
            "text": "displayInk", "shape": "rect", "dir": "across", "gap": 8, "maxH": 17, "items": [
            { "type": "title", "width": "fill", "lines": 1, "artist": "inline", "size": 11 },
            { "type": "time", "size": 11, "sep": " / " } ] } ]})")));
    }
    // lines 79, 64 and 54 above the bottom: each band as tall as its nearer neighbour leaves it, on whole pixels
    void edgeRowsStackByWhereTheyDraw() {
        const QJsonArray items = STACKED("edge-rows.json")["items"].toArray();
        QCOMPARE(items.size(), 2);
        QCOMPARE(text(items[1]), text(obj(R"({"type": "panel", "dir": "down", "reach": "bottom", "height": "fill",
            "justify": "end", "padBottom": 49, "items": [
            { "type": "panel", "dir": "across", "gap": 8, "padLeft": 20, "padRight": 12, "height": 14,
              "items": [ { "type": "spacer", "width": 40 } ] },
            { "type": "panel", "dir": "across", "gap": 8, "padLeft": 12, "padRight": 12, "height": 10, "gapBefore": 3,
              "items": [ { "type": "spacer", "width": 50 } ] },
            { "type": "panel", "dir": "across", "gap": 2, "padLeft": 12, "padRight": 12, "height": 10, "gapBefore": 0,
              "items": [ { "type": "spacer", "width": 60 } ] } ]})")));
    }
    // only a full-height panel makes a band the bar's height; a fill-height leaf stays on its line
    void aFillHeightLeafIsNoWholeBand() {
        const auto band = [](const char* cell) {
            const QJsonObject s = ThemeFormat::stackLayout(obj(QStringLiteral(R"({"height": 77, "rows": [
                { "at": "bottom", "height": 10, "padTop": 5, "padBottom": 5, "cells": [ %1 ] } ]})").arg(QLatin1String(cell)).toUtf8().constData()));
            return s["items"].toArray()[0].toObject()["items"].toArray()[0].toObject();
        };
        QCOMPARE(band(R"({ "type": "scrub", "width": "fill", "h": "fill" })")["height"].toDouble(), 10.0);
        QCOMPARE(band(R"({ "type": "panel", "h": "fill", "look": "accent" })")["height"].toDouble(), 77.0);
    }
    void aShortEdgeRowIsAFitBand() {
        const QJsonObject v = ThemeFormat::stackLayout(ThemeFormat::builtInLayout("centre"))["variants"].toArray()[0].toObject();
        QCOMPARE(text(v["items"].toArray()[1]), text(obj(R"({"type": "panel", "dir": "down", "reach": "bottom", "height": "fill",
            "justify": "end", "padBottom": 0, "items": [ { "type": "panel", "dir": "across", "gap": 8, "height": "fit",
            "maxH": 10, "padLeft": 0, "padRight": 0, "items": [
            { "type": "scrub", "width": "fill", "height": 10, "edge": true, "track": 3, "hover": 8 } ] } ]})")));
    }
    // Hi-Fi's screen is one band holding its three, its look reaching the bar's top and bottom
    void hifisDisplayIsOneBandWithItsLook() {
        const QJsonArray items = STACKED("hifi-panels.json")["items"].toArray();
        QCOMPARE(items.size(), 1);
        QCOMPARE(text(items[0]), text(obj(R"({"type": "panel", "dir": "down", "reach": "bottom", "height": "fill",
            "justify": "end", "padBottom": 10, "items": [
            { "type": "panel", "dir": "across", "gap": 8, "padLeft": 13, "padRight": 136, "height": 34, "items": [
              { "type": "panel", "width": "fill", "look": "vfd", "text": "vfdInk", "dir": "down",
                "insetTop": -14, "insetBottom": -52, "items": [
                { "type": "panel", "dir": "across", "gap": 8, "padLeft": 12, "padRight": 12, "height": 14, "items": [
                  { "type": "title", "width": "fill", "lines": 1, "artist": "none", "size": 15 },
                  { "type": "time", "size": 12, "sep": " / " } ] },
                { "type": "panel", "dir": "across", "gap": 8, "padLeft": 12, "padRight": 12, "height": 10, "gapBefore": 3,
                  "items": [ { "type": "artist", "size": 11, "width": "fill" } ] },
                { "type": "panel", "dir": "across", "gap": 8, "padLeft": 12, "padRight": 12, "height": 4, "gapBefore": 3,
                  "items": [ { "type": "scrub", "width": "fill", "height": 6, "track": 6, "hover": 6, "corners": 0, "bubble": true } ] } ] } ] },
            { "type": "panel", "dir": "across", "gap": 8, "padLeft": 0, "padRight": 0, "height": 4, "gapBefore": 0,
              "items": [ { "type": "spacer", "width": "fill" }, { "type": "volume", "width": 124 } ] },
            { "type": "panel", "dir": "across", "gap": 0, "padLeft": 13, "padRight": 136, "height": 26, "gapBefore": 12,
              "items": [
              { "type": "prev", "disc": true, "face": "trKey", "discW": 40, "discH": 26, "size": 26, "glyph": 11 },
              { "type": "play", "disc": true, "face": "playKey", "discW": 54, "discH": 30, "size": 30, "glyph": 13, "gapBefore": 6 },
              { "type": "next", "disc": true, "face": "trKey", "discW": 40, "discH": 26, "size": 26, "glyph": 11, "gapBefore": 6 },
              { "type": "spacer", "width": 24 },
              { "type": "button", "id": "eq", "size": 28, "hideUnder": 410 },
              { "type": "button", "id": "vis", "size": 28, "gapBefore": 6, "hideUnder": 410 },
              { "type": "button", "id": "queue", "size": 28, "gapBefore": 6, "hideUnder": 410 },
              { "type": "spacer", "width": "fill" } ] } ]})")));
    }
    // A line at 70 inside the display's span (49 to 83) with other pads stays
    // outside: 49 - (70 + 6 / 2) = -24 puts it back. With the display row's pads it is drawn in the display.
    void anOverlapKeepsItsPixels() {
        const QJsonObject doc = fileObj(QFINDTESTDATA("data/bar-v12/overlap.json"));
        QJsonArray bands = ThemeFormat::stackLayout(doc)["items"].toArray()[0].toObject()["items"].toArray();
        QCOMPARE(bands.size(), 3);
        QCOMPARE(bands[0].toObject()["height"].toDouble(), 34.0);
        QCOMPARE(bands[1].toObject()["gapBefore"].toDouble(), -24.0);
        QCOMPARE(bands[1].toObject()["height"].toDouble(), 6.0);
        QCOMPARE(bands[2].toObject()["gapBefore"].toDouble(), 29.0);
        QJsonArray rows = doc["rows"].toArray();
        QJsonObject over = rows[1].toObject(); over["padLeft"] = 13; over["padRight"] = 136; rows[1] = over;
        QJsonObject moved = doc; moved["rows"] = rows;
        bands = ThemeFormat::stackLayout(moved)["items"].toArray()[0].toObject()["items"].toArray();
        QCOMPARE(bands.size(), 2);
        const QJsonArray inner = bands[0].toObject()["items"].toArray()[0].toObject()["items"].toArray();
        QCOMPARE(inner.size(), 4);
        QCOMPARE(inner[1].toObject()["gapBefore"].toDouble(), 75.0 - 73);
        QCOMPARE(inner[1].toObject()["padLeft"].toDouble(), 0.0);
    }
    // one row: the panel across, the row's pads on its own; several: down, rowGap 4
    void panelsBecomeContainers() {
        const QJsonArray cells = STACKED("panels.json")["items"].toArray()[0].toObject()["items"].toArray();
        QCOMPARE(text(cells[0]), text(obj(R"({"type": "panel", "pad": 6, "padLeft": 13, "look": "accent", "dir": "across",
            "gap": 4, "maxH": 32, "items": [ { "type": "spacer", "width": 20 }, { "type": "spacer", "width": 20 } ]})")));
        QCOMPARE(text(cells[1]), text(obj(R"({"type": "panel", "width": 120, "dir": "down", "gap": 4, "items": [
            { "type": "panel", "dir": "across", "gap": 8, "maxH": 10, "items": [ { "type": "spacer", "width": 10 } ] },
            { "type": "panel", "dir": "across", "gap": 2, "maxH": 12, "items": [ { "type": "spacer", "width": 12 } ] },
            { "type": "panel", "dir": "across", "gap": 8, "maxH": 14, "padLeft": 1, "padRight": 1,
              "items": [ { "type": "spacer", "width": 14 } ] } ]})")));
    }
    void variantsAreConvertedToo() {
        const QJsonObject s = STACKED("variants.json");
        QCOMPARE(s["dir"].toString(), QStringLiteral("across"));
        QCOMPARE(text(s["variants"].toArray()[0]), text(obj(R"({"maxWidth": "narrow", "height": 56, "dir": "down", "gap": 4,
            "padLeft": 12, "padRight": 12, "justify": "centre", "items": [
            { "type": "panel", "dir": "across", "gap": 8, "maxH": 20, "items": [ { "type": "play" } ] },
            { "type": "panel", "dir": "across", "gap": 8, "maxH": 16, "items": [ { "type": "scrub", "width": "fill" } ] } ]})")));
        // a variant across under a document down takes back the document's centring
        QJsonObject flip = fileObj(QFINDTESTDATA("data/bar-v12/rows.json"));
        flip["variants"] = QJsonArray{obj(R"({"maxWidth": 300, "rows": [ { "cells": [ { "type": "play" } ] } ]})")};
        flip.remove("vOffset");
        const QJsonObject v = ThemeFormat::stackLayout(flip)["variants"].toArray()[0].toObject();
        QCOMPARE(v["dir"].toString(), QStringLiteral("across"));
        QCOMPARE(v["justify"].toString(), QStringLiteral("start"));
    }
    // a fill panel had no say in its row's height: a row of only those is its stated height
    void aRowOfFillPanelsKeepsItsHeight() {
        const QJsonObject row = STACKED("fill-row.json")["items"].toArray()[0].toObject();
        QCOMPARE(row["height"].toDouble(), 40.0);
        QVERIFY(!row.contains("maxH"));
        QCOMPARE(row["items"].toArray()[0].toObject()["height"].toString(), QStringLiteral("fill"));
        // a Concrete document with fill cards: the title and time cards fill their 30 px row
        const QJsonObject outer = STACKED("concrete-fill.json")["items"].toArray()[0].toObject();
        QCOMPARE(outer["maxH"].toDouble(), 62.0);
        const QJsonObject cards = outer["items"].toArray()[1].toObject()["items"].toArray()[0].toObject();
        QCOMPARE(cards["height"].toDouble(), 30.0);
        QVERIFY(!cards.contains("maxH"));
        // a mixed row stays a cap
        QCOMPARE(outer["items"].toArray()[1].toObject()["items"].toArray()[1].toObject()["maxH"].toDouble(), 29.0);
        // a panel's one row, and a fit edge band, the same
        const QJsonObject panel = ThemeFormat::stackLayout(obj(R"({"height": 77, "rows": [ { "height": 50, "cells": [
            { "type": "panel", "rows": [ { "height": 20, "cells": [ { "type": "panel", "h": "fill", "look": "card", "rows": [] } ] } ] },
            { "type": "panel", "rows": [ { "at": "bottom", "height": 20, "padTop": 2, "padBottom": 2,
                "cells": [ { "type": "panel", "h": "fill", "look": "card", "rows": [] } ] } ] } ] } ]})"))["items"].toArray()[0].toObject();
        const QJsonArray cells = panel["items"].toArray();
        QCOMPARE(cells[0].toObject()["height"].toDouble(), 20.0);
        QVERIFY(!cells[0].toObject().contains("maxH"));
        const QJsonObject band = cells[1].toObject()["items"].toArray()[0].toObject()["items"].toArray()[0].toObject();
        QCOMPARE(band["height"].toDouble(), 16.0);
        QVERIFY(!band.contains("maxH"));
    }
    // format 12 read "30" as 30
    void numbersWrittenAsStringsAreRead() {
        const QJsonObject s = ThemeFormat::stackLayout(obj(R"({"height": "60", "rows": [
            { "height": "30", "gap": "6", "cells": [ { "type": "play", "flex": "1" }, { "type": "spacer", "gap": "4", "w": "10" } ] } ]})"));
        QCOMPARE(s["height"].toDouble(), 60.0);
        QCOMPARE(text(s["items"].toArray()[0]), text(obj(R"({"type": "panel", "dir": "across", "gap": 6, "maxH": 30, "items": [
            { "type": "play", "width": "fill" }, { "type": "spacer", "gapBefore": 4, "width": 10 } ]})")));
    }
    // a padTop past the row's height puts its line under the bar: its band stands on the bottom
    void anEdgeBandStaysOnTheBar() {
        const QJsonObject group = ThemeFormat::stackLayout(obj(R"({"height": 77, "rows": [
            { "at": "bottom", "height": 24, "padTop": 40, "cells": [ { "type": "scrub", "flex": 1 } ] } ]})"))["items"].toArray()[0].toObject();
        QCOMPARE(group["padBottom"].toDouble(), 0.0);
        QCOMPARE(group["items"].toArray()[0].toObject()["height"].toDouble(), 2.0);
    }
    // rule 5 for each of several full-height panels in one edge row: one band, the panels side by side
    void twoFullHeightPanelsShareABand() {
        const QJsonObject group = ThemeFormat::stackLayout(obj(R"({"height": 80, "rows": [ { "at": "bottom", "height": 80, "cells": [
            { "type": "panel", "h": "fill", "look": "a", "rows": [ { "at": "bottom", "height": 20, "cells": [ { "type": "play" } ] } ] },
            { "type": "panel", "h": "fill", "look": "b", "flex": 1,
              "rows": [ { "at": "bottom", "height": 40, "cells": [ { "type": "next" } ] } ] } ] } ]})"))["items"].toArray()[0].toObject();
        const QJsonArray bands = group["items"].toArray();
        QCOMPARE(bands.size(), 1);
        const QJsonObject band = bands[0].toObject();
        QCOMPARE(band["height"].toDouble(), 40.0);
        const QJsonArray boxes = band["items"].toArray();
        QCOMPARE(boxes.size(), 2);
        QCOMPARE(text(boxes[0]), text(obj(R"({"type": "panel", "look": "a", "height": "fill", "dir": "down", "justify": "end",
            "padBottom": 0, "insetTop": -40, "insetBottom": 0, "items": [ { "type": "panel", "dir": "across", "gap": 8,
            "padLeft": 0, "padRight": 0, "height": "fit", "maxH": 20, "items": [ { "type": "play" } ] } ]})")));
        QCOMPARE(boxes[1].toObject()["width"].toString(), QStringLiteral("fill"));
        QCOMPARE(boxes[1].toObject()["look"].toString(), QStringLiteral("b"));
    }
    // a variant written with items takes the document's root keys it lacks
    void anItemsVariantTakesTheRootKeys() {
        const QJsonObject s = ThemeFormat::stackLayout(obj(R"({"height": 77, "vcenter": true, "vOffset": 2, "top": 3,
            "rows": [ { "height": 24, "cells": [ { "type": "play" } ] }, { "height": 24, "cells": [ { "type": "next" } ] } ],
            "variants": [ { "maxWidth": 600, "items": [ { "type": "play" } ] } ]})"));
        QCOMPARE(s["justify"].toString(), QStringLiteral("centre"));
        QCOMPARE(text(s["variants"].toArray()[0]), text(obj(R"({"maxWidth": 600, "items": [ { "type": "play" } ],
            "justify": "start", "offset": 0, "padTop": 0})")));
    }
    // format 13's renames reach an older document only
    void aCurrentDocumentKeepsItsKeys() {
        const QJsonObject doc = obj(R"({"id": "centre", "items": [ { "type": "panel", "minWidth": 300, "items": [
            { "type": "scrub", "w": 40, "h": 6, "radius": 3 }, { "type": "play", "w": 30 }, { "type": "spacer", "reach": "edges" } ] } ]})");
        QJsonObject now = doc; now.remove("id");
        QCOMPARE(text(ThemeFormat::stackLayout(doc, ThemeFormat::kLayoutFormat)), text(now));
        QCOMPARE(text(ThemeFormat::stackLayout(doc, 12)), text(obj(R"({"centreScrub": "auto", "items": [ { "type": "panel",
            "hideUnder": 300, "items": [ { "type": "scrub", "width": 40, "height": 6, "corners": 3 }, { "type": "play", "discW": 30 },
            { "type": "spacer", "reach": "bottom" } ] } ]})")));
        // a document with rows is older whatever its source says
        const QJsonObject rows = obj(R"({"rows": [ { "cells": [ { "type": "spacer", "w": 20, "minWidth": 400 } ] } ]})");
        QCOMPARE(text(ThemeFormat::stackLayout(rows, ThemeFormat::kLayoutFormat)["items"].toArray()[0].toObject()["items"]),
                 text(QJsonArray{obj(R"({"type": "spacer", "width": 20, "hideUnder": 400})")}));
    }
    void aStackedDocumentComesBackEqual() {
        QList<QJsonObject> docs;
        for (const char* f : {"rows.json", "edge-rows.json", "overlap.json", "panels.json", "variants.json", "hifi-panels.json"})
            docs << fileObj(QFINDTESTDATA(QString("data/bar-v12/") + f));
        docs << fileObj(QFINDTESTDATA("data/royale-player.json"));
        for (const QString& id : ThemeFormat::builtInLayoutIds()) docs << ThemeFormat::builtInLayout(id);
        for (const QJsonObject& d : std::as_const(docs)) {
            QVERIFY(!d.isEmpty());
            const QJsonObject once = ThemeFormat::stackLayout(d);
            QVERIFY(once.contains("items") && !once.contains("rows"));
            QCOMPARE(text(ThemeFormat::stackLayout(once)), text(once));
        }
        const QJsonObject items = obj(R"({"height": 40, "items": [ { "type": "play" } ], "variants": [ { "items": [] } ]})");
        QCOMPARE(text(ThemeFormat::stackLayout(items)), text(items));
    }
    void inlineValuesWalkItems() {
        // moc reads a '#' in a raw string as a directive
        const QJsonObject doc = obj("{\"items\": [ { \"type\": \"panel\", \"items\": [ { \"type\": \"panel\", \"look\": { \"colour\": \"#336699\" } } ] } ],"
                                    " \"variants\": [ { \"items\": [ { \"type\": \"play\", \"face\": \"#123456\" } ] } ]}");
        const QList<QJsonValue> got = ThemeFormat::inlineValues(doc);
        QCOMPARE(got.size(), 2);
        QCOMPARE(got[0].toObject()["colour"].toString(), QStringLiteral("#336699"));
        QCOMPARE(got[1].toString(), QStringLiteral("#123456"));
    }
    void facesWithoutHoverWalkItems() {
        const QJsonObject doc = obj("{\"items\": [ { \"type\": \"panel\", \"items\": [ { \"type\": \"play\", \"face\": \"#abcdef\" },"
                                    " { \"type\": \"next\", \"face\": \"trKey\", \"faceHover\": \"accent\" } ] } ]}");
        const QList<QJsonValue> got = ThemeFormat::facesWithoutHover(doc);
        QCOMPARE(got.size(), 1);
        QCOMPARE(got[0].toString(), QStringLiteral("#abcdef"));
    }
};

QTEST_GUILESS_MAIN(TestThemeFormat)
#include "tst_themeformat.moc"
