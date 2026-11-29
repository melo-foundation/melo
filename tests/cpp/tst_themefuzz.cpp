#include "shippedthemes.h"
#include <QtTest>
#include <QCoreApplication>
#include <QDirIterator>
#include <QElapsedTimer>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QSignalSpy>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeAssets.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"
#include "themefuzz.h"

// Save, reload, undo, preview and export round trips of theme edits, fuzzed.
// Every sequence is a seed: a list of edits through the calls the editor makes,
// each followed by the invariants. A failure shrinks to the fewest edits that
// still break the same invariant on the same call.
//
//   MELO_FUZZ_SEEDS=N    seeds per level (ctest: a small fixed budget)
//   MELO_FUZZ_FIRST=N    first seed
//   MELO_FUZZ_SECONDS=N  stop a level after N seconds
//   MELO_FUZZ_LEVEL=store|editor|both
//   MELO_FUZZ_OUT=dir    every shrunk failure as a case file there
//   MELO_FUZZ_STRICT=1   known signatures fail too
// Cases: tests/cpp/data/themefuzz/cases/*.json, replayed by `regressions`.

using Fuzz::Failure;
using Fuzz::Rng;

namespace {

const QStringList kBuiltIns = shippedThemes({"modern", "gel", "hifi", "swiss", "raw", "signal", "concrete-raw", "brutalissimo"});
const QStringList kRoles{"card", "button", "window", "player", "panel", "chrome", "menu", "hover", "selected",
                         "cardHover", "buttonHover", "input", "text", "textSoft", "textDim", "accent", "border",
                         "scrubber", "sliderFill", "tabFace", "row", "divider", "highlight", "control"};
const QStringList kEdgeRoles{"card", "button", "input", "hover"};
const QStringList kScopes{"", "", "", "player", "card", "menu", "tabs", "home.chips"};
const QStringList kFills{"gradient", "prism", "foil", "lava", "plasma", "fire", "aurora", "agate", "opal", "nebula",
                         "mercury", "lucent", "gyroid", "kaleido", "raster", "bevel", "contour", "rim", "trace",
                         "tidal", "cloud", "toon", "comic", "doodle", "dome", "rainbow", "metal", "gloss", "brushed", "aero"};
const QStringList kFilters{"pixelate", "posterize", "threshold", "invert", "grey", "sepia", "hueshift", "contrast",
                           "saturate", "dither", "scanlines", "tint", "palette", "depth"};
const QStringList kBlends{"multiply", "screen", "darken", "lighten", "subtract", "overlay", "soft light", "difference"};
const QStringList kMediaTargets{"art", "channels", "video", "visualizer"};
const QStringList kCases{"none", "upper", "smallcaps", "title"};
const QStringList kSteps{"caption", "small", "body", "bodyLarge", "subtitle", "title", "display", "cardTitle", "rowTitle", "label"};
const QStringList kInsetKeys{"page", "pageHeader", "header", "tabs", "title", "player", "panel", "row", "input"};
const QStringList kBarSlots{"barMain", "barNp", "barMini"};
const QStringList kBarLayouts{"rows", "centre", "strip", "ministrip"};

QString hex(Rng& r, bool alpha = false) {
    const quint32 v = quint32(r.g());
    if (alpha && r.chance(0.3)) return QString::asprintf("#%08x", v);
    return QString::asprintf("#%06x", v & 0xffffff);
}

// a list of colours in one of the shapes a palette takes
QJsonValue colourList(Rng& r, bool place) {
    switch (r.below(6)) {
    case 0: return QJsonValue(QJsonValue::Undefined);   // absent
    case 1: return QJsonArray{};
    case 2: return QJsonArray{place && r.chance(0.6) ? QStringLiteral("place") : hex(r)};
    case 3: { QJsonArray a; for (int i = 0; i < 6; ++i) a << (place && r.chance(0.3) ? QStringLiteral("place") : hex(r)); return a; }
    case 4: { QJsonArray a; for (int i = 0; i < 8; ++i) a << hex(r); return a; }
    default: { QJsonArray a; const int n = 2 + r.below(3); for (int i = 0; i < n; ++i) a << (place && i == 0 ? QStringLiteral("place") : hex(r)); return a; }
    }
}

QJsonObject filterLayer(Rng& r, const QString& kind = {}) {
    const QString k = kind.isEmpty() ? r.pick(kFilters) : kind;
    QJsonObject p;
    if (k == "pixelate" || k == "dither" || k == "scanlines") p["size"] = 1 + r.below(24);
    if (k == "posterize") p["levels"] = 2 + r.below(10);
    if (k == "threshold" || k == "contrast" || k == "saturate") p["amount"] = r.num(0, 2);
    if (k == "hueshift") p["angle"] = r.below(360);
    if (k == "tint") {
        if (r.chance(0.6)) p["dark"] = r.chance(0.3) ? QJsonValue(QStringLiteral("text")) : QJsonValue(hex(r));
        if (r.chance(0.6)) p["light"] = hex(r);
    }
    if (k == "palette") {
        p["count"] = 2 + r.below(6);
        if (r.chance(0.7)) {
            QJsonArray pal; const int n = r.below(5);
            for (int i = 0; i < n; ++i) pal << (r.chance(0.2) ? QJsonValue(QJsonValue::Null) : QJsonValue(hex(r)));
            p["pal"] = pal;
        }
    }
    if (k == "depth") {
        p["mode"] = r.below(9);
        if (r.chance(0.5)) p["cga"] = r.below(4);
        if (r.chance(0.5)) { p["r"] = 1 + r.below(8); p["g"] = 1 + r.below(8); p["b"] = 1 + r.below(8); }
        if (r.chance(0.3)) p["match"] = r.below(4);
    }
    QJsonObject o{{"source", k}};
    if (!p.isEmpty() || r.chance(0.5)) o["params"] = p;
    if (r.chance(0.2)) o["opacity"] = r.num(0.1, 1);
    return o;
}

struct Gen {
    Rng r;
    int tintCount = 3;
    explicit Gen(quint64 seed) : r(seed) {}

