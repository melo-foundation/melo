#include <QCryptographicHash>
#include <QJsonDocument>
#include <QJsonArray>
#include <QSet>
#include <algorithm>
#include <cmath>
#include <utility>
#include <QRegularExpression>
#include <QXmlStreamReader>
#include "ThemeFormat.h"
#include "ThemeParts.h"
#include <QJsonValue>
#include <QStringList>
#include <QUrl>

namespace ThemeFormat {



// format 12 and older: the surfaces Amount scaled, for folding those files
static const char* kSurfaceRoles[] = {
    "window", "page", "chrome", "title", "player", "panel", "dialog", "menu", "card", "button", "input",
    "hover", "buttonHover", "buttonPress", "closeFace", "closeFaceHover", "selected", "cardSelected", "toast", "scrollbar", "tooltip", "skeleton", "panelHeader",
    "sliderTrack", "toggleOff", "buttonActive", "scrubberTrack",
};
// format 12 and older: the surfaces opacityScale left alone
static bool legacyFloating(const QString& k) {
    for (const char* r : {"panel", "dialog", "menu", "toast", "tooltip"}) if (k == QLatin1String(r)) return true;
    return false;
}

// one number per surface role
QJsonObject opacityJson(double content) {
    return QJsonObject{
        {"window", 1.0}, {"chrome", 1.0}, {"player", content},
        {"panel", 1.0}, {"dialog", 1.0}, {"menu", 0.75},
        {"card", content}, {"button", content}, {"hover", content}, {"selected", content},
        {"toast", 0.92}, {"scrollbar", content}, {"tooltip", 1.0},
        // ink: its own opacity, never the master's — the window fade already
        // handles "everything dimmer"
        {"text", 1.0}, {"textSoft", 1.0}, {"textDim", 1.0}, {"textFaint", 1.0},
        {"textOverArt", 1.0},
    };
}

QJsonObject foldOpacityScale(const QJsonObject& settings) {
    const double k = settings.value(QStringLiteral("opacityScale")).toDouble(1.0);
    if (k == 1.0 || !settings.value(QStringLiteral("opacity")).isObject()) return settings;
    QJsonObject op = settings.value(QStringLiteral("opacity")).toObject();
    for (auto it = op.begin(); it != op.end(); ++it)
        if (isLegacySurfaceRole(it.key()) && !legacyFloating(it.key()))
            it.value() = it.value().toDouble() * k;
    QJsonObject out = settings;
    out[QStringLiteral("opacity")] = op;
    return out;
}

QJsonObject normalisedBuiltIn(const QJsonObject& in, QStringList* problems) {
    QJsonObject t = in;
    for (const QString& k : in.keys()) {
        const QJsonValue v = in.value(k);
        if ((v.isObject() && v.toObject().isEmpty()) || (v.isArray() && v.toArray().isEmpty())) t.remove(k);
    }
    QStringList bad;
    if (t.contains(QLatin1String("layouts"))) bad << QStringLiteral("layouts: retired");
    const QJsonObject s = t.value(QLatin1String("settings")).toObject();
    for (const char* k : {"windowOverBackground", "opacityScale", "glassBlur", "centreScrub", "visualizerBg", "artTone", "artDark", "artLight"})
        if (s.contains(QLatin1String(k))) bad << QStringLiteral("settings.%1: retired").arg(QLatin1String(k));
    QSet<QString> app;
    for (const char* k : kSizeKeys) app.insert(QLatin1String(k));
    for (const char* k : kBehaviourKeys) app.insert(QLatin1String(k));
    for (const QString& k : app) if (s.contains(k)) bad << QStringLiteral("settings.%1: an app setting").arg(k);
    QSet<QString> unset;
    for (const char* k : kUnsetKeys) unset.insert(QLatin1String(k));
    for (const char* k : kAppearanceKeys)
        if (!app.contains(QLatin1String(k)) && !unset.contains(QLatin1String(k)) && !s.contains(QLatin1String(k))) bad << QStringLiteral("settings.%1: missing").arg(QLatin1String(k));
    if (s.contains(QLatin1String("menuBlur")) && !s.value(QLatin1String("menuBlur")).isBool()) bad << QStringLiteral("settings.menuBlur: not a bool");
    if (problems) *problems = bad;
    return t;
}

// A preset entry's `set` as today's: an artTone pointer sets the media filter it reads as;
// artDark and artLight set the tint layer's ends.
QJsonObject migratePresetSet(const QJsonObject& set) {
    QJsonObject out;
    for (auto it = set.begin(); it != set.end(); ++it) {
        if (it.key() == QLatin1String("/settings/artTone"))
            out[QStringLiteral("/settings/mediaFilter")] = mediaFilterFromArtTone(it.value().toString(), set.value(QStringLiteral("/settings/artDark")),
                                                                                set.value(QStringLiteral("/settings/artLight")));
        else if (it.key() == QLatin1String("/settings/artDark") || it.key() == QLatin1String("/settings/artLight")) {
            if (set.contains(QStringLiteral("/settings/artTone"))) continue;
            out[QStringLiteral("/settings/mediaFilter/layers/0/params/") + (it.key().endsWith(QLatin1String("Dark")) ? "dark" : "light")] = it.value();
        } else out[it.key()] = it.value();
    }
    return out;
}

QJsonObject migratePresets(QJsonObject presets) {
    auto fixEntries = [](QJsonArray list) {
        for (int i = 0; i < list.size(); ++i) {
            QJsonObject e = list[i].toObject();
            if (e.contains(QStringLiteral("set"))) e[QStringLiteral("set")] = migratePresetSet(e.value(QStringLiteral("set")).toObject());
            list[i] = e;
        }
        return list;
    };
    QJsonArray colours = presets.value(QStringLiteral("colours")).toArray();
    for (int i = 0; i < colours.size(); ++i) {
        QJsonObject c = colours[i].toObject();
        if (c.contains(QStringLiteral("advanced"))) c[QStringLiteral("advanced")] = fixEntries(c.value(QStringLiteral("advanced")).toArray());
        colours[i] = c;
    }
    if (presets.contains(QStringLiteral("colours"))) presets[QStringLiteral("colours")] = colours;
    QJsonArray options = presets.value(QStringLiteral("options")).toArray();
    for (int i = 0; i < options.size(); ++i) {
        QJsonObject o = options[i].toObject();
        if (o.contains(QStringLiteral("values"))) o[QStringLiteral("values")] = fixEntries(o.value(QStringLiteral("values")).toArray());
        options[i] = o;
    }
    if (presets.contains(QStringLiteral("options"))) presets[QStringLiteral("options")] = options;
    return presets;
}

QJsonValue menuBlurValue(const QJsonValue& v) {
    return v.isString() ? QJsonValue(v.toString() == QLatin1String("on")) : v;
}
QJsonValue mediaFilterFromArtTone(const QString& tone, const QJsonValue& dark, const QJsonValue& light) {
    if (tone == QLatin1String("grey"))
        return QJsonObject{{"layers", QJsonArray{QJsonObject{{"source", "grey"}}}}};
    if (tone == QLatin1String("tint"))
        return QJsonObject{{"layers", QJsonArray{QJsonObject{{"source", "tint"}, {"params", QJsonObject{
            {"dark", dark.isString() ? dark : QJsonValue("text")}, {"light", light.isString() ? light : QJsonValue("window")}}}}}}};
    return QJsonObject{{"layers", QJsonArray{}}};
}

QJsonObject migrateSettings(const QJsonObject& settings, const QStringList& partKeys) {
    // artTone, artDark and artLight: the media filter's one grey or tint layer
    const QString tone = QStringLiteral("artTone"), dk = QStringLiteral("artDark"), lt = QStringLiteral("artLight");
    if (settings.contains(tone) || settings.contains(dk) || settings.contains(lt)) {
        QJsonObject out = settings;
        const QString t = settings.value(tone).toString();
        if (!out.contains(QStringLiteral("mediaFilter")) && (t == QLatin1String("grey") || t == QLatin1String("tint")))
            out[QStringLiteral("mediaFilter")] = mediaFilterFromArtTone(t, settings.value(dk), settings.value(lt));
        out.remove(tone); out.remove(dk); out.remove(lt);
        return migrateSettings(out, partKeys);
    }
    const QString old = QStringLiteral("visualizerBg"), mode = QStringLiteral("visualizerOpacityMode");
    const QString menu = QStringLiteral("menuBlur");
    if (settings.value(menu).isString()) {
        QJsonObject out = settings;
        out[menu] = menuBlurValue(settings.value(menu));
        return migrateSettings(out, partKeys);
    }
    if (!settings.contains(old)) return settings;
    QJsonObject out = settings;
    bool hasPart = partKeys.isEmpty();
    for (const QString& k : partKeys) if (settings.contains(k)) { hasPart = true; break; }
    if (hasPart && !out.contains(mode))
        out[mode] = out.value(old).toString() == QLatin1String("transparent")
            ? QStringLiteral("master") : QStringLiteral("opaque");
    out.remove(old);
    return out;
}

bool isLegacySurfaceRole(const QString& key) {
    for (const char* r : kSurfaceRoles) if (key == QLatin1String(r)) return true;
    return false;
}
QStringList legacySurfaceRoles() {
    QStringList out;
    for (const char* r : kSurfaceRoles) out << QLatin1String(r);
    return out;
}

QJsonObject partsPatch(const QJsonObject& themeSettings, const QJsonObject& current,
                       const QStringList& takenKeys, const QStringList& keptKeys) {
    QJsonObject patch;
    QJsonArray clear;
    for (const QString& k : takenKeys) {
        if (themeSettings.contains(k)) patch[k] = themeSettings[k];
        else clear.append(k);
    }
    for (const QString& k : keptKeys)
        if (current.contains(k)) patch[k] = current[k];
    return QJsonObject{{"patch", patch}, {"clear", clear}};
}

QJsonObject builtInLayout(const QString& id) {
    static const char* kRows = R"({ "dir": "down", "gap": 4, "height": 77, "justify": "centre", "offset": 2, "padLeft": 12, "padRight": 12,
      "items": [
        { "dir": "across", "gap": 8, "maxH": 28, "type": "panel",
          "items": [
            {"height": 28, "type": "thumb", "width": 48},
            {"artist": "below", "lines": 2, "type": "title", "width": "fill"} ] },
        { "dir": "across", "gap": 8, "maxH": 24, "type": "panel",
          "items": [
            {"glyph": 14, "size": 22, "type": "prev"},
            {"gapBefore": 3, "glyph": 14, "size": 22, "type": "play"},
            {"gapBefore": 3, "glyph": 14, "size": 22, "type": "next"},
            {"size": 12, "type": "elapsed"},
            {"glide": true, "height": 24, "hover": 8, "corners": 2, "track": 6, "type": "scrub", "width": "fill"},
            {"size": 12, "type": "total"},
            {"gapBefore": 16, "id": "eq", "type": "button"},
            {"id": "queue", "type": "button"},
            {"id": "vis", "mini": true, "type": "button"} ] } ] })";
    static const char* kCentre = R"({ "centreScrub": "auto", "dir": "down", "gap": 8, "height": 77, "padLeft": 12, "padRight": 12, "padTop": 2,
      "items": [
        { "dir": "across", "gap": 6, "maxH": 28, "type": "panel",
          "items": [
            {"id": "library", "size": 24, "type": "button"},
            {"id": "radio", "size": 24, "type": "button"},
            {"gapBefore": 26, "glyph": 17, "size": 28, "type": "prev"},
            {"centre": true, "gapBefore": 12, "glyph": 17, "size": 28, "type": "play"},
            {"gapBefore": 12, "glyph": 17, "size": 28, "type": "next"},
            {"gapBefore": 26, "id": "eq", "size": 24, "type": "button"},
            {"id": "queue", "size": 24, "type": "button"},
            {"id": "vis", "mini": true, "size": 24, "type": "button"} ] },
        { "dir": "across", "gap": 8, "maxH": 22, "type": "panel",
          "items": [
            {"type": "spacer", "width": "fill"},
            {"size": 11, "type": "elapsed"},
            {"fitMargin": 114, "fitMax": 532, "height": 22, "hover": 7, "track": 4, "type": "scrub"},
            {"size": 11, "type": "total"},
            {"type": "spacer", "width": "fill"} ] } ],
      "variants": [
        { "dir": "down", "gap": 8, "height": 56, "maxWidth": "narrow", "padLeft": 12, "padRight": 12, "padTop": 0,
          "items": [
            { "dir": "across", "gap": 6, "maxH": 28, "type": "panel",
              "items": [
                {"gapBefore": 2, "hideUnder": 431, "sep": "  /  ", "type": "time"},
                {"gapBefore": 0, "type": "spacer", "width": "fill"},
                {"id": "library", "size": 24, "type": "button"},
                {"id": "radio", "size": 24, "type": "button"},
                {"gapBefore": 26, "glyph": 17, "size": 28, "type": "prev"},
                {"centre": true, "gapBefore": 12, "glyph": 17, "size": 28, "type": "play"},
                {"gapBefore": 12, "glyph": 17, "size": 28, "type": "next"},
                {"gapBefore": 26, "id": "eq", "size": 24, "type": "button"},
                {"id": "queue", "size": 24, "type": "button"},
                {"id": "vis", "mini": true, "size": 24, "type": "button"} ] },
            { "dir": "down", "height": "fill", "justify": "end", "padBottom": 0, "reach": "bottom", "type": "panel",
              "items": [
                { "dir": "across", "gap": 8, "height": "fit", "maxH": 10, "padLeft": 0, "padRight": 0, "type": "panel",
                  "items": [
                    {"edge": true, "height": 10, "hover": 8, "track": 3, "type": "scrub", "width": "fill"} ] } ] } ] } ] })";
    static const char* kStrip = R"({ "dir": "across", "gap": 6, "height": 56, "padLeft": 12, "padRight": 12,
      "items": [
        {"gapBefore": 8, "height": 24, "type": "thumb", "width": 40},
        {"artist": "inline", "gapBefore": 8, "lines": 1, "type": "title", "width": "fill"},
        {"gapBefore": 16, "glyph": 15, "size": 24, "type": "prev"},
        {"centre": true, "gapBefore": 8, "glyph": 15, "size": 24, "type": "play"},
        {"gapBefore": 8, "glyph": 15, "size": 24, "type": "next"},
        {"gapBefore": 14, "id": "library", "hideUnder": 640, "type": "button"},
        {"id": "radio", "hideUnder": 640, "type": "button"},
        {"gapBefore": 14, "height": 20, "hover": 6, "track": 3, "type": "scrub", "width": "fill"},
        {"gapBefore": 8, "hideUnder": 500, "type": "time"},
        {"gapBefore": 14, "id": "eq", "type": "button"},
        {"id": "queue", "type": "button"},
        {"id": "vis", "mini": true, "type": "button"} ] })";
    static const char* kMiniStrip = R"({ "dir": "across", "gap": 6, "height": 56, "padLeft": 12, "padRight": 12,
      "items": [
        {"gapBefore": 8, "height": 24, "type": "thumb", "width": 40},
        {"artist": "inline", "gapBefore": 8, "lines": 1, "type": "title", "width": "fill"},
        {"gapBefore": 16, "glyph": 15, "size": 24, "type": "prev"},
        {"centre": true, "gapBefore": 8, "glyph": 15, "size": 24, "type": "play"},
        {"gapBefore": 8, "glyph": 15, "size": 24, "type": "next"},
        {"gapBefore": 14, "height": 20, "hover": 6, "track": 3, "type": "scrub", "width": "fill"},
        {"gapBefore": 8, "hideUnder": 500, "type": "time"},
        {"gapBefore": 14, "hideUnder": 640, "type": "volume", "width": 80},
        {"gapBefore": 14, "id": "eq", "type": "button"},
        {"id": "queue", "type": "button"},
        {"id": "vis", "mini": true, "type": "button"} ] })";
    const char* raw = id == QLatin1String("centre") ? kCentre : id == QLatin1String("strip") ? kStrip
                    : id == QLatin1String("rows") ? kRows : id == QLatin1String("ministrip") ? kMiniStrip : nullptr;
    return raw ? QJsonDocument::fromJson(raw).object() : QJsonObject{};
}
QStringList builtInLayoutIds() { return {"rows", "centre", "strip", "ministrip"}; }
QString builtInLayoutName(const QString& id) {
    // Modern's bar before its one-row layout: the user's name for it
    if (id == QLatin1String("rows")) return QStringLiteral("Modern Classic");
    if (id == QLatin1String("centre")) return QStringLiteral("Centre");
    if (id == QLatin1String("strip")) return QStringLiteral("Strip");
    if (id == QLatin1String("ministrip")) return QStringLiteral("Mini strip");
    return {};
}

