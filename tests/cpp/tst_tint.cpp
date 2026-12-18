#include <QtTest>
#include <QDir>
#include <QJsonArray>
#include <QJsonDocument>
#include <cmath>
#include "ThemeFormat.h"

using namespace ThemeFormat;

class TestTint : public QObject {
    Q_OBJECT

    static TintDef tint(const char* hex) { TintDef t; t.colour = parseHex(QLatin1String(hex)); return t; }
    static QString hex(const Rgb& c) { return toHex(c); }

private slots:
    void assignIsLossless() {
        QStringList colours;
        const QString dir = QStringLiteral(MELO_SOURCE_DIR "/tests/fixtures/themes-user");
        if (!QDir(dir).exists()) QSKIP("no tests/fixtures/themes-user");
        for (const QString& n : QDir(dir).entryList({"*.json"}, QDir::Files)) {
            QFile f(dir + "/" + n);
            if (!f.open(QIODevice::ReadOnly)) continue;
            const QJsonObject pal = QJsonDocument::fromJson(f.readAll()).object()["palette"].toObject();
            for (auto it = pal.constBegin(); it != pal.constEnd(); ++it) colours << literalsOf(it.value());
        }
        colours.removeDuplicates();
        QVERIFY(colours.size() > 300);
        int checked = 0;
        for (const char* t : {"#c9a227", "#2563eb", "#808080", "#000000", "#ffffff", "#7a3cff", "#141414", "#e8962a"}) {
            const TintDef td = tint(t);
            for (const QString& h : colours) {
                Rgb c = parseHex(h);
                if (!c.ok) continue;
                const QJsonObject ref = placeRef(c, td, "t1");
                const Rgb back = placeColour(ref, td, c.a);
                QCOMPARE(hex(back), hex(c));
                ++checked;
            }
        }
        qInfo("%d places assigned and drawn back, %d distinct colours", checked, int(colours.size()));
    }

    void movingKeepsOffsets() {
        const TintDef a = tint("#b08d3c");
        const char* places[] = {"#6e5520", "#d8b866", "#8a6a2b", "#f2e2b0", "#3d2e10"};
        TintDef moved = tint("#3c7ab0");
        for (const char* p : places) {
            const Rgb c = parseHex(QLatin1String(p));
            const QJsonObject ref = placeRef(c, a, "t1");
            const Rgb now = placeColour(ref, moved, 1);
            const QJsonObject again = placeRef(now, moved, "t1");
            QVERIFY2(std::abs(again["l"].toDouble() - ref["l"].toDouble()) < 0.002, p);
            const Lch was = lchOf(c), is = lchOf(now), tw = lchOf(a.colour), ti = lchOf(moved.colour);
            QVERIFY2(std::abs((is.L - ti.L) - (was.L - tw.L)) < 0.002, p);
            double dh = (is.h - ti.h) - (was.h - tw.h);
            while (dh > 180) dh -= 360;
            while (dh < -180) dh += 360;
            if (was.C > 0.01 && is.C > 0.01) QVERIFY2(std::abs(dh) < 1.0, qPrintable(QString::number(dh)));
            QVERIFY(hex(now) != QLatin1String(p));
        }
        QSet<QString> seen;
        for (const char* p : places) seen.insert(hex(placeColour(placeRef(parseHex(QLatin1String(p)), a, "t1"), moved, 1)));
        QCOMPARE(seen.size(), 5);
    }

    void greyTint() {
        const TintDef g = tint("#808080");
        const Rgb warm = parseHex("#9a7b5c");
        const QJsonObject ref = placeRef(warm, g, "t1");
        QVERIFY(ref.contains("dc"));
        QVERIFY(ref.contains("hue"));
        QCOMPARE(hex(placeColour(ref, g, 1)), hex(warm));
        const Rgb lighter = placeColour(ref, tint("#a0a0a0"), 1);
        QVERIFY(lchOf(lighter).L > lchOf(warm).L);
        QVERIFY(std::abs(lchOf(lighter).h - lchOf(warm).h) < 1);
        const Rgb blue = placeColour(ref, tint("#4060c0"), 1);
        QVERIFY(std::abs(lchOf(blue).h - lchOf(parseHex("#4060c0")).h) < 1);
    }

