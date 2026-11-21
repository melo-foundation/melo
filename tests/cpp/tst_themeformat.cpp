#include <QtTest>
#include <QJsonObject>
#include <QJsonArray>
#include <QJsonDocument>
#include "ThemeFormat.h"

static QJsonObject obj(const char* json) { return QJsonDocument::fromJson(json).object(); }
static QJsonObject fileObj(const QString& path) {
    QFile f(path);
    return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
}
static QByteArray text(const QJsonValue& v) { return QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact); }
static QJsonArray rowsOf(const QJsonObject& doc) { return ThemeFormat::panelLayout(doc)["rows"].toArray(); }

// The theme format's pure pieces: the role lists, the opacityScale fold the
// built-ins go through, and how a theme's parts are taken and resolved.
class TestThemeFormat : public QObject {
    Q_OBJECT

private slots:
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
    void theRoleListIsTheFormats() {
        const QStringList roles = ThemeFormat::surfaceRoles();
        QCOMPARE(roles.size(), 27);
        for (const QString& r : roles) QVERIFY(ThemeFormat::isSurfaceRole(r));
        QVERIFY(!ThemeFormat::isSurfaceRole(QStringLiteral("text")));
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
};

QTEST_GUILESS_MAIN(TestThemeFormat)
#include "tst_themeformat.moc"