bool isInlineValue(const QJsonValue& v) {
    return v.isObject() || (v.isString() && v.toString().startsWith(QLatin1Char('#')));
}
QString faceKey(const QJsonValue& v) {
    return isInlineValue(v) ? inlineKey(v) : QLatin1Char('~') + v.toString();
}
QString inlineKey(const QJsonValue& v) {
    // compact JSON writes 100.0 as 100, so a value read back from QML keeps its key
    const QByteArray j = QJsonDocument(QJsonArray{v}).toJson(QJsonDocument::Compact);
    return QLatin1Char('~') + QString::fromLatin1(QCryptographicHash::hash(j, QCryptographicHash::Sha1).toHex().left(16));
}
QStringList fontList(const QString& font) {
    QStringList out;
    for (QString f : font.split(QLatin1Char(','))) {
        f = f.trimmed();
        if (f.size() >= 2 && (f.front() == QLatin1Char('\'') || f.front() == QLatin1Char('"'))
            && f.back() == f.front())
            f = f.mid(1, f.size() - 2).trimmed();
        if (!f.isEmpty()) out << f;
    }
    return out;
}
QString pickFont(const QString& font, const std::function<bool(const QString&)>& has,
                 const QString& fixed) {
    for (const QString& f : fontList(font)) {
        if (f.compare(QLatin1String("monospace"), Qt::CaseInsensitive) == 0) {
            if (!fixed.isEmpty()) return fixed;
        } else if (has(f)) return f;
    }
    return {};
}
static void collectInline(const QJsonArray& items, QList<QJsonValue>& out) {
    static const char* kKeys[] = { "look", "text", "face", "faceHover", "facePress", "glyphInk" };
    for (const QJsonValue& c : items) {
        const QJsonObject item = c.toObject();
        for (const char* k : kKeys) {
            const QJsonValue v = item.value(QLatin1String(k));
            if (isInlineValue(v)) out << v;
        }
        collectInline(item.value(QLatin1String("items")).toArray(), out);
    }
}
QList<QJsonValue> inlineValues(const QJsonObject& doc) {
    QList<QJsonValue> out;
    collectInline(doc.value(QLatin1String("items")).toArray(), out);
    for (const QJsonValue& v : doc.value(QLatin1String("variants")).toArray())
        collectInline(v.toObject().value(QLatin1String("items")).toArray(), out);
    return out;
}