    void tintShift() {
        TintDef a = tint("#b08d3c");
        const Rgb p = parseHex("#d8b866");
        const QJsonObject ref = placeRef(p, a, "t1");
        a.shiftL = -0.1;
        const Rgb darker = placeColour(ref, a, 1);
        QVERIFY(std::abs((lchOf(p).L - lchOf(darker).L) - 0.1) < 0.002);
        a.shiftL = 0;
        a.shiftH = 30;
        QVERIFY(std::abs(std::fmod(lchOf(placeColour(ref, a, 1)).h - lchOf(p).h + 360, 360) - 30) < 1);
        a.shiftH = 0;
        QCOMPARE(hex(placeColour(ref, a, 1)), hex(p));
    }

    void greyTintShift() {
        const Rgb warm = parseHex("#f2ece4");
        TintDef g = tint("#efefef");
        const QJsonObject ref = placeRef(warm, g, "t1");
        QVERIFY(ref.contains("dc"));
        g.shiftH = -127;
        const Lch turned = lchOf(placeColour(ref, g, 1));
        QVERIFY(std::abs(std::fmod(turned.h - lchOf(warm).h + 720, 360) - 233) < 2);
        g.shiftH = 0;
        g.shiftC = 2;
        QVERIFY(std::abs(lchOf(placeColour(ref, g, 1)).C / lchOf(warm).C - 2) < 0.05);
        g.shiftL = -0.01; g.shiftC = 2.06; g.shiftH = -127;
        for (const char* p : {"#f2ece4", "#e8e8f0", "#d0c8b8", "#efefef"}) {
            const Rgb c = parseHex(QLatin1String(p));
            const QJsonObject r = placeRef(c, g, "t1");
            QVERIFY2(r.contains("dc"), p);
            QCOMPARE(hex(placeColour(r, g, 1)), hex(c));
        }
    }

    void anUnderlineHasNoHalo() {
        const QJsonValue under = QJsonObject{{"colour", "#0000ee"}, {"effect", QJsonObject{{"kind", "underline"}, {"colour", "#ff0000"}}}};
        QCOMPARE(slotNames(under), QStringList{"Colour"});
        QCOMPARE(slotCount(under), 1);
        const QJsonValue glow = QJsonObject{{"colour", "#0000ee"}, {"effect", QJsonObject{{"kind", "glow"}, {"colour", "#ff0000"}}}};
        QCOMPARE(slotNames(glow), (QStringList{"Colour", "Halo"}));
        QCOMPARE(slotCount(glow), 2);
    }

    void greysStayOut() {
        const QJsonValue knob = QJsonObject{{"layers", QJsonArray{
            QJsonObject{{"colour", "#7c7570"}, {"source", "bevel"}, {"params", QJsonObject{{"colours", QJsonArray{"#ffffff", "#f2ece9", "#dcd4d0"}}}}},
            QJsonObject{{"colour", "#c9761a"}, {"params", QJsonObject{{"colours", QJsonArray{"#f0a030", "#5a5f66"}}}}}}}};
        QCOMPARE(slotCount(knob), 7);
        QCOMPARE(slotNames(knob), (QStringList{"Layer 1", "Layer 1 · stop 1", "Layer 1 · stop 2", "Layer 1 · stop 3",
                                               "Layer 2", "Layer 2 · stop 1", "Layer 2 · stop 2"}));
        const TintDef brass = tint("#c9761a");
        const QJsonValue tied = assignTint(knob, -1, "t1", brass);
        QStringList tiedSlots;
        for (int i = 0; i < 7; ++i) if (!slotRef(tied, i).isEmpty()) tiedSlots << slotNames(knob)[i];
        QCOMPARE(tiedSlots, (QStringList{"Layer 2", "Layer 2 · stop 1"}));
        TintMap m{{"t1", brass}};
        QCOMPARE(resolveRefs(tied, m), knob);
        m["t1"] = tint("#2fb8d8");
        const QJsonValue moved = resolveRefs(tied, m);
        QCOMPARE(literalsOf(moved)[0], QStringLiteral("#7c7570"));
        QCOMPARE(literalsOf(moved)[1], QStringLiteral("#ffffff"));
        QCOMPARE(literalsOf(moved)[3], QStringLiteral("#dcd4d0"));
        QCOMPARE(literalsOf(moved)[6], QStringLiteral("#5a5f66"));
        QVERIFY(literalsOf(moved)[4] != QStringLiteral("#c9761a"));
        QVERIFY(literalsOf(moved)[5] != QStringLiteral("#f0a030"));
        const QJsonValue one = assignTint(knob, 0, "t1", brass);
        QVERIFY(!slotRef(one, 0).isEmpty());
        QCOMPARE(resolveRefs(one, TintMap{{"t1", brass}}), knob);
    }

