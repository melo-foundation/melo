#include "shippedthemes.h"
#include <QtTest>
#include "NextModern.h"
#include <QColor>
#include <functional>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QElapsedTimer>
#include <QRegularExpression>
#include <QTemporaryDir>
#include "LegacyThemes.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"

// Every theme on disk resolves to its golden palette. A real ThemeStore over a
// temp MELO_CONFIG_DIR per fixture folder.
class TestThemeTree : public QObject {
    Q_OBJECT

    static QJsonObject read(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    // every listed theme's palette as the store emits it, by id
    static QJsonObject dumpDir(const QString& from) {
        QTemporaryDir dir;
        if (!dir.isValid()) return {};
        QDir().mkpath(dir.path() + "/themes");
        for (const QString& n : QDir(from).entryList({"*.json"}, QDir::Files))
            QFile::copy(from + "/" + n, dir.path() + "/themes/" + n);
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        QJsonObject out;
        for (const QVariant& v : store.themes()) {
            const QString id = v.toMap().value("id").toString();
            store.setActive(id);
            if (store.activeId() != id) continue;
            // worn as it is, no theme reads as Edited
            if (store.dirty()) out["edited:" + id] = true;
            out[id] = QJsonObject::fromVariantMap(legacyOnly(store.palette()));
        }
        return out;
    }
    // the keys today's QML reads: everything but the tree's own
    static QVariantMap legacyOnly(QVariantMap p) {
        for (auto it = p.begin(); it != p.end();) {
            if (it.key().contains('@') || it.key().contains("::")) it = p.erase(it); else ++it;
        }
        return p;
    }
    static QString fixtures() { return QStringLiteral(MELO_SOURCE_DIR "/tests/fixtures"); }
    // user themes and their goldens are optional: a fixture folder may lack them
    static QString userThemes() { return fixtures() + "/themes-user"; }
    static QString privateGoldens() { return fixtures() + "/themes-user-golden"; }
    static bool haveUserThemes() { return QDir(userThemes()).exists(); }
    // a golden is the shipped file plus its extra half where that exists
    static QJsonObject readGolden(const QString& name) {
        QJsonObject g = read(fixtures() + "/" + name);
        const QJsonObject p = read(privateGoldens() + "/" + name);
        for (auto it = p.constBegin(); it != p.constEnd(); ++it) {
            if (!g[it.key()].isObject() || !it.value().isObject()) { g[it.key()] = it.value(); continue; }
            QJsonObject m = g[it.key()].toObject();
            const QJsonObject add = it.value().toObject();
            for (auto j = add.constBegin(); j != add.constEnd(); ++j) m[j.key()] = j.value();
            g[it.key()] = m;
        }
        return g;
    }
    static bool writeJson(const QString& path, const QJsonObject& o) {
        QDir().mkpath(QFileInfo(path).path());
        QFile f(path);
        return f.open(QIODevice::WriteOnly) && f.write(QJsonDocument(o).toJson(QJsonDocument::Indented)) > 0;
    }
    // a user theme's entry, or its edited: twin, belongs in the extra half
    static bool isUserTheme(QString id) {
        id.remove(QRegularExpression(QStringLiteral("^(edited:|user/)")));
        return QFile::exists(userThemes() + "/" + id + ".json");
    }
    static QJsonObject dumpAll() {
        return QJsonObject{{"user", dumpDir(userThemes())},
                           {"curated", dumpDir(QStringLiteral(MELO_SOURCE_DIR "/resources/themes/curated"))}};
    }

private slots:
    void everyThemeResolvesAsBefore() {
        if (!haveUserThemes()) QSKIP("no tests/fixtures/themes-user");
        const QJsonObject now = dumpAll();
        if (qEnvironmentVariableIsSet("MELO_GOLDEN_WRITE")) {
            QJsonObject pub, priv, pubUser, privUser;
            const QJsonObject user = now["user"].toObject();
            for (auto it = user.constBegin(); it != user.constEnd(); ++it)
                (isUserTheme(it.key()) ? privUser : pubUser)[it.key()] = it.value();
            pub["user"] = pubUser;
            priv["user"] = privUser;
            priv["curated"] = now["curated"];
            QVERIFY(writeJson(fixtures() + "/themetree-golden.json", pub));
            QVERIFY(writeJson(privateGoldens() + "/themetree-golden.json", priv));
            QSKIP("golden written");
        }
        const QJsonObject golden = readGolden(QStringLiteral("themetree-golden.json"));
        QVERIFY(!golden.isEmpty());
        int themes = 0;
        // the curated set is checked where it exists
        const bool curated = QDir(QStringLiteral(MELO_SOURCE_DIR "/resources/themes/curated")).exists();
        for (const QString& set : {QStringLiteral("user"), QStringLiteral("curated")}) {
            if (set == QLatin1String("curated") && !curated) continue;
            QJsonObject g = golden[set].toObject();
            const QJsonObject n = now[set].toObject();
            // retired built-ins: everyRetiredLookResolvesAsBefore
            for (const QJsonObject& b : legacyBuiltIns()) {
                g.remove(b["id"].toString());
                g.remove("edited:" + b["id"].toString());
            }
            QCOMPARE(n.keys(), g.keys());
            for (const QString& id : g.keys()) {
                const QJsonObject gp = g[id].toObject(), np = n[id].toObject();
                // the golden is what format 12 drew: each role by the chain of its day
                for (const QString& role : ThemeFormat::legacyRoles()) {
                    const QJsonValue was = ThemeFormat::drawnEntry(gp, role, true), is = ThemeFormat::drawnEntry(np, role);
                    if (was != is)
                        QFAIL(qPrintable(QStringLiteral("%1 %2: %3 became %4").arg(id, role,
                              QString::fromUtf8(QJsonDocument(QJsonArray{was}).toJson(QJsonDocument::Compact)),
                              QString::fromUtf8(QJsonDocument(QJsonArray{is}).toJson(QJsonDocument::Compact)))));
                }
                for (const QString& key : gp.keys())
                    if (ThemeFormat::nodeOf(key).isEmpty()) QCOMPARE(np[key], gp[key]);
                ++themes;
            }
        }
        QVERIFY(themes > (curated ? 80 : 60));
    }

    // Each retired built-in, worn as Modern with its colours, transparency, mode
    // and Amount, resolves to its golden palette and reads as no edit. Midnight
    // Stars has no Modern look: its own definition, as a user theme, is held to it.
    void everyRetiredLookResolvesAsBefore() {
        const QJsonObject golden = readGolden(QStringLiteral("themetree-golden.json"))["user"].toObject();
        QVERIFY(!golden.isEmpty());
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        QDir().mkpath(dir.path() + "/themes");
        for (const QJsonObject& b : legacyBuiltIns()) {
            if (b["id"].toString() != QLatin1String("midnight-stars")) continue;
            QJsonObject t = b;
            t.remove(QStringLiteral("builtIn"));
            QFile f(dir.path() + "/themes/midnight-stars.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(t).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        // id, colour preset, transparency preset, mode: tst_thememodern's table
        const struct { const char* id; const char* colours; const char* glass; const char* mode; } looks[] = {
            {"system", "system", "solid", "dark"}, {"dark-default", "dark", "frosted", "dark"},
            {"midnight-blue", "midnight", "frosted", "dark"}, {"rose", "rose", "frosted", "dark"},
            {"dark-solid", "dark", "solid", "dark"}, {"oled-black", "oled-black", "solid", "dark"},
            {"charcoal", "charcoal", "solid", "dark"}, {"forest", "forest", "solid", "dark"},
            {"dark-transparent", "dark", "clear", "dark"}, {"midnight-transparent", "midnight", "clear", "dark"},
            {"light", "light", "solid", "light"}, {"light-blue", "light-blue", "solid", "light"},
            {"light-glass", "light", "frosted", "light"}, {"light-blue-glass", "light-blue", "frosted", "light"},
            {"light-transparent", "light", "clear", "light"},
        };
        // one colour however it is spelled: #rrggbb is #ffrrggbb
        const std::function<QJsonValue(const QJsonValue&)> norm = [&](const QJsonValue& v) -> QJsonValue {
            if (v.isString()) {
                const QColor c(v.toString());
                return v.toString().startsWith(QLatin1Char('#')) && c.isValid() ? QJsonValue(c.name(QColor::HexArgb)) : v;
            }
            if (v.isObject()) {
                QJsonObject o = v.toObject();
                for (auto it = o.begin(); it != o.end(); ++it) it.value() = norm(it.value());
                return o;
            }
            if (v.isArray()) {
                QJsonArray a;
                for (const QJsonValue& x : v.toArray()) a.append(norm(x));
                return a;
            }
            return v;
        };
        const auto same = [&](const QJsonValue& a, const QJsonValue& b) { return norm(a) == norm(b); };
        const auto compare = [&](const QString& id) {
            QJsonObject gp = golden[id].toObject();
            // only System follows the desktop: a retired look's desktop accent draws its fallback, #cc3333
            if (id != QLatin1String("system"))
                for (auto it = gp.begin(); it != gp.end(); ++it)
                    if (it.value().isString())
                        it.value() = it.value().toString().replace(QLatin1String("308cc6"), QLatin1String("cc3333"));
            QVERIFY2(!gp.isEmpty(), qPrintable(id));
            const QJsonObject np = QJsonObject::fromVariantMap(legacyOnly(store.palette()));
            for (const QString& role : ThemeFormat::legacyRoles()) {
                // a light look's words over art are the dark looks' light ink, and on Clear their
                // outline is 0.85, not text's (tst_thememodern)
                if (role == QLatin1String("textOverArt")
                    && (id.startsWith(QLatin1String("light")) || id.endsWith(QLatin1String("-transparent")))) continue;
                // the roles the next Modern's picks restyle (tst_thememodern)
                if (id != QLatin1String("midnight-stars") && kNextModernTaken.contains(role)) continue;
                QJsonValue was = ThemeFormat::drawnEntry(gp, role, true);
                const QJsonValue is = ThemeFormat::drawnEntry(np, role);
                // Modern Clear no longer applies an outline effect to text (or roles inheriting from it)
                if (id.endsWith(QLatin1String("-transparent")) && was.isObject()
                    && was.toObject().value(QStringLiteral("effect")).toObject().value(QStringLiteral("kind")).toString() == QLatin1String("outline")
                    && was.toObject().size() == 2 && was.toObject().contains(QStringLiteral("colour")))
                    was = was.toObject().value(QStringLiteral("colour"));
                QVERIFY2(same(was, is), qPrintable(QStringLiteral("%1 %2: %3 became %4").arg(id, role,
                         QString::fromUtf8(QJsonDocument(QJsonArray{was}).toJson(QJsonDocument::Compact)),
                         QString::fromUtf8(QJsonDocument(QJsonArray{is}).toJson(QJsonDocument::Compact)))));
            }
            // worn as it is, no look reads as Edited
            QVERIFY2(!golden.contains("edited:" + id) && !store.dirty(), qPrintable(id));
        };
        int checked = 0;
        for (const auto& l : looks) {
            const QString id = QLatin1String(l.id);
            double level = 1;
            for (const QJsonObject& b : legacyBuiltIns())
                if (b["id"].toString() == id) level = b["settings"].toObject()["opacity"].toObject()["window"].toDouble(1);
            const double amount = qstrcmp(l.glass, "frosted") == 0 ? (1 - level) / (1 - 0.35)
                                : qstrcmp(l.glass, "clear") == 0   ? (1 - level) / (1 - 0.75)
                                                                   : 1.0;
            store.setActive(QStringLiteral("modern"));
            QCOMPARE(store.activeId(), QStringLiteral("modern"));
            store.setColourMode(QLatin1String(l.mode));
            store.pickColour(QLatin1String(l.mode), QLatin1String(l.colours));
            store.pickTransparency(QLatin1String(l.glass));
            settings.uiSet(QStringLiteral("transparencyAmount"), amount);
            QCOMPARE(store.wornColour(), QLatin1String(l.colours));
            QCOMPARE(store.wornTransparency(), QLatin1String(l.glass));
            compare(id);
            ++checked;
        }
        store.setActive(QStringLiteral("midnight-stars"));
        QCOMPARE(store.activeId(), QStringLiteral("midnight-stars"));
        compare(QStringLiteral("midnight-stars"));
        QCOMPARE(++checked, 16);
    }

    // the cost of a palette change with every colour of a user theme on one tint
    void cpuTintCost() {
        if (!haveUserThemes()) QSKIP("no tests/fixtures/themes-user");
        const QJsonObject t = read(userThemes() + "/custom-royale-noir.json");
        const QJsonObject pal = t["palette"].toObject();
        QVERIFY(!pal.isEmpty());
        ThemeFormat::TintDef a;
        a.colour = ThemeFormat::parseHex("#c9a227");
        QJsonObject all;
        int places = 0;
        for (auto it = pal.constBegin(); it != pal.constEnd(); ++it) {
            all[it.key()] = ThemeFormat::assignTint(it.value(), -1, "t1", a);
            places += ThemeFormat::slotCount(it.value());
        }
        a.colour = ThemeFormat::parseHex("#3c7ab0");
        const ThemeFormat::TintMap m{{"t1", a}};
        QElapsedTimer clock;
        clock.start();
        for (int i = 0; i < 5; ++i) ThemeFormat::resolveTree(all, m);
        const double tinted = clock.nsecsElapsed() / 5e6;
        clock.restart();
        for (int i = 0; i < 5; ++i) ThemeFormat::resolveTree(pal, {});
        const double plain = clock.nsecsElapsed() / 5e6;
        qInfo("Royale - Noir, %d places on one moved tint: %.2f ms a change; none tinted %.2f ms", places, tinted, plain);
    }

    // Suggest tints over every real theme: nothing moves, at most five, each a
    // hue its places have; moving one moves only its own; the title bar is never
    // Ground; a coloured line on a tint's hue follows it
    void suggestedTintsAreLosslessAndSane() {
        int themes = 0, placed = 0;
        QStringList shown;
        for (const QString& dir : {userThemes(), QStringLiteral(MELO_SOURCE_DIR "/resources/themes/curated")}) {
            for (const QString& n : QDir(dir).entryList({"*.json"}, QDir::Files)) {
                const QJsonObject pal = read(dir + "/" + n)["palette"].toObject();
                if (pal.isEmpty()) continue;
                QJsonArray tints;
                const QJsonObject out = ThemeFormat::suggestTints(pal, {}, &tints);
                QVERIFY2(tints.size() <= 5, qPrintable(n));
                QHash<QString, QString> nameOf;
                for (const QJsonValue& v : tints) nameOf[v.toObject()["id"].toString()] = v.toObject()["name"].toString();
                for (const char* chromeRole : {"title", "chrome", "player", "panelHeader"})
                    for (const QString& id : ThemeFormat::tintsOf(out.value(QLatin1String(chromeRole))))
                        QVERIFY2(nameOf.value(id) != QLatin1String("Ground"), qPrintable(n + " " + chromeRole + " on Ground"));
                const ThemeFormat::TintMap m = ThemeFormat::tintMap(tints);
                {
                    const QJsonObject a = ThemeFormat::resolveTree(out, m), b = ThemeFormat::resolveTree(pal, {});
                    for (const QString& key : b.keys())
                        QVERIFY2(a[key] == b[key], qPrintable(n + " " + key + ": " + QJsonDocument(QJsonArray{a[key]}).toJson(QJsonDocument::Compact)
                                                              + " was " + QJsonDocument(QJsonArray{b[key]}).toJson(QJsonDocument::Compact)));
                    QCOMPARE(a.keys(), b.keys());
                }
                // each tint is within 45° of every place on it, and no place is a grey on a coloured tint
                for (auto it = out.constBegin(); it != out.constEnd(); ++it) {
                    const int k = ThemeFormat::slotCount(it.value());
                    const QStringList lits = ThemeFormat::literalsOf(it.value());
                    for (int i = 0; i < k; ++i) {
                        const QJsonObject r = ThemeFormat::slotRef(it.value(), i);
                        if (r.isEmpty()) continue;
                        ++placed;
                        const ThemeFormat::Lch t = ThemeFormat::lchOf(m.value(r["id"].toString()).colour);
                        const ThemeFormat::Lch p = ThemeFormat::lchOf(ThemeFormat::parseHex(lits[i]));
                        if (t.C >= ThemeFormat::kGreyTint) {
                            QVERIFY2(p.C >= ThemeFormat::kGreyPlace, qPrintable(n + " " + it.key() + " grey on a coloured tint"));
                            double dh = std::abs(p.h - t.h); if (dh > 180) dh = 360 - dh;
                            QVERIFY2(dh <= 45.01, qPrintable(n + " " + it.key()));
                        } else QVERIFY2(p.C <= 0.05, qPrintable(n + " " + it.key()));
                    }
                }
                // every suggested tint is a colour its places are: some place sits within
                // 0.03 of it in hue and chroma (no #00fff3 from a teal-grey theme)
                for (const QJsonValue& v : tints) {
                    const QString id = v.toObject()["id"].toString();
                    const ThemeFormat::Lch t = ThemeFormat::lchOf(m.value(id).colour);
                    double best = 1;
                    for (auto it = out.constBegin(); it != out.constEnd(); ++it) {
                        const QStringList lits = ThemeFormat::literalsOf(it.value());
                        for (int i = 0; i < ThemeFormat::slotCount(it.value()); ++i) {
                            if (ThemeFormat::slotRef(it.value(), i)["id"].toString() != id) continue;
                            const ThemeFormat::Lch p = ThemeFormat::lchOf(ThemeFormat::parseHex(lits[i]));
                            const double dh = (p.h - t.h) * M_PI / 180;
                            best = std::min(best, std::sqrt(std::max(0.0, t.C * t.C + p.C * p.C - 2 * t.C * p.C * std::cos(dh))));
                        }
                    }
                    QVERIFY2(best < 0.03, qPrintable(n + " " + v.toObject()["name"].toString() + " " + v.toObject()["colour"].toString()));
                }
                // the Accent tint moved moves only Accent places
                for (const QJsonValue& v : tints) {
                    if (v.toObject()["name"] != QLatin1String("Accent")) continue;
                    ThemeFormat::TintMap moved = m;
                    moved[v.toObject()["id"].toString()].colour = ThemeFormat::parseHex("#2fb8d8");
                    const QJsonObject a = ThemeFormat::resolveTree(out, m), b = ThemeFormat::resolveTree(out, moved);
                    for (const QString& key : a.keys())
                        if (a[key] != b[key]) QVERIFY2(ThemeFormat::tintsOf(out[key]).contains(v.toObject()["id"].toString()), qPrintable(n + " " + key));
                }
                // a coloured line, knob or edge within reach of a coloured tint follows one
                for (auto it = out.constBegin(); it != out.constEnd(); ++it) {
                    const QString c = ThemeFormat::roleClass(it.key().section(QLatin1Char('@'), 0, 0));
                    if (!it.key().contains(QLatin1String("::")) && c != QLatin1String("Lines") && c != QLatin1String("Knobs")) continue;
                    const QStringList lits = ThemeFormat::literalsOf(pal.value(it.key()));
                    for (int i = 0; i < lits.size(); ++i) {
                        if (!ThemeFormat::tintsOf(pal.value(it.key())).isEmpty()) break;
                        const ThemeFormat::Rgb rgb = ThemeFormat::parseHex(lits[i]);
                        if (!rgb.ok || rgb.a < 1) continue;
                        const ThemeFormat::Lch p = ThemeFormat::lchOf(rgb);
                        if (p.C < ThemeFormat::kGreyPlace) continue;
                        bool near = false;
                        for (const QJsonValue& v : tints) {
                            const ThemeFormat::Lch t = ThemeFormat::lchOf(ThemeFormat::parseHex(v.toObject()["colour"].toString()));
                            if (t.C < ThemeFormat::kGreyTint) continue;
                            double dh = std::abs(p.h - t.h); if (dh > 180) dh = 360 - dh;
                            if (dh <= 45 && 2 * p.C * std::sin(dh * M_PI / 360) <= 0.05) near = true;
                        }
                        if (near) QVERIFY2(!ThemeFormat::slotRef(it.value(), i).isEmpty(), qPrintable(n + " " + it.key() + " slot " + QString::number(i) + " left out"));
                    }
                }
                if (n == QLatin1String("custom-royale-noir.json") || n == QLatin1String("curated-observatory.json")) {
                    QStringList ts;
                    for (const QJsonValue& v : tints) ts << v.toObject()["name"].toString() + " " + v.toObject()["colour"].toString();
                    shown << n + ": " + ts.join(", ");
                }
                ++themes;
            }
        }
        qInfo("%d themes, %d places suggested; %s", themes, placed, qPrintable(shown.join("; ")));
    }

    void surfaceColoursAnUnsetCard() {
        const QJsonObject raw{{"Surface", "#204060"}, {"window", "#101010"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["card"].toString(), QStringLiteral("#204060"));
        QCOMPARE(out["window"].toString(), QStringLiteral("#101010"));
        QCOMPARE(out["button"].toString(), QStringLiteral("#204060"));   // through Surface.Control
        QVERIFY(!out.contains("text"));                                  // another class
        QVERIFY(!out.contains("title"));                                  // follows chrome in QML
        QCOMPARE(out["chrome"].toString(), QStringLiteral("#204060"));
    }

    // a theme's own key: drawn as it is; naming a kind, scopes reach it and a bare one draws the kind's
    void ownKeysFollowTheirKind() {
        const QJsonObject raw{{"button", "#112233"}, {"Surface@player", "#aa0000"}, {"button@card", "#00aa00"},
                              {"own.bare", QJsonObject{{"kind", "Surface.Control.Button"}}},
                              {"own.set", QJsonObject{{"kind", "button"}, {"colour", "#445566"}}},
                              {"own.plain", "#778899"},
                              {"own.lost", QJsonObject{{"kind", "noSuchRole"}, {"colour", "#010203"}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["own.bare"].toString(), QStringLiteral("#112233"));
        QCOMPARE(out["own.bare@player"].toString(), QStringLiteral("#aa0000"));
        QCOMPARE(out["own.bare@card"].toString(), QStringLiteral("#00aa00"));
        QCOMPARE(out["own.set"].toObject(), (QJsonObject{{"colour", "#445566"}}));
        QCOMPARE(out["own.set@player"].toString(), QStringLiteral("#aa0000"));   // a scoped group reaches it
        QCOMPARE(out["own.set@card"].toString(), QStringLiteral("#00aa00"));     // and a scoped role: the scope is narrower
        QCOMPARE(out["own.plain"].toString(), QStringLiteral("#778899"));
        QVERIFY(!out.contains("own.plain@player"));
        QCOMPARE(out["own.lost"].toObject(), (QJsonObject{{"colour", "#010203"}}));
        QVERIFY(!out.contains("own.lost@player"));
        QVERIFY(ThemeFormat::isOwnKey("own.vfd"));
        QVERIFY(!ThemeFormat::isOwnKey("own."));
        QVERIFY(!ThemeFormat::isOwnKey("vfd"));
        for (const QString& r : ThemeFormat::legacyRoles()) QVERIFY2(!ThemeFormat::isOwnKey(r), qPrintable(r));
    }

    // a layer naming a kind draws that role's entry as its own scope has it, at the layer's opacity
    void aLayerDrawsTheRoleItNames() {
        const QJsonObject raw{{"button", "#112233"}, {"text", "#ffffff"}, {"button@player", "#440000"},
                              {"buttonHover", QJsonObject{{"layers", QJsonArray{
                                  QJsonObject{{"kind", "Surface.Control.Button"}},
                                  QJsonObject{{"kind", "Ink.Text"}, {"opacity", 0.08}}}}}},
                              {"buttonHover@player", QJsonObject{{"layers", QJsonArray{
                                  QJsonObject{{"kind", "button"}}, QJsonObject{{"kind", "text"}, {"opacity", 0.1}}}}}},
                              {"hover@row", QJsonObject{{"kind", "Ink.Text"}, {"opacity", 0.08}}},
                              {"cardHover", QJsonObject{{"layers", QJsonArray{
                                  QJsonObject{{"kind", "card"}}, QJsonObject{{"kind", "cardHover"}}}}}},
                              {"selected", QJsonObject{{"kind", "noSuchRole"}, {"colour", "#010203"}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        const QJsonArray h = out["buttonHover"].toObject()["layers"].toArray();
        QCOMPARE(h.size(), 2);
        QCOMPARE(h[0].toObject()["colour"].toString(), QStringLiteral("#112233"));
        QCOMPARE(h[0].toObject()["@kind"].toString(), QStringLiteral("Surface.Control.Button"));   // said, not followed
        QVERIFY(!h[0].toObject().contains("kind"));
        QCOMPARE(h[1].toObject()["colour"].toString(), QStringLiteral("#ffffff"));
        QCOMPARE(h[1].toObject()["opacity"].toDouble(), 0.08);
        // the scope's button, not the unscoped one
        const QJsonArray hp = out["buttonHover@player"].toObject()["layers"].toArray();
        QCOMPARE(hp[0].toObject()["colour"].toString(), QStringLiteral("#440000"));
        // a whole entry may be one reference
        QCOMPARE(out["hover@row"].toObject()["colour"].toString(), QStringLiteral("#ffffff"));
        QCOMPARE(out["hover@row"].toObject()["opacity"].toDouble(), 0.08);
        // an unset role draws its default; a role naming itself draws nothing for that layer
        const QJsonArray ch = out["cardHover"].toObject()["layers"].toArray();
        QCOMPARE(ch.size(), 1);
        QCOMPARE(ch[0].toObject()["colour"].toString(), QStringLiteral("#1a1a1a"));
        // a kind that is no role leaves the entry as it was
        QCOMPARE(out["selected"].toObject()["colour"].toString(), QStringLiteral("#010203"));
        // a flat palette resolves its references too
        const QJsonObject flat = ThemeFormat::resolveTree(QJsonObject{{"button", "#123456"},
            {"buttonHover", QJsonObject{{"kind", "button"}, {"opacity", 0.5}}}}, {});
        QCOMPARE(flat["buttonHover"].toObject()["colour"].toString(), QStringLiteral("#123456"));
        // a referenced stack is drawn whole, each layer at the reference's opacity
        const QJsonObject st = ThemeFormat::resolveTree(QJsonObject{
            {"card", QJsonObject{{"layers", QJsonArray{"#000000", QJsonObject{{"colour", "#ffffff"}, {"opacity", 0.5}}}}}},
            {"cardHover", QJsonObject{{"layers", QJsonArray{QJsonObject{{"kind", "card"}, {"opacity", 0.5}}}}}}}, {});
        const QJsonArray sl = st["cardHover"].toObject()["layers"].toArray();
        QCOMPARE(sl.size(), 2);
        QCOMPARE(sl[0].toObject()["opacity"].toDouble(), 0.5);
        QCOMPARE(sl[1].toObject()["opacity"].toDouble(), 0.25);
    }

    // in a scope, a role that leads back to the entry draws as it does outside the scope
    void aScopedSelfReferenceDrawsOneScopeOut() {
        const QJsonObject raw{{"button", "#112233"}, {"text", "#ffffff"}, {"buttonHover", "#334455"},
                              {"button@player", "#00000000"},
                              {"buttonHover@player", QJsonObject{{"kind", "buttonHover"}}},
                              {"buttonActive@player", QJsonObject{{"kind", "buttonActive"}, {"opacity", 0.5}}},
                              {"tabFace", QJsonObject{{"kind", "button"}, {"opacity", 0.5}}},
                              {"tabFace@tabs", QJsonObject{{"kind", "tabFace"}}},
                              {"button@tabs", "#00000000"},
                              {"cardHover", "#505050"},
                              {"cardHover@row", QJsonObject{{"layers", QJsonArray{
                                  QJsonObject{{"kind", "cardHover"}}, QJsonObject{{"kind", "text"}, {"opacity", 0.1}}}}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["buttonHover@player"].toObject()["colour"].toString(), QStringLiteral("#334455"));
        // a held button follows the scope's hover, which follows the theme's
        QCOMPARE(out["buttonPress@player"].toObject()["colour"].toString(), QStringLiteral("#334455"));
        // a role unset outside the scope draws its chain there
        QCOMPARE(out["buttonActive@player"].toObject()["colour"].toString(), QStringLiteral("#112233"));
        QCOMPARE(out["buttonActive@player"].toObject()["opacity"].toDouble(), 0.5);
        // the entry it draws resolves its own references outside the scope too
        QCOMPARE(out["tabFace@tabs"].toObject()["colour"].toString(), QStringLiteral("#112233"));
        QCOMPARE(out["tabFace@tabs"].toObject()["opacity"].toDouble(), 0.5);
        // a layer of a stack
        const QJsonArray ch = out["cardHover@row"].toObject()["layers"].toArray();
        QCOMPARE(ch.size(), 2);
        QCOMPARE(ch[0].toObject()["colour"].toString(), QStringLiteral("#505050"));
        // unscoped, a role naming itself still draws nothing
        const QJsonObject self = ThemeFormat::resolveTree(QJsonObject{{"button", "#112233"},
            {"buttonHover", QJsonObject{{"layers", QJsonArray{QJsonObject{{"kind", "buttonHover"}}, "#ff0000"}}}}}, {});
        QCOMPARE(self["buttonHover"].toObject()["layers"].toArray().size(), 1);
    }

    // a scoped self-reference with an effect field resolves to the outer colour WITH the effect
    void aScopedSelfReferenceWithEffectKeepsTheEffect() {
        QJsonObject effect;
        effect["kind"] = "underline";
        const QJsonObject raw{{"textOnTitle", "#ffffff"},
                              {"titleGlyph", "#ffffff"},
                              {"titleGlyphHover", "#ffffff"},
                              {"textOnTitle@title.account", QJsonObject{{"kind", "textOnTitle"}, {"effect", effect}}},
                              {"titleGlyph@title.search", QJsonObject{{"kind", "titleGlyph"}, {"effect", effect}}},
                              {"titleGlyphHover@title.search", QJsonObject{{"kind", "titleGlyphHover"}, {"effect", effect}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        // the scoped entry resolves to the outer colour
        QCOMPARE(out["textOnTitle@title.account"].toObject()["colour"].toString(), QStringLiteral("#ffffff"));
        QCOMPARE(out["titleGlyph@title.search"].toObject()["colour"].toString(), QStringLiteral("#ffffff"));
        QCOMPARE(out["titleGlyphHover@title.search"].toObject()["colour"].toString(), QStringLiteral("#ffffff"));
        // and the effect is preserved
        QCOMPARE(out["textOnTitle@title.account"].toObject()["effect"].toObject()["kind"].toString(), QStringLiteral("underline"));
        QCOMPARE(out["titleGlyph@title.search"].toObject()["effect"].toObject()["kind"].toString(), QStringLiteral("underline"));
        QCOMPARE(out["titleGlyphHover@title.search"].toObject()["effect"].toObject()["kind"].toString(), QStringLiteral("underline"));
    }

    // the Flat buttons recipe (docs/theme-format.md): the clear player button leaves the bar's
    // rails, placeholders and fields their own face; without the self-references they go clear
    void theFlatRecipeKeepsTheRails() {
        QJsonObject raw{{"button", "#112233"}, {"text", "#ffffff"}, {"sliderTrack", "#445566"},
                        {"button@player", "#00000000"}, {"buttonHover@player", QJsonObject{{"kind", "buttonHover"}}}};
        const QStringList rails{"scrubberTrack", "sliderTrack", "volumeTrack", "skeleton", "input"};
        const auto colour = [](const QJsonObject& out, const QString& k) {
            const QJsonValue v = out[k];
            return v.isObject() ? v.toObject()["colour"].toString() : v.toString();
        };
        const QJsonObject bare = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(colour(bare, "scrubberTrack@player"), QStringLiteral("#00000000"));
        for (const QString& r : rails) raw[r + QStringLiteral("@player")] = QJsonObject{{"kind", r}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        for (const QString& r : rails) {
            const QString want = r == QLatin1String("sliderTrack") || r == QLatin1String("volumeTrack") ? QStringLiteral("#445566")
                                                                                                         : QStringLiteral("#112233");
            QVERIFY2(colour(out, r + QStringLiteral("@player")) == want, qPrintable(r + QLatin1Char(' ') + colour(out, r + QStringLiteral("@player"))));
        }
        QCOMPARE(colour(out, "button@player"), QStringLiteral("#00000000"));
    }

    // a drawn reference written back keeps its edit and its layers
    void aDrawnReferenceWrittenBackStays() {
        const QJsonObject raw{{"button", "#112233"}, {"text", "#ffffff"},
                              {"card", QJsonObject{{"layers", QJsonArray{"#000000", "#40ffffff"}}}},
                              {"buttonHover", QJsonObject{{"layers", QJsonArray{
                                  QJsonObject{{"kind", "button"}}, QJsonObject{{"kind", "text"}, {"opacity", 0.08}}}}}},
                              {"cardHover", QJsonObject{{"layers", QJsonArray{QJsonObject{{"kind", "card"}}}}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QJsonObject edited = out["buttonHover"].toObject();
        QJsonArray ls = edited["layers"].toArray();
        QJsonObject top = ls[1].toObject(); top["colour"] = "#ff0000"; ls[1] = top;
        edited["layers"] = ls;
        QJsonObject back = raw;
        back["buttonHover"] = edited;
        back["cardHover"] = out["cardHover"];
        const QJsonObject again = ThemeFormat::resolveTree(back, {});
        const QJsonArray h = again["buttonHover"].toObject()["layers"].toArray();
        QCOMPARE(h.size(), 2);
        QCOMPARE(h[1].toObject()["colour"].toString(), QStringLiteral("#ff0000"));
        QCOMPARE(again["cardHover"].toObject()["layers"].toArray().size(), 2);   // not spliced again
        QCOMPARE(ThemeFormat::resolveTree(again, {})["cardHover"], again["cardHover"]);
    }

    // a role added after format 13 joins kNewerParents (ThemeTree.cpp), or every built-in's tile key moves
    void everyRoleSinceFormat13IsNewer() {
        static const char* kFormat13[] = {
            "button", "buttonHover", "buttonPress", "buttonActive", "input", "checkBox", "checkBoxOn", "checkBoxOnHover",
            "checkBoxHover", "inputFocus", "skeleton", "sliderTrack", "volumeTrack", "scrollbarTrack", "scrubberTrack",
            "toggleOff", "titleButton", "titleButtonHover", "titleButtonActive", "titleButtonPress", "closeFace",
            "closeFaceHover", "closeFacePress", "tabFace", "tabFaceHover", "tabFacePress", "tabFaceActive", "roundFace",
            "roundFaceHover", "roundFacePress", "roundFaceDisabled", "iconFace", "iconFaceHover", "iconFacePress",
            "iconFaceActive", "buttonDisabled", "buttonFocus", "window", "page", "chrome", "title", "player", "panel",
            "panelHeader", "dialog", "menu", "toast", "tooltip", "card", "cardSelected", "cardHover", "scrollbar",
            "hover", "selected", "row", "rowAlt", "cardArt", "badge", "mark", "badgeInk", "markInk",
            "text", "textOnHover", "lyricCurrent", "textOverArt", "textOnSelected", "textOnActive", "textOnButton",
            "textSoft", "control", "controlHover", "controlOff", "textDim", "lyricRest", "textDimOnSelected",
            "textDimOnButton", "textOnTitle", "close", "closeHover", "titleGlyph", "titleGlyphHover", "titleGlyphActive",
            "textFaint", "textOnAccent", "textOnPrimary", "danger", "border", "menuRule", "titleButtonBorder",
            "titleButtonBorderHover", "borderStrong", "windowBorder", "windowBorderInner", "windowBorderOuter",
            "windowBorderLight", "checkBoxBorder", "checkBoxInner", "sliderKnob", "volumeKnob", "scrollbarThumb",
            "toggleKnob", "scrubberKnob", "accent", "primaryFace", "primaryFaceHover", "primaryFacePress", "newDot",
            "accentHover", "accentPress", "sliderFill", "volumeFill", "toggleOn", "checkMark", "scrubber", "graph",
            "tabLine", "segmentActive", "highlight", "link"
        };
        QSet<QString> was;
        for (const char* r : kFormat13) was.insert(QLatin1String(r));
        QSet<QString> now;
        for (const QString& r : ThemeFormat::legacyRoles())
            if (!ThemeFormat::isNewerRole(r)) now.insert(r);
        const QSet<QString> added = now - was;
        QVERIFY2(added.isEmpty(), qPrintable("not in kNewerParents: " + QStringList(added.values()).join(", ")));
        QCOMPARE(now, was);
    }

    // a role added to the tree is not in what a tile key hashes, unless the theme names it
    void aNewerRoleLeavesAnUnsetThemesKey() {
        const QJsonObject raw{{"button@player", "#440000"}, {"card@card", "#101010"}, {"hover@row", "#202020"},
                              {"cardSelected", "#303030"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QVERIFY(out.contains("buttonActiveHover@player"));   // drawn: Theme.scoped reads it
        QVERIFY(out.contains("hoverPress@row"));
        const QStringList drop = ThemeFormat::unsetNewerKeys(out.keys(), raw);
        for (const QString& k : out.keys()) {
            const QString r = ThemeFormat::parseSelector(k).key;
            QCOMPARE(drop.contains(k), !k.startsWith('@') && ThemeFormat::isNewerRole(r));
        }
        QVERIFY(!drop.contains("button@player"));
        QJsonObject named = raw;
        named["cardPress@card"] = "#505050";
        const QJsonObject o2 = ThemeFormat::resolveTree(named, {});
        const QStringList d2 = ThemeFormat::unsetNewerKeys(o2.keys(), named);
        QVERIFY(o2.contains("cardPress@card"));
        QVERIFY(!d2.contains("cardPress@card"));
        QVERIFY(d2.contains("hoverPress@row"));
    }

    // a stack of plain colours draws as one colour: its layers kept, the colour under @flat
    void aPlainStackIsOneColour() {
        const QJsonValue stack = QJsonObject{{"layers", QJsonArray{"#000000",
            QJsonObject{{"colour", "#ffffff"}, {"opacity", 0.5}}}}};
        const QJsonObject f = ThemeFormat::flatStack(stack).toObject();
        QCOMPARE(f["layers"].toArray().size(), 2);
        QCOMPARE(f["@flat"].toString(), QStringLiteral("#808080"));
        // translucent over translucent
        const QJsonObject t = ThemeFormat::flatStack(QJsonObject{{"layers", QJsonArray{"#80ff0000",
            QJsonObject{{"colour", "#0000ff"}, {"opacity", 0.5}}}}}).toObject();
        const ThemeFormat::Rgb c = ThemeFormat::parseHex(t["@flat"].toString());
        QVERIFY(qAbs(c.a - 0.75) < 0.01);
        QVERIFY(qAbs(c.r - 1.0 / 3) < 0.01 && qAbs(c.b - 2.0 / 3) < 0.01);
        // anything a colour cannot say keeps the stack drawn as a stack
        for (const QJsonValue& l : {QJsonValue(QJsonObject{{"colour", "#ffffff"}, {"blend", "multiply"}}),
                                     QJsonValue(QJsonObject{{"colour", "#ffffff"}, {"source", "opal"}}),
                                     QJsonValue(QJsonObject{{"source", "pixelate"}}),
                                     QJsonValue(QJsonObject{{"colour", "#ffffff"}, {"mask", "edge"}}),
                                     QJsonValue(QJsonObject{{"source", "adaptive"}}),
                                     QJsonValue("system:accent")}) {
            const QJsonValue e = QJsonObject{{"layers", QJsonArray{"#000000", l}}};
            QCOMPARE(ThemeFormat::flatStack(e), e);
        }
        const QJsonValue blended = QJsonObject{{"layers", QJsonArray{"#000000", "#ffffff"}}, {"blend", "multiply"}};
        QCOMPARE(ThemeFormat::flatStack(blended), blended);
        // a stale @flat goes once the stack is no longer plain; a single colour is left alone
        const QJsonValue stale = QJsonObject{{"layers", QJsonArray{"#000000", QJsonObject{{"source", "opal"}}}}, {"@flat", "#123456"}};
        QVERIFY(!ThemeFormat::flatStack(stale).toObject().contains("@flat"));
        QCOMPARE(ThemeFormat::flatStack(QJsonValue("#123456")), QJsonValue("#123456"));
        QCOMPARE(ThemeFormat::flatStack(QJsonValue(QJsonObject{{"colour", "#123456"}})), QJsonValue(QJsonObject{{"colour", "#123456"}}));
    }

    void scopeBeatsKind() {
        const QJsonObject raw{{"button", "#111111"}, {"Surface.Control.Button@player", "#aa0000"}};
        const ThemeFormat::Hit inPlayer = ThemeFormat::resolveScoped(raw, "button", {"player", "window"}, {});
        QCOMPARE(inPlayer.key, QStringLiteral("button@player"));
        const ThemeFormat::Hit inPage = ThemeFormat::resolveScoped(raw, "button", {"page", "window"}, {});
        QCOMPARE(inPage.key, QStringLiteral("button"));
        // a hover face in the player is the button's until the scope says its own
        QCOMPARE(ThemeFormat::resolveScoped(raw, "buttonHover", {"player"}, {}).key, QStringLiteral("button@player"));
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["button@player"].toString(), QStringLiteral("#aa0000"));
        QCOMPARE(out["input@player"].toString(), QStringLiteral("#aa0000"));   // a Button's child
        QCOMPARE(out["button"].toString(), QStringLiteral("#111111"));
        QVERIFY(out["@scoped"].toBool());
    }

    // a scope's hover or selected is the row's and the list's: a button is not under them
    void aScopesHoverIsNotAButtons() {
        const QJsonObject raw{{"hover", "#202020"}, {"selected", "#303030"}, {"buttonHover", "#00aa00"},
                              {"hover@row", "#aa0000"}, {"selected@row", "#bb0000"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["hover@row"].toString(), QStringLiteral("#aa0000"));
        QCOMPARE(out["selected@row"].toString(), QStringLiteral("#bb0000"));
        for (const char* r : {"buttonHover@row", "buttonPress@row", "buttonActive@row", "cardHover@row"})
            QVERIFY2(!out.contains(r), r);
        QCOMPARE(ThemeFormat::resolveScoped(raw, "buttonHover", {"row"}, {}).key, QStringLiteral("buttonHover"));
    }
    // The narrower scope wins: a scope's key reaches every role under it, set unscoped or not.
    // Within one scope the nearer node wins.
    void theNarrowerScopeWins() {
        const QJsonObject raw{{"button", "#111111"}, {"buttonActive", "#00ff00"}, {"tabFace", "#222222"},
                              {"button@row", "#aa0000"}, {"buttonHover@row", "#bb0000"}, {"Surface@queue", "#dd0000"},
                              {"button@queue", "#ee0000"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["buttonActive@row"].toString(), QStringLiteral("#aa0000"));   // the scope's button, over the unscoped state
        QCOMPARE(out["tabFace@row"].toString(), QStringLiteral("#aa0000"));
        QCOMPARE(out["tabFaceHover@row"].toString(), QStringLiteral("#bb0000"));   // in the scope: the state of the part above
        QCOMPARE(out["buttonPress@row"].toString(), QStringLiteral("#bb0000"));    // press tries hover first
        QCOMPARE(out["tabFace@queue"].toString(), QStringLiteral("#ee0000"));      // the nearer node in one scope
        QCOMPARE(out["card@queue"].toString(), QStringLiteral("#dd0000"));         // the group reaches the rest
        // innermost first
        QCOMPARE(ThemeFormat::resolveScoped(raw, "tabFace", {"row", "queue"}, {}).key, QStringLiteral("button@row"));
        QCOMPARE(ThemeFormat::resolveScoped(raw, "tabFace", {"queue", "row"}, {}).key, QStringLiteral("button@queue"));
        QCOMPARE(ThemeFormat::resolveScoped(raw, "card", {"row", "queue"}, {}).key, QStringLiteral("Surface@queue"));
        QCOMPARE(ThemeFormat::resolveScoped(raw, "tabFace", {"page"}, {}).key, QStringLiteral("tabFace"));
    }

    // a card under the pointer is the card until a theme gives it a face, in a scope and for its edge
    void aStateFollowsItsPart() {
        QCOMPARE(ThemeFormat::legacyParent("cardHover"), QStringLiteral("hover"));   // format 13 and older
        QCOMPARE(ThemeFormat::roleParent("cardHover"), QStringLiteral("card"));
        QCOMPARE(ThemeFormat::nodeOf("cardHover"), QStringLiteral("Surface.Card:hover"));
        const QJsonObject raw{{"hover", "#202020"}, {"card", "#101010"}, {"card@queue", "#aa0000"}, {"card::edge", "#00aa00"}};
        QCOMPARE(ThemeFormat::resolveScoped(raw, "cardHover", {}, {}).key, QStringLiteral("card"));
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["cardHover@queue"].toString(), QStringLiteral("#aa0000"));
        QCOMPARE(out["cardHover::edge"].toString(), QStringLiteral("#00aa00"));
        QVERIFY(!out.contains("cardHover"));   // unset: QML follows the chain to card
        QCOMPARE(ThemeFormat::kindChain("tabFacePress"),
                 (QStringList{"tabFacePress", "tabFaceHover", "tabFace", "buttonPress", "buttonHover", "button", "Surface.Control", "Surface"}));
        QCOMPARE(ThemeFormat::kindChain("checkBoxOnHover"),
                 (QStringList{"checkBoxOnHover", "checkBoxOn", "checkBoxHover", "checkBox", "input", "buttonHover", "button",
                              "Surface.Control", "Surface"}));
        QCOMPARE(ThemeFormat::kindChain("titleGlyphHover"), (QStringList{"titleGlyphHover", "titleGlyph", "textDim", "Ink"}));
        QCOMPARE(ThemeFormat::kindChain("highlight"), (QStringList{"highlight", "accent", "Accent"}));
        QCOMPARE(ThemeFormat::kindChain("segmentActive"), (QStringList{"segmentActive", "accent", "Accent"}));
        QCOMPARE(ThemeFormat::kindChain("settingsRow"), (QStringList{"settingsRow", "Surface"}));
        {
            const QJsonObject rows{{"settingsRow", "#101820"}, {"settingsRow@settings", "#202830"}, {"settingsRow::edge", "#303840"}};
            const QJsonObject r = ThemeFormat::resolveTree(rows, {});
            QCOMPARE(r["settingsRow"].toString(), QStringLiteral("#101820"));
            QCOMPARE(r["settingsRow@settings"].toString(), QStringLiteral("#202830"));
            QCOMPARE(r["settingsRow::edge"].toString(), QStringLiteral("#303840"));
        }
        QCOMPARE(ThemeFormat::kindChain("lyricRest"), (QStringList{"lyricRest", "textDim", "Ink"}));
        // a text field's lines and selection: the focus line is the accent until set, the rest none
        QCOMPARE(ThemeFormat::kindChain("inputLine"), (QStringList{"inputLine", "Line"}));
        QCOMPARE(ThemeFormat::kindChain("inputFocusLine"), (QStringList{"inputFocusLine", "accent", "Accent"}));
        QCOMPARE(ThemeFormat::kindChain("selection"), (QStringList{"selection", "Accent"}));
        QCOMPARE(ThemeFormat::kindChain("textOnSelection"), (QStringList{"textOnSelection", "Ink"}));
        // the focus line is newer than format 13: a theme that does not name it keeps its tile key
        QVERIFY(ThemeFormat::isNewerRole("inputFocusLine"));
        QCOMPARE(ThemeFormat::unsetNewerKeys({"accent", "inputFocusLine", "inputFocusLine@channel"}, QJsonObject{{"accent", "#cc3333"}}),
                 (QStringList{"inputFocusLine", "inputFocusLine@channel"}));
        QVERIFY(ThemeFormat::unsetNewerKeys({"inputFocusLine"}, QJsonObject{{"inputFocusLine@title", "#ffffff"}}).isEmpty());
        // the focus ring: a Line of its own; unset it resolves to nothing
        QCOMPARE(ThemeFormat::kindChain("focusRing"), (QStringList{"focusRing", "Line"}));
        {
            const QJsonObject none = ThemeFormat::resolveTree(QJsonObject{{"border", "#101010"}}, {});
            QVERIFY(!none.contains("focusRing"));
            const QJsonObject ring = ThemeFormat::resolveTree(QJsonObject{{"focusRing", "#ffffff"}, {"focusRing@title", "#000000"}}, {});
            QCOMPARE(ring["focusRing"].toString(), QStringLiteral("#ffffff"));
            QCOMPARE(ring["focusRing@title"].toString(), QStringLiteral("#000000"));
        }
    }

    // a primary button follows the accent in a scope, as unscoped
    void primaryFollowsTheAccentInAScope() {
        const QJsonObject raw{{"accent", "#cc3333"}, {"accent@subs.find", "#202020"},
                              {"textOnAccent@subs.find", "#eeeeee"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["primaryFace@subs.find"].toString(), QStringLiteral("#202020"));
        QCOMPARE(out["textOnPrimary@subs.find"].toString(), QStringLiteral("#eeeeee"));
        QCOMPARE(ThemeFormat::nodeOf("primaryFacePress"), QStringLiteral("Accent.Colour.Primary:press"));
        QCOMPARE(ThemeFormat::kindChain("primaryFacePress"),
                 (QStringList{"primaryFacePress", "primaryFaceHover", "primaryFace", "accentPress", "accentHover", "accent", "Accent"}));
        // the group reaches every accent in a scope
        const QJsonObject grp{{"accent", "#cc3333"}, {"sliderFill", "#445566"}, {"Accent@eq", "#00aa00"}};
        QCOMPARE(ThemeFormat::resolveTree(grp, {})["sliderFill@eq"].toString(), QStringLiteral("#00aa00"));
    }

    void lineInDialogIsGrey() {
        const QJsonObject raw{{"border", "#3a4260"}, {"Line@dialog", "#999999"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        const ThemeFormat::Rgb d = ThemeFormat::parseHex(out["border@dialog"].toString());
        QVERIFY(d.ok);
        QCOMPARE(int(std::lround(d.r * 255)), int(std::lround(d.g * 255)));
        QCOMPARE(int(std::lround(d.g * 255)), int(std::lround(d.b * 255)));
        QCOMPARE(out["border"].toString(), QStringLiteral("#3a4260"));
        QVERIFY(!out.contains("border@card"));
        QVERIFY(out.contains("windowBorder@dialog"));   // the whole Line class
    }

    void scopeTintStaysInItsScope() {
        ThemeFormat::TintDef t;
        t.colour = ThemeFormat::parseHex("#1a2236");
        QJsonObject raw{{"card", ThemeFormat::assignTint("#1a2236", -1, "t1", t)},
                        {"player", ThemeFormat::assignTint("#202a40", -1, "t1", t)}, {"text", "#eeeeee"},
                        {"@player", QJsonObject{{"t1", QJsonObject{{"colour", "#5a1f36"}}}}}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {{"t1", t}});
        QCOMPARE(out["card"].toString(), QStringLiteral("#1a2236"));
        QCOMPARE(out["player"].toString(), QStringLiteral("#202a40"));
        QVERIFY(out.contains("player@player"));
        QVERIFY(out["player@player"].toString() != QStringLiteral("#202a40"));
        QVERIFY(out.contains("card@player"));             // a card inside the player takes it too
        QVERIFY(!out.contains("text@player"));            // follows no tint
        QVERIFY(!out.contains("card@card"));
    }

    void partsOverrideTheEdge() {
        const QJsonObject raw{{"border", "#333333"}, {"Surface.Card::edge", "#ff00ff"},
                              {"Surface::edge@player", "#00ff00"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["card::edge"].toString(), QStringLiteral("#ff00ff"));
        QCOMPARE(out["button::edge@player"].toString(), QStringLiteral("#00ff00"));
        QVERIFY(!out.contains("button::edge"));
        QVERIFY(out["@parts"].toBool());
    }

    // ::shadow: parsed and clamped, through the kind tree, states and scopes
    static QJsonObject shadow(double dx, double dy, double blur, double spread, const QString& colour) {
        return QJsonObject{{"layers", QJsonArray{QJsonObject{{"dx", dx}, {"dy", dy}, {"blur", blur},
                                                              {"spread", spread}, {"colour", colour}}}}};
    }
    static int layerCount(const QJsonObject& out, const QString& key) {
        return int(out[key].toObject()["layers"].toArray().size());
    }
    void shadowsResolveThroughTheTree() {
        const QJsonObject raw{{"card", "#101010"}, {"Surface.Card::shadow", shadow(0, 2, 4, 0, "#24000000")}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        const QJsonArray ls = out["card::shadow"].toObject()["layers"].toArray();
        QCOMPARE(ls.size(), 1);
        QCOMPARE(ls[0].toObject()["dy"].toDouble(), 2.0);
        QCOMPARE(ls[0].toObject()["blur"].toDouble(), 4.0);
        QCOMPARE(ls[0].toObject()["colour"].toString(), QStringLiteral("#24000000"));
        // a state falls back to rest
        QCOMPARE(out["cardHover::shadow"], out["card::shadow"]);
        QCOMPARE(out["cardSelected::shadow"], out["card::shadow"]);
        QVERIFY(!out.contains("button::shadow"));
        QVERIFY(out["@shadows"].toBool());
        QVERIFY(out["@parts"].toBool());
        // none set: no marker
        QVERIFY(!ThemeFormat::resolveTree({{"card", "#101010"}, {"card::edge", "#202020"}}, {}).contains("@shadows"));
    }
    void shadowsClamp() {
        QJsonArray six;
        for (int i = 0; i < 6; ++i) six.append(QJsonObject{{"dx", 99}, {"dy", -99}, {"blur", 200}, {"spread", -40}});
        const QJsonObject out = ThemeFormat::resolveTree({{"menu::shadow", QJsonObject{{"layers", six}}},
                                                          {"card::shadow", QJsonObject{{"layers", QJsonArray{QJsonObject{}}}}},
                                                          {"dialog::shadow", QJsonObject{{"layers", QJsonArray{}}}}}, {});
        const QJsonArray ls = out["menu::shadow"].toObject()["layers"].toArray();
        QCOMPARE(ls.size(), 4);
        const QJsonObject l = ls[0].toObject();
        QCOMPARE(l["dx"].toDouble(), 32.0);
        QCOMPARE(l["dy"].toDouble(), -32.0);
        QCOMPARE(l["blur"].toDouble(), 64.0);
        QCOMPARE(l["spread"].toDouble(), -16.0);
        QCOMPARE(l["colour"].toString(), QStringLiteral("#00000000"));
        const QJsonObject d = out["card::shadow"].toObject()["layers"].toArray()[0].toObject();
        QCOMPARE(d["dx"].toDouble(), 0.0);
        QCOMPARE(d["blur"].toDouble(), 0.0);
        QCOMPARE(d["colour"].toString(), QStringLiteral("#00000000"));
        // no layers: no shadow
        QCOMPARE(layerCount(out, "dialog::shadow"), 0);
    }
    void shadowNullEndsInheritance() {
        const QJsonObject out = ThemeFormat::resolveTree({{"card::shadow", shadow(0, 2, 4, 0, "#24000000")},
                                                          {"cardHover::shadow", QJsonValue(QJsonValue::Null)}}, {});
        QCOMPARE(layerCount(out, "card::shadow"), 1);
        QCOMPARE(layerCount(out, "cardSelected::shadow"), 1);
        QVERIFY(out.contains("cardHover::shadow"));
        QCOMPARE(layerCount(out, "cardHover::shadow"), 0);
        // a scope's null ends it there only
        const QJsonObject sc = ThemeFormat::resolveTree({{"Surface::shadow", shadow(0, 1, 2, 0, "#30000000")},
                                                         {"card::shadow@home", QJsonValue(QJsonValue::Null)}}, {});
        QCOMPARE(layerCount(sc, "card::shadow"), 1);
        QVERIFY(sc.contains("card::shadow@home"));
        QCOMPARE(layerCount(sc, "card::shadow@home"), 0);
    }
    void shadowsScope() {
        const QJsonObject out = ThemeFormat::resolveTree({{"card::shadow", shadow(0, 2, 4, 0, "#24000000")},
                                                          {"Surface.Card::shadow@home", shadow(0, 8, 16, 0, "#40000000")}}, {});
        QCOMPARE(out["card::shadow@home"].toObject()["layers"].toArray()[0].toObject()["blur"].toDouble(), 16.0);
        QCOMPARE(out["cardHover::shadow@home"], out["card::shadow@home"]);
        QCOMPARE(out["card::shadow"].toObject()["layers"].toArray()[0].toObject()["blur"].toDouble(), 4.0);
    }
    void shadowTintRefsMoveLayerColours() {
        ThemeFormat::TintDef t;
        t.colour = ThemeFormat::parseHex("#3060ff");
        const ThemeFormat::TintMap m{{"t1", t}};
        const QJsonObject ref{{"id", "t1"}, {"l", 0.0}, {"c", 1.0}, {"h", 0.0}};
        const QJsonObject layer{{"dy", 2}, {"blur", 4}, {"colour", "#40000000"}, {"tint", ref}};
        const QJsonObject out = ThemeFormat::resolveTree({{"card::shadow", QJsonObject{{"layers", QJsonArray{layer}}}}}, m);
        const QString want = ThemeFormat::toHex(ThemeFormat::placeColour(ref, t, ThemeFormat::parseHex("#40000000").a));
        QCOMPARE(out["card::shadow"].toObject()["layers"].toArray()[0].toObject()["colour"].toString(), want);
        QVERIFY(want != QStringLiteral("#40000000"));
    }
    // an edge's width: whole pixels 1 … 8, through states and scopes; none written stays none
    void edgeWidthIsClamped() {
        const auto e = [](const QJsonValue& w) {
            QJsonObject o{{"colour", "#000000"}};
            if (!w.isUndefined()) o["width"] = w;
            return o;
        };
        const QJsonObject raw{{"card::edge", e(3)}, {"button::edge", e(20)}, {"menu::edge", e(0)},
                              {"input::edge", e(2.6)}, {"panel::edge", e("wide")},
                              {"dialog::edge", e(QJsonValue(QJsonValue::Undefined))},
                              {"card::edge@queue", e(12)}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        const auto w = [&](const char* k) { return out.value(QLatin1String(k)).toObject().value(QLatin1String("width")); };
        QCOMPARE(w("card::edge").toDouble(), 3.0);
        QCOMPARE(w("cardHover::edge").toDouble(), 3.0);
        QCOMPARE(w("button::edge").toDouble(), 8.0);
        QCOMPARE(w("menu::edge").toDouble(), 1.0);
        QCOMPARE(w("input::edge").toDouble(), 3.0);
        QVERIFY(w("panel::edge").isUndefined());
        QVERIFY(w("dialog::edge").isUndefined());
        QCOMPARE(w("card::edge@queue").toDouble(), 8.0);
        QCOMPARE(out["card::edge"].toObject()["colour"].toString(), QStringLiteral("#000000"));
    }

    // a toggle's and a slider's ::edge is the part's own: button's or Knob's never reaches it
    void controlEdgesAreTheirOwn() {
        const QJsonObject raw{{"button::edge", "#111111"}, {"Knob::edge", "#222222"}, {"button::edge@settings", "#333333"}};
        QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QCOMPARE(out["tabFace::edge"].toString(), QStringLiteral("#111111"));
        QCOMPARE(out["toggleKnob::edge"].toString(), QStringLiteral("#222222"));
        for (const char* r : {"toggleOff", "toggleOn", "sliderTrack", "volumeTrack", "sliderKnob", "volumeKnob"}) {
            QVERIFY2(!out.contains(QLatin1String(r) + QLatin1String("::edge")), r);
            QVERIFY2(!out.contains(QLatin1String(r) + QLatin1String("::edge@settings")), r);
        }
        const QJsonObject own{{"toggleOff::edge", "#444444"}, {"sliderTrack::edge", "#555555"},
                              {"sliderKnob::edge@settings", "#666666"}};
        out = ThemeFormat::resolveTree(own, {});
        QCOMPARE(out["toggleOff::edge"].toString(), QStringLiteral("#444444"));
        QVERIFY(!out.contains("toggleOn::edge"));
        QCOMPARE(out["volumeTrack::edge"].toString(), QStringLiteral("#555555"));   // the volume rail is a slider's
        // the volume's own edge wins over the slider's
        const QJsonObject vol{{"sliderTrack::edge", "#555555"}, {"volumeTrack::edge", "#777777"}, {"sliderKnob::edge", "#888888"}};
        const QJsonObject vout = ThemeFormat::resolveTree(vol, {});
        QCOMPARE(vout["volumeTrack::edge"].toString(), QStringLiteral("#777777"));
        QCOMPARE(vout["sliderTrack::edge"].toString(), QStringLiteral("#555555"));
        QCOMPARE(vout["volumeKnob::edge"].toString(), QStringLiteral("#888888"));
        QCOMPARE(out["sliderKnob::edge@settings"].toString(), QStringLiteral("#666666"));
        // a format 13 file with button's edge pins none onto them
        const QJsonObject theme{{"version", 13}, {"palette", QJsonObject{{"button", "#101010"}, {"button::edge", "#111111"}}}};
        QStringList pinned;
        ThemeFormat::pinRoleTree(theme, &pinned);
        for (const QString& k : pinned) QVERIFY2(!k.startsWith("toggleO") && !k.startsWith("slider"), qPrintable(k));
    }
    // the header rule draws only where the palette names it: the Line group and border do not fill it in
    void theHeaderRuleIsOwnOnly() {
        const QJsonObject raw{{"Line", "#111111"}, {"Line@header", "#222222"}, {"border@page", "#333333"}};
        const QJsonObject out = ThemeFormat::resolveTree(raw, {});
        QVERIFY(!out.contains("headerRule"));
        QVERIFY(!out.contains("headerRule@header"));
        QVERIFY(out.contains("border@header"));
        const QJsonObject own = ThemeFormat::resolveTree(QJsonObject{{"Line", "#111111"}, {"headerRule@header", "#444444"}}, {});
        QCOMPARE(own["headerRule@header"].toString(), QStringLiteral("#444444"));
        QVERIFY(!own.contains("headerRule"));
        const QJsonObject theme{{"version", 13}, {"palette", QJsonObject{{"Line", "#101010"}, {"button", "#202020"}}}};
        QStringList pinned;
        ThemeFormat::pinRoleTree(theme, &pinned);
        QVERIFY2(!pinned.contains("headerRule"), qPrintable(pinned.join(' ')));
    }
    void newRolesFollowTheirParents() {
        QCOMPARE(ThemeFormat::kindChain("toggleKnobOn"), (QStringList{"toggleKnobOn", "toggleKnob", "Knob"}));
        QCOMPARE(ThemeFormat::kindChain("toggleKnobOff"), (QStringList{"toggleKnobOff", "toggleKnob", "Knob"}));
        QCOMPARE(ThemeFormat::kindChain("divider"), (QStringList{"divider", "border", "Line"}));
        QCOMPARE(ThemeFormat::kindChain("headerRule"), (QStringList{"headerRule", "Line"}));
        QCOMPARE(ThemeFormat::drawnEntry(QJsonObject{{"Line", "#555555"}}, "headerRule").toString(), QStringLiteral("#000000"));
        QCOMPARE(ThemeFormat::kindChain("scrim"), (QStringList{"scrim", "Surface"}));
        QCOMPARE(ThemeFormat::roleDefault("scrim"), QStringLiteral("#80000000"));
        QVERIFY(ThemeFormat::isFloatingRole("scrim"));
        const QJsonObject pal{{"border", "#333333"}, {"toggleKnob", "#eeeeee"}};
        QCOMPARE(ThemeFormat::drawnEntry(pal, "divider").toString(), QStringLiteral("#333333"));
        QCOMPARE(ThemeFormat::drawnEntry(pal, "toggleKnobOn").toString(), QStringLiteral("#eeeeee"));
        QCOMPARE(ThemeFormat::drawnEntry(pal, "toggleKnobOff").toString(), QStringLiteral("#eeeeee"));
        QCOMPARE(ThemeFormat::drawnEntry(pal, "scrim").toString(), QStringLiteral("#80000000"));
    }
    // One table: ThemeRoles.inc is roles.js, and Theme.qml keeps no list of its own.
    void theTableIsOne() {
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/style/roles.js"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray src = f.readAll();
        const int at = src.indexOf("var NODES = "), end = src.indexOf("\n]\n", at);
        QVERIFY(at > 0 && end > at);
        const QJsonArray js = QJsonDocument::fromJson(src.mid(at + 12, end + 2 - at - 12)).array();
        const QJsonArray cpp = ThemeFormat::roleTable();
        QCOMPARE(js.size(), cpp.size());
        QVERIFY(js.size() > 120);
        for (int i = 0; i < js.size(); ++i) {
            const QJsonObject a = js[i].toObject(), b = cpp[i].toObject();
            for (const char* k : {"id", "parent", "type", "state", "label", "default"})
                QVERIFY2(a.value(QLatin1String(k)).toString() == b.value(QLatin1String(k)).toString(),
                         qPrintable(a.value("id").toString() + " " + k + ": python3 scripts/theme-tree/gen.py"));
            QCOMPARE(a.value("floating").toBool(), b.value("floating").toBool());
            QCOMPARE(a.value("group").toBool(), b.value("group").toBool());
        }
        QFile t(QStringLiteral(MELO_SOURCE_DIR "/src/qml/style/Theme.qml"));
        QVERIFY(t.open(QIODevice::ReadOnly));
        const QString theme = QString::fromUtf8(t.readAll());
        for (const char* gone : {"roleParents: ({", "entryParents: ({", "inkParents", "surfaceRoles: [", "inkRoles: [", "roleFallback: ({", "inkFallback"})
            QVERIFY2(!theme.contains(QLatin1String(gone)), gone);
    }
    // every role under one of five groups, a node's name its parent's and its own word, no cycle
    void theTreeIsATree() {
        const QJsonObject parents = ThemeFormat::nodeParents();
        const QStringList roots{"Surface", "Ink", "Line", "Knob", "Accent"};
        QSet<QString> names;
        for (const QJsonValue& v : ThemeFormat::roleTable()) {
            const QJsonObject r = v.toObject();
            const QString id = r["id"].toString(), node = r["node"].toString();
            QVERIFY2(!names.contains(node), qPrintable(node));
            names.insert(node);
            QStringList chain;
            for (const QJsonValue& c : r["chain"].toArray()) chain << c.toString();
            QCOMPARE(chain.first(), id);
            QVERIFY2(roots.contains(chain.last()), qPrintable(id));
            QCOMPARE(QSet<QString>(chain.begin(), chain.end()).size(), chain.size());
            if (r["group"].toBool()) continue;
            const QString up = parents.value(node).toString();
            QVERIFY2(node == up + (r["state"].toString().isEmpty() ? "." + r["label"].toString() : ":" + r["state"].toString()),
                     qPrintable(node + " under " + up));
            QCOMPARE(ThemeFormat::canonicalKey(node), id);
        }
        // a name of formats 11 to 13 still reads as its role
        QCOMPARE(ThemeFormat::canonicalKey("Surface.Control.TitleButton"), QStringLiteral("titleButton"));
        QCOMPARE(ThemeFormat::canonicalKey("Ink.OnHover"), QStringLiteral("textOnHover"));
        QCOMPARE(ThemeFormat::canonicalKey("Accent"), QStringLiteral("Accent"));   // the group
    }
    // A format 13 file drawn by its chain and the same file pinned and drawn by the tree: the same,
    // unscoped and in every scope it writes; and a pinned file needs no pin.
    void aPinnedFileDrawsAsItDid() {
        const QJsonObject theme{{"version", 13},
            {"palette", QJsonObject{{"button", "#111111"}, {"hover", "#222222"}, {"selected", "#333333"}, {"card", "#444444"},
                                    {"text", "#eeeeee"}, {"textDim", "#888888"}, {"textOnSelected", "#ffcc00"},
                                    {"accent", "#cc3333"}, {"accentHover", "#dd4444"}, {"primaryFace", "#aa2222"},
                                    {"borderStrong", "#555555"}, {"tabFace", "#191919"}, {"hover::edge", "#00aa00"}}},
            {"scopes", QJsonObject{{"row", QJsonObject{{"hover", "#0000aa"}, {"button", "#00aa00"}}},
                                   {"dialog", QJsonObject{{"Line", "#999999"}}}}},
            {"settings", QJsonObject{{"opacity", QJsonObject{{"hover", 0.5}, {"button", 0.7}, {"selected", 0.6}}}}}};
        QStringList pinned;
        const QJsonObject now = ThemeFormat::pinRoleTree(theme, &pinned);
        const QJsonObject was = ThemeFormat::flattenScopes(theme["palette"].toObject(), theme["scopes"].toObject());
        const QJsonObject is = ThemeFormat::flattenScopes(now["palette"].toObject(), now["scopes"].toObject());
        for (const char* k : {"buttonHover", "buttonActive", "cardHover", "cardSelected", "closeHover", "controlOff",
                              "textDimOnSelected", "primaryFaceHover", "tabFace@row"})
            QVERIFY2(pinned.contains(QLatin1String(k)), k);
        QCOMPARE(is["buttonHover"].toString(), QStringLiteral("#222222"));
        QCOMPARE(is["textDimOnSelected"].toString(), QStringLiteral("#ffcc00"));   // the second parent it had
        QCOMPARE(is["tabFace@row"].toString(), QStringLiteral("#191919"));         // the scope did not reach it
        QCOMPARE(is["tabFaceHover@row"].toString(), QStringLiteral("#0000aa"));    // and its hover was the scope's
        const QJsonObject wop = theme["settings"].toObject()["opacity"].toObject();
        const QJsonObject nop = now["settings"].toObject()["opacity"].toObject();
        for (const QString& r : ThemeFormat::legacyRoles()) {
            QVERIFY2(ThemeFormat::drawnEntry(was, r, true) == ThemeFormat::drawnEntry(is, r), qPrintable(r));
            QVERIFY2(std::abs(ThemeFormat::legacyRoleOpacity(was, wop, r) - ThemeFormat::roleOpacity(is, nop, r, false)) < 1e-9, qPrintable(r));
        }
        QCOMPARE(nop["buttonHover"].toDouble(), 0.5);
        QStringList again;
        QJsonObject stamped = now;
        ThemeFormat::pinRoleTree(stamped, &again);
        QVERIFY2(again.isEmpty(), qPrintable(again.join(' ')));
        // without reach, a scope's key is left to reach what it now reaches
        QStringList some;
        ThemeFormat::pinRoleTree(theme, &some, false);
        QVERIFY(!some.contains("tabFace@row"));
        QVERIFY(some.contains("buttonHover"));
    }
    // each built-in is pinned: read by the chain of format 13 it draws the same
    void theBuiltInsNeedNoPin() {
        for (const char* id : {"modern", "gel", "hifi"}) {
            QFile f(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/%1/theme.json").arg(QLatin1String(id)));
            QVERIFY(f.open(QIODevice::ReadOnly));
            const QJsonObject t = QJsonDocument::fromJson(f.readAll()).object();
            QCOMPARE(t["version"].toInt(), ThemeFormat::kThemeVersion);
            QStringList pinned;
            ThemeFormat::pinRoleTree(t, &pinned, false);
            QVERIFY2(pinned.isEmpty(), qPrintable(QLatin1String(id) + QLatin1Char(' ') + pinned.join(' ')));
        }
    }
    // opacity: a set role is solid unless the map names it; opacityInherit gives it the nearest named above it
    void opacityFollowsTheTreeWhereAThemeAsks() {
        const QJsonObject pal{{"button", "#111111"}, {"tabFace", "#222222"}, {"hover", "#333333"}};
        const QJsonObject op{{"button", 0.5}};
        QCOMPARE(ThemeFormat::roleOpacity(pal, op, "tabFace", false), 1.0);
        QCOMPARE(ThemeFormat::roleOpacity(pal, op, "tabFace", true), 0.5);
        QCOMPARE(ThemeFormat::roleOpacity(pal, op, "tabFaceHover", false), 1.0);   // unset: up to the role it draws
        QCOMPARE(ThemeFormat::roleOpacity(pal, op, "buttonHover", false), 0.5);
        QCOMPARE(ThemeFormat::roleOpacity(pal, op, "hover", true), 1.0);
    }

    // A store over one theme: a tint made from a colour, places assigned
    // (nothing moves), the tint moved (its places move, nothing else), undo,
    // Save to v11 and back, delete (places keep their colour).
    // Take parts…: another theme's colours and font shown on the worn one,
    // put back on Cancel, kept as one undo step on Apply; its tints come with
    // its colours, renamed where the worn theme has the id
    void takePartsFromAnotherTheme() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject worn{{"version", 11}, {"id", "worn"}, {"name", "Worn"},
            {"tints", QJsonArray{QJsonObject{{"id", "t1"}, {"name", "A"}, {"colour", "#3060c0"}}}},
            {"palette", QJsonObject{{"window", "#101010"}, {"card", "#202020"}, {"deckTop", "#303030"},
                                    {"accent", QJsonObject{{"colour", "#3060c0"}, {"tint", QJsonObject{{"id", "t1"}, {"l", 0}, {"c", 1}, {"h", 0}}}}}}},
            {"settings", QJsonObject{{"font", "Liberation Sans"}}}};
        const QJsonObject other{{"version", 11}, {"id", "other"}, {"name", "Other"},
            {"tints", QJsonArray{QJsonObject{{"id", "t1"}, {"name", "Brass"}, {"colour", "#b08d57"}}}},
            {"palette", QJsonObject{{"window", "#eeeeee"}, {"card", "#ffffff"},
                                    {"accent", QJsonObject{{"colour", "#b08d57"}, {"tint", QJsonObject{{"id", "t1"}, {"l", 0}, {"c", 1}, {"h", 0}}}}},
                                    {"text@card", "#ff0000"}}},
            {"settings", QJsonObject{{"font", "Noto Sans"}}}};
        for (const QJsonObject& t : {worn, other}) {
            QFile f(dir.path() + "/themes/" + t["id"].toString() + ".json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(t).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("worn");
        const QVariantMap before = store.palette();
        const QVariantMap beforeSettings = store.settings();
        store.previewTakeParts("other", {"palette", "type"});
        QCOMPARE(store.palette()["window"].toString(), QStringLiteral("#eeeeee"));
        QCOMPARE(store.settings()["font"].toString(), QStringLiteral("Noto Sans"));
        QVERIFY(!store.canUndo());                                 // a look, not an edit
        store.endTakeParts(false, "other", {"palette", "type"});
        QCOMPARE(store.palette(), before);
        QCOMPARE(store.settings()["font"], beforeSettings["font"]);
        QVERIFY(!store.dirty());
        store.previewTakeParts("other", {"palette"});
        store.endTakeParts(true, "other", {"palette", "type"});
        QVERIFY(store.dirty());
        QCOMPARE(store.activeId(), QStringLiteral("worn"));
        QCOMPARE(store.palette()["window"].toString(), QStringLiteral("#eeeeee"));
        QCOMPARE(store.palette()["accent"].toString().toLower(), QStringLiteral("#b08d57"));
        QVERIFY(store.palette().contains("text@card"));            // its scoped values come too
        QVERIFY(!store.palette().contains("deckTop") || store.palette()["deckTop"] != before["deckTop"]);
        QCOMPARE(store.settings()["font"].toString(), QStringLiteral("Noto Sans"));
        QCOMPARE(store.tints().size(), 2);                         // both tints, the taken one renamed
        QStringList ids;
        for (const QVariant& t : store.tints()) ids << t.toMap()["id"].toString();
        QVERIFY(ids.contains("t1") && ids.size() == 2 && ids[0] != ids[1]);
        store.undo();
        QCOMPARE(store.palette(), before);
        QCOMPARE(store.settings()["font"], beforeSettings["font"]);
        QVERIFY(!store.dirty());
    }

    void namedTintsAssignMoveSave() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 10}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#0f1420"}, {"card", "#1a2236"}, {"accent", "#c9a227"},
                                    {"scrubber", "#d8b866"}, {"text", "#e6ecff"}, {"border", "#8a6a2b"},
                                    {"player", QJsonObject{{"layers", QJsonArray{"#20304a", QJsonObject{{"colour", "#556677"}, {"source", "bevel"},
                                        {"params", QJsonObject{{"colours", QJsonArray{"#c9a227", "#806010"}}}}}}}}}}},
            {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        QCOMPARE(store.tints().size(), 0);                 // a theme starts with the tints its author made
        const QVariantMap before = store.palette();
        const QString a = store.addTint("#c9a227");
        QCOMPARE(store.tints()[0].toMap()["name"].toString(), QStringLiteral("A"));
        QCOMPARE(store.palette(), before);
        // four places, one of them a stop inside a fill
        store.assignNodeTint("accent", "", "", a);
        store.assignNodeTint("scrubber", "", "", a);
        store.assignNodeTint("border", "", "", a);
        store.assignNodeTint("player", "", "", a, 2);
        QCOMPARE(store.palette(), before);                 // assigning moves nothing
        QCOMPARE(store.tints()[0].toMap()["places"].toInt(), 4);
        store.setTint(a, "#3c7ab0");
        QVERIFY(store.palette()["accent"] != before["accent"]);
        QVERIFY(store.palette()["scrubber"] != before["scrubber"]);
        QVERIFY(store.palette()["accent"] != store.palette()["scrubber"]);   // still distinct
        QCOMPARE(store.palette()["card"], before["card"]);
        QCOMPARE(store.palette()["text"], before["text"]);
        const QVariantList layers = store.palette()["player"].toMap()["layers"].toList();
        QCOMPARE(layers[0].toString(), QStringLiteral("#20304a"));                      // the stack's other slots stay
        QVERIFY(layers[1].toMap()["params"].toMap()["colours"].toList()[0].toString() != QStringLiteral("#c9a227"));
        QCOMPARE(layers[1].toMap()["params"].toMap()["colours"].toList()[1].toString(), QStringLiteral("#806010"));
        const QVariantMap moved = store.palette();
        store.undo();
        QCOMPARE(store.palette(), before);
        store.redo();
        QCOMPARE(store.palette(), moved);
        // a place's own offset
        store.setNodeOffsets("accent", "", "", 0, QVariantMap{{"l", -0.1}});
        QVERIFY(store.palette()["accent"] != moved["accent"]);
        store.undo();
        QVERIFY(store.saveActive());
        QVERIFY(!store.dirty());
        QCOMPARE(store.palette(), moved);
        const QJsonObject saved = read(dir.path() + "/themes/mine.json");
        QCOMPARE(saved["version"].toInt(), ThemeFormat::kThemeVersion);
        QCOMPARE(saved["tints"].toArray().size(), 1);
        QVERIFY(saved["palette"].toObject()["accent"].toObject()["tint"].isObject());
        QCOMPARE(saved["palette"].toObject()["accent"].toObject()["colour"].toString(), moved["accent"].toString());
        store.renameTint(a, "Brass");
        QCOMPARE(store.tints()[0].toMap()["name"].toString(), QStringLiteral("Brass"));
        store.deleteTint(a);
        QCOMPARE(store.tints().size(), 0);
        QCOMPARE(store.palette(), moved);                  // its places keep what they draw
        store.discard();
        // a scoped node: the player's face set, and nothing else moves
        store.setNodeColour("Surface", "player", "", "#402030");
        QVERIFY(store.palette().contains("player@player"));
        QVERIFY(store.palette().contains("button@player"));
        QCOMPARE(store.palette()["window"], moved["window"]);
        QCOMPARE(store.nodeValue("Surface", "player", "")["from"].toString(), QStringLiteral("Surface@player"));
        store.resetNode("Surface", "player", "");
        QVERIFY(!store.palette().contains("player@player"));
        // Titles in Cards writes Ink.Text@card; Reset returns to Ink.Text
        const QStringList chain{"card", "page", "window"};
        store.setNodeColour("Ink.Text", "card", "", "#ff3d7f", chain);
        QCOMPARE(store.nodeValue("Ink.Text", "card", "", chain)["from"].toString(), QStringLiteral("text@card"));
        QCOMPARE(store.palette()["text@card"].toString(), QStringLiteral("#ff3d7f"));
        store.resetNode("Ink.Text", "card", "");
        QCOMPARE(store.nodeValue("Ink.Text", "card", "", chain)["from"].toString(), QStringLiteral("text"));
        QVERIFY(!store.dirty());
        // one instance: only the minimise button's face; its neighbours keep theirs
        const QStringList minChain{"title.minimize", "title", "window"};
        store.setNodeColour("Surface.Control.TitleButton", "title.minimize", "", "#c02040", minChain);
        QCOMPARE(store.palette()["titleButton@title.minimize"].toString(), QStringLiteral("#c02040"));
        QCOMPARE(store.palette()["titleButton"], moved["titleButton"]);
        QVERIFY(!store.palette().contains("titleButton@title.close"));
        QCOMPARE(store.nodeValue("Surface.Control.TitleButton", "title.minimize", "", minChain)["from"].toString(),
                 QStringLiteral("titleButton@title.minimize"));
        store.resetNode("Surface.Control.TitleButton", "title.minimize", "");
        QVERIFY(!store.dirty());
        // the title bar's buttons and its close, written together; one undo takes both back
        const int steps = store.editCount();
        store.setNodeColour("Surface.Control.TitleButton+Surface.Control.Close", "", "", "#20c040");
        QCOMPARE(store.palette()["titleButton"].toString(), QStringLiteral("#20c040"));
        QCOMPARE(store.palette()["closeFace"].toString(), QStringLiteral("#20c040"));
        QCOMPARE(store.editCount(), steps + 2);
        store.undo();
        QCOMPARE(store.palette()["closeFace"], moved["closeFace"]);
        QCOMPARE(store.palette()["titleButton"], moved["titleButton"]);
    }

    // A colour set at a reach shows on the thing picked: Brutalissimo's account name has its own
    // title-bar ink; default writes leave it, cover writes change it, one undo step
    void aReachCoversThePickedThingsScopes() {
        if (!shippedTheme("brutalissimo")) QSKIP("not in this tree");
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive("brutalissimo");
        const QStringList chain{"title.account", "title", "window"};
        const QString kind = "Ink.Dim.OnTitle";
        // the shipped account name follows the title bar's text: nothing to ask about, an everywhere write reaches it
        QVERIFY(store.ownInside(kind, "", "", chain).isEmpty());
        store.setNodeColour(kind, "", "", "#123456", chain, 0, false);
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), QStringLiteral("#123456"));
        store.undo();
        // given a colour of its own, the account is asked about
        store.setNodeColour(kind, "title.account", "", "#00ff00", chain);
        const QString was = QStringLiteral("#00ff00");
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), was);
        // ownInside lists title.account for everywhere and for title, nothing for title.account
        const QVariantList ownEverywhere = store.ownInside(kind, "", "", chain);
        QCOMPARE(ownEverywhere.size(), 1);
        QCOMPARE(ownEverywhere[0].toMap()["scope"].toString(), QStringLiteral("title.account"));
        const QVariantList ownTitle = store.ownInside(kind, "title", "", chain);
        QCOMPARE(ownTitle.size(), 1);
        QCOMPARE(ownTitle[0].toMap()["scope"].toString(), QStringLiteral("title.account"));
        const QVariantList ownAccount = store.ownInside(kind, "title.account", "", chain);
        QCOMPARE(ownAccount.size(), 0);
        // default write leaves the account's own colour
        store.setNodeColour(kind, "", "", "#ffffff", chain, 0, false);
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), was);
        QCOMPARE(store.nodeValue(kind, "", "", chain)["colour"].toString(), QStringLiteral("#ffffff"));
        store.undo();
        // cover write changes it, one undo step
        store.setNodeColour(kind, "", "", "#ffffff", chain, 0, true);
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), QStringLiteral("#ffffff"));
        QCOMPARE(store.nodeValue(kind, "", "", chain)["colour"].toString(), QStringLiteral("#ffffff"));
        store.undo();
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), was);
        // in the title bar: cover changes the account inside it
        store.setNodeColour(kind, "title", "", "#ff0000", chain, 0, true);
        QCOMPARE(store.nodeValue(kind, "title.account", "", chain)["colour"].toString(), QStringLiteral("#ff0000"));
        store.undo();
        // the account alone: nothing outside it moves
        const QString title = store.nodeValue(kind, "", "", chain)["colour"].toString();
        store.setNodeColour(kind, "title.account", "", "#0000ff", chain);
        QCOMPARE(store.nodeValue(kind, "", "", chain)["colour"].toString(), title);
        store.undo();
        store.undo();
        QVERIFY(!store.dirty());
    }

    // A lever step on a tint's layers (numbers in their params alone) publishes no palette: the
    // store says tintLevers and the fills take the numbers. Anything else, and the next resolve,
    // goes through the palette and ends the step first.
    void aLeverStepOnATintsLayersPublishesNoPalette() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#ffffff"}, {"card", "#e6e6e6"}, {"text", "#202020"}}},
            {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        const QString p = store.addTint("#ffffff");
        store.assignNodeTint("card", "", "", p, 0);
        const auto layers = [](double angle, const QString& stop, const QString& kind = QStringLiteral("prism")) {
            return QVariantList{QVariantMap{{"source", kind}, {"params", QVariantMap{{"angle", angle}, {"speed", 0}, {"colours", QVariantList{stop}}}}},
                                QVariantMap{{"source", "dither"}, {"params", QVariantMap{{"size", 1}, {"pal", QVariantList{"#262323"}}}}}};
        };
        store.setTintLayers(p, layers(0, "place"));
        // each expanded layer says which of the tint's it is
        const QVariantList cl = store.palette()["card"].toMap()["layers"].toList();
        QCOMPARE(cl.size(), 2);
        QCOMPARE(cl[0].toMap()["@at"].toInt(), 0);
        QCOMPARE(cl[1].toMap()["@at"].toInt(), 1);
        QSignalSpy levers(&store, &ThemeStore::tintLevers), moved(&store, &ThemeStore::paletteChanged);
        const QVariantMap before = store.palette();
        // a lever: the angle, and an option that was at its default
        QVariantList step = layers(40, "place");
        QVariantMap d = step[1].toMap(), dp = d["params"].toMap();
        dp["strength"] = 1.5; d["params"] = dp; step[1] = d;
        store.previewTintLayers(p, step);
        QCOMPARE(levers.size(), 1);
        QCOMPARE(levers[0][0].toString(), p);
        QCOMPARE(levers[0][1].toList()[0].toMap()["params"].toMap()["angle"].toDouble(), 40.0);
        QCOMPARE(moved.size(), 0);
        QCOMPARE(store.palette(), before);
        // the tint's window previews through previewTintEdit: the same step
        store.previewTintEdit(p, QVariantMap{{"layers", layers(80, "place")}});
        QCOMPARE(levers.size(), 2);
        QCOMPARE(moved.size(), 0);
        // a colour is no lever: the step ends, then the palette moves
        store.previewTintLayers(p, layers(80, "#ff0000"));
        QCOMPARE(levers.size(), 3);
        QVERIFY(levers[2][0].toString().isEmpty());
        QCOMPARE(moved.size(), 1);
        QCOMPARE(store.palette()["card"].toMap()["layers"].toList()[0].toMap()["params"].toMap()["angle"].toDouble(), 80.0);
        // nor is another kind, a layer more, or another key of the tint with it
        store.previewTintLayers(p, layers(80, "#ff0000", "comic"));
        QCOMPARE(moved.size(), 2);
        store.previewTintLayers(p, QVariantList{layers(80, "#ff0000", "comic")[0]});
        QCOMPARE(moved.size(), 3);
        store.previewTintEdit(p, QVariantMap{{"layers", QVariantList{layers(10, "#ff0000", "comic")[0]}}, {"position", "over"}});
        QCOMPARE(moved.size(), 4);
        QCOMPARE(levers.size(), 3);
        // a step, then the commit: the palette holds the numbers
        store.previewTintEdit(p, QVariantMap{{"layers", QVariantList{layers(25, "#ff0000", "comic")[0]}}, {"position", "over"}});
        QCOMPARE(levers.size(), 4);
        store.setTintEdit(p, QVariantMap{{"layers", QVariantList{layers(25, "#ff0000", "comic")[0]}}, {"position", "over"}});
        QVERIFY(levers.last()[0].toString().isEmpty());
        const QVariantList after = store.palette()["card"].toMap()["layers"].toList();
        QCOMPARE(after.last().toMap()["params"].toMap()["angle"].toDouble(), 25.0);
    }

    // a tint's layers, Apply and Position from the store: each writes its key, the
    // default removes it, one undo step each; a place opts out on its ref
    void tintLayersFromTheStore() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#ffffff"}, {"card", "#e6e6e6"}, {"text", "#202020"}}},
            {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        const QString p = store.addTint("#ffffff");
        store.assignNodeTint("card", "", "", p, 0);
        store.assignNodeTint("text", "", "", p, 0);
        const QVariantMap before = store.palette();
        const auto tint = [&]() { for (const QVariant& t : store.tints()) if (t.toMap()["id"] == p) return t.toMap(); return QVariantMap{}; };
        store.setTintLayers(p, QVariantList{QVariantMap{{"source", "comic"}, {"params", QVariantMap{{"speed", 0}, {"colours", QVariantList{"place"}}}}}});
        QCOMPARE(tint()["layers"].toList().size(), 1);
        const QVariantList cl = store.palette()["card"].toMap()["layers"].toList();
        QCOMPARE(cl.size(), 1);
        QCOMPARE(cl[0].toMap()["source"].toString(), QStringLiteral("comic"));
        QCOMPARE(cl[0].toMap()["colour"].toString(), QStringLiteral("#e6e6e6"));
        QCOMPARE(store.palette()["text"].toMap()["layers"].toList().size(), 1);   // words take it too
        store.undo();
        QVERIFY(!tint().contains("layers"));
        QCOMPARE(store.palette()["card"], before["card"]);
        store.setTintLayers(p, QVariantList{QVariantMap{{"source", "comic"}}});
        store.setTintApply(p, "forced");
        QCOMPARE(tint()["apply"].toString(), QStringLiteral("forced"));
        store.setTintApply(p, "follow");
        QVERIFY(!tint().contains("apply"));
        store.setTintPosition(p, "over");
        QCOMPARE(store.palette()["card"].toMap()["layers"].toList().size(), 2);
        store.setTintPosition(p, "replace");
        QVERIFY(!tint().contains("position"));
        // a place's opt-out, and Always over it
        store.setNodeTintLayers("card", "", "", 0, false);
        QVERIFY(!store.palette()["card"].toMap().contains("layers"));
        QCOMPARE(store.nodeValue("card", "", "").value("entry").toMap()["tint"].toMap()["layers"].toBool(), false);
        store.setTintApply(p, "always");
        QCOMPARE(store.palette()["card"].toMap()["layers"].toList().size(), 1);
        store.setNodeTintLayers("card", "", "", 0, true);
        QVERIFY(!store.nodeValue("card", "", "").value("entry").toMap()["tint"].toMap().contains("layers"));
        // a preview draws, writes nothing
        store.previewTintLayers(p, QVariantList{QVariantMap{{"source", "opal"}}});
        QCOMPARE(store.palette()["card"].toMap()["layers"].toList()[0].toMap()["source"].toString(), QStringLiteral("opal"));
        QCOMPARE(tint()["layers"].toList()[0].toMap()["source"].toString(), QStringLiteral("comic"));
    }

    // the tint's picker: a preview of colour, layers and apply writes nothing; OK writes all
    // three as one step, and one undo takes all three back
    void tintEditIsOneStep() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#ffffff"}, {"card", "#e6e6e6"}}}, {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        const QString p = store.addTint("#ffffff");
        store.assignNodeTint("card", "", "", p, 0);
        const auto tint = [&]() { for (const QVariant& t : store.tints()) if (t.toMap()["id"] == p) return t.toMap(); return QVariantMap{}; };
        const QVariantMap before = tint();
        const QVariantMap edit{{"colour", "#f0e0d0"}, {"apply", "forced"},
                               {"layers", QVariantList{QVariantMap{{"source", "comic"}}}}};
        store.previewTintEdit(p, edit);
        QCOMPARE(store.palette()["card"].toMap()["layers"].toList().size(), 1);
        QCOMPARE(tint(), before);
        store.setTintEdit(p, edit);
        QCOMPARE(tint()["colour"].toString(), QStringLiteral("#f0e0d0"));
        QCOMPARE(tint()["apply"].toString(), QStringLiteral("forced"));
        QCOMPARE(tint()["layers"].toList().size(), 1);
        store.undo();
        QCOMPARE(tint(), before);
        QVERIFY(!store.palette()["card"].toMap().contains("layers"));
    }

    // A picker's preview of a value draws exactly what OK on it draws: node,
    // tint, tint edit, tint layers and All colours, on the built-ins that edit most
    void previewDrawsWhatCommitDraws_data() {
        QTest::addColumn<QString>("theme");
        for (const char* t : {"modern", "swiss", "raw"}) QTest::newRow(t) << QString::fromLatin1(t);
    }
    void previewDrawsWhatCommitDraws() {
        QFETCH(QString, theme);
        if (!shippedTheme(theme)) QSKIP("not in this tree");
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive(theme);
        QCOMPARE(store.activeId(), theme);
        const QString p = store.addTint("#c9a227");
        store.assignNodeTint("card", "", "", p, 0);
        store.assignNodeTint("window", "", "", p, 0);
        const QVariantMap stack{{"layers", QVariantList{"#4b940c", QVariantMap{{"colour", "#80203040"}}}}};
        const QVariantMap edit{{"colour", "#f0e0d0"}, {"apply", "forced"},
                               {"layers", QVariantList{"#102030", QVariantMap{{"colour", "#40a0b0c0"}}}}};
        const QVariantList layers{"#304050", QVariantMap{{"colour", "#60ffeedd"}}};
        struct Pair { const char* name; std::function<void()> preview, commit; };
        const QList<Pair> pairs{
            {"node", [&] { store.previewNode("cardHover", "menu", "", -1, stack); },
                     [&] { store.setNode("cardHover", "menu", "", stack); }},
            {"node slot", [&] { store.previewNode("text", "", "", 0, "#335577"); },
                          [&] { store.setNodeColour("text", "", "", "#335577", {}, 0); }},
            {"tint", [&] { store.previewTint(p, "#336699"); }, [&] { store.setTint(p, "#336699"); }},
            {"tint edit", [&] { store.previewTintEdit(p, edit); }, [&] { store.setTintEdit(p, edit); }},
            {"tint layers", [&] { store.previewTintLayers(p, layers); }, [&] { store.setTintLayers(p, layers); }},
            {"all shift", [&] { store.previewAllShift(0.1, 1, 40); }, [&] { store.setAllShift(0.1, 1, 40); }},
        };
        const auto json = [](const QVariant& v) {
            return QString::fromUtf8(QJsonDocument(QJsonArray{QJsonValue::fromVariant(v)}).toJson(QJsonDocument::Compact));
        };
        // one picker tick, two values alternating
        if (qEnvironmentVariableIsSet("MELO_PREVIEW_BENCH")) {
            const QList<std::function<void(int)>> ticks{
                [&](int i) { store.previewNode("cardHover", "menu", "", -1, i % 2 ? stack : QVariantMap{{"colour", "#123456"}}); },
                [&](int i) { store.previewTint(p, i % 2 ? "#336699" : "#996633"); },
                [&](int i) { store.previewTintEdit(p, i % 2 ? edit : QVariantMap{{"colour", "#203040"}}); },
                [&](int i) { store.previewTintLayers(p, i % 2 ? layers : QVariantList{"#405060"}); },
                [&](int i) { store.previewAllShift(0.01 * (i % 7), 1, i % 2 ? 40 : 80); },
            };
            const char* names[] = {"node", "tint", "tint edit", "tint layers", "all shift"};
            for (int k = 0; k < ticks.size(); ++k) {
                for (int i = 0; i < 5; ++i) ticks[k](i);
                QElapsedTimer t;
                t.start();
                const int n = 60;
                for (int i = 0; i < n; ++i) ticks[k](i);
                qInfo("preview tick %s %s: %.2f ms", qPrintable(theme), names[k], t.nsecsElapsed() / 1e6 / n);
            }
            store.previewNode("cardHover", "menu", "", -1, QVariant());   // the picker's cancel
        }
        for (const Pair& pr : pairs) {
            const QVariantMap before = store.palette();
            pr.preview();
            const QVariantMap previewed = store.palette();
            pr.commit();
            const QVariantMap committed = store.palette();
            QVERIFY2(previewed != before, pr.name);
            for (auto it = committed.constBegin(); it != committed.constEnd(); ++it)
                QVERIFY2(previewed.value(it.key()) == it.value(),
                         qPrintable(QStringLiteral("%1 %2: %3 previewed, %4 committed")
                                        .arg(QLatin1String(pr.name), it.key(), json(previewed.value(it.key())), json(it.value()))));
            QCOMPARE(previewed.keys(), committed.keys());
            store.undo();
            QCOMPARE(store.palette(), before);
        }
    }
    // Undo puts the stored settings back exactly: a key that was absent stays absent
    void undoRestoresTheStoredKeys() {
        QTemporaryDir dir;
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store.setActive("modern");
        QVERIFY(!settings.uiHas("layoutOverrides"));
        QVERIFY(!settings.uiHas("paletteOverrides"));
        store.setNode("card", "", "", "#123456");
        QVERIFY(settings.uiHas("paletteOverrides"));
        store.undo();
        QVERIFY(!settings.uiHas("paletteOverrides"));
        QVERIFY(!settings.uiHas("layoutOverrides"));
    }

    // a Natural prism: stored as such through OK, drawn in prism's own colours at the place
    void naturalTintLayerRoundTrips() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#ffffff"}, {"card", "#e6e6e6"}}}, {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        const QString p = store.addTint("#ffcc00");
        store.assignNodeTint("card", "", "", p, 0);
        store.setTintEdit(p, {{"layers", QVariantList{QVariantMap{{"source", "prism"}, {"natural", true},
                                                                  {"params", QVariantMap{{"speed", 0}}}}}}});
        QVariantMap t;
        for (const QVariant& v : store.tints()) if (v.toMap()["id"] == p) t = v.toMap();
        const QVariantMap l = t["layers"].toList().value(0).toMap();
        QCOMPARE(l["natural"].toBool(), true);
        QVERIFY(!l["params"].toMap().contains("colours"));
        const QVariantMap drawn = store.palette()["card"].toMap()["layers"].toList().value(0).toMap();
        QCOMPARE(drawn["source"].toString(), QStringLiteral("prism"));
        QVERIFY(!drawn["params"].toMap().contains("colours"));
    }

    // All colours: every slot moves, tinted or not; Reset is the theme exactly;
    // assigning under it moves nothing; Save writes it as "shift" and it loads back
    void allColoursShift() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#0f1420"}, {"card", "#1a2236"}, {"accent", "#c9a227"},
                                    {"text", "#e0e0e0"}, {"border", "#8a6a2b"},
                                    {"player", QJsonObject{{"layers", QJsonArray{"#20304a", QJsonObject{{"colour", "#556677"}, {"source", "bevel"},
                                        {"params", QJsonObject{{"colours", QJsonArray{"#c9a227", "#806010"}}}}}}}}}}},
            {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.setActive("mine");
        const QVariantMap before = store.palette();
        const QString a = store.addTint("#c9a227");
        store.assignNodeTint("accent", "", "", a);
        store.setTintShift(a, 0, 1, 15);
        const QVariantMap tinted = store.palette();
        store.setAllShift(0, 1, 120);
        QVERIFY(!store.allShift().isEmpty());
        QCOMPARE(store.tints().size(), 1);                        // All colours is no tint
        const QVariantMap turned = store.palette();
        QVERIFY(turned["accent"] != tinted["accent"]);           // a tinted slot
        QVERIFY(turned["card"] != before["card"]);               // a plain one
        QCOMPARE(turned["text"], before["text"]);                 // a grey
        const QVariantList layers = turned["player"].toMap()["layers"].toList();
        QVERIFY(layers[0].toString() != QStringLiteral("#20304a"));
        QVERIFY(layers[1].toMap()["params"].toMap()["colours"].toList()[1].toString() != QStringLiteral("#806010"));
        // a slot assigned under the shift keeps what it draws
        store.assignNodeTint("border", "", "", a);
        QCOMPARE(store.palette()["border"], turned["border"]);
        // a preview draws, writes nothing
        store.previewAllShift(0.1, 1, 0);
        QVERIFY(store.palette()["card"] != turned["card"]);
        store.setAllShift(0, 1, 120);
        QCOMPARE(store.palette()["card"], turned["card"]);
        // Save writes "shift" beside the tints, and the theme loads with it
        QVERIFY(store.saveActive());
        const QJsonObject saved = read(dir.path() + "/themes/mine.json");
        QCOMPARE(saved["shift"].toObject()["h"].toDouble(), 120.0);
        QCOMPARE(saved["tints"].toArray().size(), 1);
        QVERIFY(!store.dirty());
        QCOMPARE(store.palette()["card"], turned["card"]);
        // Reset: the colours exactly as they were
        store.setAllShift(0, 1, 0);
        QCOMPARE(store.palette()["card"], before["card"]);
        QCOMPARE(store.palette()["accent"], tinted["accent"]);
        QCOMPARE(store.palette()["player"], before["player"]);
        QVERIFY(store.dirty());
        store.undo();
        QCOMPARE(store.palette()["card"], turned["card"]);
    }

    // every colour literal a resolved theme draws: palette slots and settings
    // alike, the tint definitions (@ keys) and own-pixel layers left out
    static void literalsIn(const QJsonValue& v, QSet<QString>& out) {
        if (v.isString()) {
            const QString s = v.toString();
            if (s.startsWith('#') && ThemeFormat::parseHex(s).ok) out << s.toLower();
        } else if (v.isArray()) {
            for (const QJsonValue& e : v.toArray()) literalsIn(e, out);
        } else if (v.isObject()) {
            const QJsonObject o = v.toObject();
            const QString src = o.value("source").toString();
            if (src == "image" || src.contains('.')) return;
            for (auto it = o.begin(); it != o.end(); ++it) if (!it.key().startsWith('@')) literalsIn(it.value(), out);
        }
    }
    static QSet<QString> drawn(ThemeStore& store) {
        QSet<QString> out;
        literalsIn(QJsonValue::fromVariant(store.themeResolved(store.activeId())), out);
        literalsIn(QJsonValue::fromVariant(store.drawnSetting("windowFrame")), out);
        return out;
    }
    // All colours reaches every colour each theme melo ships draws, wherever
    // it is kept (a frame band's own colour lives in the settings)
    void allShiftReachesEveryColour() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        if (!QDir(QStringLiteral(MELO_SOURCE_DIR "/resources/themes")).exists()) QSKIP("no resources/themes");
        for (const QString& from : {QStringLiteral(MELO_SOURCE_DIR "/resources/themes"),
                                    QStringLiteral(MELO_SOURCE_DIR "/resources/themes/curated")})
            for (const QString& n : QDir(from).entryList({"*.json"}, QDir::Files))
                QFile::copy(from + "/" + n, dir.path() + "/themes/" + n);
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        const ThemeFormat::Shift turn{0, 1, 150};
        int checked = 0;
        for (const QVariant& t : store.themes()) {
            const QString id = t.toMap().value("id").toString();
            store.setActive(id);
            store.setAllShift(0, 1, 0);
            const QSet<QString> before = drawn(store);
            QSet<QString> moved;
            for (const QString& c : before) {
                const ThemeFormat::Rgb rgb = ThemeFormat::parseHex(c);
                moved << ThemeFormat::toHex(ThemeFormat::shiftColour(rgb, turn)).toLower();
            }
            store.setAllShift(turn.l, turn.c, turn.h);
            const QSet<QString> after = drawn(store);
            for (const QString& c : before) {
                const QString to = ThemeFormat::toHex(ThemeFormat::shiftColour(ThemeFormat::parseHex(c), turn)).toLower();
                if (to == c || moved.contains(c)) continue;   // a grey, or another colour's shift
                QVERIFY2(!after.contains(c), qPrintable(id + ": " + c + " escapes the shift"));
            }
            store.setAllShift(0, 1, 0);
            ++checked;
        }
        QVERIFY(checked > 10);
    }

    // "Library tab only" writes the Library tab's own key: saved under its scope,
    // loaded back, and the Home tab keeps the theme's; an older file's element key loads as it was
    void oneTabAloneSavesAndLoads() {
        QTemporaryDir dir;
        QDir().mkpath(dir.path() + "/themes");
        const QJsonObject theme{{"version", 11}, {"id", "mine"}, {"name", "Mine"},
            {"palette", QJsonObject{{"window", "#0f1420"}, {"text", "#e6ecff"}, {"textDim", "#8090a0"}}},
            {"scopes", QJsonObject{{"title.minimize", QJsonObject{{"Surface.Control.TitleButton", "#c02040"}}}}},
            {"settings", QJsonObject{}}};
        {
            QFile f(dir.path() + "/themes/mine.json");
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(theme).toJson());
        }
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        {
            ThemeStore store(&settings);
            store.setActive("mine");
            QCOMPARE(store.palette()["titleButton@title.minimize"].toString(), QStringLiteral("#c02040"));
            const QStringList library{"tab.library", "tabs", "window"}, home{"tab.home", "tabs", "window"};
            store.setNodeColour("Ink.Dim", "tab.library", "", "#ff3d7f", library);
            QCOMPARE(store.palette()["textDim@tab.library"].toString(), QStringLiteral("#ff3d7f"));
            QVERIFY(!store.palette().contains("textDim@tab.home"));
            QCOMPARE(store.palette()["textDim"].toString(), QStringLiteral("#8090a0"));
            QCOMPARE(store.nodeValue("Ink.Dim", "tab.library", "", library)["from"].toString(), QStringLiteral("textDim@tab.library"));
            QCOMPARE(store.nodeValue("Ink.Dim", "tab.home", "", home)["from"].toString(), QStringLiteral("textDim"));
            QVERIFY(store.saveActive());
        }
        const QJsonObject saved = read(dir.path() + "/themes/mine.json");
        const QJsonObject scopes = saved["scopes"].toObject();
        QVERIFY(scopes["tab.library"].isObject());
        QVERIFY(!scopes.contains("tab.home"));
        QVERIFY(scopes["title.minimize"].isObject());
        ThemeStore again(&settings);
        again.setActive("mine");
        QCOMPARE(again.palette()["textDim@tab.library"].toString(), QStringLiteral("#ff3d7f"));
        QVERIFY(!again.palette().contains("textDim@tab.home"));
        QCOMPARE(again.palette()["titleButton@title.minimize"].toString(), QStringLiteral("#c02040"));
    }

    void scopesRoundTrip() {
        const QJsonObject flat{{"card", "#111111"}, {"button@player", "#222222"}, {"card::edge@dialog", "#333333"},
                               {"@player", QJsonObject{{"t1", QJsonObject{{"colour", "#445566"}}}}}};
        QJsonObject scopes;
        const QJsonObject pal = ThemeFormat::splitScopes(flat, &scopes);
        QCOMPARE(pal.keys(), QStringList{"card"});
        QCOMPARE(ThemeFormat::flattenScopes(pal, scopes), flat);
    }

    // Every built-in colour x transparency preset, and a sample of user themes, draws
    // its golden settings.
    void everyPresetDrawsItsSettings() {
        if (!QFile::exists(fixtures() + "/drawn-settings-golden.json") && !qEnvironmentVariableIsSet("MELO_GOLDEN_WRITE"))
            QSKIP("no drawn-settings golden in this tree");
        QTemporaryDir dir;
        QVERIFY(dir.isValid());
        QDir().mkpath(dir.path() + "/themes");
        // the user themes worn here are the ones the golden's private half names
        QStringList users;
        for (const QString& k : read(privateGoldens() + "/drawn-settings-golden.json").keys())
            if (k.startsWith(QLatin1String("user/"))) users << k.mid(5);
        if (!haveUserThemes()) users.clear();
        for (const QString& u : users)
            QVERIFY(QFile::copy(userThemes() + "/" + u + ".json", dir.path() + "/themes/" + u + ".json"));
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        SidecarService sidecar;
        SettingsStore settings(&sidecar);
        ThemeStore store(&settings);
        store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QJsonObject now;
        for (const QString& id : shippedThemes({QStringLiteral("modern"), QStringLiteral("hifi"), QStringLiteral("gel"), QStringLiteral("raw"),
                                                QStringLiteral("swiss")})) {
            store.setActive(id);
            QCOMPARE(store.activeId(), id);
            QStringList glass;
            for (const QVariant& v : store.transparencyPresets()) glass << v.toMap().value("id").toString();
            if (glass.isEmpty()) glass << QString();
            for (const QVariant& v : store.colourPresets()) {
                const QVariantMap c = v.toMap();
                // a desktop preset is drawn in Dark, as the Dark row picks it
                const QString mode = c.value("mode").toString() == QLatin1String("light") ? "light" : "dark";
                for (const QString& g : glass) {
                    store.setColourMode(mode);
                    store.pickColour(mode, c.value("id").toString());
                    if (!g.isEmpty()) store.pickTransparency(g);
                    now[id + "/" + c.value("id").toString() + (g.isEmpty() ? QString() : "/" + g)] =
                        QJsonObject::fromVariantMap(store.settings());
                }
            }
        }
        store.setColourMode(QStringLiteral("dark"));
        for (const QString& u : users) {
            store.setActive(u);
            QCOMPARE(store.activeId(), u);
            now["user/" + u] = QJsonObject::fromVariantMap(store.settings());
        }
        if (qEnvironmentVariableIsSet("MELO_GOLDEN_WRITE")) {
            QJsonObject pub, priv;
            for (auto it = now.constBegin(); it != now.constEnd(); ++it)
                (isUserTheme(it.key()) ? priv : pub)[it.key()] = it.value();
            QVERIFY(writeJson(fixtures() + "/drawn-settings-golden.json", pub));
            if (haveUserThemes()) QVERIFY(writeJson(privateGoldens() + "/drawn-settings-golden.json", priv));
            QSKIP("golden written");
        }
        QJsonObject golden = readGolden(QStringLiteral("drawn-settings-golden.json"));
        // a built-in not in this tree draws nothing to compare
        for (const QString& k : golden.keys())
            if (!k.startsWith(QLatin1String("user/")) && !shippedTheme(k.section(QLatin1Char('/'), 0, 0))) golden.remove(k);
        if (!haveUserThemes())
            for (const QString& k : golden.keys())
                if (k.startsWith(QLatin1String("user/"))) golden.remove(k);
        QVERIFY(!golden.isEmpty());
        QCOMPARE(now.keys(), golden.keys());
        for (const QString& look : golden.keys()) {
            const QJsonObject g = golden[look].toObject(), n = now[look].toObject();
            for (const QString& k : g.keys())
                if (g[k] != n[k])
                    QFAIL(qPrintable(QStringLiteral("%1 %2: %3 became %4").arg(look, k,
                          QString::fromUtf8(QJsonDocument(QJsonArray{g[k]}).toJson(QJsonDocument::Compact)),
                          QString::fromUtf8(QJsonDocument(QJsonArray{n[k]}).toJson(QJsonDocument::Compact)))));
            QCOMPARE(n.keys(), g.keys());
        }
    }
};

QTEST_MAIN(TestThemeTree)
#include "tst_themetree.moc"