static void collectBareFaces(const QJsonArray& items, QList<QJsonValue>& out) {
    for (const QJsonValue& c : items) {
        const QJsonObject item = c.toObject();
        const QJsonValue face = item.value(QLatin1String("face"));
        const bool named = face.isString() && !face.toString().isEmpty() && !isInlineValue(face);
        if ((named || isInlineValue(face)) && !item.contains(QLatin1String("faceHover"))) out << face;
        collectBareFaces(item.value(QLatin1String("items")).toArray(), out);
    }
}
QList<QJsonValue> facesWithoutHover(const QJsonObject& doc) {
    QList<QJsonValue> out;
    collectBareFaces(doc.value(QLatin1String("items")).toArray(), out);
    for (const QJsonValue& v : doc.value(QLatin1String("variants")).toArray())
        collectBareFaces(v.toObject().value(QLatin1String("items")).toArray(), out);
    return out;
}

static const char* kBackingKeys[] = { "backing", "backingPad", "backingShape", "backingRadius",
                                      "backingNeck", "backingDrop", "backingTail" };
static const char* kRowLookKeys[] = { "role", "radius", "roleTop", "roleBottom", "roleLeft", "roleRight", "ink" };
static QJsonArray panelRows(const QJsonArray& rows);

// A run of cells sharing a `backing`: one panel, the plate its look
static QJsonObject backingPanel(const QJsonArray& run, const QJsonObject& row) {
    const QJsonObject first = run.first().toObject(), last = run.last().toObject();
    const QString shape = first.value(QLatin1String("backingShape")).toString();
    const bool box = shape == QLatin1String("rect") || shape == QLatin1String("round") || shape == QLatin1String("stadium");
    const double pad = first.value(QLatin1String("backingPad")).toDouble(), drop = first.value(QLatin1String("backingDrop")).toDouble();
    double tail = 0, flex = 0;
    bool centre = false;
    QJsonArray cells;
    for (const QJsonValue& v : run) {
        QJsonObject c = v.toObject();
        if (c.contains("backingTail")) tail = c.value(QLatin1String("backingTail")).toDouble();
        flex += c.value(QLatin1String("flex")).toDouble();
        if (c.value(QLatin1String("centre")).toBool()) { centre = true; c.remove("centre"); }
        for (const char* k : kBackingKeys) c.remove(QLatin1String(k));
        cells << c;
    }
    QJsonObject first0 = cells.first().toObject(); first0.remove("gap"); cells[0] = first0;
    QJsonObject lastN = cells.last().toObject(); lastN.remove("gapAfter"); cells[cells.size() - 1] = lastN;

    QJsonObject inner{{"height", row.contains("height") ? row.value(QLatin1String("height")) : QJsonValue(24)}, {"cells", cells}};
    if (row.contains("gap")) inner["gap"] = row.value(QLatin1String("gap"));
    QJsonObject p{{"type", "panel"}, {"look", first.value(QLatin1String("backing"))}, {"shape", box ? shape : QStringLiteral("circles")},
                  {"rows", QJsonArray{inner}}};
    if (first.contains("backingRadius")) p["corners"] = first.value(QLatin1String("backingRadius"));
    if (pad != 0) p["inset"] = -pad;
    if (box) {
        if (tail > 0) p["insetRight"] = -(pad + tail);
        if (drop != 0) p["insetBottom"] = -(pad + drop);
    } else {
        if (first.contains("backingNeck")) p["neck"] = first.value(QLatin1String("backingNeck"));
        if (first.contains("backingDrop")) p["drop"] = first.value(QLatin1String("backingDrop"));
        if (tail > 0) p["tail"] = tail;
    }
    if (first.contains("gap")) p["gap"] = first.value(QLatin1String("gap"));
    if (last.contains("gapAfter")) p["gapAfter"] = last.value(QLatin1String("gapAfter"));
    if (flex > 0) p["flex"] = flex;
    if (centre) p["centre"] = true;
    return p;
}

static QJsonObject panelRow(QJsonObject row) {
    // the cells: backing runs as panels, panels' rows read the same way
    QJsonArray cells;
    QJsonArray run;
    const auto endRun = [&] { if (!run.isEmpty()) cells << backingPanel(run, row); run = {}; };
    for (const QJsonValue& v : row.value(QLatin1String("cells")).toArray()) {
        QJsonObject c = v.toObject();
        if (c.contains("rows")) c["rows"] = panelRows(c.value(QLatin1String("rows")).toArray());
        const QString b = c.value(QLatin1String("backing")).toString();
        if (!run.isEmpty() && run.first().toObject().value(QLatin1String("backing")).toString() != b) endRun();
        if (!b.isEmpty()) { run << c; continue; }
        for (const char* k : kBackingKeys) c.remove(QLatin1String(k));
        cells << c;
    }
    endRun();
    if (row.contains("cells")) row["cells"] = cells;

    if (!row.contains("role") && !row.contains("ink")) return row;
    const bool edge = row.value(QLatin1String("at")).toString() == QLatin1String("bottom");
    if (cells.isEmpty() && !edge) {
        for (const char* k : kRowLookKeys) row.remove(QLatin1String(k));
        return row;
    }
    // the row's look and ink are a panel round its cells
    QJsonObject p{{"type", "panel"}, {"flex", 1}};
    if (edge) p["h"] = "fill";
    if (row.contains("role")) p["look"] = row.value(QLatin1String("role"));
    if (row.contains("ink")) p["text"] = row.value(QLatin1String("ink"));
    if (row.contains("radius")) {
        const double r = row.value(QLatin1String("radius")).toDouble();
        p["shape"] = r > 0 ? "round" : "rect";
        if (r > 0) p["corners"] = row.value(QLatin1String("radius"));
    }
    static const char* kInsets[][2] = { {"roleTop", "insetTop"}, {"roleRight", "insetRight"},
                                        {"roleBottom", "insetBottom"}, {"roleLeft", "insetLeft"} };
    for (const auto& k : kInsets) if (row.contains(QLatin1String(k[0]))) p[QLatin1String(k[1])] = row.value(QLatin1String(k[0]));
    QJsonArray inner;
    if (!(edge && cells.isEmpty())) {
        QJsonObject r{{"cells", cells}};
        if (edge) r["at"] = "bottom";
        for (const char* k : {"height", "gap", "padTop", "padBottom"})
            if (row.contains(QLatin1String(k))) r[QLatin1String(k)] = row.value(QLatin1String(k));
        inner << r;
    }
    p["rows"] = inner;
    for (const char* k : kRowLookKeys) row.remove(QLatin1String(k));
    for (const char* k : {"gap", "padTop", "padBottom"}) row.remove(QLatin1String(k));
    row["cells"] = QJsonArray{p};
    return row;
}
static QJsonArray panelRows(const QJsonArray& rows) {
    QJsonArray out;
    for (const QJsonValue& r : rows) out << panelRow(r.toObject());
    return out;
}
QJsonObject panelLayout(const QJsonObject& doc) {
    QJsonObject out = doc;
    if (doc.contains("rows")) out["rows"] = panelRows(doc.value(QLatin1String("rows")).toArray());
    if (doc.contains("variants")) {
        QJsonArray vs;
        for (const QJsonValue& v : doc.value(QLatin1String("variants")).toArray()) {
            QJsonObject o = v.toObject();
            if (o.contains("rows")) o["rows"] = panelRows(o.value(QLatin1String("rows")).toArray());
            vs << o;
        }
        out["variants"] = vs;
    }
    return out;
}

