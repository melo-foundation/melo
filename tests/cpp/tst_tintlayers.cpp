#include <QtTest>
#include <QJsonArray>
#include <QJsonDocument>
#include "ThemeFormat.h"

using namespace ThemeFormat;

// A tint's layers: every place following the tint draws them in its own colour,
// as Apply and Position say; shadows and halos keep the colour.
class TestTintLayers : public QObject {
    Q_OBJECT

    static QJsonObject j(const char* s) { return QJsonDocument::fromJson(QByteArray(s)).object(); }
    static QJsonArray ja(const char* s) { return QJsonDocument::fromJson(QByteArray(s)).array(); }
    // Paper #ffffff (grey: dc/hue refs) and a coloured Ink
    static QJsonArray tints(const char* paperExtra = "", const char* inkExtra = "") {
        QJsonObject paper = j((QByteArray("{\"id\":\"ground\",\"name\":\"Paper\",\"colour\":\"") + "\x23" "ffffff\"" + paperExtra + "}").constData());
        QJsonObject ink = j((QByteArray("{\"id\":\"ink\",\"name\":\"Ink\",\"colour\":\"") + "\x23" "203080\"" + inkExtra + "}").constData());
        return QJsonArray{paper, ink};
    }
    static QJsonObject place(const QString& hex, const TintDef& t, const char* id) {
        return QJsonObject{{"colour", hex}, {"tint", placeRef(parseHex(hex), t, QLatin1String(id))}};
    }
    static QJsonArray layersOf(const QJsonValue& v) { return v.toObject().value("layers").toArray(); }
    static QString col(const QJsonValue& l) { return l.toObject().value("colour").toString(); }

private slots:
    void parsesFields() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}],"apply":"always","position":"over")"));
        QCOMPARE(m["ground"].layers.size(), 1);
        QVERIFY(m["ground"].apply == TintApply::Always);
        QVERIFY(m["ground"].position == TintPosition::Over);
        QVERIFY(m["ink"].layers.isEmpty());
        QVERIFY(m["ink"].apply == TintApply::Follow);
        QVERIFY(m["ink"].position == TintPosition::Replace);
        const TintMap nine = tintMap(tints(R"(,"layers":[{},{},{},{},{},{},{},{},{}])"));
        QCOMPARE(nine["ground"].layers.size(), kTintLayers);
    }

    // no tint with layers: the resolved palette is the one before this feature
    void absentIsIdentity() {
        const TintMap m = tintMap(tints());
        QJsonObject raw;
        raw["card"] = place("#e6e6e6", m["ground"], "ground");
        raw["text"] = place("#203080", m["ink"], "ink");
        raw["card::edge"] = place("#203080", m["ink"], "ink");
        raw["cardHover"] = j(R"({"layers":[{"kind":"card"},{"kind":"text","opacity":0.08}]})");
        QCOMPARE(expandTintLayers(raw["card"], m), raw["card"]);
        QJsonObject withEmpty = raw;
        const QJsonObject a = resolveTree(raw, m);
        const QJsonObject b = resolveTree(raw, tintMap(tints(R"(,"layers":[])", R"(,"apply":"always")")));
        QCOMPARE(QJsonDocument(a).toJson(), QJsonDocument(b).toJson());
    }

    // each place draws the stack in its own colour: hover stays apart
    void placeColourPerPlace() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}])"));
        QJsonObject raw;
        raw["card"] = place("#e6e6e6", m["ground"], "ground");
        raw["cardHover"] = place("#d6d6d6", m["ground"], "ground");
        const QJsonObject out = resolveTree(raw, m);
        QCOMPARE(col(layersOf(out["card"])[0]), QStringLiteral("#e6e6e6"));
        QCOMPARE(col(layersOf(out["cardHover"])[0]), QStringLiteral("#d6d6d6"));
        QCOMPARE(layersOf(out["card"])[0].toObject().value("source").toString(), QStringLiteral("comic"));
        QCOMPARE(layersOf(out["card"])[0].toObject().value("@tint").toString(), QStringLiteral("ground"));
        QVERIFY(layersOf(out["card"])[0].toObject().value("@place").toBool());
    }

    void offsetFromPlace() {
        const TintMap m = tintMap(tints("", R"(,"layers":[{"source":"comic","tint":{"l":0.1,"c":1,"h":0}}])"));
        const QJsonValue e = expandTintLayers(place("#806040", m["ink"], "ink"), m);
        const double want = lchOf(parseHex("#806040")).L + 0.1;
        QVERIFY(std::abs(lchOf(parseHex(col(layersOf(e)[0]))).L - want) < 0.002);
        QVERIFY(!layersOf(e)[0].toObject().contains("tint"));
    }

    void followSkipsOwnFill() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}])"));
        QJsonObject own = place("#e6e6e6", m["ground"], "ground");
        own["source"] = "opal";
        QCOMPARE(expandTintLayers(own, m), QJsonValue(own));
        QVERIFY(expandTintLayers(place("#e6e6e6", m["ground"], "ground"), m).toObject().contains("layers"));
    }
    void forcedTakesOwnFill() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}],"apply":"forced")"));
        QJsonObject own = place("#e6e6e6", m["ground"], "ground");
        own["source"] = "opal";
        QCOMPARE(layersOf(expandTintLayers(own, m))[0].toObject().value("source").toString(), QStringLiteral("comic"));
    }
    void optOutHoldsUnderForced() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}],"apply":"forced")"));
        QJsonObject p = place("#e6e6e6", m["ground"], "ground");
        QJsonObject ref = p["tint"].toObject(); ref["layers"] = false; p["tint"] = ref;
        QCOMPARE(expandTintLayers(p, m), QJsonValue(p));
    }
    void alwaysBeatsOptOut() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}],"apply":"always")"));
        QJsonObject p = place("#e6e6e6", m["ground"], "ground");
        QJsonObject ref = p["tint"].toObject(); ref["layers"] = false; p["tint"] = ref;
        QVERIFY(expandTintLayers(p, m).toObject().contains("layers"));
    }

    void positions() {
        for (const char* pos : {"replace", "under", "over"}) {
            const QByteArray extra = QByteArray(R"(,"layers":[{"source":"comic"}],"position":")") + pos + "\"";
            const TintMap m = tintMap(tints(extra.constData()));
            const QJsonArray ls = layersOf(expandTintLayers(place("#e6e6e6", m["ground"], "ground"), m));
            if (!qstrcmp(pos, "replace")) { QCOMPARE(ls.size(), 1); QCOMPARE(ls.at(0).toObject()["source"].toString(), QStringLiteral("comic")); }
            if (!qstrcmp(pos, "under")) { QCOMPARE(ls.size(), 2); QCOMPARE(ls.at(0).toObject()["source"].toString(), QStringLiteral("comic")); QVERIFY(ls.at(1).toObject()["tint"].isObject()); }
            if (qstrcmp(pos, "replace")) for (const QJsonValue& l : ls) QVERIFY(l.toObject()["@place"].toBool());
            if (!qstrcmp(pos, "over")) { QCOMPARE(ls.size(), 2); QVERIFY(ls.at(0).toObject()["tint"].isObject()); QCOMPARE(ls.at(1).toObject()["source"].toString(), QStringLiteral("comic")); }
        }
    }

    // a place that is one layer of a stack: only that layer moves
    void stackLayerPositions() {
        const TintMap m = tintMap(tints("", R"(,"layers":[{"source":"comic"}])"));
        QJsonObject edge = place("#203080", m["ink"], "ink");
        edge["mask"] = "edge"; edge["maskDist"] = 3; edge["opacity"] = 0.5;
        const QJsonObject e{{"layers", QJsonArray{place("#ffffff", m["ground"], "ground"), edge}}};
        const QJsonArray ls = layersOf(expandTintLayers(e, m));
        QCOMPARE(ls.size(), 2);
        QCOMPARE(ls[0], e["layers"].toArray()[0]);
        QCOMPARE(ls.at(1).toObject()["source"].toString(), QStringLiteral("comic"));
        QCOMPARE(ls.at(1).toObject()["mask"].toString(), QStringLiteral("edge"));
        QCOMPARE(ls.at(1).toObject()["maskDist"].toDouble(), 3.0);
        QCOMPARE(ls.at(1).toObject()["opacity"].toDouble(), 0.5);
    }

    // a stop following another tint follows that tint; "place" is the place's colour
    void otherTintRefInLayer() {
        const TintMap m = tintMap(tints(",\"layers\":[{\"source\":\"comic\",\"params\":{\"colours\":[\"place\",\"\x23" "000000\"],\"tints\":[null,{\"id\":\"ink\",\"l\":0,\"c\":1,\"h\":0}]}}]"));
        QJsonObject raw;
        raw["card"] = place("#e6e6e6", m["ground"], "ground");
        const QJsonObject l = layersOf(resolveTree(raw, m)["card"])[0].toObject();
        const QJsonArray cols = l["params"].toObject()["colours"].toArray();
        QCOMPARE(cols[0].toString(), QStringLiteral("#e6e6e6"));
        QCOMPARE(cols[1].toString(), QStringLiteral("#203080"));
        QCOMPARE(l["@placeStops"].toInt(), 1);
    }

    // Natural: a palette fill in its own colours at every place, never the place's, even with
    // a list stored beside the marker; a fill with no list keeps none
    void naturalKeepsTheFillsColours() {
        const TintMap m = tintMap(tints(",\"layers\":[{\"source\":\"prism\",\"natural\":true,\"params\":{\"speed\":0,\"colours\":[\"place\"]}},{\"source\":\"prism\",\"params\":{\"speed\":0}}]"));
        QJsonObject raw;
        raw["card"] = place("\x23" "e6e6e6", m["ground"], "ground");
        raw["cardHover"] = place("\x23" "d6d6d6", m["ground"], "ground");
        const QJsonObject out = resolveTree(raw, m);
        for (const char* k : {"card", "cardHover"}) {
            const QJsonArray ls = layersOf(out[k]);
            QCOMPARE(ls.size(), 2);
            for (const QJsonValue& l : ls) {
                QCOMPARE(l.toObject()["source"].toString(), QStringLiteral("prism"));
                QVERIFY2(!l.toObject()["params"].toObject().contains("colours"), k);
            }
        }
    }

    // an offset from a grey tint: chroma added and the hue itself, at every place
    void greyOffsetKeepsItsHue() {
        const TintMap m = tintMap(tints(",\"layers\":[{\"source\":\"comic\",\"tint\":{\"l\":0,\"dc\":0.1,\"hue\":250}}]"));
        const QJsonValue e = expandTintLayers(place("\x23" "777777", m["ground"], "ground"), m);
        const Lch got = lchOf(parseHex(col(layersOf(e)[0])));
        QVERIFY(got.C > 0.08);
        QVERIFY(std::abs(got.h - 250) < 2);
        QVERIFY(std::abs(got.L - lchOf(parseHex("\x23" "777777")).L) < 0.01);
    }

    void inkKeepsEffect() {
        const TintMap m = tintMap(tints("", R"(,"layers":[{"source":"comic"}])"));
        QJsonObject t = place("#203080", m["ink"], "ink");
        t["effect"] = j("{\"kind\":\"outline\",\"size\":1.5,\"colour\":\"\x23" "000000\"}");
        const QJsonObject e = expandTintLayers(t, m).toObject();
        QVERIFY(e.contains("effect"));
        QCOMPARE(layersOf(e).size(), 1);
        QVERIFY(!layersOf(e)[0].toObject().contains("effect"));
    }

    void shadowNotExpandedEdgeIs() {
        const TintMap m = tintMap(tints("", R"(,"layers":[{"source":"comic"}])"));
        QJsonObject raw;
        raw["card"] = "#ffffff";
        raw["card::edge"] = place("#203080", m["ink"], "ink");
        QJsonObject sh = place("#203080", m["ink"], "ink");
        sh["dx"] = 0; sh["dy"] = 2; sh["blur"] = 4;
        raw["card::shadow"] = QJsonObject{{"layers", QJsonArray{sh}}};
        const QJsonObject out = resolveTree(raw, m);
        QCOMPARE(layersOf(out["card::edge"]).at(0).toObject()["source"].toString(), QStringLiteral("comic"));
        QVERIFY(!out["card::shadow"].toObject()["layers"].toArray()[0].toObject().contains("source"));
    }

    void kindLayerSeesExpansion() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}])"));
        QJsonObject raw;
        raw["card"] = place("#e6e6e6", m["ground"], "ground");
        raw["text"] = "#000000";
        raw["cardHover"] = j(R"({"layers":[{"kind":"card"},{"kind":"text","opacity":0.08}]})");
        const QJsonArray ls = layersOf(resolveTree(raw, m)["cardHover"]);
        QCOMPARE(ls.at(0).toObject()["source"].toString(), QStringLiteral("comic"));
        QCOMPARE(ls.size(), 2);
    }

    void capAt16() {
        const TintMap m = tintMap(tints(R"(,"layers":[{},{},{},{},{},{},{},{}])"));
        QJsonArray ls;
        for (int i = 0; i < 11; ++i) ls.append("#101010");
        ls.append(place("#e6e6e6", m["ground"], "ground"));
        QCOMPARE(layersOf(expandTintLayers(QJsonObject{{"layers", ls}}, m)).size(), kEntryLayers);
    }

    void goneTintUntouched() {
        const TintMap m = tintMap(tints(R"(,"layers":[{"source":"comic"}])"));
        QJsonObject p{{"colour", "#123456"}, {"tint", j(R"({"id":"gone","l":0,"c":1,"h":0})")}};
        QCOMPARE(expandTintLayers(p, m), QJsonValue(p));
        QJsonObject raw; raw["card"] = p;
        QCOMPARE(resolveTree(raw, m)["card"].toString(), QStringLiteral("#123456"));
    }
};

QTEST_MAIN(TestTintLayers)
#include "tst_tintlayers.moc"