    QJsonObject ref(int t) {
        // an index into the tints, resolved to an id when the edit runs
        QJsonObject o{{"@t", t}, {"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 3)}, {"h", r.num(-40, 40, 1)}};
        if (r.chance(0.2)) o["a"] = r.num(0.2, 1);
        return o;
    }
    QJsonValue colourSlot() {
        if (r.chance(0.25)) return QJsonObject{{"colour", hex(r)}, {"tint", ref(r.below(tintCount + 1))}};
        if (r.chance(0.05)) return QStringLiteral("systemaccent:#3060ff");
        return hex(r, true);
    }
    QJsonObject fill(bool place) {
        QJsonObject o;
        const QString k = r.pick(kFills);
        o["source"] = k;
        const QJsonValue c = colourSlot();
        if (c.isObject()) o = QJsonObject(c.toObject()), o["source"] = k; else if (r.chance(0.8)) o["colour"] = c;
        QJsonObject p;
        if (r.chance(0.8)) p["speed"] = r.chance(0.5) ? 0.0 : r.num(-1, 1);
        if (r.chance(0.5)) p["scale"] = r.num(0.1, 8);
        if (r.chance(0.5)) p["angle"] = double(r.below(360));
        const QJsonValue cols = colourList(r, place);
        if (!cols.isUndefined()) {
            p["colours"] = cols;
            if (!place && r.chance(0.3) && cols.toArray().size()) {
                QJsonArray ts;
                for (int i = 0; i < cols.toArray().size(); ++i) ts << (r.chance(0.5) ? QJsonValue(ref(r.below(tintCount + 1))) : QJsonValue(QJsonValue::Null));
                p["tints"] = ts;
            }
            if (place && r.chance(0.3) && cols.toArray().size()) {
                QJsonArray ts;
                for (int i = 0; i < cols.toArray().size(); ++i)
                    ts << (r.chance(0.4) ? QJsonValue(QJsonObject{{"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 3)}, {"h", r.num(-40, 40, 1)}})
                                         : QJsonValue(QJsonValue::Null));
                p["tints"] = ts;
            }
        }
        if (!p.isEmpty() || r.chance(0.3)) o["params"] = p;
        return o;
    }
    void decorate(QJsonObject& o, bool bottom) {
        if (r.chance(0.2)) o["blend"] = bottom ? r.pick(QStringList{"multiply", "screen", "darken", "lighten", "subtract"}) : r.pick(kBlends);
        if (r.chance(0.2)) o["opacity"] = r.num(0.05, 1);
        if (r.chance(0.1)) { o["mask"] = r.chance(0.5) ? "edge" : "core"; o["maskDist"] = r.num(0, 31.5, 1); }
        if (r.chance(0.1)) o["phase"] = r.num(0, 1);
        if (r.chance(0.1)) o["space"] = r.chance(0.5) ? "item" : "scroll";
    }
    QJsonValue layer(bool bottom) {
        switch (r.below(bottom ? 5 : 6)) {
        case 0: return colourSlot();
        case 1: { QJsonObject o = fill(false); decorate(o, bottom); return o; }
        case 2: { QJsonObject o{{"source", "adaptive"}, {"amounts", QJsonObject{{"hue", r.num(-1, 1)}, {"lum", r.num(-1, 1)}, {"sat", r.num(-1, 1)}, {"opacity", r.num(0, 1)}}}};
                  decorate(o, bottom); return o; }
        case 3: { QJsonObject o{{"kind", r.pick(kRoles)}}; if (r.chance(0.5)) o["opacity"] = r.num(0.1, 1); return o; }
        case 4: { QJsonValue c = colourSlot(); QJsonObject o = c.isObject() ? c.toObject() : QJsonObject{{"colour", c}}; decorate(o, bottom); return o; }
        default: return filterLayer(r);
        }
    }
    QJsonValue entry() {
        if (r.chance(0.35)) return layer(true);
        QJsonArray ls;
        const int n = 2 + r.below(r.chance(0.1) ? 15 : 3);
        for (int i = 0; i < n; ++i) ls << layer(i == 0);
        QJsonObject o{{"layers", ls}};
        if (r.chance(0.1)) o["width"] = 1 + r.below(8);
        return o;
    }
    QJsonArray tintLayers() {
        QJsonArray ls;
        const int n = r.chance(0.15) ? 0 : 1 + r.below(r.chance(0.1) ? 9 : 3);
        for (int i = 0; i < n; ++i) {
            switch (r.below(5)) {
            case 0: case 1: { QJsonObject o = fill(true); o.remove("tint"); if (r.chance(0.6)) o.remove("colour"); decorate(o, i == 0); ls << o; break; }
            case 2: { QJsonObject o{{"tint", QJsonObject{{"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 3)}, {"h", r.num(-40, 40, 1)}}}};
                      if (r.chance(0.5)) o["source"] = r.pick(kFills); decorate(o, i == 0); ls << o; break; }
            case 3: { QJsonObject o{{"colour", hex(r)}, {"source", r.pick(kFills)}}; ls << o; break; }
            default: if (i > 0) ls << filterLayer(r); else ls << QJsonObject{{"source", r.pick(kFills)}};
            }
        }
        return ls;
    }
    QJsonObject node() {
        const QString role = r.pick(kRoles);
        const bool edge = kEdgeRoles.contains(role) && r.chance(0.2);
        return QJsonObject{{"sel", role}, {"scope", r.pick(kScopes)}, {"part", edge ? "edge" : ""}};
    }
    QJsonObject with(QJsonObject base, const QJsonObject& more) {
        for (auto it = more.begin(); it != more.end(); ++it) base[it.key()] = it.value();
        return base;
    }
    QJsonValue mediaValue(bool own) {
        QJsonArray ls;
        const int n = r.chance(0.15) ? 0 : 1 + r.below(4);
        for (int i = 0; i < n; ++i) ls << filterLayer(r);
        if (own) return r.chance(0.2) ? QJsonValue(QJsonValue::Null) : QJsonValue(QJsonObject{{"layers", ls}});
        QJsonObject o{{"layers", ls}};
        if (r.chance(0.8)) {
            QJsonArray on;
            for (const QString& t : kMediaTargets) if (r.chance(0.5)) on << t;
            o["on"] = on;
        }
        if (r.chance(0.7)) o["onv"] = 2;
        return o;
    }
    QJsonObject setting() {
        switch (r.below(7)) {
        case 0: case 1: return {{"op", "setting"}, {"key", "mediaFilter"}, {"value", mediaValue(false)}};
        case 2: return {{"op", "setting"}, {"key", r.pick(QStringList{"mediaFilterArt", "mediaFilterChannels", "mediaFilterVideo", "mediaFilterVisualizer"})}, {"value", mediaValue(true)}};
        case 3: {
            QJsonObject ins;
            const int n = 1 + r.below(3);
            for (int i = 0; i < n; ++i)
                ins[r.pick(kInsetKeys)] = r.chance(0.5) ? QJsonValue(r.below(24) - 4)
                    : QJsonValue(QJsonObject{{"left", r.below(20)}, {"top", r.below(20)}, {"right", r.below(20)}, {"bottom", r.below(20)}});
            if (r.chance(0.2)) ins["maximized"] = QJsonObject{{"player", r.below(12)}};
            return {{"op", "setting"}, {"key", "insets"}, {"value", ins}};
        }
        case 4: {
            QJsonObject ramp;
            const int n = 1 + r.below(3);
            for (int i = 0; i < n; ++i) {
                QJsonObject s;
                if (r.chance(0.6)) s["size"] = 6 + r.below(40);
                if (r.chance(0.4)) s["weight"] = 100 * (1 + r.below(9));
                if (r.chance(0.4)) s["case"] = r.pick(kCases);
                if (r.chance(0.3)) s["tracking"] = r.num(-2, 4, 1);
                if (r.chance(0.3)) s["line"] = r.below(40);
                ramp[r.pick(kSteps)] = s;
            }
            return {{"op", "setting"}, {"key", "typeRamp"}, {"value", ramp}};
        }
        case 5: {
            QJsonObject c;
            if (r.chance(0.7)) c["labels"] = r.pick(kCases);
            if (r.chance(0.7)) c["content"] = r.pick(kCases);
            return {{"op", "setting"}, {"key", "textCase"}, {"value", c}};
        }
        default: return {{"op", "setting"}, {"key", r.pick(QStringList{"windowRadius", "fontWeight", "tabularFigures"})},
                         {"value", r.chance(0.3) ? QJsonValue(r.chance(0.5)) : QJsonValue(r.below(20))}};
        }
    }
    QJsonObject tintEdit() {
        QJsonObject e;
        if (r.chance(0.5)) e["colour"] = r.chance(0.1) ? QStringLiteral("systemaccent:#3060ff") : hex(r);
        if (r.chance(0.3)) {
            QJsonObject sh{{"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 2)}, {"h", r.num(-90, 90, 0)}};
            if (r.chance(0.2)) { sh["hmode"] = "set"; sh["h"] = double(r.below(360)); }
            if (r.chance(0.2)) sh = QJsonObject{{"l", 0}, {"c", 1}, {"h", 0}};
            e["shift"] = sh;
        }
        if (r.chance(0.6)) e["layers"] = tintLayers();
        if (r.chance(0.4)) e["apply"] = r.pick(QStringList{"follow", "forced", "always"});
        if (r.chance(0.4)) e["position"] = r.pick(QStringList{"replace", "under", "over"});
        return e;
    }

    QJsonObject op() {
        const int t = r.below(tintCount + 1);
        const int k = r.below(100);
        if (k < 18) return with({{"op", "setNode"}, {"entry", entry()}}, node());
        if (k < 23) return with({{"op", "setNodeColour"}, {"hex", hex(r, true)}, {"slot", r.below(3)}}, node());
        if (k < 28) return with({{"op", "assign"}, {"t", t}, {"slot", r.chance(0.3) ? -1 : r.below(3)}}, node());
        if (k < 30) return with({{"op", "unassign"}, {"slot", r.chance(0.3) ? -1 : r.below(3)}}, node());
        if (k < 32) return with({{"op", "offsets"}, {"slot", r.below(2)}, {"off", QJsonObject{{"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 2)}, {"h", r.num(-40, 40, 1)}}}}, node());
        if (k < 35) return with({{"op", "placeLayers"}, {"slot", r.below(2)}, {"on", r.chance(0.5)}}, node());
        if (k < 37) return with({{"op", "resetNode"}}, node());
        if (k < 40) { ++tintCount; return {{"op", "addTint"}, {"hex", hex(r)}, {"name", QStringLiteral("F%1").arg(r.below(99))}}; }
        if (k < 43) return {{"op", "setTint"}, {"t", t}, {"hex", r.chance(0.1) ? QStringLiteral("systemaccent:#3060ff") : hex(r)}};
        if (k < 45) return {{"op", "tintShift"}, {"t", t}, {"l", r.num(-0.2, 0.2, 3)}, {"c", r.num(0.5, 1.5, 2)}, {"h", r.num(-90, 90, 0)}, {"mode", r.chance(0.2) ? "set" : ""}};
        if (k < 53) return {{"op", "tintLayers"}, {"t", t}, {"layers", tintLayers()}};
        if (k < 55) return {{"op", "tintApply"}, {"t", t}, {"v", r.pick(QStringList{"follow", "forced", "always"})}};
        if (k < 57) return {{"op", "tintPosition"}, {"t", t}, {"v", r.pick(QStringList{"replace", "under", "over"})}};
        if (k < 64) return {{"op", "tintEdit"}, {"t", t}, {"edit", tintEdit()}};
        if (k < 65) return {{"op", "renameTint"}, {"t", t}, {"name", QStringLiteral("R%1").arg(r.below(99))}};
        if (k < 66) { if (tintCount > 0) --tintCount; return {{"op", "deleteTint"}, {"t", t}}; }
        if (k < 68) return {{"op", "allShift"}, {"l", r.num(-0.1, 0.1, 3)}, {"c", r.num(0.7, 1.3, 2)}, {"h", r.chance(0.3) ? 0.0 : r.num(-90, 90, 0)}, {"mode", r.chance(0.2) ? "set" : ""}};
        if (k < 77) return setting();
        if (k < 79) {
            QJsonArray list;
            const int n = r.below(4);
            for (int i = 0; i < n; ++i) list << QJsonObject{{"id", QStringLiteral("sw%1").arg(i)}, {"name", QStringLiteral("S%1").arg(i)}, {"entry", entry()}};
            return {{"op", "swatches"}, {"list", list}};
        }
        if (k < 80) return {{"op", "stamp"}, {"key", r.pick(kRoles)}, {"sw", r.below(3)}};
        if (k < 82) return {{"op", "scopeTint"}, {"scope", r.pick(QStringList{"player", "card", "menu"})}, {"t", t}, {"hex", hex(r, true)}};
        if (k < 83) return {{"op", "resetScopeTint"}, {"scope", r.pick(QStringList{"player", "card", "menu"})}, {"t", t}};
        if (k < 86) return {{"op", "paletteColor"}, {"key", r.pick(kRoles)}, {"value", entry()}};
        if (k < 88) return {{"op", "slotLayout"}, {"slot", r.pick(kBarSlots)}, {"id", r.pick(kBarLayouts)}};
        if (k < 91) return {{"op", "undo"}};
        if (k < 92) return {{"op", "redo"}};
        if (k < 95) return {{"op", "reload"}};
        if (k < 97) return {{"op", "save"}};
        if (k < 98) return {{"op", "saveColours"}, {"mode", r.chance(0.5) ? "light" : "dark"}};
        if (k < 99) return {{"op", "saveAs"}, {"mode", r.pick(QStringList{"", "light", "dark"})}};
        return {{"op", "pickColour"}, {"i", r.below(6)}};
    }
    QJsonArray sequence(int len) {
        QJsonArray ops;
        ops << QJsonObject{{"op", "wear"}, {"id", r.pick(kBuiltIns)}, {"own", r.chance(0.6)}};
        for (int i = 0; i < len; ++i) ops << op();
        return ops;
    }
};

// A picture's baked copy for a shift is made off the thread; until then the last one draws
// (docs/theme-format.md, Pictures under shift). A picture compares by its file name.
QJsonValue pictureNames(const QJsonValue& v) {
    if (v.isArray()) { QJsonArray a; for (const QJsonValue& x : v.toArray()) a << pictureNames(x); return a; }
    if (v.isObject()) { QJsonObject o = v.toObject(); for (auto it = o.begin(); it != o.end(); ++it) it.value() = pictureNames(it.value()); return o; }
    // an imported picture whose name was taken gets "-2" before its extension
    if (v.isString() && v.toString().startsWith(QLatin1String("file://")))
        return QStringLiteral("picture:") + v.toString().section('/', -1).replace(QRegularExpression(QStringLiteral("-\\d+(\\.[a-z0-9]+)$")), QStringLiteral("\\1"));
    return v;
}
// without a key, at every depth
QJsonValue without(const QJsonValue& v, const QString& key) {
    if (v.isArray()) { QJsonArray a; for (const QJsonValue& x : v.toArray()) a << without(x, key); return a; }
    if (v.isObject()) { QJsonObject o = v.toObject(); o.remove(key); for (auto it = o.begin(); it != o.end(); ++it) it.value() = without(it.value(), key); return o; }
    return v;
}

// A snapshot as the store hands it out; compared as variants, turned into JSON only to show a difference
struct Snap {
    QVariantMap m;
    bool operator==(const Snap& o) const { return m == o.m; }
    bool operator!=(const Snap& o) const { return !(m == o.m); }
    QJsonObject json() const { return pictureNames(QJsonObject::fromVariantMap(m)).toObject(); }
    Snap part(const char* k) const { return Snap{m.value(QLatin1String(k)).toMap()}; }
};

// ---- the stores over a scratch config --------------------------------------
struct Env {
    QTemporaryDir dir;
    SidecarService* sidecar = nullptr;
    SettingsStore* settings = nullptr;
    ThemeStore* store = nullptr;
    QString exportPath;
    QJsonObject sidecarDoc;
    QVector<std::function<void()>> pendingReplies;

    Env() {
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        QDir().mkpath(dir.path() + "/themes");
        // one for the process: a settings write's RPC timer outlives the stores
        static SidecarService* one = new SidecarService();
        sidecar = one;
        make({});
    }
    ~Env() { pendingReplies.clear(); delete store; delete settings; }
    void make(const QJsonObject& blob) {
        qputenv("MELO_CONFIG_DIR", dir.path().toLocal8Bit());
        pendingReplies.clear();
        sidecarDoc = blob;
        settings = new SettingsStore(sidecar);
        // Mirror sidecar/src/settings.ts:saveSettings so every fuzzer seed exercises
        // SettingsStore's real per-key delta + pendingUi_ + async reply path.
        settings->setPatchTransport([this](const QJsonObject& patch, const QStringList& removeUi,
                                           std::function<void(const QJsonObject&)> reply, std::function<void()>) {
            for (auto it = patch.begin(); it != patch.end(); ++it) {
                if (it.key() == QLatin1String("ui") && it.value().isObject()) {
                    QJsonObject ui = sidecarDoc["ui"].toObject();
                    const QJsonObject d = it.value().toObject();
                    for (auto u = d.begin(); u != d.end(); ++u) ui[u.key()] = u.value();
                    sidecarDoc["ui"] = ui;
                } else {
                    sidecarDoc[it.key()] = it.value();
                }
            }
            if (!removeUi.isEmpty()) {
                QJsonObject ui = sidecarDoc["ui"].toObject();
                for (const QString& k : removeUi) ui.remove(k);
                sidecarDoc["ui"] = ui;
            }
            const QJsonObject snap = sidecarDoc;
            pendingReplies.push_back([reply = std::move(reply), snap]() { reply(snap); });
        });
        store = new ThemeStore(settings);
        store->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        settings->apply(blob);
    }
    void flushReplies() {
        while (!pendingReplies.isEmpty()) {
            QVector<std::function<void()>> batch;
            batch.swap(pendingReplies);
            for (auto& fn : batch) fn();
        }
        QCoreApplication::processEvents();
    }
    // the app quit and started again: what was saved, read back
    void reload() {
        flushReplies();
        const QByteArray text = QJsonDocument(QJsonObject{{"ui", QJsonObject::fromVariantMap(settings->uiAll())}}).toJson();
        pendingReplies.clear();
        delete store; delete settings;
        make(QJsonDocument::fromJson(text).object());
    }
    QJsonObject ui() const { return QJsonObject::fromVariantMap(settings->uiAll()); }
    QJsonObject themeFile(const QString& id) const {
        QFile f(dir.path() + "/themes/" + id + ".json");
        if (!f.open(QIODevice::ReadOnly)) return {};
        return QJsonDocument::fromJson(f.readAll()).object();
    }
    // what a save or a reload keeps: the ui keys and the worn theme's file
    Snap stored() const {
        QVariantMap o{{"ui", settings->uiAll()}};
        if (!store->activeBuiltIn()) o["file"] = themeFile(store->activeId()).toVariantMap();
        return Snap{o};
    }
    // what draws
    Snap resolved() const { return Snap{{{"palette", store->palette()}, {"settings", store->settings()}}}; }
    Snap palette() const { return Snap{store->palette()}; }
    QString tintId(int i) const {
        const QVariantList ts = store->tints();
        if (ts.isEmpty()) return {};
        return ts.at(i % ts.size()).toMap().value("id").toString();
    }
    // "@t" indexes in a value, as tint ids
    QJsonValue bind(const QJsonValue& v) const {
        if (v.isArray()) { QJsonArray a; for (const QJsonValue& x : v.toArray()) a << bind(x); return a; }
        if (!v.isObject()) return v;
        QJsonObject o;
        const QJsonObject in = v.toObject();
        for (auto it = in.begin(); it != in.end(); ++it) {
            if (it.key() == "@t") { const QString id = tintId(it.value().toInt()); o["id"] = id.isEmpty() ? QStringLiteral("none") : id; }
            else o[it.key()] = bind(it.value());
        }
        return o;
    }
};

QString opName(const QJsonObject& op) { return op.value("op").toString(); }

// the signatures known to fail, one per line: "<inv> <op>"; a known one only warns.
// MELO_FUZZ_SKIP names another such file, for a hunt past what is already found.
QSet<QString> knownFrom(const QString& path);
QSet<QString> knownSignatures() {
    QSet<QString> out = knownFrom(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/known.txt"));
    if (qEnvironmentVariableIsSet("MELO_FUZZ_SKIP")) out.unite(knownFrom(qEnvironmentVariable("MELO_FUZZ_SKIP")));
    return out;
}
QSet<QString> knownFrom(const QString& path) {
    QSet<QString> out;
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return out;
    for (const QByteArray& line : f.readAll().split('\n')) {
        const QString s = QString::fromUtf8(line).trimmed();
        if (!s.isEmpty() && !s.startsWith('#')) out << s.section(' ', 0, 1);
    }
    return out;
}
QString signature(const Failure& f) { return f.inv + " " + f.op; }

// ---- running a sequence with its invariants ---------------------------------
struct Runner {
    Env* env = nullptr;
    QSet<QString> skip;     // signatures not to stop on (known ones, while hunting new)
    QString only;           // a case's replay: stop on its own signature alone
    std::optional<Failure> fail;
    QStringList seen;       // every signature hit, the skipped included
    int at = 0;
    QJsonObject cur;

    bool check(bool ok, const QString& inv, const QString& detail) {
        if (ok || fail) return ok;
        Failure f{inv, opName(cur), detail, at};
        const QString sig = signature(f);
        if (!seen.contains(sig)) seen << sig;
        if (skip.contains(sig) || skip.contains(f.inv + " *") || skip.contains(f.inv.section('@', 0, 0) + " *")) return ok;
        if (!only.isEmpty() && sig != only) return ok;
        fail = f;
        return ok;
    }
    // where a difference is, coarse enough that one bug is one signature: $.ui.<key>, $.file.<key>, $.palette
    static QString area(const QString& diff) {
        QStringList segs = diff.section(':', 0, 0).split('.');
        for (QString& g : segs) g = g.section('[', 0, 0);
        if (segs.size() < 2) return {};
        if (segs[1] == "ui" || segs[1] == "file") return segs.mid(0, 3).join('.');
        // and what differs: a derived field (@flat), a value missing on one side, or the last field's name
        const QString rest = diff.section(':', 1);
        QString what = segs.last().startsWith('@') ? segs.last()
                     : rest.contains(QLatin1String("vs  absent")) ? QStringLiteral("gone")
                     : rest.trimmed().startsWith(QLatin1String("absent")) ? QStringLiteral("added")
                     : segs.size() > ((segs[1] == "palette" || segs[1] == "settings") ? 3 : 2) ? segs.last() : QStringLiteral("value");
        for (const QString& g : segs) if (g.startsWith('@')) { what = g; break; }
        if (segs[1] == "palette" || segs[1] == "settings") return segs.mid(0, 2).join('.') + "/" + what;
        return QStringLiteral("$.palette/") + what;   // a palette compared on its own
    }
    bool same(const Snap& a, const Snap& b, const QString& inv, const QString& what) {
        if (a == b) return true;
        return same(a.json(), b.json(), inv, what);
    }
    bool same(const QJsonObject& a, const QJsonObject& b, const QString& inv, const QString& what) {
        if (a == b) return true;
        const QString d = Fuzz::firstDiff(a, b);
        const QString w = area(d);
        return check(false, w.isEmpty() ? inv : inv + "@" + w, what + ": " + d);
    }

    // the edit's preview, where it has one: what draws while the picker shows it
    std::optional<Snap> preview(const QJsonObject& op) {
        ThemeStore* s = env->store;
        const QString name = opName(op);
        const QString sel = op["sel"].toString(), scope = op["scope"].toString(), part = op["part"].toString();
        if (name == "setNode") s->previewNode(sel, scope, part, -1, env->bind(op["entry"]).toVariant());
        else if (name == "setNodeColour") s->previewNode(sel, scope, part, op["slot"].toInt(), op["hex"].toString());
        else if (name == "setTint") { const QString id = env->tintId(op["t"].toInt()); if (id.isEmpty()) return {}; s->previewTint(id, op["hex"].toString()); }
        else if (name == "scopeTint") { const QString id = env->tintId(op["t"].toInt()); if (id.isEmpty()) return {}; s->previewTint(id, op["hex"].toString(), op["scope"].toString()); }
        else if (name == "tintLayers") { const QString id = env->tintId(op["t"].toInt()); if (id.isEmpty()) return {}; s->previewTintLayers(id, op["layers"].toArray().toVariantList()); }
        else if (name == "tintEdit") { const QString id = env->tintId(op["t"].toInt()); if (id.isEmpty()) return {}; s->previewTintEdit(id, op["edit"].toObject().toVariantMap()); }
        else if (name == "allShift") s->previewAllShift(op["l"].toDouble(), op["c"].toDouble(), op["h"].toDouble(), op["mode"].toString());
        else if (name == "paletteColor") s->previewPaletteColor(op["key"].toString(), env->bind(op["value"]).toVariant());
        else return {};
        return env->palette();
    }

    // an edit; false when it does not apply (no tint to name)
    bool apply(const QJsonObject& op) {
        ThemeStore* s = env->store;
        const QString name = opName(op);
        const QString sel = op["sel"].toString(), scope = op["scope"].toString(), part = op["part"].toString();
        const QString tid = op.contains("t") ? env->tintId(op["t"].toInt()) : QString();
        if (op.contains("t") && tid.isEmpty()) return false;
        if (name == "setNode") s->setNode(sel, scope, part, env->bind(op["entry"]).toVariant());
        else if (name == "setNodeColour") s->setNodeColour(sel, scope, part, op["hex"].toString(), {}, op["slot"].toInt());
        else if (name == "assign") s->assignNodeTint(sel, scope, part, tid, op["slot"].toInt());
        else if (name == "unassign") s->unassignNodeTint(sel, scope, part, op["slot"].toInt());
        else if (name == "offsets") s->setNodeOffsets(sel, scope, part, op["slot"].toInt(), op["off"].toObject().toVariantMap());
        else if (name == "placeLayers") s->setNodeTintLayers(sel, scope, part, op["slot"].toInt(), op["on"].toBool());
        else if (name == "resetNode") s->resetNode(sel, scope, part);
        else if (name == "addTint") s->addTint(op["hex"].toString(), op["name"].toString());
        else if (name == "setTint") s->setTint(tid, op["hex"].toString());
        else if (name == "tintShift") s->setTintShift(tid, op["l"].toDouble(), op["c"].toDouble(), op["h"].toDouble(), op["mode"].toString());
        else if (name == "tintLayers") s->setTintLayers(tid, op["layers"].toArray().toVariantList());
        else if (name == "tintApply") s->setTintApply(tid, op["v"].toString());
        else if (name == "tintPosition") s->setTintPosition(tid, op["v"].toString());
        else if (name == "tintEdit") s->setTintEdit(tid, op["edit"].toObject().toVariantMap());
        else if (name == "renameTint") s->renameTint(tid, op["name"].toString());
        else if (name == "deleteTint") s->deleteTint(tid);
        else if (name == "allShift") s->setAllShift(op["l"].toDouble(), op["c"].toDouble(), op["h"].toDouble(), op["mode"].toString());
        else if (name == "setting") s->setThemeSetting(op["key"].toString(), op["value"].toVariant());
        else if (name == "swatches") s->setThemeSwatches(env->bind(op["list"]).toArray().toVariantList());
        else if (name == "stamp") {
            const QVariantList sw = s->themeSwatches();
            if (sw.isEmpty()) return false;
            const QVariantMap one = sw.at(op["sw"].toInt() % sw.size()).toMap();
            QJsonValue e = QJsonValue::fromVariant(one.value("entry"));
            QJsonObject o = e.isObject() ? e.toObject() : QJsonObject{{"colour", e}};
            o["from"] = one.value("id").toString();
            s->setPaletteColor(op["key"].toString(), o.toVariantMap());
        }
        else if (name == "scopeTint") s->setScopeTint(op["scope"].toString(), tid, op["hex"].toString());
        else if (name == "resetScopeTint") s->resetScopeTint(op["scope"].toString(), tid);
        else if (name == "paletteColor") s->setPaletteColor(op["key"].toString(), env->bind(op["value"]).toVariant());
        else if (name == "slotLayout") s->setSlotLayout(op["slot"].toString(), op["id"].toString());
        else if (name == "pickColour") {
            const QVariantList ps = s->colourPresets();
            if (ps.isEmpty()) return false;
            s->pickColour(s->drawnKind(), ps.at(op["i"].toInt() % ps.size()).toMap().value("id").toString());
        }
        else return false;
        return true;
    }
    static bool isEdit(const QString& n) {
        return !QStringList{"wear", "undo", "redo", "reload", "save", "export"}.contains(n);
    }

    // Opening what the edit wrote and pressing OK writes nothing and adds no step.
    void reopen(const QJsonObject& op) {
        ThemeStore* s = env->store;
        const QString name = opName(op);
        QSignalSpy steps(s, &ThemeStore::stepping);
        const Snap before = env->stored();
        if (name == "setNode" || name == "setNodeColour" || name == "assign" || name == "offsets" || name == "placeLayers") {
            const QString sel = op["sel"].toString(), scope = op["scope"].toString(), part = op["part"].toString();
            if (!s->nodeSetHere(sel, scope, part)) return;
            const QVariantMap v = s->nodeValue(sel, scope, part);
            // LookPanel.editColour: the picker opens on refs, OK writes what it holds
            const QVariant start = v.value("refs").isValid() && !v.value("refs").isNull() ? v.value("refs") : v.value("entry");
            // a generated literal beside a ref is not what draws; the first OK writes what draws
            if (name == "setNode") {
                s->setNode(sel, scope, part, start);
                QCoreApplication::processEvents();
                steps.clear();
                const Snap once = env->stored();
                const QVariantMap w = s->nodeValue(sel, scope, part);
                s->setNode(sel, scope, part, w.value("refs").isValid() && !w.value("refs").isNull() ? w.value("refs") : w.value("entry"));
                QCoreApplication::processEvents();
                if (!same(once, env->stored(), "normalise", "an entry written as opened, then again")) return;
                check(steps.isEmpty(), "noop-step", QStringLiteral("reopen and OK pushed %1 undo step(s)").arg(steps.size()));
                return;
            }
            s->setNode(sel, scope, part, start);
        } else if (name.startsWith("tint") || name == "setTint") {
            const QString id = env->tintId(op["t"].toInt());
            QVariantMap t;
            for (const QVariant& x : s->tints()) if (x.toMap().value("id").toString() == id) t = x.toMap();
            if (t.isEmpty()) return;
            // the tint picker's OK with both views visited and nothing moved
            QVariantMap e{{"colour", t.value("entry")}, {"layers", t.value("layers", QVariantList{})},
                          {"apply", t.value("apply", "follow")}, {"position", t.value("position", "replace")}};
            const QVariantMap sh = t.value("shift").toMap();
            e["shift"] = sh.isEmpty() ? QVariantMap{{"l", 0}, {"c", 1}, {"h", 0}} : sh;
            s->setTintEdit(id, e);
        } else if (name == "setting") {
            const QString key = op["key"].toString();
            s->setThemeSetting(key, s->authoredSetting(key));
        } else return;
        QCoreApplication::processEvents();
        const Snap after = env->stored();
        if (!same(before, after, "idempotent", "reopen and OK")) return;
        check(steps.isEmpty(), "noop-step", QStringLiteral("reopen and OK pushed %1 undo step(s)").arg(steps.size()));
    }

    void saveCheck() {
        ThemeStore* s = env->store;
        if (s->activeBuiltIn()) return;
        const Snap r0 = env->resolved();
        if (!s->saveActive()) { check(false, "round-trip", "saveActive refused a user theme"); return; }
        QCoreApplication::processEvents();
        const Snap r1 = env->resolved(), s1 = env->stored();
        if (!same(r0, r1, "round-trip", "the look before Save vs after")) return;
        env->reload();
        QCoreApplication::processEvents();
        if (!same(s1, env->stored(), "round-trip", "stored after Save vs after reload")) return;
        if (!same(r1, env->resolved(), "round-trip", "drawn after Save vs after reload")) return;
        const QJsonObject f1 = env->themeFile(env->store->activeId());
        env->store->saveActive();
        QCoreApplication::processEvents();
        same(f1, env->themeFile(env->store->activeId()), "normalise", "file after Save vs after a second Save");
    }
    void reloadCheck() {
        const Snap s0 = env->stored(), r0 = env->resolved();
        env->reload();
        QCoreApplication::processEvents();
        if (!same(s0, env->stored(), "round-trip", "stored before reload vs after")) return;
        same(r0, env->resolved(), "round-trip", "drawn before reload vs after");
    }
    // Save as keeps every colour scheme the worn theme lists, adds at most the colours on
    // screen, and draws what was on screen
    void saveAsCheck(const QJsonObject& op) {
        ThemeStore* s = env->store;
        const auto names = [s] {
            QStringList out;
            for (const QVariant& v : s->colourPresets()) out << v.toMap().value("name").toString();
            return out;
        };
        const QStringList had = names();
        const Snap r0 = env->resolved();
        const QString mode = op["mode"].toString();
        const QString id = s->saveThemeAs(QStringLiteral("Fuzz as"), mode.isEmpty() ? QVariantMap{} : QVariantMap{{"mode", mode}});
        if (id.isEmpty()) { check(false, "save-as", "saveThemeAs refused"); return; }
        QCoreApplication::processEvents();
        const QStringList now = names();
        for (const QString& n : had)
            if (!now.contains(n)) { check(false, "save-as", "a scheme the source lists is gone: " + n + " (" + now.join(", ") + ")"); return; }
        if (now.size() > had.size() + 1) { check(false, "save-as", QStringLiteral("%1 schemes from %2").arg(now.size()).arg(had.size())); return; }
        same(r0, env->resolved(), "save-as", "the look before Save as vs after");
    }
    void exportCheck() {
        ThemeStore* s = env->store;
        const Snap r0 = env->resolved();
        const QString path = env->dir.path() + "/export.melotheme";
        if (!s->exportLive(path)) { check(false, "export", "exportLive failed"); return; }
        const QString id = s->importTheme(path);
        if (id.isEmpty()) { check(false, "export", "import refused the export: " + s->lastError()); return; }
        QCoreApplication::processEvents();
        s->setActive(id);
        QCoreApplication::processEvents();
        if (!same(r0.part("palette"), env->palette(), "export", "drawn palette before export vs the import worn")) return;
        // a second export of the import is the same theme
        QFile f(path); f.open(QIODevice::ReadOnly);
        const QByteArray one = f.readAll(); f.close();
        const QString path2 = env->dir.path() + "/export2.melotheme";
        s->exportTheme(id, path2);
        QFile g(path2); g.open(QIODevice::ReadOnly);
        QJsonObject a = ThemeAssets::looksLikeArchive(one) ? ThemeAssets::readArchive(one).theme : QJsonDocument::fromJson(one).object();
        const QByteArray two = g.readAll();
        QJsonObject b = ThemeAssets::looksLikeArchive(two) ? ThemeAssets::readArchive(two).theme : QJsonDocument::fromJson(two).object();
        for (QJsonObject* o : {&a, &b}) { o->remove("id"); o->remove("name"); }
        same(a, b, "export", "export vs export of its import");
    }

    // authored fields of each tint, keyed by id, for cross-edit preservation checks
    static QMap<QString, QVariantMap> tintSpecs(const QVariantList& list) {
        QMap<QString, QVariantMap> out;
        for (const QVariant& x : list) {
            const QVariantMap m = x.toMap();
            const QString id = m.value("id").toString();
            if (id.isEmpty()) continue;
            QVariantMap spec;
            for (const char* k : {"name", "entry", "shift", "layers", "apply", "position"}) {
                const QString ks = QLatin1String(k);
                if (m.contains(ks)) spec[ks] = m.value(ks);
            }
            out[id] = spec;
        }
        return out;
    }
    // Editing target B must never silently reset or drop an unrelated previously edited colour A.
    void checkPreserved(const QString& inv, const QVariantMap& over0, const QVariantMap& over1,
                        const QString& allowedOverrideKey, bool allowAnyOverride,
                        const QMap<QString, QVariantMap>& tints0, const QMap<QString, QVariantMap>& tints1,
                        const QString& allowedTintId, bool allowAnyTint) {
        if (!allowAnyOverride) {
            for (auto it = over0.constBegin(); it != over0.constEnd(); ++it) {
                if (it.key() == allowedOverrideKey) continue;
                if (!over1.contains(it.key()) || over1.value(it.key()) != it.value()) {
                    check(false, inv, QStringLiteral("editing %1 reset unrelated override '%2'").arg(
                        allowedOverrideKey.isEmpty() ? allowedTintId : allowedOverrideKey, it.key()));
                    return;
                }
            }
        }
        if (!allowAnyTint) {
            for (auto it = tints0.constBegin(); it != tints0.constEnd(); ++it) {
                if (it.key() == allowedTintId) continue;
                if (!tints1.contains(it.key()) || tints1.value(it.key()) != it.value()) {
                    check(false, inv, QStringLiteral("editing %1 reset unrelated tint '%2'").arg(
                        allowedTintId.isEmpty() ? allowedOverrideKey : allowedTintId, it.key()));
                    return;
                }
            }
        }
    }

    void step(const QJsonObject& op) {
        cur = op;
        ThemeStore* s = env->store;
        const QString name = opName(op);
        if (name == "wear") {
            s->setActive(op["id"].toString());
            s->discard();
            if (op["own"].toBool()) {
                const QString id = s->saveThemeAs(QStringLiteral("Fuzz"), {});
                if (!id.isEmpty()) s->setActive(id);
            }
            env->flushReplies();
            return;
        }
        if (name == "undo") { s->undo(); env->flushReplies(); return; }
        if (name == "redo") { s->redo(); env->flushReplies(); return; }
        if (name == "reload") { reloadCheck(); return; }
        if (name == "save") { saveCheck(); return; }
        if (name == "export") { exportCheck(); return; }
        if (name == "saveAs") { saveAsCheck(op); return; }
        if (name == "saveColours") {
            if (!s->colourPresets().isEmpty()) s->saveColourPreset(QStringLiteral("Fuzz colours"), op["mode"].toString());
            env->flushReplies();
            return;
        }

        const Snap s0 = env->stored(), r0 = env->resolved();
        const QVariantMap over0 = s0.m.value("ui").toMap().value("paletteOverrides").toMap();
        const QMap<QString, QVariantMap> tints0 = tintSpecs(s->tints());
        const QString tidBefore = op.contains("t") ? env->tintId(op["t"].toInt()) : QString();
        const std::optional<Snap> shown = preview(op);
        QSignalSpy steps(s, &ThemeStore::stepping);
        if (!apply(op)) { s->endPreview(); return; }
        QCoreApplication::processEvents();
        check(!s->endPreview(), "dangling-preview", "a commit left previewShown_ active");
        const Snap s1 = env->stored(), r1 = env->resolved();
        env->flushReplies();
        if (!same(s1, env->stored(), "rpc-roundtrip", "stored after edit vs after sidecar replies")) return;
        // Cross-edit preservation: single-target colour/tint edits must not reset unrelated overrides or tints
        {
            const QString sel = op["sel"].toString(), scope = op["scope"].toString(), part = op["part"].toString();
            const QVariantMap over1 = s1.m.value("ui").toMap().value("paletteOverrides").toMap();
            const QMap<QString, QVariantMap> tints1 = tintSpecs(s->tints());
            if ((name == "setNode" || name == "setNodeColour" || name == "assign" || name == "unassign"
                 || name == "offsets" || name == "placeLayers") && !sel.contains(QLatin1Char('+'))) {
                checkPreserved("colour-reset", over0, over1, ThemeFormat::selectorKey(sel, part, scope), false,
                               tints0, tints1, {}, false);
            } else if (name == "paletteColor" || name == "stamp") {
                checkPreserved("colour-reset", over0, over1, op["key"].toString(), false, tints0, tints1, {}, false);
            } else if (name == "scopeTint" || name == "resetScopeTint") {
                checkPreserved("colour-reset", over0, over1, QLatin1Char('@') + scope, false, tints0, tints1, {}, false);
            } else if (name == "setTint" || name == "tintShift" || name == "tintLayers" || name == "tintApply"
                       || name == "tintPosition" || name == "tintEdit" || name == "renameTint") {
                checkPreserved("colour-reset", over0, over1, {}, false, tints0, tints1, tidBefore, false);
            } else if (name == "addTint" || name == "allShift") {
                checkPreserved("colour-reset", over0, over1, {}, false, tints0, tints1, {}, true);
            }
        }
        // a stack of plain colours flattened (@flat) is its own signature, so it does not hide the rest
        if (shown && *shown != r1.part("palette")) {
            const QJsonObject a = shown->json(), b = r1.part("palette").json();
            if (same(without(a, "@flat").toObject(), without(b, "@flat").toObject(), "preview", "drawn while previewed vs after OK") && a != b)
                check(false, "preview-flat", "drawn while previewed vs after OK: " + Fuzz::firstDiff(a, b));
        }
        if (fail) return;
        if (s1 == s0) {
            check(steps.isEmpty(), "noop-step", QStringLiteral("an edit that changed nothing pushed %1 undo step(s)").arg(steps.size()));
            return;
        }
        if (!s->canUndo()) { check(false, "undo", "an edit left nothing to undo"); return; }
        s->undo();
        env->flushReplies();
        if (!same(s0, env->stored(), "undo", "stored before the edit vs after undo")) return;
        if (!same(r0, env->resolved(), "undo", "drawn before the edit vs after undo")) return;
        s->redo();
        env->flushReplies();
        if (!same(s1, env->stored(), "redo", "stored after the edit vs after redo")) return;
        if (!same(r1, env->resolved(), "redo", "drawn after the edit vs after redo")) return;
        reopen(op);
        env->flushReplies();
    }

    // every invariant after every edit, then the round trips a session ends with
    std::optional<Failure> run(const QJsonArray& ops) {
        Env e;
        env = &e;
        fail.reset();
        for (at = 0; at < ops.size() && !fail; ++at) step(ops[at].toObject());
        if (!fail) { at = int(ops.size()); cur = QJsonObject{{"op", "reload"}}; reloadCheck(); }
        if (!fail) { cur = QJsonObject{{"op", "save"}}; saveCheck(); }
        if (!fail) { cur = QJsonObject{{"op", "export"}}; exportCheck(); }
        env = nullptr;
        return fail;
    }
};

// ---- the editor level: the real colour picker over the real store ------------------
QJsonObject editorAct(Rng& r) {
    static const QStringList acts{"selectLayer", "addLayer", "removeLayer", "moveLayer", "source", "source", "source",
                                  "option", "option", "editColour", "addStop", "removeStop", "removeStop", "wheel", "wheel",
                                  "opacity", "blend", "mask", "followTint", "followDesktop", "placeLayers", "palAt", "tintEnd",
                                  "tintMode", "tintApply", "tintPosition", "paste"};
    QJsonObject a{{"n", r.pick(acts)}, {"i", r.below(64)}, {"d", r.chance(0.5) ? 1 : -1}, {"f", r.num(0, 1)},
                  {"hex", r.chance(0.15) ? QString() : hex(r, true)}, {"on", r.chance(0.5)}};
    return QJsonObject{{"op", "act"}, {"a", a}};
}
QJsonArray editorSequence(quint64 seed) {
    Gen g(seed ^ 0x5eedull);
    Rng& r = g.r;
    QJsonArray ops;
    ops << QJsonObject{{"op", "wear"}, {"id", r.pick(kBuiltIns)}, {"own", r.chance(0.5)}};
    // a state to open: what the store fuzzer writes, without its checks
    const int setup = r.below(5);
    for (int i = 0; i < setup; ++i) {
        const int k = r.below(6);
        QJsonObject op;
        if (k == 0) op = g.with({{"op", "setNode"}, {"entry", g.entry()}}, g.node());
        else if (k == 1) op = {{"op", "tintLayers"}, {"t", r.below(g.tintCount)}, {"layers", g.tintLayers()}};
        else if (k == 2) op = {{"op", "tintEdit"}, {"t", r.below(g.tintCount)}, {"edit", g.tintEdit()}};
        else if (k == 3) op = g.with({{"op", "assign"}, {"t", r.below(g.tintCount)}, {"slot", -1}}, g.node());
        else if (k == 4) op = g.setting();
        else { ++g.tintCount; op = {{"op", "addTint"}, {"hex", hex(r)}, {"name", "E"}}; }
        op["setup"] = true;
        ops << op;
    }
    const int sessions = 2 + r.below(3);
    for (int s = 0; s < sessions; ++s) {
        const int w = r.below(10);
        QJsonObject open{{"op", "open"}};
        if (w < 4) open = g.with({{"op", "open"}, {"what", "node"}}, g.node());
        else if (w < 8) open = {{"op", "open"}, {"what", "tint"}, {"t", r.below(g.tintCount)}, {"layers", w < 7}};
        else open = {{"op", "open"}, {"what", "media"}};
        ops << open;
        const int n = r.chance(0.15) ? 0 : 1 + r.below(8);
        for (int i = 0; i < n; ++i) ops << editorAct(r);
        // Occasionally switch straight to the next target without closing first (overlapping open / peer switch)
        if (s + 1 < sessions && r.chance(0.2)) continue;
        ops << QJsonObject{{"op", r.chance(0.75) ? "ok" : "cancel"}};
    }
    return ops;
}

struct EditorRunner : Runner {
    QQmlEngine* engine = nullptr;
    QObject* drv = nullptr;
    Snap sOpen, pOpen;
    QMap<QString, QVariantMap> tOpen;
    QString opened, what, openKey, openTintId;
    int acts = 0;

    QVariant call(const char* fn, const QVariantList& args = {}) {
        QVariant r;
        switch (args.size()) {
        case 0: QMetaObject::invokeMethod(drv, fn, Q_RETURN_ARG(QVariant, r)); break;
        case 1: QMetaObject::invokeMethod(drv, fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0])); break;
        case 2: QMetaObject::invokeMethod(drv, fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0]), Q_ARG(QVariant, args[1])); break;
        default: QMetaObject::invokeMethod(drv, fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0]), Q_ARG(QVariant, args[1]), Q_ARG(QVariant, args[2]));
        }
        return r;
    }
    QString shown() { return call("shown").toString(); }

    void editorStep(const QJsonObject& op) {
        cur = op;
        const QString name = opName(op);
        if (op["setup"].toBool()) { apply(op); env->flushReplies(); return; }
        if (name != "open" && name != "act" && name != "ok" && name != "cancel") { step(op); return; }
        if (name == "open") {
            const bool overlapping = !what.isEmpty();
            if (overlapping) { call("flush"); QCoreApplication::processEvents(); }
            const Snap prevStored = sOpen, prevPal = pOpen;
            const QString nextWhat = op["what"].toString();
            QString nextKey, nextTint;
            bool ok = false;
            if (nextWhat == "node") {
                const QString sel = op["sel"].toString(), scope = op["scope"].toString(), part = op["part"].toString();
                nextKey = ThemeFormat::selectorKey(sel, part, scope);
                ok = call("openNode", {sel, scope, part}).toBool();
            } else if (nextWhat == "tint") {
                nextTint = env->tintId(op["t"].toInt());
                ok = !nextTint.isEmpty() && call("openTint", {nextTint, op["layers"].toBool()}).toBool();
            } else ok = call("openMedia").toBool();
            env->flushReplies();
            if (overlapping && ok) {
                // Switching targets while a picker is open must drop the uncommitted preview
                // without changing stored state or leaking the previous preview.
                if (!same(prevStored, env->stored(), "switch-open", "stored before overlapping open vs after")) return;
                if (nextWhat != "tint" || !op["layers"].toBool())
                    if (!same(prevPal, env->palette(), "switch-open", "drawn before overlapping open vs after")) return;
            }
            if (ok) {
                what = nextWhat; openKey = nextKey; openTintId = nextTint;
                sOpen = env->stored(); pOpen = env->palette(); tOpen = tintSpecs(env->store->tints());
                acts = 0;
                opened = shown();
            } else if (!overlapping) {
                what.clear(); openKey.clear(); openTintId.clear(); opened.clear();
            }
            return;
        }
        if (what.isEmpty()) return;
        if (name == "act") {
            if (call("act", {op["a"].toObject().toVariantMap()}).toBool()) ++acts;
            QCoreApplication::processEvents();
            const QString bad = call("codeStable").toString();
            check(bad.isEmpty(), "editor-code", "a pasted code copied again: " + bad);
            return;
        }
        if (name == "cancel") {
            call("cancel");
            env->flushReplies();
            what.clear();
            check(!env->store->endPreview(), "editor-dangling-preview", "Cancel left previewShown_ active");
            if (!same(sOpen, env->stored(), "cancel", "stored before open vs after Cancel")) return;
            same(pOpen, env->palette(), "cancel", "drawn before open vs after Cancel");
            return;
        }
        // OK
        const bool openedSet = call("openedSet").toBool();
        call("flush");
        QCoreApplication::processEvents();
        const Snap previewed = env->palette();
        const QString before = shown();
        QSignalSpy steps(env->store, &ThemeStore::stepping);
        call("ok");
        QCoreApplication::processEvents();
        check(!env->store->endPreview(), "editor-dangling-preview", "OK left previewShown_ active");
        const Snap s1 = env->stored();
        env->flushReplies();
        if (!same(s1, env->stored(), "editor-rpc-roundtrip", "stored after OK vs after sidecar replies")) return;
        const QString w = what;
        const QString key = openKey, tid = openTintId;
        what.clear();
        // Cross-edit preservation across editor sessions
        if (w == "node") {
            checkPreserved("editor-colour-reset", sOpen.m.value("ui").toMap().value("paletteOverrides").toMap(),
                           s1.m.value("ui").toMap().value("paletteOverrides").toMap(), key, false,
                           tOpen, tintSpecs(env->store->tints()), {}, false);
        } else if (w == "tint") {
            checkPreserved("editor-colour-reset", sOpen.m.value("ui").toMap().value("paletteOverrides").toMap(),
                           s1.m.value("ui").toMap().value("paletteOverrides").toMap(), {}, false,
                           tOpen, tintSpecs(env->store->tints()), tid, false);
        }
        const bool still = acts == 0 || before == opened;
        if (still && !same(sOpen, s1, openedSet ? "editor-idempotent" : "editor-idempotent-unset", "open and OK with nothing moved")) return;
        if (still && !check(steps.isEmpty(), "editor-noop-step", QStringLiteral("open and OK with nothing moved pushed %1 undo step(s)").arg(steps.size()))) return;
        if (w != "media" && !same(previewed, env->palette(), "editor-preview", "drawn in the last preview vs after OK")) return;
        // reopened, the picker shows what it held at OK
        call("reopen");
        QCoreApplication::processEvents();
        const QString after = shown();
        call("cancel");
        env->flushReplies();
        if (!check(after == before, "editor-reopen", "shown at OK: " + before.left(700) + "\n  shown on reopen: " + after.left(700))) return;
        same(s1, env->stored(), "cancel", "stored after OK vs after reopen and Cancel");
    }

    std::optional<Failure> runEditor(QQmlEngine* e, const QJsonArray& ops) {
        Env en;
        env = &en;
        engine = e;
        fail.reset();
        e->rootContext()->setContextProperty("ThemeBackend", en.store);
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/EditorDriver.qml"));
        f.open(QIODevice::ReadOnly);
        const QByteArray src = "import QtQuick\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml")).toString().toUtf8()
                             + "\"\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components")).toString().toUtf8()
                             + "\"\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance")).toString().toUtf8()
                             + "\"\n" + f.readAll();
        QQmlComponent c(e);
        c.setData(src, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/EditorDriver.qml")));
        drv = c.create();
        if (!drv) {
            env = nullptr;
            return Failure{"harness", "load", c.errorString(), 0};
        }
        for (at = 0; at < ops.size() && !fail; ++at) editorStep(ops[at].toObject());
        delete drv; drv = nullptr;
        QCoreApplication::processEvents();
        e->rootContext()->setContextProperty("ThemeBackend", nullptr);
        env = nullptr;
        return fail;
    }
};

QString outDir() { return qEnvironmentVariable("MELO_FUZZ_OUT"); }
int envInt(const char* k, int d) { bool ok = false; const int v = qEnvironmentVariableIntValue(k, &ok); return ok ? v : d; }

} // namespace

class TestThemeFuzz : public QObject {
    Q_OBJECT
    QTemporaryDir home_;

    // a failure shrunk to the fewest ops that still break the same invariant on the same call
    QJsonObject shrunk(const QJsonArray& ops, const Failure& f, const QSet<QString>& skip,
                       const std::function<std::optional<Failure>(const QJsonArray&, const QSet<QString>&, const QString&)>& run) {
        const QString sig = signature(f);
        const QJsonArray small = Fuzz::shrink(ops, [&](const QJsonArray& cand) {
            if (cand.isEmpty() || opName(cand[0].toObject()) != "wear") return false;
            const auto g = run(cand, skip, sig);
            return g && signature(*g) == sig;
        });
        const auto g = run(small, skip, sig);
        return QJsonObject{{"inv", f.inv}, {"op", f.op}, {"detail", g ? g->detail : f.detail},
                           {"status", "open"}, {"ops", small}};
    }
    void report(const QString& level, quint64 seed, const QJsonObject& c) {
        const QString text = QString::fromUtf8(QJsonDocument(c).toJson(QJsonDocument::Indented));
        std::fprintf(stderr, "\n[fuzz] %s seed %llu: %s %s\n  %s\n%s\n", qPrintable(level), (unsigned long long)seed,
                     qPrintable(c["inv"].toString()), qPrintable(c["op"].toString()), qPrintable(c["detail"].toString()),
                     qPrintable(text));
        if (!outDir().isEmpty()) {
            QDir().mkpath(outDir());
            QFile f(outDir() + QStringLiteral("/%1-%2-%3-%4.json").arg(level, c["inv"].toString().replace('/', '~'), c["op"].toString()).arg(seed));
            if (f.open(QIODevice::WriteOnly)) f.write(QJsonDocument(c).toJson(QJsonDocument::Indented));
        }
    }

    // seeds of one level: new signatures fail, known ones only count
    void hunt(const QString& level, int defSeeds,
              const std::function<QJsonArray(quint64)>& gen,
              const std::function<std::optional<Failure>(const QJsonArray&, const QSet<QString>&, const QString&)>& run) {
        const QString want = qEnvironmentVariable("MELO_FUZZ_LEVEL", "both");
        if (want != "both" && want != level) QSKIP("another level");
        const int seeds = envInt("MELO_FUZZ_SEEDS", defSeeds);
        const quint64 first = quint64(envInt("MELO_FUZZ_FIRST", 1));
        const int secs = envInt("MELO_FUZZ_SECONDS", 0);
        const bool strict = qEnvironmentVariableIntValue("MELO_FUZZ_STRICT") == 1;
        QSet<QString> skip = strict ? QSet<QString>{} : knownSignatures();
        const QSet<QString> known = knownSignatures();
        QElapsedTimer clock; clock.start();
        QStringList found;
        int ran = 0;
        for (quint64 seed = first; seed < first + quint64(seeds); ++seed) {
            if (secs > 0 && clock.elapsed() > qint64(secs) * 1000) break;
            ++ran;
            const QJsonArray ops = gen(seed);
            // hunting: a signature found once is skipped after, so each seed can find another
            const auto f = run(ops, skip, {});
            if (!f) continue;
            const QString sig = signature(*f);
            QJsonObject c = shrunk(ops, *f, skip, run);
        c["level"] = level;
            report(level, seed, c);
            found << sig;
            skip << sig;
        }
        std::fprintf(stderr, "[fuzz] %s: %d seeds in %.1f s, %lld new signature(s)\n", qPrintable(level), ran,
                     clock.elapsed() / 1000.0, (long long)found.size());
        QStringList fresh;
        for (const QString& s : found) if (strict || !(known.contains(s) || known.contains(s.section(' ', 0, 0) + " *") || known.contains(s.section('@', 0, 0) + " *"))) fresh << s;
        QVERIFY2(fresh.isEmpty(), qPrintable("new failures: " + fresh.join(", ")));
    }

    std::optional<Failure> runStore(const QJsonArray& ops, const QSet<QString>& skip, const QString& only = {}) {
        Runner r;
        r.skip = skip;
        r.only = only;
        return r.run(ops);
    }
    std::unique_ptr<QQmlEngine> engine_;
    std::optional<Failure> runEditor(const QJsonArray& ops, const QSet<QString>& skip, const QString& only = {}) {
        if (!engine_) engine_ = std::make_unique<QQmlEngine>();
        EditorRunner r;
        r.skip = skip;
        r.only = only;
        return r.runEditor(engine_.get(), ops);
    }

private slots:
    void initTestCase() {
        // nothing outside the scratch folder: the shifted-picture cache and any config
        QVERIFY(home_.isValid());
        qputenv("XDG_CACHE_HOME", (home_.path() + "/cache").toLocal8Bit());
        qputenv("XDG_CONFIG_HOME", (home_.path() + "/config").toLocal8Bit());
        qputenv("XDG_DATA_HOME", (home_.path() + "/data").toLocal8Bit());
        QStandardPaths::setTestModeEnabled(true);
        qputenv("MELO_CONFIG_DIR", (home_.path() + "/melo").toLocal8Bit());
        QVERIFY(qEnvironmentVariable("MELO_CONFIG_DIR").startsWith(home_.path()));
        // the stores' own warnings are not failures
        qInstallMessageHandler([](QtMsgType t, const QMessageLogContext&, const QString& m) {
            if (t == QtFatalMsg) { std::fprintf(stderr, "%s\n", qPrintable(m)); abort(); }
            if (qEnvironmentVariableIntValue("MELO_FUZZ_VERBOSE")) std::fprintf(stderr, "%s\n", qPrintable(m));
        });
    }

    void store() {
        hunt("store", 12, [](quint64 seed) { Gen g(seed); return g.sequence(4 + int(seed % 13)); },
             [this](const QJsonArray& ops, const QSet<QString>& skip, const QString& only) { return runStore(ops, skip, only); });
    }

    void editor() {
        hunt("editor", 6, [](quint64 seed) { return editorSequence(seed); },
             [this](const QJsonArray& ops, const QSet<QString>& skip, const QString& only) { return runEditor(ops, skip, only); });
    }

    // every saved case: an open one still fails (expected), a fixed one passes
    void regressions_data() {
        QTest::addColumn<QString>("path");
        QDirIterator it(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/cases"), {"*.json"});
        QStringList files;
        while (it.hasNext()) files << it.next();
        files.sort();
        for (const QString& f : files) QTest::newRow(qPrintable(QFileInfo(f).baseName())) << f;
        if (files.isEmpty()) QTest::newRow("none") << QString();
    }
    void regressions() {
        QFETCH(QString, path);
        if (path.isEmpty()) QSKIP("no cases");
        QFile f(path);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QJsonObject c = QJsonDocument::fromJson(f.readAll()).object();
        // a case that wears a theme not in this tree
        for (const QJsonValue& op : c["ops"].toArray())
            if (op["op"].toString() == "wear" && !shippedTheme(op["id"].toString())) QSKIP("wears a theme not in this tree");
        const QString level = c.value("level").toString("store");
        // "inv": "any" replays with every check: a probe
        const QString sig = c["inv"].toString() == "any" ? QString() : c["inv"].toString() + " " + c["op"].toString();
        QSet<QString> skip;
        for (const QJsonValue& v : c["skip"].toArray()) skip << v.toString();
        const auto g = level == "editor" ? runEditor(c["ops"].toArray(), skip, sig) : runStore(c["ops"].toArray(), skip, sig);
        if (c["status"].toString() == "open") QEXPECT_FAIL("", qPrintable("open: " + sig), Continue);
        QVERIFY2(!g, g ? qPrintable(g->inv + " " + g->op + ": " + g->detail) : "passes");
    }

    // Targeted regression coverage for multi-step colour edits where changing colour B
    // must never reset a previously committed colour A (desktop colours, Own after tint,
    // overlapping picker / peer picker opens, nested editTint, dangling previews, async RPCs).
    void multiEditPreservesUnrelatedColours() {
        if (!engine_) engine_ = std::make_unique<QQmlEngine>();
        Env en;
        en.store->setActive(QStringLiteral("modern"));
        en.store->discard();
        en.flushReplies();

        // 1. Dangling preview cleared on early-return no-op / invalid commits
        en.store->setNode(QStringLiteral("button"), {}, {}, QStringLiteral("#224466"));
        en.flushReplies();
        const QVariant buttonBefore = en.store->palette().value(QStringLiteral("button"));
        en.store->previewNode(QStringLiteral("button"), {}, {}, -1, QStringLiteral("#ff0000"));
        en.store->setNode(QStringLiteral("button"), {}, {}, QStringLiteral("#224466"));   // no-op commit
        QVERIFY(!en.store->endPreview());
        QCOMPARE(en.store->palette().value(QStringLiteral("button")), buttonBefore);

        en.store->previewNode(QStringLiteral("card"), {}, {}, -1, QStringLiteral("#00ff00"));
        en.store->setNodeColour(QStringLiteral("card"), {}, {}, QStringLiteral("not-a-colour"));
        QVERIFY(!en.store->endPreview());

        // 2. Desktop colour on role A survives subsequent preview/commit on role B
        en.store->setNode(QStringLiteral("card"), {}, {}, QStringLiteral("system:window"));
        en.flushReplies();
        const QVariant cardDesktop = en.store->palette().value(QStringLiteral("card"));
        en.store->previewNode(QStringLiteral("button"), {}, {}, -1, QStringLiteral("#aa3355"));
        en.store->setNode(QStringLiteral("button"), {}, {}, QStringLiteral("#aa3355"));
        en.flushReplies();
        QCOMPARE(en.settings->uiGet("paletteOverrides").toMap().value("card").toString(), QStringLiteral("system:window"));
        QCOMPARE(en.store->palette().value(QStringLiteral("card")), cardDesktop);

        // 3. Editor-level multi-step scenarios via real ColorPicker + EditorDriver
        engine_->rootContext()->setContextProperty("ThemeBackend", en.store);
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/EditorDriver.qml"));
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray src = "import QtQuick\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml")).toString().toUtf8()
                             + "\"\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components")).toString().toUtf8()
                             + "\"\nimport \"" + QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/src/qml/components/appearance")).toString().toUtf8()
                             + "\"\n" + f.readAll();
        QQmlComponent comp(engine_.get());
        comp.setData(src, QUrl::fromLocalFile(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/themefuzz/EditorDriver.qml")));
        std::unique_ptr<QObject> drv(comp.create());
        QVERIFY2(drv != nullptr, qPrintable(comp.errorString()));

        const auto invoke = [&](const char* fn, const QVariantList& args = {}) {
            QVariant r;
            if (args.size() == 0) QMetaObject::invokeMethod(drv.get(), fn, Q_RETURN_ARG(QVariant, r));
            else if (args.size() == 1) QMetaObject::invokeMethod(drv.get(), fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0]));
            else if (args.size() == 2) QMetaObject::invokeMethod(drv.get(), fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0]), Q_ARG(QVariant, args[1]));
            else QMetaObject::invokeMethod(drv.get(), fn, Q_RETURN_ARG(QVariant, r), Q_ARG(QVariant, args[0]), Q_ARG(QVariant, args[1]), Q_ARG(QVariant, args[2]));
            return r;
        };

        // 3a. Assign tint T to role A, then detach A to Own ("#cc2244"), then edit tint T -> A must NOT reset!
        const QString tid = en.store->addTint(QStringLiteral("#2244cc"), QStringLiteral("TestTint"));
        QVERIFY(!tid.isEmpty());
        en.store->setNode(QStringLiteral("panel"), {}, {}, QStringLiteral("#335577"));
        en.store->assignNodeTint(QStringLiteral("panel"), {}, {}, tid);
        en.flushReplies();
        QVERIFY(invoke("openNode", {QStringLiteral("panel"), QString(), QString()}).toBool());
        QVERIFY(invoke("act", {QVariantMap{{"n", "followTint"}, {"i", 99}}}).toBool());   // "" -> Own
        QVERIFY(invoke("act", {QVariantMap{{"n", "wheel"}, {"hex", "#cc2244"}}}).toBool());
        invoke("ok");
        en.flushReplies();
        QCOMPARE(en.settings->uiGet("paletteOverrides").toMap().value("panel").toString(), QStringLiteral("#cc2244"));

        // Now edit tint T via tintPicker: panel (detached Own) must remain #cc2244
        QVERIFY(invoke("openTint", {tid, false}).toBool());
        QVERIFY(invoke("act", {QVariantMap{{"n", "wheel"}, {"hex", "#11dd88"}}}).toBool());
        invoke("ok");
        en.flushReplies();
        QCOMPARE(en.settings->uiGet("paletteOverrides").toMap().value("panel").toString(), QStringLiteral("#cc2244"));
        QCOMPARE(en.store->palette().value(QStringLiteral("panel")).toString(), QStringLiteral("#cc2244"));

        // 3b. Overlapping sibling picker open: edit role B (uncommitted preview), then open tintPicker without closing picker
        QVERIFY(invoke("openNode", {QStringLiteral("hover"), QString(), QString()}).toBool());
        QVERIFY(invoke("act", {QVariantMap{{"n", "wheel"}, {"hex", "#ff00ff"}}}).toBool());
        invoke("flush");
        QVERIFY(invoke("openTint", {tid, false}).toBool());
        QVERIFY(!invoke("pickerOpen").toBool());   // sibling picker was rejected cleanly
        QCOMPARE(en.settings->uiGet("paletteOverrides").toMap().value("panel").toString(), QStringLiteral("#cc2244"));
        invoke("cancel");
        en.flushReplies();
        QVERIFY(!en.store->endPreview());

        // 3c. Nested editTint inside a role picker refreshes the parent picker's wheel colour
        en.store->setNode(QStringLiteral("selected"), {}, {}, QStringLiteral("#2255aa"));
        en.store->assignNodeTint(QStringLiteral("selected"), {}, {}, tid);
        en.flushReplies();
        QVERIFY(invoke("openNode", {QStringLiteral("selected"), QString(), QString()}).toBool());
        const QString beforeWheel = en.store->nodeValue(QStringLiteral("selected"), {}, {}).value("colour").toString();
        const QString afterWheel = invoke("editNestedTint", {QStringLiteral("#ee5511")}).toString();
        en.flushReplies();
        QVERIFY(!afterWheel.isEmpty());
        QVERIFY2(afterWheel != beforeWheel, "nested editTint must update parent picker wheel colour");
        invoke("cancel");
        en.flushReplies();
        QCOMPARE(en.settings->uiGet("paletteOverrides").toMap().value("panel").toString(), QStringLiteral("#cc2244"));

        drv.reset();
        QCoreApplication::processEvents();
        engine_->rootContext()->setContextProperty("ThemeBackend", nullptr);
    }
};

QTEST_MAIN(TestThemeFuzz)
#include "tst_themefuzz.moc"