// ---- rows as stacks (docs/bar-layout.md) --------------------------------------
static bool isEdgeRow(const QJsonObject& r) { return r.value(QLatin1String("at")).toString() == QLatin1String("bottom"); }
static double numOf(const QJsonObject& o, const char* k, double d) {
    const QJsonValue v = o.value(QLatin1String(k));
    return v.isDouble() ? v.toDouble() : d;
}
// a row's own side pad (padLeft/padRight, else pad), or `fallback`
static double ownSide(const QJsonObject& r, const char* k, double fallback, bool* has = nullptr) {
    if (has) *has = r.value(QLatin1String(k)).isDouble() || r.value(QLatin1String("pad")).isDouble();
    return numOf(r, k, numOf(r, "pad", fallback));
}
// a row's padTop/padBottom: a negative one is none
static double rowPad(const QJsonObject& r, const char* k) { return std::max(0.0, numOf(r, k, 0)); }

static QJsonArray stackCells(const QJsonArray& cells);
static void stackPanelRows(QJsonObject& p);

// flex is a share of the leftover, gap the space before; a negative gap is the row's
static QJsonObject stackCell(QJsonObject c) {
    if (c.contains("flex")) {
        const double n = c.take(QLatin1String("flex")).toDouble();
        if (n > 0) { c["width"] = "fill"; if (n != 1) c["weight"] = n; }
    }
    if (c.contains("gap")) {
        const QJsonValue g = c.take(QLatin1String("gap"));
        if (g.isDouble() && g.toDouble() >= 0) c["gapBefore"] = g;
    }
    if (c.value(QLatin1String("type")).toString() != QLatin1String("panel")) return c;
    const QJsonValue w = c.take(QLatin1String("w")), h = c.take(QLatin1String("h"));
    if (w.isDouble() && w.toDouble() > 0 && !c.contains("width")) c["width"] = w;
    if (h == QJsonValue("fill")) c["height"] = "fill";
    else if (h.isDouble() && h.toDouble() > 0) c["height"] = h;
    if (c.contains("rows")) stackPanelRows(c);
    return c;
}
static QJsonArray stackCells(const QJsonArray& cells) {
    QJsonArray out;
    for (const QJsonValue& v : cells) out << stackCell(v.toObject());
    return out;
}

// a panel as tall as its row: format 12 gave it no say in the row's height
static bool fillsRow(const QJsonObject& c) {
    return c.value(QLatin1String("type")).toString() == QLatin1String("panel") && c.value(QLatin1String("h")) == QJsonValue("fill");
}
// every cell a fill panel: nothing measures, so the row is its stated height
static bool onlyFills(const QJsonArray& cells) {
    for (const QJsonValue& v : cells) if (!fillsRow(v.toObject())) return false;
    return !cells.isEmpty();
}

// a stacked row: an across container, its height at most (exactly, when only fill panels are in it)
static QJsonObject acrossRow(const QJsonObject& r, bool root, double levelL, double levelR) {
    const QJsonArray cells = r.value(QLatin1String("cells")).toArray();
    QJsonObject o{{"type", "panel"}, {"dir", "across"}, {"gap", numOf(r, "gap", 8)},
                  {onlyFills(cells) ? "height" : "maxH", numOf(r, "height", 24)}, {"items", stackCells(cells)}};
    if (rowPad(r, "padTop") > 0) o["padTop"] = rowPad(r, "padTop");
    if (rowPad(r, "padBottom") > 0) o["padBottom"] = rowPad(r, "padBottom");
    bool hasL = false, hasR = false;
    const double l = ownSide(r, "padLeft", levelL, &hasL), rr = ownSide(r, "padRight", levelR, &hasR);
    if (root && (hasL || hasR)) { o["reach"] = "sides"; o["padLeft"] = l; o["padRight"] = rr; }
    else if (!root) { if (hasL) o["padLeft"] = l; if (hasR) o["padRight"] = rr; }
    return o;
}

// An edge row, or a row of a full-height panel: where its line sits above the
// level's bottom, and the band drawn there
struct EdgeLine {
    double d = 0, top = 0, bottom = 0, h = 0;
    bool fit = false;
    double fitMax = 0;
    double padL = 0, padR = 0;
    QJsonObject row;
    int panel = -1;     // the full-height panel it is drawn in
    bool whole = false; // a cell as tall as the bar: the band is the bar's height
};
struct FullPanel {
    QJsonObject cell;   // the panel, its rows gone
    QJsonObject row;    // the edge row it fills
    double rowL = 0, rowR = 0, padL = 0, padR = 0;
    int group = 0;      // the panels of one row share a band
    bool alone = true;  // the only cell of its row
};
static EdgeLine edgeLine(const QJsonObject& r, double lift, double padL, double padR) {
    EdgeLine e;
    e.row = r; e.padL = padL; e.padR = padR;
    const double H = numOf(r, "height", 24), pT = rowPad(r, "padTop"), pB = rowPad(r, "padBottom");
    if (pT + pB < H) {
        // as tall as its cells, up to the room its pads leave, standing on padBottom
        e.fit = true; e.fitMax = H - pT - pB;
        e.bottom = lift + pB; e.top = e.bottom + e.fitMax; e.d = (e.top + e.bottom) / 2;
    } else {
        e.d = lift + (H - pT + pB) / 2;
    }
    return e;
}
static QJsonObject bandOf(const EdgeLine& e) {
    QJsonObject b{{"type", "panel"}, {"dir", "across"}, {"gap", numOf(e.row, "gap", 8)},
                  {"padLeft", e.padL}, {"padRight", e.padR},
                  {"items", stackCells(e.row.value(QLatin1String("cells")).toArray())}};
    if (e.fit && onlyFills(e.row.value(QLatin1String("cells")).toArray())) b["height"] = e.fitMax;
    else if (e.fit) { b["height"] = "fit"; b["maxH"] = e.fitMax; }
    else b["height"] = e.h;
    return b;
}
struct Placed { double top, bottom; QJsonObject obj; };
// one after another down, each gap what puts every band back where it was
static QJsonArray downRun(const QList<Placed>& run) {
    QJsonArray out;
    for (int i = 0; i < run.size(); ++i) {
        QJsonObject o = run[i].obj;
        if (i > 0) o["gapBefore"] = run[i - 1].bottom - run[i].top;
        out << o;
    }
    return out;
}