    void refAlpha() {
        const TintMap m{{"t1", tint("#c9761a")}};
        const QJsonObject ref{{"id", "t1"}, {"l", 0.0}, {"c", 1.0}, {"h", 0.0}};
        QJsonObject withA = ref;
        withA["a"] = 0.25;
        const QJsonValue drawn = resolveRefs(QJsonObject{{"colour", "#80c9761a"}, {"tint", withA}}, m);
        QCOMPARE(drawn.toString(), QStringLiteral("#40c9761a"));
        const QJsonValue own = resolveRefs(QJsonObject{{"colour", "#80c9761a"}, {"tint", ref}}, m);
        QCOMPARE(own.toString(), QStringLiteral("#80c9761a"));
    }

    void slotsInAnEntry() {
        const QJsonValue e = QJsonObject{
            {"layers", QJsonArray{"#20304a", QJsonObject{{"colour", "#556677"}, {"source", "bevel"},
                                                         {"params", QJsonObject{{"colours", QJsonArray{"#c9a227", "#806010"}}}}}}},
            {"effect", QJsonObject{{"kind", "glow"}, {"colour", "#ffeeaa"}}}};
        QCOMPARE(slotCount(e), 5);
        const TintDef t = tint("#b08d3c");
        const QJsonValue one = assignTint(e, 2, "t1", t);
        QCOMPARE(slotRef(one, 2)["id"].toString(), QStringLiteral("t1"));
        QVERIFY(slotRef(one, 1).isEmpty());
        TintMap m{{"t1", t}};
        QCOMPARE(resolveRefs(one, m), QJsonValue(e));
        const QJsonValue all = assignTint(e, -1, "t1", t);
        QCOMPARE(tintsOf(all), QStringList{"t1"});
        QCOMPARE(resolveRefs(all, m), QJsonValue(e));
        m["t1"] = tint("#3c7ab0");
        QVERIFY(resolveRefs(all, m) != QJsonValue(e));
        QCOMPARE(untint(all, -1, {}), QJsonValue(e));
    }

    void allShiftRoundTrip() {
        const char* cols[] = {"#c9a227", "#2563eb", "#808080", "#000000", "#ffffff", "#7a3cff", "#141414", "#80e8962a", "#5a5f66"};
        for (const char* h : cols) {
            const Rgb c = parseHex(QLatin1String(h));
            QCOMPARE(hex(shiftColour(c, Shift{})), hex(c));
            QCOMPARE(hex(shiftColour(c, Shift{0, 1, 360})), hex(c));
            if (!strcmp(h, "#7a3cff")) continue;
            const Rgb there = shiftColour(c, Shift{0, 1, 40});
            const Rgb back = shiftColour(there, Shift{0, 1, -40});
            QVERIFY2(std::abs(back.r - c.r) <= 1.5 / 255 && std::abs(back.g - c.g) <= 1.5 / 255
                     && std::abs(back.b - c.b) <= 1.5 / 255, h);
            QCOMPARE(back.a, c.a);
        }
        QCOMPARE(allShift(QJsonArray{}).none(), true);
        const Shift s = allShift(QJsonArray{QJsonObject{{"id", "t1"}, {"colour", "#808080"}},
                                            QJsonObject{{"id", kAllShiftId}, {"shift", QJsonObject{{"l", 0.1}, {"c", 1.5}, {"h", 30}}}}});
        QCOMPARE(s.l, 0.1); QCOMPARE(s.c, 1.5); QCOMPARE(s.h, 30.0);
        QVERIFY(!tintMap(QJsonArray{QJsonObject{{"id", kAllShiftId}, {"shift", QJsonObject{{"h", 30}}}}}).contains(kAllShiftId));
    }

    void allShiftHueAndGreys() {
        const Shift turn{0, 1, 90};
        for (const char* h : {"#c9a227", "#2563eb", "#3c7ab0"}) {
            const Rgb c = parseHex(QLatin1String(h));
            const Lch a = lchOf(c), b = lchOf(shiftColour(c, turn));
            double dh = b.h - a.h;
            while (dh > 180) dh -= 360;
            while (dh < -180) dh += 360;
            QVERIFY2(std::abs(dh - 90) < 2.0, qPrintable(QStringLiteral("%1 turned %2").arg(h).arg(dh)));
            QVERIFY(std::abs(b.L - a.L) < 0.01);
        }
        for (const char* g : {"#000000", "#141414", "#808080", "#e0e0e0", "#ffffff"}) {
            const Rgb c = parseHex(QLatin1String(g));
            QCOMPARE(hex(shiftColour(c, Shift{0, 2.5, 120})), hex(c));
            const QString lit = hex(shiftColour(c, Shift{0.1, 3, -60}));
            QCOMPARE(lit.mid(1, 2), lit.mid(3, 2));
            QCOMPARE(lit.mid(3, 2), lit.mid(5, 2));
        }
    }

    void allShiftReachesEverySlot() {
        const QJsonValue e = QJsonObject{
            {"layers", QJsonArray{"#20304a",
                                  QJsonObject{{"colour", "#556677"}, {"source", "bevel"},
                                              {"params", QJsonObject{{"colours", QJsonArray{"#c9a227", "#806010"}}}}},
                                  QJsonObject{{"colour", "#ff0000"}, {"source", "image"}, {"params", QJsonObject{{"src", "file:///x.png"}}}},
                                  QJsonObject{{"colour", "#00ff00"}, {"source", "acme.swirl"},
                                              {"params", QJsonObject{{"colours", QJsonArray{"#0000ff"}}}}}}},
            {"effect", QJsonObject{{"kind", "glow"}, {"colour", "#ffeeaa"}}}};
        const QJsonValue s = shiftEntry(e, Shift{0, 1, 60});
        const QStringList before = literalsOf(e), after = literalsOf(s);
        QCOMPARE(after.size(), before.size());
        for (int i = 0; i < before.size(); ++i) {
            const bool own = i == 4 || i == 5 || i == 6;
            QVERIFY2(own ? after[i] == before[i] : after[i] != before[i], qPrintable(before[i]));
        }
        QCOMPARE(shiftEntry(e, Shift{}), e);
        QCOMPARE(shiftEntry(QJsonValue("#2563eb"), Shift{0, 1, 0}), QJsonValue("#2563eb"));
        QVERIFY(shiftEntry(QJsonValue("#2563eb"), Shift{0, 1, 45}) != QJsonValue("#2563eb"));
        QCOMPARE(shiftEntry(QJsonValue("transparent"), Shift{0, 1, 45}), QJsonValue("transparent"));
    }

    void allShiftStacksOnATint() {
        TintDef t = tint("#b08d3c");
        t.shiftH = 20;
        const QJsonObject ref = placeRef(parseHex("#8a6a2b"), tint("#b08d3c"), "t1");
        const Rgb tinted = placeColour(ref, t, 1);
        const Rgb stacked = shiftColour(tinted, Shift{0, 1, 25});
        TintDef both = t;
        both.shiftH = 45;
        const Rgb direct = placeColour(ref, both, 1);
        QVERIFY(deltaE(stacked, direct) < 0.004);
        QVERIFY(hex(stacked) != hex(tinted));
    }