// A level's edge rows as one group on its bottom: bands down, the highest first.
// docH > 0 is the bar's own level, where a full-height panel's rows join and a
// row with a cell the bar's height is a band the bar's height.
static QJsonObject edgeGroup(const QList<QJsonObject>& rows, double levelL, double levelR, double docH) {
    QList<EdgeLine> lines;
    QList<FullPanel> panels;
    int groups = 0;
    for (const QJsonObject& r : rows) {
        const double l = ownSide(r, "padLeft", levelL), rr = ownSide(r, "padRight", levelR);
        const QJsonArray cells = r.value(QLatin1String("cells")).toArray();
        // rule 5: every cell a fill panel whose rows are all edge rows
        bool full = docH > 0 && !cells.isEmpty();
        bool fills = false;
        for (const QJsonValue& v : cells) {
            const QJsonObject c = v.toObject();
            const QJsonArray inner = c.value(QLatin1String("rows")).toArray();
            bool edges = !inner.isEmpty();
            for (const QJsonValue& ir : inner) edges = edges && isEdgeRow(ir.toObject());
            full = full && fillsRow(c) && edges;
            fills = fills || fillsRow(c);
        }
        // a full-height panel that is not rule 5's: a band the bar's height
        if (!full && fills && docH > 0) {
            EdgeLine e;
            e.row = r; e.padL = l; e.padR = rr; e.whole = true;
            e.h = e.top = docH; e.d = docH / 2;
            lines << e;
            continue;
        }
        if (!full) { lines << edgeLine(r, 0, l, rr); continue; }
        for (const QJsonValue& v : cells) {
            const QJsonObject c = v.toObject();
            FullPanel p;
            p.cell = c; p.cell.remove(QLatin1String("rows"));
            p.row = r; p.rowL = l; p.rowR = rr;
            p.padL = ownSide(c, "padLeft", 0); p.padR = ownSide(c, "padRight", 0);
            p.group = groups; p.alone = cells.size() == 1;
            const double lift = ownSide(c, "padBottom", 0);
            for (const QJsonValue& iv : c.value(QLatin1String("rows")).toArray()) {
                const QJsonObject ir = iv.toObject();
                EdgeLine e = edgeLine(ir, lift, ownSide(ir, "padLeft", 0), ownSide(ir, "padRight", 0));
                e.panel = panels.size();
                lines << e;
            }
            panels << p;
        }
        ++groups;
    }
    std::stable_sort(lines.begin(), lines.end(), [](const EdgeLine& a, const EdgeLine& b) { return a.d > b.d; });
    // a band is as tall as the nearer neighbouring line leaves it; the last reaches no lower than the bottom
    QList<int> near;
    for (int i = 0; i < lines.size(); ++i) if (!lines[i].whole) near << i;
    for (int n = 0; n < near.size(); ++n) {
        EdgeLine& e = lines[near[n]];
        if (e.fit) continue;
        double h = n == near.size() - 1 ? 2 * e.d : qInf();
        if (n > 0 && lines[near[n - 1]].d - e.d > 0) h = std::min(h, lines[near[n - 1]].d - e.d);
        if (n + 1 < near.size() && e.d - lines[near[n + 1]].d > 0) h = std::min(h, e.d - lines[near[n + 1]].d);
        e.h = std::isfinite(h) ? h : 2 * e.d;
        // whole-pixel edges: the bar's scale rounds every length, so a half would move the line
        const double twice = 2 * e.d;
        if (twice == std::floor(twice)) {
            const int odd = int(std::fmod(twice, 2.0) != 0);
            e.h = std::max<double>(2 - odd, 2 * std::floor((e.h - odd) / 2) + odd);
        }
        e.top = e.d + e.h / 2; e.bottom = e.d - e.h / 2;
        // a line below the bottom (padTop past the row's height): its band stands on the bottom
        if (e.bottom < 0) { e.top -= e.bottom; e.d -= e.bottom; e.bottom = 0; }
    }
    // a band inside a panel's span, with the panel row's pads, is drawn in the panel when it is its row's only one
    for (int p = 0; p < panels.size(); ++p) {
        if (!panels[p].alone) continue;
        double top = -qInf(), bottom = qInf();
        for (const EdgeLine& e : std::as_const(lines))
            if (e.panel == p) { top = std::max(top, e.top); bottom = std::min(bottom, e.bottom); }
        for (EdgeLine& e : lines)
            if (e.panel < 0 && e.d > bottom && e.d < top && e.padL == panels[p].rowL && e.padR == panels[p].rowR) {
                e.panel = p;
                e.padL -= panels[p].rowL + panels[p].padL;
                e.padR -= panels[p].rowR + panels[p].padR;
            }
    }
    QList<Placed> run;
    QList<bool> done(groups, false);
    for (const EdgeLine& e : std::as_const(lines)) {
        if (e.panel < 0) { run << Placed{e.top, e.bottom, bandOf(e)}; continue; }
        const int g = panels[e.panel].group;
        if (done[g]) continue;
        done[g] = true;
        // each panel's bands, and the span of the row's panels together
        QList<int> members;
        QList<QList<Placed>> ins;
        double top = -qInf(), bottom = qInf();
        for (int m = 0; m < panels.size(); ++m) {
            if (panels[m].group != g) continue;
            QList<Placed> in;
            for (const EdgeLine& x : std::as_const(lines)) if (x.panel == m) in << Placed{x.top, x.bottom, bandOf(x)};
            if (in.isEmpty()) continue;
            top = std::max(top, in.first().top); bottom = std::min(bottom, in.last().bottom);
            members << m; ins << in;
        }
        QJsonArray boxes;
        for (int i = 0; i < members.size(); ++i) {
            const FullPanel& p = panels[members[i]];
            QJsonObject box = stackCell(p.cell);
            if (p.alone) {
                box.remove(QLatin1String("weight"));
                box.remove(QLatin1String("height"));
                box["width"] = "fill";
            }
            box["dir"] = "down";
            if (p.cell.contains("pad") || p.cell.contains("padTop")) box["padTop"] = 0;
            if (p.cell.contains("pad") || p.cell.contains("padBottom")) box["padBottom"] = 0;
            // one of several: the row's span tall, its bands on their lines
            if (!p.alone) { box["justify"] = "end"; box["padBottom"] = ins[i].last().bottom - bottom; }
            // its look still reaches the bar's top and bottom
            const double inset = numOf(p.cell, "inset", 0);
            box["insetTop"] = numOf(p.cell, "insetTop", inset) - (docH - top);
            box["insetBottom"] = numOf(p.cell, "insetBottom", inset) - bottom;
            box["items"] = downRun(ins[i]);
            boxes << box;
        }
        const FullPanel& p = panels[e.panel];
        const QJsonObject band{{"type", "panel"}, {"dir", "across"}, {"gap", numOf(p.row, "gap", 8)},
                               {"padLeft", p.rowL}, {"padRight", p.rowR}, {"height", top - bottom},
                               {"items", boxes}};
        run << Placed{top, bottom, band};
    }
    // top to bottom by where each band starts: a band the bar's height comes first, under the rest
    std::stable_sort(run.begin(), run.end(), [](const Placed& a, const Placed& b) { return a.top > b.top; });
    return QJsonObject{{"type", "panel"}, {"dir", "down"}, {"padBottom", run.isEmpty() ? 0 : std::max(0.0, run.last().bottom)},
                       {"items", downRun(run)}};
}

// a level's rows as items: stacked rows across, its edge rows one group on the bottom
static QJsonArray levelItems(const QJsonArray& rows, bool root, double levelL, double levelR, double docH) {
    QJsonArray items;
    QList<QJsonObject> edges;
    for (const QJsonValue& v : rows) {
        const QJsonObject r = v.toObject();
        if (isEdgeRow(r)) edges << r;
        else items << acrossRow(r, root, levelL, levelR);
    }
    if (edges.isEmpty()) return items;
    QJsonObject group = edgeGroup(edges, levelL, levelR, root ? docH : 0);
    if (root) {
        // the bar's whole height, as an edge row was: its mask is the window's corners
        group["reach"] = "bottom"; group["height"] = "fill"; group["justify"] = "end";
    } else if (!items.isEmpty()) {
        items << QJsonObject{{"type", "spacer"}, {"height", "fill"}};
    }
    items << group;
    return items;
}