    void hueSetGivesEveryPlaceTheHue() {
        const TintDef a = tint("#c9761a");
        const char* places[] = {"#c9761a", "#8a4f10", "#f0b070", "#e09040", "#6a6a6a"};
        QList<QJsonObject> refs;
        for (const char* p : places) refs << placeRef(parseHex(QLatin1String(p)), a, "t1");
        TintDef set = a; set.hueSet = true; set.shiftH = 250;
        for (int i = 0; i < refs.size(); ++i) {
            const Lch was = lchOf(placeColour(refs[i], a, 1)), now = lchOf(placeColour(refs[i], set, 1));
            if (was.C < kGreyPlace) { QVERIFY2(now.C < kGreyPlace, places[i]); continue; }
            double dh = now.h - 250;
            while (dh > 180) dh -= 360;
            while (dh < -180) dh += 360;
            QVERIFY2(std::abs(dh) < 2.0 || now.C < 0.03, qPrintable(QStringLiteral("%1 at %2").arg(places[i]).arg(now.h)));
            QVERIFY2(std::abs(now.L - was.L) < 0.02, places[i]);
        }
        const QJsonObject r = placeRef(parseHex("#8a4f10"), set, "t1");
        QCOMPARE(hex(placeColour(r, a, 1)), hex(parseHex("#8a4f10")));
        for (int i = 0; i < refs.size(); ++i)
            QCOMPARE(hex(placeColour(refs[i], a, 1)), hex(parseHex(QLatin1String(places[i]))));
        const TintMap m = tintMap(QJsonArray{QJsonObject{{"id", "t1"}, {"colour", "#c9761a"},
                                                         {"shift", QJsonObject{{"h", 250}, {"hmode", "set"}}}}});
        QVERIFY(m.value("t1").hueSet);
        QCOMPARE(m.value("t1").shiftH, 250.0);
    }
    void allColoursHueSet() {
        const Shift set = allShift(QJsonArray{QJsonObject{{"id", kAllShiftId}, {"shift", QJsonObject{{"h", 140}, {"hmode", "set"}}}}});
        QVERIFY(set.hueSet);
        QVERIFY(!set.none());
        for (const char* h : {"#c9a227", "#2563eb", "#c03060"}) {
            const Lch b = lchOf(shiftColour(parseHex(QLatin1String(h)), set));
            QVERIFY2(std::abs(b.h - 140) < 2.0, h);
        }
        for (const char* g : {"#808080", "#202020", "#f0f0f0"})
            QCOMPARE(hex(shiftColour(parseHex(QLatin1String(g)), set)), hex(parseHex(QLatin1String(g))));
    }
    void desktopTintFallsBack() {
        const QJsonArray tints{QJsonObject{{"id", "d"}, {"colour", "systemaccent:#cc3333"}},
                               QJsonObject{{"id", "w"}, {"colour", "system:window"}}};
        const TintMap none = tintMap(tints);
        QCOMPARE(hex(none.value("d").colour), QStringLiteral("#cc3333"));
        QVERIFY(!none.contains("w"));
        const TintMap empty = tintMap(tints, [](const QString&) { return QString(); });
        QCOMPARE(hex(empty.value("d").colour), QStringLiteral("#cc3333"));
        const TintMap live = tintMap(tints, [](const QString& v) {
            return v.startsWith("systemaccent") ? QStringLiteral("#3daee9") : QStringLiteral("#ff202830");
        });
        QCOMPARE(hex(live.value("d").colour), QStringLiteral("#3daee9"));
        QCOMPARE(hex(live.value("w").colour), QStringLiteral("#202830"));
        const QJsonObject slot{{"colour", "#123456"}, {"tint", QJsonObject{{"id", "gone"}, {"l", 0}, {"c", 1}, {"h", 0}}}};
        QCOMPARE(resolveRefs(slot, live).toString(), QStringLiteral("#123456"));
    }