// a panel's rows: one row is the panel across, several stack down
static void stackPanelRows(QJsonObject& p) {
    const QJsonArray rows = p.take(QLatin1String("rows")).toArray();
    const QJsonValue rowGap = p.take(QLatin1String("rowGap"));
    p["items"] = QJsonArray{};
    if (rows.isEmpty()) return;
    const QJsonObject r0 = rows[0].toObject();
    if (rows.size() == 1 && !isEdgeRow(r0)) {
        const double pad = numOf(p, "pad", 0);
        p["dir"] = "across";
        p["gap"] = numOf(r0, "gap", 8);
        // a panel with a height of its own is that height, not its row's
        if (!p.contains("height"))
            p[onlyFills(r0.value(QLatin1String("cells")).toArray()) ? "height" : "maxH"] = numOf(r0, "height", 24) + numOf(p, "padTop", pad) + numOf(p, "padBottom", pad);
        const struct { const char* key; double add; } sides[] = {
            {"padLeft", ownSide(r0, "padLeft", 0)}, {"padRight", ownSide(r0, "padRight", 0)},
            {"padTop", rowPad(r0, "padTop")}, {"padBottom", rowPad(r0, "padBottom")} };
        for (const auto& s : sides) if (s.add != 0) p[QLatin1String(s.key)] = numOf(p, s.key, pad) + s.add;
        p["items"] = stackCells(r0.value(QLatin1String("cells")).toArray());
        return;
    }
    bool stacked = false;
    for (const QJsonValue& v : rows) stacked = stacked || !isEdgeRow(v.toObject());
    p["dir"] = "down";
    p["gap"] = rowGap.isDouble() ? rowGap.toDouble() : 4;
    if (!stacked) p["justify"] = "end";
    p["items"] = levelItems(rows, false, 0, 0, 0);
}

// a document's or a variant's rows and keys as the root container
static QJsonObject stackRoot(const QJsonObject& src, double docH) {
    const QJsonArray rows = src.value(QLatin1String("rows")).toArray();
    const double padL = numOf(src, "padLeft", numOf(src, "pad", 12)), padR = numOf(src, "padRight", numOf(src, "pad", 12));
    const bool vcenter = src.value(QLatin1String("vcenter")).toBool();
    const double vOffset = numOf(src, "vOffset", 0);
    QJsonObject o{{"padLeft", padL}, {"padRight", padR}};
    if (src.value(QLatin1String("top")).isDouble()) o["padTop"] = src.value(QLatin1String("top"));
    const QJsonObject r0 = rows.size() == 1 ? rows[0].toObject() : QJsonObject{};
    bool rowPads = false;
    for (const char* k : {"pad", "padLeft", "padRight", "padTop", "padBottom"}) rowPads = rowPads || r0.contains(QLatin1String(k));
    // one centred row is the bar itself
    if (rows.size() == 1 && !isEdgeRow(r0) && vcenter && vOffset == 0 && !rowPads) {
        o["dir"] = "across";
        o["gap"] = numOf(r0, "gap", 8);
        o["items"] = stackCells(r0.value(QLatin1String("cells")).toArray());
        return o;
    }
    o["dir"] = "down";
    o["gap"] = numOf(src, "rowGap", 4);
    if (vcenter) o["justify"] = "centre";
    if (vOffset != 0) o["offset"] = vOffset;
    o["items"] = levelItems(rows, true, padL, padR, docH);
    return o;
}

static const char* kRowsRootKeys[] = { "rows", "pad", "padLeft", "padRight", "rowGap", "top", "vcenter", "vOffset" };
// the root keys a variant may differ in, and their value when it does not set one
static const struct { const char* key; const char* none; } kStackRootKeys[] = {
    {"justify", "start"}, {"offset", nullptr}, {"padTop", nullptr} };

// a child's keys as format 13 names them, at any depth
static QJsonArray currentItems(const QJsonArray& items, QSet<QString>& ids, bool older);
// `from` moved to `to`; dropped when the child has its own `to`
static void fold(QJsonObject& c, const char* from, const char* to) {
    if (!c.contains(QLatin1String(from))) return;
    if (!c.contains(QLatin1String(to))) c[QLatin1String(to)] = c.value(QLatin1String(from));
    c.remove(QLatin1String(from));
}
static QJsonObject currentItem(QJsonObject c, QSet<QString>& ids, bool older) {
    // an id is unique in its tree: a later copy takes <id>#<n>, the first n free from 2
    const QString id = c.value(QLatin1String("id")).toString();
    if (!id.isEmpty()) {
        QString fresh = id;
        for (int n = 2; ids.contains(fresh); ++n) fresh = id.section(QLatin1Char('#'), 0, 0) + QLatin1Char('#') + QString::number(n);
        if (fresh != id) c[QLatin1String("id")] = fresh;
        ids.insert(fresh);
    }
    if (c.value(QLatin1String("items")).isArray()) c[QLatin1String("items")] = currentItems(c.value(QLatin1String("items")).toArray(), ids, older);
    if (!older) return c;
    // a leaf's box is width and height; a key's disc is discW and discH; a corner is corners
    const QString type = c.value(QLatin1String("type")).toString();
    if (type == QLatin1String("prev") || type == QLatin1String("play") || type == QLatin1String("playdisc") || type == QLatin1String("next")) {
        fold(c, "w", "discW");
        fold(c, "h", "discH");
    } else if (type == QLatin1String("spacer") || type == QLatin1String("volume") || type == QLatin1String("artist")) {
        fold(c, "w", "width");
    } else if (type == QLatin1String("scrub") || type == QLatin1String("thumb")) {
        fold(c, "w", "width");
        fold(c, "h", "height");
        fold(c, type == QLatin1String("thumb") ? "r" : "radius", "corners");
    }
    if (c.value(QLatin1String("reach")).toString() == QLatin1String("edges")) c[QLatin1String("reach")] = QStringLiteral("bottom");
    if (c.contains(QLatin1String("minWidth"))) {
        if (!c.contains(QLatin1String("hideUnder"))) c[QLatin1String("hideUnder")] = c.value(QLatin1String("minWidth"));
        c.remove(QLatin1String("minWidth"));
    }
    return c;
}
static QJsonArray currentItems(const QJsonArray& items, QSet<QString>& ids, bool older) {
    QJsonArray out;
    for (const QJsonValue& v : items) out << (v.isObject() ? QJsonValue(currentItem(v.toObject(), ids, older)) : v);
    return out;
}
// A stacked document as format 13 has it: the id and name are the file's, not
// the document's; an id is unique in its tree. An older one also takes the
// renames: Centre and its edits carry centreScrub; each child's keys as
// currentItem has them
static QJsonObject current(QJsonObject doc, bool older) {
    if (older && doc.value(QLatin1String("id")).toString() == QLatin1String("centre") && !doc.contains(QLatin1String("centreScrub")))
        doc[QLatin1String("centreScrub")] = QStringLiteral("auto");
    doc.remove(QLatin1String("id"));
    doc.remove(QLatin1String("name"));
    QSet<QString> ids;
    if (doc.value(QLatin1String("items")).isArray()) doc[QLatin1String("items")] = currentItems(doc.value(QLatin1String("items")).toArray(), ids, older);
    if (doc.value(QLatin1String("variants")).isArray()) {
        QJsonArray vs;
        for (const QJsonValue& v : doc.value(QLatin1String("variants")).toArray()) {
            QJsonObject o = v.toObject();
            QSet<QString> variantIds;   // a variant is a tree of its own
            if (o.value(QLatin1String("items")).isArray()) o[QLatin1String("items")] = currentItems(o.value(QLatin1String("items")).toArray(), variantIds, older);
            vs << o;
        }
        doc[QLatin1String("variants")] = vs;
    }
    return doc;
}
static QJsonObject stacked(const QJsonObject& doc);
QJsonObject stackLayout(const QJsonObject& doc, int format) {
    return current(stacked(doc), format < kLayoutFormat || doc.contains("rows"));
}
// format 12's lengths and weights; its QML read "30" as 30
static const char* kRowsNumberKeys[] = {
    "height", "gap", "rowGap", "pad", "padLeft", "padRight", "padTop", "padBottom", "top", "vOffset", "flex", "w", "h",
    "radius", "r", "roleTop", "roleRight", "roleBottom", "roleLeft", "backingPad", "backingRadius", "backingNeck",
    "backingDrop", "backingTail", "inset", "insetTop", "insetRight", "insetBottom", "insetLeft", "maxWidth", "minWidth",
    "size", "glyph", "dy", "corners" };
// every number written as a string, at any depth, as a number
static QJsonObject numbersRead(QJsonObject o) {
    for (const char* k : kRowsNumberKeys) {
        const QJsonValue v = o.value(QLatin1String(k));
        if (!v.isString()) continue;
        bool ok = false;
        const double n = v.toString().trimmed().toDouble(&ok);
        if (ok && std::isfinite(n)) o[QLatin1String(k)] = n;
    }
    for (const char* k : {"rows", "cells", "variants"}) {
        if (!o.value(QLatin1String(k)).isArray()) continue;
        QJsonArray a = o.value(QLatin1String(k)).toArray();
        for (qsizetype i = 0; i < a.size(); ++i) if (a[i].isObject()) a[i] = numbersRead(a[i].toObject());
        o[QLatin1String(k)] = a;
    }
    return o;
}
static QJsonObject stacked(const QJsonObject& doc) {
    if (!doc.contains("rows") && doc.contains("items")) return doc;
    const QJsonObject d = panelLayout(numbersRead(doc));
    QJsonObject out = d;
    for (const char* k : kRowsRootKeys) out.remove(QLatin1String(k));
    const double docH = numOf(d, "height", 77);
    const QJsonObject root = stackRoot(d, docH);
    for (auto it = root.begin(); it != root.end(); ++it) out[it.key()] = it.value();
    if (!d.contains("variants")) return out;
    QJsonArray vs;
    // the document's root keys reach a variant that does not set them
    const auto rootKeys = [&root](QJsonObject& o) {
        for (const auto& k : kStackRootKeys)
            if (root.contains(QLatin1String(k.key)) && !o.contains(QLatin1String(k.key)))
                o[QLatin1String(k.key)] = k.none ? QJsonValue(k.none) : QJsonValue(0);
    };
    for (const QJsonValue& vv : d.value(QLatin1String("variants")).toArray()) {
        const QJsonObject v = vv.toObject();
        if (!v.contains("rows") && v.contains("items")) { QJsonObject o = v; rootKeys(o); vs << o; continue; }
        // a variant draws with the document's pads, gaps and centring, its own rows, height and top
        QJsonObject src = d;
        src.remove(QLatin1String("variants"));
        for (const char* k : {"rows", "top"}) if (v.contains(QLatin1String(k))) src[QLatin1String(k)] = v.value(QLatin1String(k));
        const QJsonObject vr = stackRoot(src, numOf(v, "height", docH));
        QJsonObject o = v;
        for (const char* k : kRowsRootKeys) o.remove(QLatin1String(k));
        for (auto it = vr.begin(); it != vr.end(); ++it) o[it.key()] = it.value();
        rootKeys(o);
        vs << o;
    }
    out["variants"] = vs;
    return out;
}

// The parts a theme may carry, the format's list; ThemeStore's kThemeParts
// must say the same, and tst_themekeys checks that it does
QStringList partKinds() {
    return {"palette", "window", "type", "surfaces", "transparency", "behaviour", "size", "background", "controls", "glyphs", "player", "insets", "startup"};
}
static bool hasOwnPart(const QJsonObject& theme, const QString& part, const QMap<QString, QStringList>& keysOfPart) {
    if (part == QLatin1String("palette")) return !theme["palette"].toObject().isEmpty();
    const QJsonObject s = theme["settings"].toObject();
    for (const QString& k : keysOfPart.value(part)) if (s.contains(k)) return true;
    return false;
}
QStringList partsOf(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                    const std::function<QJsonObject(const QString&)>& lookup) {
    QStringList out;
    const QJsonObject ptrs = theme["parts"].toObject();
    for (const QString& part : partKinds()) {
        if (hasOwnPart(theme, part, keysOfPart)) { out << part; continue; }
        const QString from = ptrs[part].toString();
        if (!from.isEmpty() && hasOwnPart(lookup(from), part, keysOfPart)) out << part;   // a pointer to a part that is there
    }
    return out;
}
QJsonObject resolvedSettings(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                             const std::function<QJsonObject(const QString&)>& lookup) {
    QJsonObject s = theme["settings"].toObject();
    const QJsonObject ptrs = theme["parts"].toObject();
    for (auto it = ptrs.constBegin(); it != ptrs.constEnd(); ++it) {
        if (it.key() == QLatin1String("palette") || hasOwnPart(theme, it.key(), keysOfPart)) continue;
        const QJsonObject other = lookup(it.value().toString())["settings"].toObject();
        for (const QString& k : keysOfPart.value(it.key())) if (other.contains(k)) s[k] = other[k];
    }
    return s;
}
QJsonObject resolvedPalette(const QJsonObject& theme, const std::function<QJsonObject(const QString&)>& lookup) {
    const QJsonObject own = theme["palette"].toObject();
    if (!own.isEmpty()) return own;
    const QString from = theme["parts"].toObject()["palette"].toString();
    return from.isEmpty() ? own : lookup(from)["palette"].toObject();
}


// ---- SVG -> a glyph entry ------------------------------------------------
// melo's glyphs are path data in a square viewBox, drawn either all-filled or
// all-stroked (Glyph.qml gives every subpath the same brush). An imported SVG
// is folded into that shape, or refused with an error naming what could not
// be reduced.

static QString num(double v) {
    return QString::number(v, 'g', 10);
}
static void numbersIn(const QString& s, QList<double>& out, bool* ok) {
    static const QRegularExpression rx(QStringLiteral("[-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:[eE][-+]?\\d+)?"));
    auto it = rx.globalMatch(s);
    while (it.hasNext()) out << it.next().captured(0).toDouble();
    if (out.isEmpty()) *ok = false;
}
// how many numbers each path command takes; -1 is not a command
static int argCount(QChar c) {
    switch (c.toUpper().toLatin1()) {
    case 'M': case 'L': case 'T': return 2;
    case 'H': case 'V': return 1;
    case 'C': return 6;
    case 'S': case 'Q': return 4;
    case 'A': return 7;
    case 'Z': return 0;
    }
    return -1;
}
static bool tokenizeD(const QString& d, QStringList& out) {
    static const QRegularExpression rx(QStringLiteral("[-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:[eE][-+]?\\d+)?"));
    int i = 0;
    while (i < d.size()) {
        const QChar c = d.at(i);
        if (c.isSpace() || c == QLatin1Char(',')) { ++i; continue; }
        if (c.isLetter()) { out << QString(c); ++i; continue; }
        const auto m = rx.match(d, i, QRegularExpression::NormalMatch,
                                 QRegularExpression::AnchorAtOffsetMatchOption);
        if (!m.hasMatch() || m.capturedLength(0) == 0) return false;
        out << m.captured(0);
        i += m.capturedLength(0);
    }
    return true;
}
// A translate folded into the path itself. Only absolute coordinates move —
// a relative command is already a delta — except the leading `m`, which the
// spec says starts at the origin like `M` does.
static QString shiftD(const QString& d, double dx, double dy, bool* ok) {
    QStringList tok;
    if (!tokenizeD(d, tok)) { *ok = false; return {}; }
    if (dx == 0 && dy == 0) return d;
    QStringList out;
    int i = 0;
    bool leading = true;
    while (i < tok.size()) {
        QChar cmd = tok[i].at(0);
        if (!cmd.isLetter()) { *ok = false; return {}; }
        const int n = argCount(cmd);
        if (n < 0) { *ok = false; return {}; }
        out << tok[i];
        ++i;
        bool firstGroup = true;
        while (n > 0 && i + n <= tok.size() && !tok[i].at(0).isLetter()) {
            QList<double> v;
            for (int k = 0; k < n; ++k) v << tok[i + k].toDouble();
            const bool move = cmd.isUpper() || (leading && firstGroup && cmd == QLatin1Char('m'));
            if (move) {
                const QChar u = cmd.toUpper();
                if (u == QLatin1Char('H')) v[0] += dx;
                else if (u == QLatin1Char('V')) v[0] += dy;
                else if (u == QLatin1Char('A')) { v[5] += dx; v[6] += dy; }
                else for (int k = 0; k + 1 < n; k += 2) { v[k] += dx; v[k + 1] += dy; }
            }
            for (double x : std::as_const(v)) out << num(x);
            i += n;
            firstGroup = false;
            leading = false;
        }
        leading = false;
    }
    return out.join(QLatin1Char(' '));
}

// the one transform shape that can be folded without a matrix
static bool translateOf(const QString& t, double* dx, double* dy) {
    static const QRegularExpression re(
        QStringLiteral("^\\s*translate\\s*\\(\\s*([-+0-9.eE]+)(?:[\\s,]+([-+0-9.eE]+))?\\s*\\)\\s*$"));
    const auto m = re.match(t);
    if (!m.hasMatch()) return false;
    *dx = m.captured(1).toDouble();
    *dy = m.captured(2).isEmpty() ? 0.0 : m.captured(2).toDouble();
    return true;
}