    void followDesktopAtNoOffset() {
        const TintMap tm = tintMap(QJsonArray{QJsonObject{{"id", "d"}, {"colour", "#3daee9"}},
                                              QJsonObject{{"id", "g"}, {"colour", "#202020"}}});
        const QJsonObject entry{{"layers", QJsonArray{"systemaccent:#cc3333", "#101010",
            QJsonObject{{"colour", "system:window"}, {"opacity", 0.5}}}}};
        const QJsonValue out = followDesktop(entry, {{"systemaccent", "d"}, {"system:window", "g"}}, tm);
        const QJsonArray ls = out.toObject()["layers"].toArray();
        QCOMPARE(ls[0].toObject()["colour"].toString(), QStringLiteral("#3daee9"));
        QCOMPARE(ls[0].toObject()["tint"].toObject()["id"].toString(), QStringLiteral("d"));
        QCOMPARE(ls[1].toString(), QStringLiteral("#101010"));
        QCOMPARE(ls[2].toObject()["tint"].toObject()["id"].toString(), QStringLiteral("g"));
        QCOMPARE(ls[2].toObject()["opacity"].toDouble(), 0.5);
        QCOMPARE(resolveRefs(ls[2], tm).toObject()["colour"].toString(), QStringLiteral("#202020"));
        QVERIFY(!isDesktopColour("systemaccent:nope"));
        QVERIFY(!isDesktopColour("system:"));
        const DesktopColour desk = [](const QString& v) {
            return v == QLatin1String("system:selected") ? QStringLiteral("#40cc3333") : QStringLiteral("#ff202020");
        };
        const QJsonValue back = desktopAtZero(out, {{"d", "systemaccent:#cc3333"}, {"g", "system:window"}}, desk);
        QCOMPARE(back, QJsonValue(QJsonObject{{"layers", QJsonArray{"systemaccent:#cc3333", "#101010",
            QJsonObject{{"colour", "system:window"}, {"opacity", 0.5}}}}}));
        const QJsonObject off{{"colour", "#303030"}, {"tint", QJsonObject{{"id", "g"}, {"l", 0.1}, {"dc", 0}, {"hue", 0}}}};
        QCOMPARE(desktopAtZero(off, {{"g", "system:window"}}, desk), QJsonValue(off));
        const QJsonObject sel{{"colour", "#40cc3333"}, {"tint", QJsonObject{{"id", "s"}, {"l", 0}, {"c", 1}, {"h", 0}}}};
        QCOMPARE(desktopAtZero(sel, {{"s", "system:selected"}}, desk).toString(), QStringLiteral("system:selected"));
        QJsonObject opaque = sel; opaque["colour"] = "#cc3333";
        QCOMPARE(desktopAtZero(opaque, {{"s", "system:selected"}}, desk), QJsonValue(opaque));
        const QJsonValue drawn = withDesktopColours(QJsonObject{{"layers", QJsonArray{"system:window", "#101010"}}}, desk);
        QCOMPARE(drawn.toObject()["layers"].toArray()[0].toString(), QStringLiteral("#ff202020"));
    }

    void noOffsetIsByteExact() {
        const QJsonObject ref{{"id", "d"}, {"l", 0}, {"c", 1}, {"h", 0}};
        int bad = 0;
        for (int r = 0; r < 256; r += 5)
            for (int g = 0; g < 256; g += 5)
                for (int b = 0; b < 256; b += 5) {
                    TintDef t;
                    t.colour = Rgb{r / 255.0, g / 255.0, b / 255.0, 1, true};
                    const QString want = QStringLiteral("#dd") + hex(t.colour).mid(1);
                    if (hex(placeColour(ref, t, 0xdd / 255.0)) != want) ++bad;
                }
        QCOMPARE(bad, 0);
    }
};

QTEST_APPLESS_MAIN(TestTint)
#include "tst_tint.moc"