namespace {
struct SvgFrame {
    QString fill, strokeWidth;
    double dx = 0, dy = 0;
};
// a presentation attribute, or the same property out of `style`
QString styleProp(const QString& style, const QString& prop) {
    const QRegularExpression re(QStringLiteral("(?:^|;)\\s*") + prop
                                + QStringLiteral("\\s*:\\s*([^;]+)"));
    const auto m = re.match(style);
    return m.hasMatch() ? m.captured(1).trimmed() : QString();
}
}  // namespace

QJsonObject importGlyphSvg(const QByteArray& svg) {
    auto no = [](const QString& why) {
        return QJsonObject{{"ok", false}, {"error", why}};
    };
    QXmlStreamReader r(svg);
    QList<SvgFrame> stack;
    QStringList paths;
    double vb = 0;
    bool haveBox = false, fill = true, haveBrush = false;
    QString sw;

    while (!r.atEnd()) {
        const auto t = r.readNext();
        if (t == QXmlStreamReader::EndElement) {
            if (!stack.isEmpty()) stack.removeLast();
            continue;
        }
        if (t != QXmlStreamReader::StartElement) continue;

        const auto a = r.attributes();
        const QString style = a.value(QLatin1String("style")).toString();
        SvgFrame f = stack.isEmpty() ? SvgFrame{} : stack.last();
        auto prop = [&](const char* name) {
            const QString s = styleProp(style, QLatin1String(name));
            return s.isEmpty() ? a.value(QLatin1String(name)).toString() : s;
        };
        if (!prop("fill").isEmpty()) f.fill = prop("fill");
        if (!prop("stroke-width").isEmpty()) f.strokeWidth = prop("stroke-width");
        const QString tr = a.value(QLatin1String("transform")).toString();
        if (!tr.isEmpty()) {
            double dx = 0, dy = 0;
            if (!translateOf(tr, &dx, &dy))
                return no(QStringLiteral("transform \"%1\" is not a translate").arg(tr.trimmed()));
            f.dx += dx;
            f.dy += dy;
        }
        stack << f;

        const QString el = r.name().toString();
        if (el == QLatin1String("svg")) {
            // A viewBox with a non-zero origin IS a translate of its content,
            // so it folds the same way and the entry keeps a plain square box.
            QList<double> box;
            bool okBox = true;
            numbersIn(a.value(QLatin1String("viewBox")).toString(), box, &okBox);
            if (okBox && box.size() == 4) {
                stack.last().dx -= box[0];
                stack.last().dy -= box[1];
                vb = qMax(box[2], box[3]);
                haveBox = true;
            } else {
                QList<double> w, h;
                bool okW = true, okH = true;
                numbersIn(a.value(QLatin1String("width")).toString(), w, &okW);
                numbersIn(a.value(QLatin1String("height")).toString(), h, &okH);
                if (okW && okH && !w.isEmpty() && !h.isEmpty()) {
                    vb = qMax(w[0], h[0]);
                    haveBox = true;
                }
            }
            continue;
        }

        const SvgFrame& c = stack.last();
        bool ok = true;
        QString d;
        auto nums = [&](const char* name, double dflt) {
            const QString s = a.value(QLatin1String(name)).toString();
            return s.isEmpty() ? dflt : s.toDouble();
        };
        if (el == QLatin1String("path")) {
            d = shiftD(a.value(QLatin1String("d")).toString(), c.dx, c.dy, &ok);
            if (!ok) return no(QStringLiteral("path data could not be read"));
            if (d.trimmed().isEmpty()) continue;
        } else if (el == QLatin1String("rect")) {
            const double x = nums("x", 0) + c.dx, y = nums("y", 0) + c.dy;
            const double w = nums("width", 0), h = nums("height", 0);
            if (w <= 0 || h <= 0) continue;
            double rx = nums("rx", -1), ry = nums("ry", -1);
            if (rx < 0) rx = qMax(ry, 0.0);
            if (ry < 0) ry = rx;
            rx = qMin(rx, w / 2); ry = qMin(ry, h / 2);
            if (rx <= 0 || ry <= 0) {
                d = QStringLiteral("M%1 %2H%3V%4H%1Z").arg(num(x), num(y), num(x + w), num(y + h));
            } else {
                const QString arc = QStringLiteral("A%1 %2 0 0 1 ").arg(num(rx), num(ry));
                d = QStringLiteral("M%1 %2H%3").arg(num(x + rx), num(y), num(x + w - rx))
                    + arc + QStringLiteral("%1 %2").arg(num(x + w), num(y + ry))
                    + QStringLiteral("V%1").arg(num(y + h - ry))
                    + arc + QStringLiteral("%1 %2").arg(num(x + w - rx), num(y + h))
                    + QStringLiteral("H%1").arg(num(x + rx))
                    + arc + QStringLiteral("%1 %2").arg(num(x), num(y + h - ry))
                    + QStringLiteral("V%1").arg(num(y + ry))
                    + arc + QStringLiteral("%1 %2Z").arg(num(x + rx), num(y));
            }
        } else if (el == QLatin1String("circle") || el == QLatin1String("ellipse")) {
            const double cx = nums("cx", 0) + c.dx, cy = nums("cy", 0) + c.dy;
            const double rx = el == QLatin1String("circle") ? nums("r", 0) : nums("rx", 0);
            const double ry = el == QLatin1String("circle") ? nums("r", 0) : nums("ry", 0);
            if (rx <= 0 || ry <= 0) continue;
            // two half arcs: one arc cannot close on its own start point
            d = QStringLiteral("M%1 %2A%3 %4 0 1 0 %5 %2A%3 %4 0 1 0 %1 %2Z")
                    .arg(num(cx - rx), num(cy), num(rx), num(ry), num(cx + rx));
        } else if (el == QLatin1String("polygon") || el == QLatin1String("polyline")) {
            QList<double> pts;
            bool okPts = true;
            numbersIn(a.value(QLatin1String("points")).toString(), pts, &okPts);
            if (!okPts || pts.size() < 4 || pts.size() % 2)
                return no(QStringLiteral("<%1> has no usable points").arg(el));
            for (int k = 0; k < pts.size(); k += 2)
                d += QStringLiteral("%1%2 %3").arg(k ? QStringLiteral("L") : QStringLiteral("M"),
                                                   num(pts[k] + c.dx), num(pts[k + 1] + c.dy));
            if (el == QLatin1String("polygon")) d += QStringLiteral("Z");
        } else if (el == QLatin1String("line")) {
            d = QStringLiteral("M%1 %2L%3 %4").arg(num(nums("x1", 0) + c.dx), num(nums("y1", 0) + c.dy),
                                                   num(nums("x2", 0) + c.dx), num(nums("y2", 0) + c.dy));
        } else {
            continue;   // <g>, <defs>, <title>: containers and furniture
        }

        // The first shape says how the whole glyph is painted, because
        // Glyph.qml gives every subpath one brush. fill:none means stroked.
        if (!haveBrush) {
            fill = c.fill != QLatin1String("none");
            sw = c.strokeWidth;
            haveBrush = true;
        }
        paths << d;
    }
    if (r.hasError()) return no(r.errorString());
    if (!haveBox) return no(QStringLiteral("no viewBox and no width/height"));
    if (paths.isEmpty()) return no(QStringLiteral("no path, rect, circle, polygon, polyline or line"));
    // Glyph.qml draws nine subpaths; a tenth would be dropped in silence
    if (paths.size() > 9)
        return no(QStringLiteral("%1 paths — a glyph draws at most 9").arg(paths.size()));

    QJsonArray arr;
    for (const QString& d : std::as_const(paths)) arr << d;
    QJsonObject entry{{"vb", vb}, {"ink", vb}, {"fill", fill}, {"paths", arr}};
    if (!fill && !sw.isEmpty()) entry["sw"] = sw.toDouble();
    return QJsonObject{{"ok", true}, {"entry", entry}};
}

QJsonObject importGlyphFile(const QString& localPath, const QByteArray& bytes) {
    if (localPath.endsWith(QLatin1String(".svg"), Qt::CaseInsensitive)) {
        const QJsonObject r = importGlyphSvg(bytes);
        if (r["ok"].toBool()) return r;
    }
    const QJsonObject entry{{"image", QUrl::fromLocalFile(localPath).toString()}};
    return QJsonObject{{"ok", true}, {"entry", entry}};
}

}  // namespace ThemeFormat
