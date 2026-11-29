// The kind tree, greys and tints, and the resolver that turns a raw tree into
// the palette QML reads. docs/theme-format.md has the format.
#include <QRegularExpression>
#include "ThemeFormat.h"
#include <algorithm>
#include <cmath>
#include <QJsonArray>
#include <QSet>

namespace ThemeFormat {

// ---- the role tree (src/qml/style/roles.js) ----------------------------------------
struct RoleRow { const char *id, *parent, *type, *state, *label, *def, *follows; bool floating, group; };
static const RoleRow kRoles[] = {
#include "ThemeRoles.inc"
};

struct Tables {
    QHash<QString, const RoleRow*> row;
    QHash<QString, QString> nodeOf, idOf;          // id -> dotted name and back
    QHash<QString, QStringList> chain;
    QHash<QString, QString> stateNode;             // "<part>:<state>" -> id
    QStringList roles, groups;
};
static QString nameOf(const QHash<QString, const RoleRow*>& row, const QString& id) {
    const RoleRow* r = row.value(id);
    if (!r) return {};
    if (r->group) return id;
    const QString up = nameOf(row, QLatin1String(r->parent));
    return *r->state ? up + QLatin1Char(':') + QLatin1String(r->state) : up + QLatin1Char('.') + QLatin1String(r->label);
}
// An unset node draws from its chain: a state from its part at rest, then the same state of
// the part's parent, then that parent at rest, and so on up; press tries hover first. A node
// that follows another draws that node's chain.
static QStringList chainOf(const Tables& t, const QString& id) {
    QStringList out, carried;
    const auto add = [&out](const QString& n) { if (!n.isEmpty() && !out.contains(n)) out << n; };
    const RoleRow* r = t.row.value(id);
    if (!r) return out;
    add(id);
    if (*r->follows) return out + chainOf(t, QLatin1String(r->follows));
    QString part = id;
    if (*r->state) {
        carried << QLatin1String(r->state);
        if (carried.first() == QLatin1String("press")) carried << QStringLiteral("hover");
        part = QLatin1String(r->parent);
        for (const QString& st : std::as_const(carried)) add(t.stateNode.value(part + QLatin1Char(':') + st));
        add(part);
    }
    for (int guard = 0; guard < 32; ++guard) {
        const RoleRow* p = t.row.value(part);
        if (!p || !*p->parent) break;
        const QString up = QLatin1String(p->parent);
        for (const QString& st : std::as_const(carried)) add(t.stateNode.value(up + QLatin1Char(':') + st));
        add(up);
        part = up;
    }
    return out;
}
static const Tables& tables() {
    static const Tables t = [] {
        Tables o;
        for (const RoleRow& r : kRoles) {
            const QString id = QLatin1String(r.id);
            o.row[id] = &r;
            (r.group ? o.groups : o.roles) << id;
            if (*r.state) o.stateNode[QLatin1String(r.parent) + QLatin1Char(':') + QLatin1String(r.state)] = id;
        }
        for (const RoleRow& r : kRoles) {
            const QString id = QLatin1String(r.id), name = nameOf(o.row, id);
            o.nodeOf[id] = name;
            o.idOf[name] = id;
        }
        for (const RoleRow& r : kRoles) o.chain[QLatin1String(r.id)] = chainOf(o, QLatin1String(r.id));
        return o;
    }();
    return t;
}
static bool isGroup(const QString& k) { const RoleRow* r = tables().row.value(k); return r && r->group; }

QString nodeOf(const QString& r) {
    const Tables& t = tables();
    if (t.nodeOf.contains(r)) return t.nodeOf[r];
    return t.idOf.contains(r) ? r : QString();
}
QString legacyOf(const QString& node) {
    if (isGroup(node)) return {};
    const QString id = canonicalKey(node);
    return tables().row.contains(id) ? id : QString();
}
static const QHash<QString, QString>& legacyNodeIds();
QString canonicalKey(const QString& x) {
    const Tables& t = tables();
    if (t.row.contains(x)) return x;
    const auto it = t.idOf.constFind(x);
    if (it != t.idOf.constEnd()) return *it;
    // "Accent" is the group now; every other name of formats 11 to 13 is its role
    return legacyNodeIds().value(x, x);
}
QStringList legacyRoles() { return tables().roles; }
QString roleParent(const QString& id) { const RoleRow* r = tables().row.value(id); return r ? QLatin1String(r->parent) : QString(); }
QString roleType(const QString& id) { const RoleRow* r = tables().row.value(id); return r ? QLatin1String(r->type) : QString(); }
QString roleDefault(const QString& id) {
    for (const QString& k : kindChain(id)) { const RoleRow* r = tables().row.value(k); if (r && *r->def) return QLatin1String(r->def); }
    return {};
}
QJsonObject nodeParents() {
    QJsonObject out;
    const Tables& t = tables();
    for (const RoleRow& r : kRoles) out[t.nodeOf[QLatin1String(r.id)]] = t.nodeOf.value(QLatin1String(r.parent));
    return out;
}
QStringList kindChain(const QString& x) { return tables().chain.value(canonicalKey(x)); }
// A part's chain. A toggle's and a slider's ::edge is the part's own: it stops there, so
// button's or Knob's edge never rings them.
static QStringList stopEdge(QStringList c, const QString& part) {
    static const QSet<QString> stops{QStringLiteral("toggleOff"), QStringLiteral("toggleOn"),
                                     QStringLiteral("sliderTrack"), QStringLiteral("sliderKnob")};
    if (part != QLatin1String("edge")) return c;
    for (int i = 0; i < c.size(); ++i)
        if (stops.contains(c[i])) return c.mid(0, i + 1);
    return c;
}
// the header rule is drawn only where the palette names it: no group or parent fills it in
static bool ownOnly(const QString& r) { return r == QLatin1String("headerRule"); }
static QStringList partChain(const QString& x, const QString& part) {
    const QStringList c = kindChain(x);
    return part.isEmpty() && !c.isEmpty() && ownOnly(c.first()) ? c.mid(0, 1) : stopEdge(c, part);
}
QJsonArray roleTable() {
    QJsonArray out;
    const Tables& t = tables();
    for (const RoleRow& r : kRoles) {
        const QString id = QLatin1String(r.id);
        out.append(QJsonObject{{"id", id}, {"parent", QLatin1String(r.parent)}, {"type", QLatin1String(r.type)},
                               {"state", QLatin1String(r.state)}, {"label", QLatin1String(r.label)},
                               {"default", QLatin1String(r.def)}, {"floating", r.floating}, {"group", r.group},
                               {"node", t.nodeOf[id]}, {"chain", QJsonArray::fromStringList(t.chain[id])}});
    }
    return out;
}
bool isSurfaceRole(const QString& key) { return roleType(key) == QLatin1String("surface"); }
bool isFloatingRole(const QString& key) { const RoleRow* r = tables().row.value(key); return r && r->floating; }
QStringList surfaceRoles() {
    QStringList out;
    for (const QString& r : tables().roles) if (isSurfaceRole(r)) out << r;
    return out;
}
QStringList scopeNames() {
    return {"window", "mini", "title", "header", "tabs", "page", "pageHeader", "card", "row", "player",
            "queue", "panel", "dialog", "menu", "toast", "tooltip", "settings", "eq", "picker",
            "queueWindow", "visWindow", "videoWindow", "onboarding", "notes", "tags", "flyout", "effect",
            "home", "library", "search", "playlist", "np", "channel", "subs"};
}
Selector parseSelector(const QString& k) {
    Selector s;
    QString rest = k;
    const int at = rest.lastIndexOf('@');
    if (at >= 0) { s.scope = rest.mid(at + 1); rest = rest.left(at); }
    const int pp = rest.indexOf(QLatin1String("::"));
    if (pp >= 0) { s.part = rest.mid(pp + 2); rest = rest.left(pp); }
    s.key = rest.isEmpty() ? QString() : canonicalKey(rest);
    return s;
}
QString selectorKey(const QString& key, const QString& part, const QString& scope) {
    QString k = key.isEmpty() ? QString() : canonicalKey(key);
    if (!part.isEmpty()) k += QLatin1String("::") + part;
    if (!scope.isEmpty()) k += QLatin1Char('@') + scope;
    return k;
}
QString roleClass(const QString& role) {
    const QStringList ch = kindChain(role);
    const QString root = ch.isEmpty() ? QString() : ch.last();
    if (root == QLatin1String("Ink")) return QStringLiteral("Text");
    if (root == QLatin1String("Line")) return QStringLiteral("Lines");
    if (root == QLatin1String("Knob")) return QStringLiteral("Knobs");
    if (root == QLatin1String("Accent")) return QStringLiteral("Accent");
    return QStringLiteral("Surfaces");
}

// ---- colour --------------------------------------------------------------------
Rgb parseHex(const QString& in) {
    Rgb c;
    const QString s = in.trimmed();
    if (!s.startsWith('#') || (s.size() != 4 && s.size() != 7 && s.size() != 9)) return c;
    for (int i = 1; i < s.size(); ++i) if (!isxdigit(s[i].toLatin1())) return c;
    auto hx = [&](int i, int n) { const int v = s.mid(i, n).toInt(nullptr, 16); return n == 1 ? v * 17 : v; };
    int a = 255, r, g, b;
    if (s.size() == 4) { r = hx(1, 1); g = hx(2, 1); b = hx(3, 1); }
    else if (s.size() == 7) { r = hx(1, 2); g = hx(3, 2); b = hx(5, 2); }
    else { a = hx(1, 2); r = hx(3, 2); g = hx(5, 2); b = hx(7, 2); }
    c.r = r / 255.0; c.g = g / 255.0; c.b = b / 255.0; c.a = a / 255.0; c.ok = true;
    return c;
}
static int byte(double v) { return std::clamp(int(std::lround(v * 255.0)), 0, 255); }
QString toHex(const Rgb& c) {
    auto h2 = [](int v) { return QStringLiteral("%1").arg(v, 2, 16, QLatin1Char('0')); };
    const QString rgb = h2(byte(c.r)) + h2(byte(c.g)) + h2(byte(c.b));
    return byte(c.a) < 255 ? QLatin1Char('#') + h2(byte(c.a)) + rgb : QLatin1Char('#') + rgb;
}
static double toLin(double c) { return c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4); }
static double toEnc(double c) {
    c = std::clamp(c, 0.0, 1.0);
    return c <= 0.0031308 ? c * 12.92 : 1.055 * std::pow(c, 1.0 / 2.4) - 0.055;
}
struct Lab { double L, a, b; };
static Lab linToLab(double r, double g, double b) {
    const double l = std::cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const double m = std::cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const double s = std::cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return { 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
             1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
             0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s };
}
static void labToLin(const Lab& c, double& r, double& g, double& b) {
    const double l_ = c.L + 0.3963377774 * c.a + 0.2158037573 * c.b;
    const double m_ = c.L - 0.1055613458 * c.a - 0.0638541728 * c.b;
    const double s_ = c.L - 0.0894841775 * c.a - 1.2914855480 * c.b;
    const double l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
}
static double lumY(double r, double g, double b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
static Lab labOf(const Rgb& c) { return linToLab(toLin(c.r), toLin(c.g), toLin(c.b)); }

double greyOf(const Rgb& c) { return std::cbrt(lumY(toLin(c.r), toLin(c.g), toLin(c.b))); }
static bool inGamut(double r, double g, double b) {
    const double e = 1e-7;
    return r >= -e && g >= -e && b >= -e && r <= 1 + e && g <= 1 + e && b <= 1 + e;
}
double cmax(double L, double da, double db) {
    if (L <= 0 || L >= 1) return 0;
    double lo = 0, hi = 0.5;
    for (int i = 0; i < 22; ++i) {
        const double mid = (lo + hi) / 2;
        double r, g, b;
        labToLin({L, mid * da, mid * db}, r, g, b);
        (inGamut(r, g, b) ? lo : hi) = mid;
    }
    return lo;
}
double deltaE(const Rgb& x, const Rgb& y) {
    const Lab a = labOf(x), b = labOf(y);
    return std::sqrt((a.L - b.L) * (a.L - b.L) + (a.a - b.a) * (a.a - b.a) + (a.b - b.b) * (a.b - b.b));
}

// ---- tints -------------------------------------------------------------------------
static constexpr double kPi = 3.14159265358979323846;
Lch lchOf(const Rgb& c) {
    const Lab l = labOf(c);
    const double C = std::hypot(l.a, l.b);
    double h = std::atan2(l.b, l.a) * 180 / kPi;
    if (h < 0) h += 360;
    return {l.L, C, h};
}
// keeps L and hue; a chroma past sRGB comes down to the edge
Rgb fromLch(const Lch& c, double alpha) {
    const double L = std::clamp(c.L, 0.0, 1.0);
    const double hr = c.h * kPi / 180, da = std::cos(hr), db = std::sin(hr);
    double C = std::max(0.0, c.C), r, g, b;
    labToLin({L, C * da, C * db}, r, g, b);
    if (!inGamut(r, g, b)) {
        C = std::min(C, cmax(L, da, db));
        labToLin({L, C * da, C * db}, r, g, b);
    }
    Rgb out{toEnc(r), toEnc(g), toEnc(b), alpha, true};
    return out;
}
static double wrap180(double d) {
    while (d > 180) d -= 360;
    while (d <= -180) d += 360;
    return d;
}
Lch shifted(const TintDef& t) {
    Lch c = lchOf(t.colour);
    c.L += t.shiftL;
    c.C *= t.shiftC;
    c.h = t.hueSet ? std::fmod(t.shiftH + 360, 360) : std::fmod(c.h + t.shiftH + 360, 360);
    return c;
}
// Set is a hue laid over the places, not a new tint: refs are kept against the
// tint as Shift with no hue turn, so going back to Shift restores every place
static TintDef unset(const TintDef& t) {
    if (!t.hueSet) return t;
    TintDef u = t;
    u.hueSet = false;
    u.shiftH = 0;
    return u;
}
QJsonObject placeRef(const Rgb& place, const TintDef& tint, const QString& id) {
    const TintDef t = unset(tint);
    const Lch p = lchOf(place), tc = shifted(t);
    QJsonObject r{{"id", id}, {"l", p.L - tc.L}};
    if (tc.C >= kGreyTint) {
        r["c"] = p.C / tc.C;
        r["h"] = p.C < 1e-4 ? 0.0 : wrap180(p.h - tc.h);
    } else {
        // a grey tint has no hue to be relative to: chroma as an offset from the
        // unshifted tint, hue as it is; both before the tint's shift, which
        // placeColour applies to the place itself
        const double base = lchOf(t.colour).C;
        r["dc"] = (std::abs(t.shiftC) < 1e-6 ? p.C : p.C / t.shiftC) - base;
        r["hue"] = std::fmod(p.h - t.shiftH + 720, 360);
    }
    // alpha as colour: the place's own over the tint's, so it looks the same; at most 1 (it then
    // draws at the tint's), and against a tint at 0 its own alpha (it draws nothing until the tint rises)
    if (t.colour.ok && t.colour.a < 1) r["a"] = t.colour.a <= 0 ? place.a : std::min(1.0, place.a / t.colour.a);
    return r;
}
Rgb placeColour(const QJsonObject& ref, const TintDef& tint, double alpha) {
    // a ref's own `a` is the slot's alpha, over the colour's; the tint's alpha scales it
    if (ref.value("a").isDouble()) alpha = std::clamp(ref.value("a").toDouble(), 0.0, 1.0);
    alpha *= tint.colour.ok ? tint.colour.a : 1;
    if (tint.hueSet) {
        // the place as Shift draws it, at the set hue; a grey stays grey
        Lch p = lchOf(placeColour(ref, unset(tint), alpha));
        if (p.C >= kGreyPlace) p.h = std::fmod(tint.shiftH + 360, 360);
        return fromLch(p, alpha);
    }
    const TintDef& t = tint;
    const Lch tc = shifted(t);
    Lch p{tc.L + ref.value("l").toDouble(), 0, 0};
    if (ref.contains("c")) {
        p.C = tc.C * ref.value("c").toDouble();
        p.h = std::fmod(tc.h + ref.value("h").toDouble() + 360, 360);
    } else if (tc.C >= kGreyTint) {
        // the tint has taken a hue since: the place takes it
        p.C = std::max(0.0, tc.C + ref.value("dc").toDouble());
        p.h = tc.h;
    } else {
        // still grey: the tint's chroma and hue shift move the place itself
        p.C = std::max(0.0, (lchOf(t.colour).C + ref.value("dc").toDouble()) * t.shiftC);
        p.h = std::fmod(ref.value("hue").toDouble() + t.shiftH + 720, 360);
    }
    return fromLch(p, alpha);
}
bool isDesktopColour(const QString& v) {
    return v == QLatin1String("systemaccent")
        || (v.startsWith(QLatin1String("systemaccent:")) && parseHex(v.mid(13)).ok)
        || (v.startsWith(QLatin1String("system:")) && v.size() > 7);
}
QString desktopKind(const QString& v) {
    if (!isDesktopColour(v)) return {};
    return v.startsWith(QLatin1String("systemaccent")) ? QStringLiteral("systemaccent") : v;
}
QString desktopRoleName(const QString& role) {
    static const QHash<QString, QString> names{
        {"accent", "Accent"}, {"accentHover", "Accent hover"}, {"window", "Window"}, {"base", "Base"},
        {"elevated", "Elevated"}, {"overlay", "Overlay"}, {"hover", "Hover"}, {"selected", "Selected"},
        {"border", "Border"}, {"borderStrong", "Strong border"}, {"text", "Text"}, {"textSoft", "Soft text"},
        {"textDim", "Dim text"}, {"textFaint", "Faint text"}};
    return names.value(role);
}
QString oldDesktopTintName(const QString& kind) {
    if (kind == QLatin1String("systemaccent")) return QStringLiteral("Desktop accent");
    const QString role = kind.mid(7);
    return QStringLiteral("Desktop ") + role.left(1).toLower() + role.mid(1);
}
QString desktopTintName(const QString& kind) {
    const QString role = kind == QLatin1String("systemaccent") ? QStringLiteral("accent") : kind.mid(7);
    const QString name = desktopRoleName(role);
    return name.isEmpty() ? oldDesktopTintName(kind) : QStringLiteral("Desktop ") + name.left(1).toLower() + name.mid(1);
}
static Rgb tintColour(const QString& v, const DesktopColour& desktop) {
    if (!isDesktopColour(v)) return parseHex(v);
    if (desktop) {
        const Rgb now = parseHex(desktop(v));
        if (now.ok) return now;
    }
    return v.startsWith(QLatin1String("systemaccent:")) ? parseHex(v.mid(13)) : Rgb{};
}
TintMap tintMap(const QJsonArray& tints, const DesktopColour& desktop) {
    TintMap m;
    for (const QJsonValue& v : tints) {
        const QJsonObject o = v.toObject();
        TintDef d;
        d.colour = tintColour(o.value(QStringLiteral("colour")).toString(), desktop);
        const QJsonObject s = o.value(QStringLiteral("shift")).toObject();
        d.shiftL = s.value("l").toDouble(0);
        d.shiftC = s.contains("c") ? s.value("c").toDouble(1) : 1;
        d.shiftH = s.value("h").toDouble(0);
        d.hueSet = s.value("hmode").toString() == QLatin1String("set");
        const QJsonArray ls = o.value(QStringLiteral("layers")).toArray();
        for (int i = 0; i < ls.size() && i < kTintLayers; ++i) d.layers.append(ls[i]);
        const QString ap = o.value(QStringLiteral("apply")).toString();
        d.apply = ap == QLatin1String("forced") ? TintApply::Forced
                : ap == QLatin1String("always") ? TintApply::Always : TintApply::Follow;
        const QString po = o.value(QStringLiteral("position")).toString();
        d.position = po == QLatin1String("under") ? TintPosition::Under
                   : po == QLatin1String("over") ? TintPosition::Over : TintPosition::Replace;
        if (d.colour.ok) m.insert(o.value(QStringLiteral("id")).toString(), d);
    }
    return m;
}
Shift allShift(const QJsonArray& tints) {
    Shift s;
    for (const QJsonValue& v : tints) {
        const QJsonObject o = v.toObject();
        if (o.value(QStringLiteral("id")).toString() != kAllShiftId) continue;
        const QJsonObject j = o.value(QStringLiteral("shift")).toObject();
        s.l = j.value("l").toDouble(0);
        s.c = j.contains("c") ? std::max(0.0, j.value("c").toDouble(1)) : 1;
        s.h = j.value("h").toDouble(0);
        s.hueSet = j.value("hmode").toString() == QLatin1String("set");
    }
    return s;
}
// none is the colour exactly; a grey has no chroma for × or ° to move
Rgb shiftColour(const Rgb& c, const Shift& s) {
    if (!c.ok || s.none()) return c;
    Lch p = lchOf(c);
    const bool grey = p.C < kGreyPlace;
    p.L += s.l;
    p.C *= s.c;
    p.h = s.hueSet ? (grey ? p.h : std::fmod(s.h + 360, 360)) : std::fmod(p.h + s.h + 720, 360);
    return fromLch(p, c.a);
}

// ---- pictures following a colour ----------------------------------------------------
bool PictureMove::none() const {
    // a step of one in a channel is the picker's round trip, not a move
    return !from.ok || !to.ok || range <= 0
        || (std::abs(byte(from.r) - byte(to.r)) <= 1 && std::abs(byte(from.g) - byte(to.g)) <= 1
            && std::abs(byte(from.b) - byte(to.b)) <= 1);
}
QString PictureMove::key() const {
    if (none()) return {};
    const Rgb f{from.r, from.g, from.b, 1, true}, t{to.r, to.g, to.b, 1, true};
    return toHex(f) + QLatin1Char('>') + toHex(t) + QLatin1Char('/') + QString::number(range, 'f', 3);
}
PictureMove pictureMove(const QJsonObject& layer) {
    PictureMove m;
    if (layer.value(QStringLiteral("source")).toString() != QLatin1String("image")) return m;
    const QJsonObject p = layer.value(QStringLiteral("params")).toObject();
    m.from = parseHex(p.value(QStringLiteral("from")).toString());
    m.to = parseHex(layer.value(QStringLiteral("colour")).toString());
    if (p.contains(QStringLiteral("range"))) m.range = std::clamp(p.value(QStringLiteral("range")).toDouble(kPictureRange), 0.0, 1.0);
    return m;
}
// below this chroma `from` has no hue to turn: the move is a step in OKLab
static constexpr double kPictureGrey = 0.04;
// A pixel keeps its offset from `from`, as a place keeps its offset from its
// tint: lightness +, chroma ×, hue °. Part-way out it moves part-way, in OKLCH
// so a glow keeps its chroma.
Rgb moveColour(const Rgb& c, const PictureMove& m) {
    if (!c.ok || m.none()) return c;
    const Lab p = labOf(c), f = labOf(m.from), t = labOf(m.to);
    // lightness at half weight: a glow fades in lightness and stays one colour
    const double d = std::sqrt(0.25 * (p.L - f.L) * (p.L - f.L) + (p.a - f.a) * (p.a - f.a) + (p.b - f.b) * (p.b - f.b));
    if (d >= m.range) return c;
    const double half = m.range / 2, s = d <= half ? 1.0 : (m.range - d) / half, w = s * s * (3 - 2 * s);
    const double fC = std::hypot(f.a, f.b);
    if (fC < kPictureGrey) {
        const Lab l{p.L + (t.L - f.L) * w, p.a + (t.a - f.a) * w, p.b + (t.b - f.b) * w};
        return fromLch({l.L, std::hypot(l.a, l.b), std::atan2(l.b, l.a) * 180 / kPi}, c.a);
    }
    const Lch a = lchOf(c), fl = lchOf(m.from), tl = lchOf(m.to);
    const double ratio = tl.C / fC;
    return fromLch({a.L + (tl.L - fl.L) * w, a.C * (1 + (ratio - 1) * w),
                    std::fmod(a.h + wrap180(tl.h - fl.h) * w + 720, 360)}, c.a);
}

// ---- places ----------------------------------------------------------------------
// A colour slot in an entry: a flat entry, an object's or a layer's colour, a
// stop, an effect's colour. A slot following a tint holds {colour, tint: {id,
// l, c|dc, h|hue}}; the literal beside it is the colour as last resolved. The
// callback sees the literal and the ref there (or nothing) and returns a
// replacement: a string literal, an object of keys to set, or undefined.
using Slot = std::function<QJsonValue(const QJsonValue& colour, const QJsonValue& ref)>;
static QJsonValue refOf(const QJsonObject& o) {
    const QJsonValue t = o.value(QStringLiteral("tint"));
    return t.isObject() ? t : QJsonValue();
}
static void setSlot(QJsonObject& o, const QJsonValue& r) {
    o.remove("tint");
    if (r.isObject()) {
        const QJsonObject ro = r.toObject();
        for (auto it = ro.begin(); it != ro.end(); ++it) o[it.key()] = it.value();
    } else if (r.isString()) o["colour"] = r;
}
static QJsonValue visitLayer(const QJsonValue& e, const Slot& f) {
    if (e.isString()) {
        const QJsonValue r = f(e, {});
        return r.isUndefined() ? e : r;
    }
    if (!e.isObject()) return e;
    QJsonObject o = e.toObject();
    const QJsonValue r = f(o.value(QStringLiteral("colour")), refOf(o));
    if (!r.isUndefined()) {
        const bool wasRef = refOf(o).isObject();
        setSlot(o, r);
        // a ref that was a bare colour reads as one again
        if (wasRef && r.isString() && o.size() == 1) return o.value(QStringLiteral("colour"));
    }
    if (o.value("params").isObject()) {
        QJsonObject p = o.value("params").toObject();
        QJsonArray cols = p.value("colours").toArray(), refs = p.value("tints").toArray();
        bool any = false, anyRef = false;
        const int n = int(cols.size());
        for (int j = 0; j < n; ++j) {
            const QJsonValue g = j < refs.size() ? refs[j] : QJsonValue();
            const QJsonValue rr = f(cols[j], g.isObject() ? g : QJsonValue());
            QJsonValue ng = g.isObject() ? g : QJsonValue(QJsonValue::Null), nc = cols[j];
            if (!rr.isUndefined()) {
                any = true;
                if (rr.isObject()) {
                    const QJsonObject ro = rr.toObject();
                    nc = ro.value("colour");
                    ng = ro.value("tint").isObject() ? ro.value("tint") : QJsonValue(QJsonValue::Null);
                } else { nc = rr; ng = QJsonValue::Null; }
            }
            while (refs.size() <= j) refs.append(QJsonValue::Null);
            cols[j] = nc; refs[j] = ng;
            if (ng.isObject()) anyRef = true;
        }
        if (any || refs.size()) {
            p["colours"] = cols;
            if (anyRef) p["tints"] = refs; else p.remove("tints");
            o["params"] = p;
        }
    }
    return o;
}
// an effect with a colour slot of its own: an underline draws in the words' colour
static bool haloed(const QJsonValue& ef) {
    return ef.isObject() && ef.toObject().value(QStringLiteral("kind")).toString() != QLatin1String("underline");
}
static QJsonValue visitEntry(const QJsonValue& e, const Slot& f) {
    if (!e.isObject()) return visitLayer(e, f);
    QJsonObject o = e.toObject();
    if (o.value("layers").isArray()) {
        QJsonArray ls = o.value("layers").toArray();
        for (int i = 0; i < ls.size(); ++i) ls[i] = visitLayer(ls[i], f);
        o["layers"] = ls;
    } else {
        const QJsonValue v = visitLayer(o, f);
        if (!v.isObject()) return v;
        o = v.toObject();
    }
    if (haloed(o.value("effect"))) {
        QJsonObject ef = o.value("effect").toObject();
        const QJsonValue r = f(ef.value("colour"), refOf(ef));
        if (!r.isUndefined()) { setSlot(ef, r); o["effect"] = ef; }
    }
    return o;
}
// an image or a plugin's fill (<pluginId>.<fillId>) draws its own pixels
static bool ownPixels(const QJsonValue& layer) {
    const QString src = layer.toObject().value(QStringLiteral("source")).toString();
    return src == QLatin1String("image") || src.contains(QLatin1Char('.'));
}
QJsonValue shiftEntry(const QJsonValue& e, const Shift& s) {
    if (s.none()) return e;
    const Slot f = [&](const QJsonValue& c, const QJsonValue&) -> QJsonValue {
        const Rgb col = parseHex(c.toString());
        return col.ok ? QJsonValue(toHex(shiftColour(col, s))) : QJsonValue(QJsonValue::Undefined);
    };
    if (!e.isObject()) return visitLayer(e, f);
    QJsonObject o = e.toObject();
    if (o.value("layers").isArray()) {
        QJsonArray ls = o.value("layers").toArray();
        for (int i = 0; i < ls.size(); ++i) if (!ownPixels(ls[i])) ls[i] = visitLayer(ls[i], f);
        o["layers"] = ls;
    } else if (!ownPixels(o)) {
        const QJsonValue v = visitLayer(o, f);
        if (!v.isObject()) return v;
        o = v.toObject();
    }
    if (o.value("effect").isObject()) {
        QJsonObject ef = o.value("effect").toObject();
        const QJsonValue r = f(ef.value("colour"), QJsonValue());
        if (!r.isUndefined()) { setSlot(ef, r); o["effect"] = ef; }
    }
    return o;
}
// The background draws over the ground. A theme that put the ground on top
// showed the background only through the ground's transparency, so that much
// of it is what stays.
void migrateGroundOrder(QJsonObject& s, const QJsonObject& palette) {
    if (!s.contains(QLatin1String("windowOverBackground"))) return;
    const bool over = s.take(QLatin1String("windowOverBackground")).toBool();
    QJsonObject bg = s.value(QLatin1String("background")).toObject();
    if (!over || bg.value(QLatin1String("type")).toString(QStringLiteral("none")) == QLatin1String("none")) return;
    double a = 1;
    const QJsonValue own = s.value(QLatin1String("opacity")).toObject().value(QLatin1String("window"));
    if (own.isDouble()) a = own.toDouble();
    const QJsonValue e = palette.value(QLatin1String("window"));
    const Rgb c = parseHex(e.isObject() ? e.toObject().value(QLatin1String("colour")).toString() : e.toString());
    if (c.ok) a *= c.a;
    bg[QLatin1String("opacity")] = bg.value(QLatin1String("opacity")).toDouble(1) * (1 - std::clamp(a, 0.0, 1.0));
    s[QLatin1String("background")] = bg;
}
QJsonValue shiftAll(const QJsonValue& v, const Shift& s) {
    if (s.none()) return v;
    if (v.isString()) {
        const QString str = v.toString();
        const Rgb col = parseHex(str);
        if (col.ok) return QJsonValue(toHex(shiftColour(col, s)));
        // a list or a CSS gradient: each colour in it
        if (!str.contains(QLatin1Char('#'))) return v;
        static const QRegularExpression rx(QStringLiteral("#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])"));
        QString out; qsizetype at = 0;
        for (auto it = rx.globalMatch(str); it.hasNext();) {
            const auto m = it.next();
            out += str.mid(at, m.capturedStart() - at);
            out += toHex(shiftColour(parseHex(m.captured()), s));
            at = m.capturedEnd();
        }
        return at ? QJsonValue(out + str.mid(at)) : v;
    }
    if (v.isArray()) {
        QJsonArray a = v.toArray();
        for (int i = 0; i < a.size(); ++i) a[i] = shiftAll(a[i], s);
        return a;
    }
    if (!v.isObject() || ownPixels(v)) return v;
    QJsonObject o = v.toObject();
    for (auto it = o.begin(); it != o.end(); ++it) it.value() = shiftAll(it.value(), s);
    return o;
}
QStringList literalsOf(const QJsonValue& entry) {
    QStringList out;
    visitEntry(entry, [&](const QJsonValue& c, const QJsonValue&) {
        if (c.isString() && parseHex(c.toString()).ok) out << c.toString();
        return QJsonValue(QJsonValue::Undefined);
    });
    return out;
}
QStringList tintsOf(const QJsonValue& entry) {
    QStringList out;
    visitEntry(entry, [&](const QJsonValue&, const QJsonValue& g) {
        const QString t = g.toObject().value("id").toString();
        if (!t.isEmpty() && !out.contains(t)) out << t;
        return QJsonValue(QJsonValue::Undefined);
    });
    return out;
}
int slotCount(const QJsonValue& entry) {
    int n = 0;
    visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) {
        if (g.isObject() || (c.isString() && parseHex(c.toString()).ok)) ++n;
        return QJsonValue(QJsonValue::Undefined);
    });
    return n;
}
// the ref of slot `index` (in visit order), or empty
QJsonObject slotRef(const QJsonValue& entry, int index) {
    QJsonObject out;
    int n = 0;
    visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) {
        if (g.isObject() || (c.isString() && parseHex(c.toString()).ok)) {
            if (n == index && g.isObject()) out = g.toObject();
            ++n;
        }
        return QJsonValue(QJsonValue::Undefined);
    });
    return out;
}
// Slot `index` follows tint `id` from its colour as it is now: the colour
// does not move. For -1, every slot with a colour of its own (chroma past
// kGreyPlace): a part's greys are picked one by one or not at all.
QJsonValue assignTint(const QJsonValue& entry, int index, const QString& id, const TintDef& t) {
    int n = 0;
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!(g.isObject() || (c.isString() && parseHex(c.toString()).ok))) return QJsonValue(QJsonValue::Undefined);
        const int me = n++;
        if (index >= 0 && me != index) return QJsonValue(QJsonValue::Undefined);
        const Rgb col = parseHex(c.toString());
        if (!col.ok) return QJsonValue(QJsonValue::Undefined);
        if (index < 0 && lchOf(col).C < kGreyPlace) return QJsonValue(QJsonValue::Undefined);
        return QJsonObject{{"colour", c}, {"tint", placeRef(col, t, id)}};
    });
}
// ---- suggested tints ---------------------------------------------------------------
// Up to five tints from a theme: Ground, Chrome,
// Surface, Accent, Ink, each its group's dominant hue (a vote per coloured
// role) at the median chroma and lightness of the group's own colours. A slot
// joins when it is that colour's hue (within 45°, and no more than 0.05 OKLab
// off it); a grey joins only a grey tint. Lines, knobs and edges have no group
// of their own: each slot joins the nearest tint that passes the same test.
// Every slot keeps its colour exactly.
static QString suggestGroup(const QString& key) {
    // a scoped or part key is its base role's; an edge is a line
    if (key.contains(QLatin1String("::"))) return {};
    const int at = key.indexOf(QLatin1Char('@'));
    const QString role = at >= 0 ? key.left(at) : key;
    static const QStringList ground{"window", "page"};
    static const QStringList chrome{"chrome", "title", "player", "panelHeader"};
    if (ground.contains(role)) return QStringLiteral("Ground");
    if (chrome.contains(role)) return QStringLiteral("Chrome");
    const QString c = roleClass(role);
    if (c == QLatin1String("Text")) return QStringLiteral("Ink");
    if (c == QLatin1String("Accent")) return QStringLiteral("Accent");
    if (c == QLatin1String("Lines") || c == QLatin1String("Knobs")) return {};
    return QStringLiteral("Surface");
}
static bool suggestable(const QString& key) {
    const int at = key.indexOf(QLatin1Char('@')), cut = key.indexOf(QLatin1String("::"));
    const int end = cut >= 0 ? cut : at;
    if (at == 0) return false;   // a scope's tint overrides
    return tables().nodeOf.contains(end >= 0 ? key.left(end) : key);
}
// how far a slot is from a tint, or < 0 when it may not join it
static double joinDistance(const Lch& place, const Lch& tint) {
    if (tint.C < kGreyTint) return place.C > 0.05 ? -1 : std::abs(place.L - tint.L);
    if (place.C < kGreyPlace) return -1;
    const double dh = std::abs(wrap180(place.h - tint.h));
    const double off = 2 * place.C * std::sin(dh * kPi / 360);
    return dh > 45 || off > 0.05 ? -1 : off;
}
QJsonObject suggestTints(const QJsonObject& palette, const QStringList& takenIds, QJsonArray* tintsOut) {
    const QStringList groups{"Ground", "Chrome", "Surface", "Accent", "Ink"};
    struct S { QString key; int slot; Lch c; };
    QHash<QString, QList<S>> by;   // "" holds the lines, knobs and edges
    // one sample a role: its most coloured colour (a bevelled accent's brass
    // sits above slate layers), else its first
    QHash<QString, QList<Lch>> firsts;
    for (auto it = palette.constBegin(); it != palette.constEnd(); ++it) {
        if (!suggestable(it.key())) continue;
        if (!tintsOf(it.value()).isEmpty()) continue;   // already following a tint
        const QString g = suggestGroup(it.key());
        const QStringList lits = literalsOf(it.value());
        Lch first{0, 0, 0}, most{0, -1, 0};
        bool any = false;
        for (int i = 0; i < lits.size(); ++i) {
            const Rgb c = parseHex(lits[i]);
            if (!c.ok || c.a < 1) continue;
            const Lch l = lchOf(c);
            by[g].append({it.key(), i, l});
            if (!any) { first = l; any = true; }
            if (l.C > most.C) most = l;
        }
        // scoped copies vote once, through their base role
        if (any && !g.isEmpty() && !it.key().contains(QLatin1Char('@'))) firsts[g].append(most.C >= kGreyPlace ? most : first);
    }
    QJsonObject out = palette;
    struct Made { QString id, name; TintDef t; Lch c; int places = 0; };
    QList<Made> made;
    int nextId = 1;
    for (const QString& g : groups) {
        const QList<Lch> fs = firsts.value(g);
        if (fs.isEmpty()) continue;
        // the dominant hue: the 30° that most coloured roles fall within, then the
        // mean hue and the median chroma and lightness of those roles alone. An
        // average over every hue would land between them on a hue none has.
        QList<Lch> col;
        for (const Lch& f : fs) if (f.C >= kGreyPlace) col << f;
        QList<Lch> pick = fs;
        Lch rep{0, 0, 0};
        const bool coloured = col.size() * 2 >= fs.size() && !col.isEmpty();
        if (coloured) {
            int best = -1, bestN = 0;
            for (int bin = 0; bin < 360; bin += 10) {
                int nIn = 0;
                for (const Lch& f : col) if (std::abs(wrap180(f.h - bin)) <= 15) ++nIn;
                if (nIn > bestN) { bestN = nIn; best = bin; }
            }
            pick.clear();
            double sa = 0, sb = 0;
            for (const Lch& f : col)
                if (std::abs(wrap180(f.h - best)) <= 15) { pick << f; sa += std::cos(f.h * kPi / 180); sb += std::sin(f.h * kPi / 180); }
            rep.h = std::fmod(std::atan2(sb, sa) * 180 / kPi + 360, 360);
        } else pick = fs;   // a mostly grey group: a grey tint
        QList<double> cs, ls;
        for (const Lch& f : pick) { cs << f.C; ls << f.L; }
        std::sort(cs.begin(), cs.end());
        std::sort(ls.begin(), ls.end());
        rep.L = ls[ls.size() / 2];
        if (coloured) rep.C = cs[cs.size() / 2];
        if (rep.C < kGreyTint) rep.C = 0;
        Made m;
        m.name = g;
        m.t.colour = parseHex(toHex(fromLch(rep, 1)));   // as the file will hold it
        m.c = lchOf(m.t.colour);
        while (takenIds.contains(QStringLiteral("t%1").arg(nextId))) ++nextId;
        m.id = QStringLiteral("t%1").arg(nextId++);
        for (const S& s : by.value(g)) {
            if (joinDistance(s.c, m.c) < 0) continue;
            out[s.key] = assignTint(out.value(s.key), s.slot, m.id, m.t);
            ++m.places;
        }
        made << m;
    }
    // what no group took: the lines, knobs and edges, and a group's coloured
    // slots off its own hue, each to the nearest coloured tint that passes; a
    // line's grey to the nearest grey tint
    for (const QString& g : QStringList{QString()} + groups) {
        for (const S& s : by.value(g)) {
            if (!slotRef(out.value(s.key), s.slot).isEmpty()) continue;
            if (!g.isEmpty() && s.c.C < kGreyPlace) continue;   // a group's greys stay with its own tint
            int best = -1;
            double bestD = 1e9;
            for (int i = 0; i < made.size(); ++i) {
                if (!made[i].places) continue;
                if (g == QLatin1String("Chrome") && made[i].name == QLatin1String("Ground")) continue;   // chrome is never ground
                const double d = joinDistance(s.c, made[i].c);
                if (d >= 0 && d < bestD && (made[i].c.C >= kGreyTint || d <= 0.25)) { bestD = d; best = i; }
            }
            if (best < 0) continue;
            out[s.key] = assignTint(out.value(s.key), s.slot, made[best].id, made[best].t);
            ++made[best].places;
        }
    }
    QJsonArray tints;
    for (const Made& m : made)
        if (m.places) tints.append(QJsonObject{{"id", m.id}, {"name", m.name}, {"colour", toHex(m.t.colour)}});
    if (tintsOut) *tintsOut = tints;
    return out;
}

// what each slot is, in slotCount's order: "Colour", "Layer 2", "Layer 2 · stop 1", "Halo"
QStringList slotNames(const QJsonValue& entry) {
    QStringList out;
    auto has = [](const QJsonValue& c, const QJsonValue& g) { return g.isObject() || (c.isString() && parseHex(c.toString()).ok); };
    auto layer = [&](const QJsonValue& e, const QString& name) {
        if (e.isString()) { if (has(e, {})) out << name; return; }
        if (!e.isObject()) return;
        const QJsonObject o = e.toObject();
        if (has(o.value("colour"), refOf(o))) out << name;
        const QJsonObject p = o.value("params").toObject();
        const QJsonArray cols = p.value("colours").toArray(), refs = p.value("tints").toArray();
        for (int j = 0; j < cols.size(); ++j)
            if (has(cols[j], j < refs.size() && refs[j].isObject() ? refs[j] : QJsonValue()))
                out << (name == QLatin1String("Colour") ? QStringLiteral("Stop %1").arg(j + 1)
                                                         : name + QStringLiteral(" · stop %1").arg(j + 1));
    };
    if (entry.isObject() && entry.toObject().value("layers").isArray()) {
        const QJsonArray ls = entry.toObject().value("layers").toArray();
        for (int i = 0; i < ls.size(); ++i) layer(ls[i], QStringLiteral("Layer %1").arg(i + 1));
    } else layer(entry, QStringLiteral("Colour"));
    if (entry.isObject() && haloed(entry.toObject().value("effect"))) {
        const QJsonObject ef = entry.toObject().value("effect").toObject();
        if (has(ef.value("colour"), refOf(ef))) out << QStringLiteral("Halo");
    }
    return out;
}
// slots following `id` (every tint for "") become their colour as resolved
QJsonValue untint(const QJsonValue& entry, int index, const QString& id) {
    int n = 0;
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!(g.isObject() || (c.isString() && parseHex(c.toString()).ok))) return QJsonValue(QJsonValue::Undefined);
        const int me = n++;
        if (!g.isObject() || (index >= 0 && me != index)) return QJsonValue(QJsonValue::Undefined);
        if (!id.isEmpty() && g.toObject().value("id").toString() != id) return QJsonValue(QJsonValue::Undefined);
        return c;
    });
}
// a slot's offsets set anew; a key missing is left
// slot `index` takes a literal colour; a ref there is dropped
QJsonValue setSlotColour(const QJsonValue& entry, int index, const QString& hex) {
    int n = 0;
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!(g.isObject() || (c.isString() && parseHex(c.toString()).ok))) return QJsonValue(QJsonValue::Undefined);
        return n++ == index ? QJsonValue(hex) : QJsonValue(QJsonValue::Undefined);
    });
}
QJsonValue setOffsets(const QJsonValue& entry, int index, const QJsonObject& offsets) {
    int n = 0;
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!(g.isObject() || (c.isString() && parseHex(c.toString()).ok))) return QJsonValue(QJsonValue::Undefined);
        const int me = n++;
        if (!g.isObject() || me != index) return QJsonValue(QJsonValue::Undefined);
        QJsonObject r = g.toObject();
        for (auto it = offsets.constBegin(); it != offsets.constEnd(); ++it) r[it.key()] = it.value();
        return QJsonObject{{"colour", c}, {"tint", r}};
    });
}
QJsonValue setPlaceLayers(const QJsonValue& entry, int index, bool on) {
    int n = 0;
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!(g.isObject() || (c.isString() && parseHex(c.toString()).ok))) return QJsonValue(QJsonValue::Undefined);
        const int me = n++;
        if (!g.isObject() || me != index) return QJsonValue(QJsonValue::Undefined);
        QJsonObject r = g.toObject();
        if (on) r.remove("layers"); else r["layers"] = false;
        return QJsonObject{{"colour", c}, {"tint", r}};
    });
}
double contrastRatio(const Rgb& a, const Rgb& b) {
    const double la = lumY(toLin(a.r), toLin(a.g), toLin(a.b)), lb = lumY(toLin(b.r), toLin(b.g), toLin(b.b));
    return (std::max(la, lb) + 0.05) / (std::min(la, lb) + 0.05);
}
QJsonValue resolveRefs(const QJsonValue& e, const TintMap& tints) {
    return visitEntry(e, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (!g.isObject()) return QJsonValue(QJsonValue::Undefined);
        const QJsonObject r = g.toObject();
        const auto it = tints.constFind(r.value("id").toString());
        if (it == tints.constEnd()) return c;   // a tint that is gone: the colour as it was
        const Rgb lit = parseHex(c.toString());
        return QJsonValue(toHex(placeColour(r, *it, lit.ok ? lit.a : 1)));
    });
}
// ---- tint layers ------------------------------------------------------------------
// A place on a tint with layers draws the tint's stack in its own colour.
static bool layerKey(const QString& k) {
    static const QSet<QString> keys{"colour", "tint", "source", "blend", "opacity", "mask", "maskDist",
                                    "phase", "space", "amounts", "params"};
    return keys.contains(k);
}
static bool plainPlace(const QJsonObject& l) {
    const QString src = l.value(QStringLiteral("source")).toString();
    return (src.isEmpty() || src == QLatin1String("colour")) && !l.contains(QStringLiteral("amounts"));
}
// the place's colour moved by an offset without a tint id: lightness +, chroma ×, hue °;
// against a grey tint, chroma + (dc) and the hue itself (hue)
static QString offsetFrom(const Rgb& p, const QJsonObject& off) {
    Lch c = lchOf(p);
    c.L += off.value("l").toDouble(0);
    if (off.contains("dc")) {
        c.C = std::max(0.0, c.C + off.value("dc").toDouble(0));
        c.h = std::fmod(off.value("hue").toDouble(c.h) + 720, 360);
        return toHex(fromLch(c, p.a));
    }
    c.C *= off.contains("c") ? off.value("c").toDouble(1) : 1;
    c.h = std::fmod(c.h + off.value("h").toDouble(0) + 720, 360);
    return toHex(fromLch(c, p.a));
}
static QJsonObject tintLayer(const QJsonValue& v, const Rgb& p, double placeOpacity, const QString& id, int at) {
    QJsonObject o = v.isObject() ? v.toObject() : QJsonObject{{"colour", v}};
    const QJsonValue t = o.value(QStringLiteral("tint"));
    const bool ownId = t.isObject() && !t.toObject().value("id").toString().isEmpty();
    if (t.isObject() && !ownId) {
        o["colour"] = offsetFrom(p, t.toObject());
        o.remove("tint");
    } else if (!t.isObject() && (!o.contains("colour") || o.value("colour").toString() == QLatin1String("place"))) {
        o["colour"] = toHex(p);
        o["@place"] = true;
    }
    if (o.value("natural").toBool() && o.value("params").isObject()) {
        // Natural: the fill's own palette at every place, whatever list rode along
        QJsonObject pr = o.value("params").toObject();
        pr.remove("colours"); pr.remove("tints");
        o["params"] = pr;
    } else if (o.value("params").isObject()) {
        QJsonObject pr = o.value("params").toObject();
        QJsonArray cols = pr.value("colours").toArray(), refs = pr.value("tints").toArray();
        bool anyRef = false;
        int placeStops = 0;   // bit j: stop j is the place's colour
        for (int j = 0; j < cols.size(); ++j) {
            const QJsonObject r = j < refs.size() ? refs[j].toObject() : QJsonObject{};
            if (!r.isEmpty() && r.value("id").toString().isEmpty()) { cols[j] = offsetFrom(p, r); refs[j] = QJsonValue::Null; }
            else if (cols[j].toString() == QLatin1String("place")) {
                cols[j] = toHex(p);
                if (j < refs.size()) refs[j] = QJsonValue::Null;
                if (j < 30) placeStops |= 1 << j;
            }
            if (j < refs.size() && refs[j].isObject()) anyRef = true;
        }
        if (placeStops) o["@placeStops"] = placeStops;
        if (pr.contains("colours")) pr["colours"] = cols;
        if (anyRef) pr["tints"] = refs; else pr.remove("tints");
        o["params"] = pr;
    }
    const double a = placeOpacity * o.value("opacity").toDouble(1);
    if (a < 1 || o.contains("opacity")) o["opacity"] = a;
    o["@tint"] = id;
    o["@at"] = at;   // which of the tint's layers: a lever step finds it by this
    return o;
}
// one layer of a place's entry as the layers it draws: itself, or with the tint's
static QJsonArray expandPlace(const QJsonValue& v, const TintMap& tints) {
    if (!v.isObject()) return {v};
    const QJsonObject pl = v.toObject();
    const QJsonObject ref = pl.value(QStringLiteral("tint")).toObject();
    if (ref.isEmpty()) return {v};
    const auto it = tints.constFind(ref.value("id").toString());
    if (it == tints.constEnd() || it->layers.isEmpty()) return {v};
    const bool optOut = ref.value("layers").isBool() && !ref.value("layers").toBool();
    const bool take = it->apply == TintApply::Always
        || (!optOut && (it->apply == TintApply::Forced || plainPlace(pl)));
    if (!take) return {v};
    const Rgb lit = parseHex(pl.value("colour").toString());
    const Rgb p = placeColour(ref, *it, lit.ok ? lit.a : 1);
    const double po = it->position == TintPosition::Replace ? pl.value("opacity").toDouble(1) : 1;
    QJsonArray stack;
    for (int i = 0; i < it->layers.size(); ++i) stack.append(tintLayer(it->layers[i], p, po, ref.value("id").toString(), i));
    if (it->position == TintPosition::Replace) {
        QJsonObject b = stack.first().toObject();
        for (const char* k : {"mask", "maskDist", "blend"})
            if (pl.contains(QLatin1String(k))) b[QLatin1String(k)] = pl.value(QLatin1String(k));
        stack[0] = b;
        return stack;
    }
    // the place's own layer, in its own colour: a text block's pass reads it from the words
    QJsonObject own = pl;
    own["@place"] = true;
    own["@tint"] = ref.value("id").toString();
    if (it->position == TintPosition::Under) { stack.append(own); return stack; }
    stack.prepend(own);
    return stack;
}
QJsonValue expandTintLayers(const QJsonValue& entry, const TintMap& tints) {
    if (!entry.isObject()) return entry;
    bool any = false;
    for (const TintDef& t : tints) if (!t.layers.isEmpty()) { any = true; break; }
    if (!any) return entry;
    QJsonObject o = entry.toObject();
    QJsonArray out;
    bool changed = false;
    if (o.value("layers").isArray()) {
        for (const QJsonValue& l : o.value("layers").toArray()) {
            const QJsonArray r = expandPlace(l, tints);
            changed = changed || r.size() != 1 || r.first() != l;
            for (const QJsonValue& x : r) out.append(x);
        }
    } else {
        QJsonObject pl;
        for (auto it = o.constBegin(); it != o.constEnd(); ++it) if (layerKey(it.key())) pl[it.key()] = it.value();
        out = expandPlace(pl, tints);
        changed = out.size() != 1 || out.first() != QJsonValue(pl);
        if (changed) for (const QString& k : pl.keys()) o.remove(k);
    }
    if (!changed) return entry;
    while (out.size() > kEntryLayers) out.removeLast();
    o["layers"] = out;
    return o;
}
// a face or an edge as drawn: tint layers, then every ref a colour
static QJsonValue resolveFace(const QJsonValue& e, const TintMap& tints) {
    return resolveRefs(expandTintLayers(e, tints), tints);
}
// every ref's literal brought up to date, the refs kept: what a file holds
QJsonObject withLiterals(const QJsonObject& palette, const TintMap& tints) {
    QJsonObject out = palette;
    for (auto it = out.begin(); it != out.end(); ++it) {
        if (it.key().startsWith('@')) continue;
        it.value() = visitEntry(it.value(), [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
            if (!g.isObject()) return QJsonValue(QJsonValue::Undefined);
            const auto t = tints.constFind(g.toObject().value("id").toString());
            if (t == tints.constEnd()) return QJsonValue(QJsonValue::Undefined);
            const Rgb lit = parseHex(c.toString());
            QJsonObject ref = g.toObject();
            // the literal is drawn at the tint's alpha: the slot's own goes in the ref
            if (t->colour.ok && t->colour.a < 1 && !ref.value("a").isDouble()) ref["a"] = lit.ok ? lit.a : 1.0;
            return QJsonObject{{"colour", toHex(placeColour(ref, *t, lit.ok ? lit.a : 1))}, {"tint", ref}};
        });
    }
    return out;
}
QJsonValue withDesktopColours(const QJsonValue& entry, const DesktopColour& desktop) {
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (g.isObject() || !isDesktopColour(c.toString())) return QJsonValue(QJsonValue::Undefined);
        const QString hex = desktop(c.toString());
        return hex.isEmpty() ? QJsonValue(QJsonValue::Undefined) : QJsonValue(hex);
    });
}
QJsonValue followDesktop(const QJsonValue& entry, const QHash<QString, QString>& idByKind, const TintMap& tints) {
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        if (g.isObject()) return QJsonValue(QJsonValue::Undefined);
        const QString id = idByKind.value(desktopKind(c.toString()));
        const auto t = tints.constFind(id);
        if (id.isEmpty() || t == tints.constEnd()) return QJsonValue(QJsonValue::Undefined);
        // no offset: the tint as it draws, its shift included
        const QJsonObject ref = shifted(*t).C >= kGreyTint
            ? QJsonObject{{"id", id}, {"l", 0}, {"c", 1}, {"h", 0}}
            : QJsonObject{{"id", id}, {"l", 0}, {"dc", 0}, {"hue", lchOf(t->colour).h}};
        return QJsonObject{{"colour", toHex(placeColour(ref, *t, 1))}, {"tint", ref}};
    });
}
QJsonValue desktopAtZero(const QJsonValue& entry, const QHash<QString, QString>& colourById, const DesktopColour& desktop) {
    return visitEntry(entry, [&](const QJsonValue& c, const QJsonValue& g) -> QJsonValue {
        const QJsonObject r = g.toObject();
        const auto to = colourById.constFind(r.value("id").toString());
        if (!g.isObject() || to == colourById.constEnd()) return QJsonValue(QJsonValue::Undefined);
        const bool zero = r.value("l").toDouble() == 0
            && (r.contains("c") ? r.value("c").toDouble() == 1 && r.value("h").toDouble() == 0 : r.value("dc").toDouble() == 0);
        const Rgb lit = parseHex(c.toString());
        const double a = r.value("a").isDouble() ? r.value("a").toDouble() : lit.ok ? lit.a : 1;
        const Rgb now = parseHex(desktop ? desktop(*to) : QString());
        if (!zero || std::lround(a * 255) != std::lround((now.ok ? now.a : 1) * 255)) return QJsonValue(QJsonValue::Undefined);
        return QJsonValue(*to);
    });
}
QString firstColour(const QJsonValue& e) {
    QString out;
    visitEntry(e, [&](const QJsonValue& c, const QJsonValue&) {
        if (out.isEmpty() && c.isString() && parseHex(c.toString()).ok) out = c.toString();
        return QJsonValue(QJsonValue::Undefined);
    });
    return out;
}

// ---- resolution ------------------------------------------------------------------
static bool isSet(const QJsonObject& raw, const QString& k) {
    const auto it = raw.constFind(k);
    return it != raw.constEnd() && !it->isNull() && !it->isUndefined();
}
// node-named keys under their legacy names, so a lookup needs one spelling
QJsonObject canonicalTree(const QJsonObject& raw) {
    bool any = false;
    for (auto it = raw.constBegin(); it != raw.constEnd() && !any; ++it)
        if (!it.key().startsWith('@') && (it.key().contains('.') || it.key().contains(':') || it.key()[0].isUpper()))
            any = true;
    if (!any) return raw;
    QJsonObject tree;
    for (auto it = raw.constBegin(); it != raw.constEnd(); ++it) {
        if (it.key().startsWith('@')) { tree[it.key()] = it.value(); continue; }
        const Selector s = parseSelector(it.key());
        tree[selectorKey(s.key, s.part, s.scope)] = it.value();
    }
    return tree;
}
// The innermost scope that sets a node of the chain wins, and in it the nearest
// node; with no such scope, the nearest node set unscoped.
// `raw` already canonicalTree's: its keys are not rewritten per lookup
static Hit scopedIn(const QJsonObject& raw, const QString& nodeOrRole, const QStringList& scopes,
                    const QString& part);
Hit resolveScoped(const QJsonObject& rawIn, const QString& nodeOrRole, const QStringList& scopes,
                  const QString& part) {
    return scopedIn(canonicalTree(rawIn), nodeOrRole, scopes, part);
}
static Hit scopedIn(const QJsonObject& raw, const QString& nodeOrRole, const QStringList& scopes,
                    const QString& part) {
    const QStringList chain = partChain(nodeOrRole, part);
    for (const QString& s : scopes)
        for (const QString& k : chain) {
            const QString key = selectorKey(k, part, s);
            if (isSet(raw, key)) return {key, raw.value(key)};
        }
    for (const QString& k : chain) {
        const QString key = selectorKey(k, part, {});
        if (isSet(raw, key)) return {key, raw.value(key)};
    }
    return {};
}
// a scope's tints over the theme's
static TintMap scopeTints(const QJsonObject& raw, const QString& scope, const TintMap& base) {
    TintMap m = base;
    const QJsonObject o = raw.value(QLatin1Char('@') + scope).toObject();
    for (auto it = o.constBegin(); it != o.constEnd(); ++it) {
        const QJsonObject d = it.value().toObject();
        TintDef t = m.value(it.key());
        if (d.contains("colour")) t.colour = parseHex(d.value("colour").toString());
        if (t.colour.ok) m.insert(it.key(), t);
    }
    return m;
}

bool isOwnKey(const QString& key) { return key.startsWith(kOwnPrefix) && key.size() > kOwnPrefix.size(); }
QString ownKind(const QJsonValue& entry) {
    const QString k = canonicalKey(entry.toObject().value(QStringLiteral("kind")).toString());
    return tables().row.contains(k) ? k : QString();
}

// ---- references and flat stacks ------------------------------------------------------
static QJsonValue withKinds(const QJsonValue& e, const QJsonObject& tree, const QString& scope,
                            const TintMap& tints, QStringList& seen);
// what `seen` holds for a hit: the role, and its scope when the hit is scoped
static QString seenId(const QString& key) {
    const Selector s = parseSelector(key);
    return s.scope.isEmpty() ? s.key : s.key + QLatin1Char('@') + s.scope;
}
// A layer `{ "kind": <role or node>, "opacity": a }` is that role's entry as the scope
// draws it, every layer at a times its own; empty for a role that leads back to itself,
// unless the scope's entry leads back: then the role as it is drawn outside the scope.
static QJsonArray drawnKind(const QJsonObject& layer, const QJsonObject& tree, QString scope,
                            const TintMap& tints, QStringList& seen) {
    const QString k = canonicalKey(layer.value(QStringLiteral("kind")).toString());
    Hit h = scopedIn(tree, k, scope.isEmpty() ? QStringList{} : QStringList{scope}, {});
    if (!h.key.isEmpty() && seen.contains(seenId(h.key)) && !parseSelector(h.key).scope.isEmpty()) {
        h = scopedIn(tree, k, {}, {});
        scope.clear();
    }
    if (!h.key.isEmpty() && seen.contains(seenId(h.key))) return {};
    QJsonValue e = h.key.isEmpty() ? QJsonValue(roleDefault(k))
                                   : resolveFace(h.entry, scope.isEmpty() ? tints : scopeTints(tree, scope, tints));
    if (e.isString() && e.toString().isEmpty()) return {};
    if (!h.key.isEmpty()) {
        seen << seenId(h.key);
        e = withKinds(e, tree, scope, tints, seen);
        seen.removeLast();
    }
    const double a = layer.contains(QStringLiteral("opacity")) ? std::clamp(layer.value(QStringLiteral("opacity")).toDouble(1), 0.0, 1.0) : 1;
    const QJsonArray src = e.isObject() && e.toObject().value(QStringLiteral("layers")).isArray()
        ? e.toObject().value(QStringLiteral("layers")).toArray() : QJsonArray{e};
    QJsonArray out;
    for (const QJsonValue& v : src) {
        QJsonObject o = v.isObject() ? v.toObject() : QJsonObject{{"colour", v}};
        o.remove(QStringLiteral("effect"));
        o.remove(QStringLiteral("@flat"));
        o[QStringLiteral("opacity")] = o.value(QStringLiteral("opacity")).toDouble(1) * a;
        // drawn, not a reference: written back, it keeps its colour
        o.remove(QStringLiteral("kind"));
        o[QStringLiteral("@kind")] = layer.value(QStringLiteral("kind"));
        out.append(o);
    }
    return out;
}
static bool namesKind(const QJsonValue& v) {
    return v.isObject() && tables().row.contains(canonicalKey(v.toObject().value(QStringLiteral("kind")).toString()));
}
static QJsonValue withKinds(const QJsonValue& e, const QJsonObject& tree, const QString& scope,
                            const TintMap& tints, QStringList& seen) {
    if (!e.isObject()) return e;
    QJsonObject o = e.toObject();
    if (o.value(QStringLiteral("layers")).isArray()) {
        const QJsonArray in = o.value(QStringLiteral("layers")).toArray();
        bool any = false;
        QJsonArray ls;
        for (const QJsonValue& l : in) {
            if (!namesKind(l)) { ls.append(l); continue; }
            any = true;
            for (const QJsonValue& x : drawnKind(l.toObject(), tree, scope, tints, seen)) ls.append(x);
        }
        if (!any) return e;
        o[QStringLiteral("layers")] = ls;
        return o;
    }
    if (!namesKind(e)) return e;
    const QJsonArray ls = drawnKind(o, tree, scope, tints, seen);
    QJsonObject r = ls.size() == 1 ? ls.first().toObject() : QJsonObject{{"layers", ls}};
    if (ls.isEmpty()) r = QJsonObject{{"colour", QStringLiteral("#00000000")}};
    // the reference's own effect rides on what it draws: { "kind": "textOnTitle", "effect": underline }
    if (o.value(QStringLiteral("effect")).isObject()) r[QStringLiteral("effect")] = o.value(QStringLiteral("effect"));
    else if (ls.isEmpty()) return QJsonValue(QStringLiteral("#00000000"));
    return r;
}
static QJsonObject resolveKinds(QJsonObject out, const QJsonObject& raw, const TintMap& tints) {
    bool any = false;
    for (auto it = raw.constBegin(); it != raw.constEnd() && !any; ++it) {
        const QJsonValue& v = it.value();
        if (namesKind(v) && !isOwnKey(parseSelector(it.key()).key)) any = true;
        else if (v.isObject() && v.toObject().value(QStringLiteral("layers")).isArray())
            for (const QJsonValue& l : v.toObject().value(QStringLiteral("layers")).toArray()) if (namesKind(l)) { any = true; break; }
    }
    if (!any) return out;
    const QJsonObject tree = canonicalTree(raw);
    for (auto it = out.begin(); it != out.end(); ++it) {
        if (it.key().startsWith('@')) continue;
        const Selector s = parseSelector(it.key());
        if (isOwnKey(s.key) && namesKind(it.value()) && !it.value().toObject().value(QStringLiteral("layers")).isArray()) continue;
        QStringList seen{seenId(it.key())};
        it.value() = withKinds(it.value(), tree, s.scope, tints, seen);
    }
    return out;
}
static bool plainLayer(const QJsonValue& l, Rgb* c, double* a) {
    QJsonValue col = l;
    double op = 1;
    if (l.isObject()) {
        const QJsonObject o = l.toObject();
        const QString src = o.value(QStringLiteral("source")).toString();
        if (!src.isEmpty() && src != QLatin1String("colour")) return false;
        if (!o.value(QStringLiteral("blend")).toString().isEmpty()) return false;
        if (o.contains(QStringLiteral("amounts"))) return false;
        const QString m = o.value(QStringLiteral("mask")).toString();
        if (!m.isEmpty() && m != QLatin1String("all")) return false;
        col = o.value(QStringLiteral("colour"));
        op = std::clamp(o.value(QStringLiteral("opacity")).toDouble(1), 0.0, 1.0);
    }
    *c = parseHex(col.toString());
    *a = op;
    return c->ok;
}
QJsonValue flatStack(const QJsonValue& e) {
    if (!e.isObject()) return e;
    QJsonObject o = e.toObject();
    const bool had = o.contains(QStringLiteral("@flat"));
    o.remove(QStringLiteral("@flat"));
    const QJsonArray ls = o.value(QStringLiteral("layers")).toArray();
    const auto plain = [&]() -> bool {
        if (ls.size() < 2 || !o.value(QStringLiteral("blend")).toString().isEmpty()) return false;
        Rgb acc{0, 0, 0, 0, true};
        for (const QJsonValue& l : ls) {
            Rgb c; double op;
            if (!plainLayer(l, &c, &op)) return false;
            const double sa = c.a * op, oa = sa + acc.a * (1 - sa);
            if (oa > 0) {
                acc.r = (c.r * sa + acc.r * acc.a * (1 - sa)) / oa;
                acc.g = (c.g * sa + acc.g * acc.a * (1 - sa)) / oa;
                acc.b = (c.b * sa + acc.b * acc.a * (1 - sa)) / oa;
            }
            acc.a = oa;
        }
        o[QStringLiteral("@flat")] = toHex(acc);
        return true;
    };
    if (!plain() && !had) return e;
    return o;
}

static QJsonObject resolveTreeOnly(const QJsonObject& raw, const TintMap& tints);
QJsonObject shadowOf(const QJsonValue& v) {
    QJsonArray out;
    const QJsonArray ls = v.toObject().value(QStringLiteral("layers")).toArray();
    const auto num = [](const QJsonObject& o, const char* k, double lo, double hi) {
        return std::clamp(o.value(QLatin1String(k)).toDouble(0), lo, hi);
    };
    for (int i = 0; i < ls.size() && out.size() < 4; ++i) {
        const QJsonObject l = ls[i].toObject();
        const QString cs = l.value(QStringLiteral("colour")).toString();
        const Rgb c = parseHex(cs);
        out.append(QJsonObject{{"dx", num(l, "dx", -32, 32)}, {"dy", num(l, "dy", -32, 32)},
                               {"blur", num(l, "blur", 0, 64)}, {"spread", num(l, "spread", -16, 16)},
                               {"colour", c.ok ? toHex(c) : isDesktopColour(cs) ? cs : QStringLiteral("#00000000")}});
    }
    return QJsonObject{{"layers", out}};
}

QJsonValue edgeEntry(const QJsonValue& v) {
    if (!v.isObject() || !v.toObject().contains(QLatin1String("width"))) return v;
    QJsonObject o = v.toObject();
    const QJsonValue w = o.value(QLatin1String("width"));
    if (w.isDouble()) o[QLatin1String("width")] = std::clamp(std::round(w.toDouble()), 1.0, 8.0);
    else o.remove(QLatin1String("width"));
    return o;
}

QJsonObject resolveTree(const QJsonObject& raw, const TintMap& tints) {
    return resolveKinds(resolveTreeOnly(raw, tints), raw, tints);
}
static QJsonObject resolveTreeOnly(const QJsonObject& raw, const TintMap& tints) {
    QJsonObject out;
    QSet<QString> scopes;
    bool anyTree = false, anyParts = false;
    // an own key naming a kind: its chain is itself, then the kind's
    QHash<QString, QStringList> ownChains;
    QSet<QString> bareOwn;   // holding only its kind
    for (auto it = raw.constBegin(); it != raw.constEnd(); ++it) {
        const QString& k = it.key();
        if (k.startsWith('@')) { scopes.insert(k.mid(1)); anyTree = true; continue; }
        const Selector s = parseSelector(k);
        if (!s.scope.isEmpty()) scopes.insert(s.scope);
        if (!s.part.isEmpty()) anyParts = true;
        if (s.scope.isEmpty() && s.part.isEmpty() && isOwnKey(s.key) && it.value().isObject()
            && it.value().toObject().contains(QStringLiteral("kind"))) {
            QJsonObject rest = it.value().toObject();
            rest.remove(QStringLiteral("kind"));
            if (!rest.isEmpty()) out[s.key] = resolveFace(rest, tints); else bareOwn.insert(s.key);
            const QString kind = ownKind(it.value());
            if (!kind.isEmpty()) { ownChains[s.key] = QStringList{s.key} + kindChain(kind); anyTree = true; }
            continue;
        }
        if (s.scope.isEmpty() && s.part.isEmpty() && !isGroup(s.key))
            out[s.key] = resolveFace(it.value(), tints);   // a legacy role, by any of its names
        else anyTree = true;
    }
    if (!anyTree && !anyParts) return out;
    // the raw tree with its node-named keys under their legacy names
    QJsonObject tree;
    for (auto it = raw.constBegin(); it != raw.constEnd(); ++it) {
        if (it.key().startsWith('@')) { tree[it.key()] = it.value(); continue; }
        const Selector s = parseSelector(it.key());
        tree[selectorKey(s.key, s.part, s.scope)] = it.value();
    }
    // The tree by scope, each entry under its key and part: a lookup is one hash probe, and a
    // scope that sets nothing is not walked (an edit resolves the tree on every step).
    QHash<QString, QHash<QString, QJsonValue>> byScope;
    for (auto it = tree.constBegin(); it != tree.constEnd(); ++it) {
        const QString& k = it.key();
        if (k.startsWith('@')) continue;
        const int at = k.lastIndexOf('@');
        byScope[at >= 0 ? k.mid(at + 1) : QString()].insert(at >= 0 ? k.left(at) : k, it.value());
    }
    using Bucket = QHash<QString, QJsonValue>;
    static const Bucket none;
    const auto bucketOf = [&](const QString& s) -> const Bucket& {
        const auto it = byScope.constFind(s);
        return it == byScope.constEnd() ? none : *it;
    };
    // the first of `keys` set in the bucket
    const auto firstSet = [](const Bucket& b, const QStringList& keys) -> QJsonValue {
        for (const QString& k : keys) {
            const auto it = b.constFind(k);
            if (it != b.constEnd() && !it->isNull() && !it->isUndefined()) return *it;
        }
        return QJsonValue(QJsonValue::Undefined);
    };
    const Bucket& top = bucketOf({});
    const auto topSet = [&](const QString& k) { return !firstSet(top, {k}).isUndefined(); };
    const QStringList roles = legacyRoles();
    // with no role of its chain set, the topmost role takes the nearest set group's entry
    for (const QString& r : roles) {
        if (topSet(r) || !isGroup(roleParent(r)) || ownOnly(r)) continue;
        for (const QString& c : kindChain(r).mid(1))
            if (topSet(c)) { out[r] = resolveFace(top.value(c), tints); break; }
    }
    // an own key holding only its kind draws the nearest entry set on the kind's chain
    for (auto it = ownChains.constBegin(); it != ownChains.constEnd(); ++it) {
        if (out.contains(it.key())) continue;
        for (const QString& k : it.value().mid(1))
            if (topSet(k)) { out[it.key()] = resolveFace(top.value(k), tints); break; }
    }
    const QString edge = QStringLiteral("edge");
    // each role's chains once, as the keys a bucket holds
    struct RoleKeys { QStringList plain, edges, shadows; bool surface = false; };
    QList<RoleKeys> keysOf;
    keysOf.reserve(roles.size());
    for (const QString& r : roles) {
        RoleKeys rk;
        const QStringList chain = kindChain(r);
        for (const QString& k : partChain(r, {})) rk.plain << canonicalKey(k);
        if (anyParts) {
            for (const QString& k : stopEdge(chain, edge)) rk.edges << canonicalKey(k) + QLatin1String("::edge");
            rk.surface = isSurfaceRole(r);
            if (rk.surface) for (const QString& k : chain) rk.shadows << canonicalKey(k) + QLatin1String("::shadow");
        }
        keysOf << rk;
    }
    // a role's unscoped entry and the tints it follows, found when a scope's tints ask
    QList<QJsonValue> baseEntry(roles.size());
    QList<QStringList> baseTints(roles.size());
    QList<bool> baseKnown(roles.size(), false);
    for (const QString& s : scopes) {
        const Bucket& b = bucketOf(s);
        const QJsonObject ov = tree.value(QLatin1Char('@') + s).toObject();
        if (b.isEmpty() && ov.isEmpty()) continue;
        const TintMap st = scopeTints(tree, s, tints);
        for (auto it = ownChains.constBegin(); it != ownChains.constEnd(); ++it) {
            QStringList keys;
            for (const QString& k : it.value()) keys << canonicalKey(k);
            const QJsonValue v = firstSet(b, keys);
            if (!v.isUndefined()) out[it.key() + QLatin1Char('@') + s] = resolveFace(v, st);
        }
        for (int i = 0; i < roles.size(); ++i) {
            const QString& r = roles[i];
            QJsonValue hit = firstSet(b, keysOf[i].plain);
            if (hit.isUndefined() && !ov.isEmpty()) {
                if (!baseKnown[i]) {
                    baseKnown[i] = true;
                    baseEntry[i] = firstSet(top, keysOf[i].plain);
                    baseTints[i] = tintsOf(baseEntry[i].isUndefined() ? QJsonValue() : baseEntry[i]);
                }
                for (const QString& t : baseTints[i]) if (ov.contains(t)) { hit = baseEntry[i]; break; }
            }
            if (!hit.isUndefined()) out[r + QLatin1Char('@') + s] = resolveFace(hit, st);
            if (anyParts) {
                const QJsonValue e = firstSet(b, keysOf[i].edges);
                if (!e.isUndefined()) out[r + QLatin1String("::edge@") + s] = edgeEntry(resolveFace(e, st));
            }
        }
    }
    if (anyParts)
        for (int i = 0; i < roles.size(); ++i) {
            const QJsonValue e = firstSet(top, keysOf[i].edges);
            if (!e.isUndefined()) out[roles[i] + QLatin1String("::edge")] = edgeEntry(resolveFace(e, tints));
        }
    // ::shadow on surfaces: a null ends the chain and is written as no layers
    bool anyShadow = false;
    if (anyParts) {
        const auto hit = [&](const Bucket& b, const QStringList& keys) -> QJsonValue {
            for (const QString& k : keys) {
                const auto it = b.constFind(k);
                if (it != b.constEnd() && !it->isUndefined()) return *it;
            }
            return QJsonValue(QJsonValue::Undefined);
        };
        for (int i = 0; i < roles.size(); ++i) {
            if (!keysOf[i].surface) continue;
            const QString& r = roles[i];
            const QJsonValue h = hit(top, keysOf[i].shadows);
            if (!h.isUndefined()) {
                const QJsonObject v = shadowOf(resolveRefs(h, tints));
                out[r + QLatin1String("::shadow")] = v;
                anyShadow = anyShadow || !v.value(QStringLiteral("layers")).toArray().isEmpty();
            }
            for (const QString& s : scopes) {
                const Bucket& b = bucketOf(s);
                if (b.isEmpty()) continue;
                const QJsonValue hs = hit(b, keysOf[i].shadows);
                if (hs.isUndefined()) continue;
                const QJsonObject v = shadowOf(resolveRefs(hs, scopeTints(tree, s, tints)));
                out[r + QLatin1String("::shadow@") + s] = v;
                anyShadow = anyShadow || !v.value(QStringLiteral("layers")).toArray().isEmpty();
            }
        }
    }
    if (anyShadow) out[QStringLiteral("@shadows")] = true;
    if (!scopes.isEmpty()) out[QStringLiteral("@scoped")] = true;
    if (anyParts) out[QStringLiteral("@parts")] = true;
    return out;
}

QJsonObject flattenScopes(const QJsonObject& palette, const QJsonObject& scopes) {
    QJsonObject out = palette;
    for (auto it = scopes.constBegin(); it != scopes.constEnd(); ++it) {
        const QJsonObject sc = it.value().toObject();
        for (auto jt = sc.constBegin(); jt != sc.constEnd(); ++jt) {
            if (jt.key() == QLatin1String("tints")) { out[QLatin1Char('@') + it.key()] = jt.value(); continue; }
            const Selector s = parseSelector(jt.key());
            out[selectorKey(s.key, s.part, it.key())] = jt.value();
        }
    }
    return out;
}
QJsonObject splitScopes(const QJsonObject& flat, QJsonObject* scopesOut) {
    QJsonObject pal, scopes;
    for (auto it = flat.constBegin(); it != flat.constEnd(); ++it) {
        if (it->isNull()) continue;
        if (it.key().startsWith('@')) {
            QJsonObject sc = scopes.value(it.key().mid(1)).toObject();
            sc["tints"] = it.value();
            scopes[it.key().mid(1)] = sc;
            continue;
        }
        const Selector s = parseSelector(it.key());
        if (s.scope.isEmpty()) { pal[it.key()] = it.value(); continue; }
        QJsonObject sc = scopes.value(s.scope).toObject();
        sc[selectorKey(s.key, s.part, {})] = it.value();
        scopes[s.scope] = sc;
    }
    if (scopesOut) *scopesOut = scopes;
    return pal;
}


// ---- format 13 and older: the chain those files were drawn by ---------------------------
// Frozen. A state followed the generic state (buttonHover -> hover), a scoped role did not
// reach a role set unscoped, and two inks had a second parent. pinRoleTree writes what that
// drew into a file, so it draws the same by the tree above.
// the dotted name a role had in formats 11 to 13: read as its id
static const char* kLegacyNodeNames[][2] = {
    {"window", "Surface.Window"}, {"page", "Surface.Page"}, {"chrome", "Surface.Chrome"},
    {"player", "Surface.Player"}, {"panel", "Surface.Panel"}, {"dialog", "Surface.Dialog"},
    {"menu", "Surface.Menu"}, {"toast", "Surface.Toast"}, {"tooltip", "Surface.Tooltip"},
    {"card", "Surface.Card"}, {"scrollbar", "Surface.Scrollbar"},
    {"hover", "Surface:hover"}, {"selected", "Surface:selected"},
    {"title", "Surface.Chrome.Title"}, {"panelHeader", "Surface.Panel.Header"},
    {"cardSelected", "Surface.Card:playing"}, {"cardHover", "Surface.Card:hover"},
    {"button", "Surface.Control.Button"}, {"buttonHover", "Surface.Control.Button:hover"},
    {"buttonPress", "Surface.Control.Button:press"}, {"buttonActive", "Surface.Control.Button:active"},
    {"input", "Surface.Control.Input"}, {"skeleton", "Surface.Control.Skeleton"},
    {"sliderTrack", "Surface.Control.Track"}, {"scrubberTrack", "Surface.Control.ScrubTrack"},
    {"toggleOff", "Surface.Control.ToggleOff"}, {"titleButton", "Surface.Control.TitleButton"},
    {"closeFace", "Surface.Control.Close"},
    {"tabFace", "Surface.Control.Tab"}, {"tabFaceHover", "Surface.Control.Tab:hover"},
    {"tabFacePress", "Surface.Control.Tab:press"}, {"tabFaceActive", "Surface.Control.Tab:active"},
    {"roundFace", "Surface.Control.Round"}, {"roundFaceHover", "Surface.Control.Round:hover"},
    {"roundFacePress", "Surface.Control.Round:press"}, {"roundFaceDisabled", "Surface.Control.Round:disabled"},
    {"primaryFace", "Accent.Primary"}, {"primaryFaceHover", "Accent.Primary:hover"},
    {"primaryFacePress", "Accent.Primary:press"}, {"textOnPrimary", "Ink.OnPrimary"},
    {"iconFace", "Surface.Control.Icon"}, {"iconFaceHover", "Surface.Control.Icon:hover"},
    {"iconFacePress", "Surface.Control.Icon:press"}, {"iconFaceActive", "Surface.Control.Icon:active"},
    {"volumeTrack", "Surface.Control.Track.Volume"}, {"scrollbarTrack", "Surface.Control.Track.Scroll"},
    {"checkBox", "Surface.Control.CheckBox"}, {"checkBoxOn", "Surface.Control.CheckBox:on"},
    {"checkBoxHover", "Surface.Control.CheckBox:hover"}, {"checkBoxOnHover", "Surface.Control.CheckBox:on:hover"},
    {"titleButtonHover", "Surface.Control.TitleButton:hover"},
    {"titleButtonActive", "Surface.Control.TitleButton:active"},
    {"titleButtonPress", "Surface.Control.TitleButton:press"},
    {"closeFaceHover", "Surface.Control.Close:hover"}, {"closeFacePress", "Surface.Control.Close:press"},
    {"buttonDisabled", "Surface.Control.Button:disabled"}, {"buttonFocus", "Surface.Control.Button:focus"},
    {"inputFocus", "Surface.Control.Input:focus"},
    {"textOnHover", "Ink.OnHover"}, {"menuRule", "Line.MenuRule"},
    {"row", "Surface.Row"}, {"rowAlt", "Surface.Row:alt"},
    {"cardArt", "Surface.Card.Art"}, {"badge", "Surface.Badge"}, {"badgeInk", "Ink.Badge"},
    {"mark", "Surface.Badge.Mark"}, {"markInk", "Ink.Badge.Mark"}, {"newDot", "Accent.NewDot"},
    {"link", "Ink.Highlight.Link"}, {"lyricCurrent", "Ink.Lyric"}, {"lyricRest", "Ink.Lyric:rest"},
    {"accent", "Accent"}, {"accentHover", "Accent:hover"}, {"accentPress", "Accent:press"}, {"sliderFill", "Accent.Fill"},
    {"toggleOn", "Accent.ToggleOn"}, {"scrubber", "Accent.Scrub"}, {"graph", "Accent.Graph"},
    {"tabLine", "Accent.TabLine"}, {"volumeFill", "Accent.Fill.Volume"},
    {"text", "Ink.Text"}, {"textSoft", "Ink.Soft"}, {"textDim", "Ink.Dim"}, {"textFaint", "Ink.Faint"},
    {"textOverArt", "Ink.OverArt"}, {"textOnAccent", "Ink.OnAccent"}, {"danger", "Ink.Danger"},
    {"textOnSelected", "Ink.OnSelected"}, {"textDimOnSelected", "Ink.DimOnSelected"},
    {"textOnButton", "Ink.OnButton"}, {"textDimOnButton", "Ink.DimOnButton"},
    {"textOnActive", "Ink.OnActive"},
    {"textOnTitle", "Ink.OnTitle"}, {"close", "Ink.Close"}, {"closeHover", "Ink.Close:hover"},
    {"controlHover", "Ink.Control:hover"}, {"control", "Ink.Control"}, {"controlOff", "Ink.Control:off"},
    {"highlight", "Ink.Highlight"}, {"checkMark", "Ink.CheckMark"}, {"titleGlyph", "Ink.TitleGlyph"},
    {"titleGlyphHover", "Ink.TitleGlyph:hover"}, {"titleGlyphActive", "Ink.TitleGlyph:active"},
    {"border", "Line.Border"}, {"borderStrong", "Line.Strong"}, {"checkBoxInner", "Line.CheckBoxInner"},
    {"windowBorder", "Line.Window"}, {"checkBoxBorder", "Line.CheckBox"},
    {"titleButtonBorderHover", "Line.TitleButton:hover"}, {"windowBorderInner", "Line.Window.Inner"},
    {"windowBorderOuter", "Line.Window.Outer"}, {"titleButtonBorder", "Line.TitleButton"},
    {"sliderKnob", "Knob.Slider"}, {"toggleKnob", "Knob.Toggle"}, {"scrubberKnob", "Knob.Scrub"},
    {"volumeKnob", "Knob.Volume"}, {"scrollbarThumb", "Knob.Scroll"},
};
static const QHash<QString, QString>& legacyNodeIds() {
    static const QHash<QString, QString> m = [] {
        QHash<QString, QString> o;
        for (const auto& r : kLegacyNodeNames) o[QLatin1String(r[1])] = QLatin1String(r[0]);
        return o;
    }();
    return m;
}
static const char* kLegacyParents[][2] = {
    {"title", "chrome"}, {"skeleton", "button"}, {"windowBorder", "borderStrong"},
    {"windowBorderInner", "windowBorder"}, {"windowBorderOuter", "windowBorder"}, {"windowBorderLight", "windowBorder"},
    {"panelHeader", "panel"},
    {"scrubber", "accent"}, {"graph", "accent"}, {"tabLine", "accent"},
    // stays here: Hi-Fi's shipped tile key holds it
    {"segmentActive", "accent"},
    {"highlight", "accent"},
    {"input", "button"}, {"buttonHover", "hover"}, {"buttonPress", "hover"}, {"closeFace", "button"},
    {"closeFaceHover", "buttonHover"}, {"titleButton", "button"}, {"titleButtonHover", "buttonHover"},
    {"titleButtonActive", "buttonActive"}, {"titleButtonBorder", "border"},
    {"titleButtonBorderHover", "borderStrong"}, {"titleButtonPress", "buttonPress"},
    {"tabFace", "button"}, {"tabFaceHover", "buttonHover"}, {"tabFacePress", "buttonPress"},
    {"tabFaceActive", "buttonActive"}, {"roundFace", "button"}, {"roundFaceHover", "buttonHover"},
    {"roundFacePress", "buttonPress"}, {"primaryFace", "accent"}, {"primaryFaceHover", "accentHover"},
    {"primaryFacePress", "accentPress"}, {"textOnPrimary", "textOnAccent"},
    {"iconFace", "button"}, {"iconFaceHover", "buttonHover"}, {"iconFacePress", "buttonPress"},
    {"iconFaceActive", "buttonActive"}, {"roundFaceDisabled", "buttonDisabled"},
    {"mark", "badge"}, {"markInk", "badgeInk"}, {"newDot", "accent"}, {"link", "highlight"},
    {"lyricCurrent", "text"}, {"lyricRest", "textDim"},
    {"closeFacePress", "buttonPress"}, {"sliderTrack", "button"}, {"sliderFill", "accent"},
    {"buttonDisabled", "button"}, {"buttonFocus", "button"}, {"inputFocus", "input"},
    {"accentPress", "accentHover"}, {"textOnHover", "text"}, {"menuRule", "border"}, {"rowAlt", "row"},
    {"toggleOff", "button"}, {"toggleOn", "accent"}, {"buttonActive", "selected"},
    {"scrubberTrack", "button"}, {"scrollbarTrack", "sliderTrack"}, {"scrollbarThumb", "sliderKnob"},
    {"volumeTrack", "sliderTrack"}, {"volumeFill", "sliderFill"}, {"volumeKnob", "sliderKnob"},
    {"cardSelected", "selected"}, {"cardHover", "hover"}, {"checkBox", "input"}, {"checkBoxOn", "checkBox"},
    {"checkBoxHover", "checkBox"}, {"checkBoxOnHover", "checkBoxOn"}, {"checkBoxBorder", "borderStrong"},
    {"textOverArt", "text"}, {"control", "textSoft"}, {"controlOff", "borderStrong"},
    {"controlHover", "text"}, {"textOnSelected", "text"}, {"textDimOnSelected", "textDim"},
    {"textOnButton", "text"}, {"textDimOnButton", "textDim"},
    {"textOnActive", "textOnSelected"},
    {"close", "textDim"}, {"closeHover", "text"}, {"titleGlyph", "textDim"}, {"titleGlyphHover", "text"},
    {"titleGlyphActive", "textOnActive"}, {"checkMark", "toggleOn"}, {"textOnTitle", "textDim"},
};
// newer than format 13: each draws what it stood for then
static const char* kNewerParents[][2] = {
    {"buttonActiveHover", "buttonActive"}, {"tabFaceActiveHover", "tabFaceActive"}, {"tabFaceActivePress", "tabFacePress"},
    {"tabFaceFocus", "buttonFocus"},
    {"roundFaceFocus", "buttonFocus"}, {"iconFaceActiveHover", "iconFaceActive"},
    {"iconFaceActivePress", "iconFacePress"}, {"cardPress", "cardHover"},
    {"cardSelectedHover", "cardSelected"}, {"hoverPress", "hover"}, {"selectedHover", "selected"},
    {"primaryFaceFocus", "primaryFace"},
    {"inputFocusLine", "accent"}, {"inputLine", "Line"}, {"focusRing", "Line"}, {"selection", "Accent"},
    {"textOnSelection", "Ink"},
    {"toggleKnobOn", "toggleKnob"}, {"toggleKnobOff", "toggleKnob"}, {"divider", "border"},
    {"scrim", "Surface"}, {"headerRule", "Line"}, {"settingsRow", "Surface"},
};
// the class a legacy root sits under: the only links the tree adds
static const char* kLegacyRootClass[][2] = {
    {"window", "Surface"}, {"page", "Surface"}, {"chrome", "Surface"}, {"player", "Surface"},
    {"panel", "Surface"}, {"dialog", "Surface"}, {"menu", "Surface"}, {"toast", "Surface"},
    {"tooltip", "Surface"}, {"card", "Surface"}, {"scrollbar", "Surface"}, {"hover", "Surface"},
    {"selected", "Surface"}, {"button", "Surface.Control"},
    {"text", "Ink"}, {"textSoft", "Ink"}, {"textDim", "Ink"}, {"textFaint", "Ink"},
    {"textOnAccent", "Ink"}, {"danger", "Ink"},
    {"border", "Line"}, {"borderStrong", "Line"}, {"checkBoxInner", "Line"},
    {"sliderKnob", "Knob"}, {"toggleKnob", "Knob"}, {"scrubberKnob", "Knob"},
};
static const QHash<QString, QString>& legacyParents() {
    static const QHash<QString, QString> m = [] {
        QHash<QString, QString> o;
        for (const auto& r : kLegacyParents) o[QLatin1String(r[0])] = QLatin1String(r[1]);
        for (const auto& r : kNewerParents) o[QLatin1String(r[0])] = QLatin1String(r[1]);
        for (const auto& r : kLegacyRootClass) o[QLatin1String(r[0])] = QLatin1String(r[1]);
        o[QStringLiteral("Surface.Control")] = QStringLiteral("Surface");
        return o;
    }();
    return m;
}
bool isNewerRole(const QString& role) {
    for (const auto& r : kNewerParents) if (role == QLatin1String(r[0])) return true;
    return false;
}
QStringList unsetNewerKeys(const QStringList& drawnKeys, const QJsonObject& raw) {
    QSet<QString> set;
    for (auto it = raw.constBegin(); it != raw.constEnd(); ++it)
        if (!it.key().startsWith('@')) set.insert(parseSelector(it.key()).key);
    QStringList out;
    for (const QString& k : drawnKeys) {
        if (k.startsWith('@')) continue;
        const QString r = parseSelector(k).key;
        if (isNewerRole(r) && !set.contains(r)) out << k;
    }
    return out;
}
QString legacyParent(const QString& role) {
    const QString p = legacyParents().value(role);
    return isGroup(p) ? QString() : p;
}
QStringList legacyChain(const QString& role) {
    QStringList out;
    for (QString c = role; !c.isEmpty() && out.size() < 16; c = legacyParents().value(c)) out << c;
    return out;
}
static bool legacyGroup(const QString& k) {
    return k == QLatin1String("Surface") || k == QLatin1String("Surface.Control") || k == QLatin1String("Ink")
        || k == QLatin1String("Line") || k == QLatin1String("Knob");
}
// an unset root's colour: a surface's first default up its chain, an ink's own or the text's
static QString legacyDefault(const QString& role) {
    static const QHash<QString, QString> ink{{"text", "#e0e0e0"}, {"textSoft", "#aaaaaa"}, {"textDim", "#888888"},
                                             {"textFaint", "#666666"}, {"textOnAccent", "#ffffff"}, {"badgeInk", "#ffffff"}};
    const RoleRow* row = tables().row.value(role);
    if (row && QLatin1String(row->type) == QLatin1String("ink")) {
        // the five that took their parent's whole ink fell back as it did
        static const QHash<QString, QString> whole{{"textOnPrimary", "textOnAccent"}, {"link", "highlight"}, {"markInk", "badgeInk"},
                                                   {"lyricCurrent", "text"}, {"lyricRest", "textDim"}, {"textOnTitle", "textDim"},
                                                   {"textDimOnSelected", "textDim"}, {"textDimOnButton", "textDim"}};
        if (whole.contains(role)) return legacyDefault(whole.value(role));
        return ink.value(role, ink.value(QStringLiteral("text")));
    }
    for (const QString& k : legacyChain(role)) { const RoleRow* r = tables().row.value(k); if (r && *r->def) return QLatin1String(r->def); }
    return QStringLiteral("#000000");
}
namespace {
struct Won { QString key; QJsonValue entry; bool set = false; };
// the raw key a role's face or edge drew from, unscoped
Won legacyWon(const QJsonObject& raw, const QString& role, const QString& part) {
    if (part.isEmpty()) {
        static const QHash<QString, QString> dimOn{{"textDimOnSelected", "textOnSelected"}, {"textDimOnButton", "textOnButton"}};
        const QString on = dimOn.value(role);
        if (!on.isEmpty() && !isSet(raw, role) && isSet(raw, on)) {
            const Won t = legacyWon(raw, QStringLiteral("text"), {});
            if (!t.set || raw.value(on) != t.entry) return {on, raw.value(on), true};
        }
    }
    for (const QString& k : stopEdge(legacyChain(role), part)) {
        const QString key = selectorKey(k, part, {});
        if (isSet(raw, key)) return {key, raw.value(key), true};
    }
    return {};
}
Won legacyWonIn(const QJsonObject& raw, const QString& role, const QString& part, const QString& scope) {
    bool own = false;
    for (const QString& k : stopEdge(legacyChain(role), part)) {
        const QString key = selectorKey(k, part, scope);
        if (isSet(raw, key) && (!own || legacyGroup(k))) return {key, raw.value(key), true};
        own = own || isSet(raw, selectorKey(k, part, {}));
    }
    return {};
}
Won nowWon(const QJsonObject& raw, const QString& role, const QString& part, const QString& scope) {
    for (const QString& k : partChain(role, part)) {
        const QString key = selectorKey(k, part, scope);
        if (isSet(raw, key)) return {key, raw.value(key), true};
    }
    return {};
}
// what a role's opacity was: its own, else its parents' while the palette left it unset
double legacyOpacity(const QJsonObject& raw, const QJsonObject& op, const QString& role) {
    static const QSet<QString> whole{"textOnPrimary", "link", "markInk", "lyricCurrent", "lyricRest", "textOnTitle",
                                     "textDimOnSelected", "textDimOnButton"};
    if (op.contains(role)) return op.value(role).toDouble(1);
    const bool ink = roleType(role) == QLatin1String("ink");
    if (ink && !whole.contains(role)) return 1;
    if (isSet(raw, role)) return 1;
    if (ink) {
        const Won w = legacyWon(raw, role, {});
        const QString up = w.set && w.key != role && !legacyGroup(w.key) ? w.key : legacyParent(role);
        return up.isEmpty() || up == role ? 1 : legacyOpacity(raw, op, up);
    }
    for (QString c = legacyParent(role); !c.isEmpty(); c = legacyParent(c)) {
        if (op.contains(c)) return op.value(c).toDouble(1);
        if (isSet(raw, c)) break;
    }
    return 1;
}
}   // namespace
QJsonValue drawnEntry(const QJsonObject& palette, const QString& role, bool legacy) {
    const Won w = legacy ? legacyWon(palette, role, {}) : nowWon(palette, role, {}, {});
    if (w.set) return w.entry;
    if (legacy) return legacyDefault(role);
    const QString d = roleDefault(role);
    return !d.isEmpty() ? d : roleType(role) == QLatin1String("ink") ? QStringLiteral("#e0e0e0") : QStringLiteral("#000000");
}
double roleOpacity(const QJsonObject& raw, const QJsonObject& op, const QString& role, bool followTree) {
    if (op.contains(role)) return op.value(role).toDouble(1);
    if (!followTree && isSet(raw, role)) return 1;
    for (const QString& c : kindChain(role).mid(1)) {
        if (isGroup(c)) break;
        if (op.contains(c)) return op.value(c).toDouble(1);
        if (!followTree && isSet(raw, c)) break;
    }
    return 1;
}

double legacyRoleOpacity(const QJsonObject& raw, const QJsonObject& op, const QString& role) { return legacyOpacity(raw, op, role); }

// Frozen: the keys format 14's generators wrote into the built-ins of format 13, each
// saying what it followed there.
QStringList builtInPins(const QString& id) {
    if (id == QLatin1String("modern"))
        return {"cardSelected", "cardHover", "buttonHover", "buttonActive", "controlHover", "controlOff", "closeHover",
                "titleGlyphHover", "titleGlyphActive", "titleButtonBorderHover", "checkBoxHover"};
    if (id == QLatin1String("gel")) return {"primaryFaceHover"};
    return {};
}
RoleTreeEdits editsForRoleTree(const QJsonObject& themeFlat, const QStringList& pinned, const QJsonObject& over,
                               const QJsonObject& themeOpacity, const QJsonObject& uiOpacity) {
    RoleTreeEdits out;
    // the theme as the old chain read it: without the keys that say again what they followed
    QJsonObject was = themeFlat, now = themeFlat;
    for (const QString& k : pinned) was.remove(k);
    const QJsonObject wasTheme = was;
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        if (it->isNull()) { was.remove(it.key()); now.remove(it.key()); }
        else { was[it.key()] = it.value(); now[it.key()] = it.value(); }
    }
    QStringList roles = legacyRoles();
    std::stable_sort(roles.begin(), roles.end(), [](const QString& a, const QString& b) { return kindChain(a).size() < kindChain(b).size(); });
    if (!over.isEmpty())
        for (const QString& r : std::as_const(roles)) {
            const QJsonValue want = drawnEntry(was, r, true), have = drawnEntry(now, r, false);
            if (want == have) continue;
            now[r] = want;
            out.palette[r] = want;
        }
    if (uiOpacity.isEmpty() && out.palette.isEmpty()) return out;
    // and its map without the numbers written for them
    QJsonObject wasMap = themeOpacity, nowMap = themeOpacity;
    for (const QString& k : pinned)
        if (wasMap.contains(k) && std::abs(legacyOpacity(wasTheme, [&] { QJsonObject m = wasMap; m.remove(k); return m; }(), k)
                                           - wasMap.value(k).toDouble(1)) < 1e-9)
            wasMap.remove(k);
    for (auto it = uiOpacity.constBegin(); it != uiOpacity.constEnd(); ++it) { wasMap[it.key()] = it.value(); nowMap[it.key()] = it.value(); }
    for (const QString& r : std::as_const(roles)) {
        const double want = legacyOpacity(was, wasMap, r), have = roleOpacity(now, nowMap, r, false);
        if (std::abs(want - have) < 1e-9) continue;
        nowMap[r] = want;
        out.opacity[r] = want;
    }
    return out;
}

static QString pointerOf(const QString& flatKey) {
    const Selector s = parseSelector(flatKey);
    const QString k = selectorKey(s.key, s.part, {});
    return s.scope.isEmpty() ? QStringLiteral("/palette/") + k : QStringLiteral("/scopes/") + s.scope + QLatin1Char('/') + k;
}
// every pointer at or under `from` again at `to`, where the map has none there
static QJsonObject alsoAt(QJsonObject map, const QString& from, const QString& to) {
    QJsonObject add;
    for (auto it = map.constBegin(); it != map.constEnd(); ++it) {
        if (it.key() != from && !it.key().startsWith(from + QLatin1Char('/'))) continue;
        const QString k = to + it.key().mid(from.size());
        if (!map.contains(k)) add[k] = it.value();
    }
    for (auto it = add.constBegin(); it != add.constEnd(); ++it) map[it.key()] = it.value();
    return map;
}

QJsonObject pinRoleTree(QJsonObject theme, QStringList* pinned, bool reach) {
    const QJsonObject was = canonicalTree(flattenScopes(theme.value("palette").toObject(), theme.value("scopes").toObject()));
    QJsonObject raw = was;
    QStringList roles = legacyRoles();
    // a role newer than the file draws the role it follows, which is pinned already
    roles.removeIf([](const QString& r) { return isNewerRole(r); });
    std::stable_sort(roles.begin(), roles.end(), [](const QString& a, const QString& b) { return kindChain(a).size() < kindChain(b).size(); });
    QSet<QString> scopes;
    bool parts = false;
    for (auto it = was.constBegin(); it != was.constEnd(); ++it) {
        if (it.key().startsWith('@')) continue;
        const Selector s = parseSelector(it.key());
        if (!s.scope.isEmpty()) scopes.insert(s.scope);
        parts = parts || !s.part.isEmpty();
    }
    QList<QPair<QString, QString>> copies;   // a pinned key and the key it copies
    const auto pin = [&](const QString& key, const Won& from, const QJsonValue& literal) {
        raw[key] = from.set ? from.entry : literal;
        if (from.set) copies.append({key, from.key});
        if (pinned) pinned->append(key);
    };
    const QString edge = QStringLiteral("edge");
    for (const QString& r : std::as_const(roles)) {
        const Won o = legacyWon(was, r, {}), n = nowWon(raw, r, {}, {});
        // with nothing set: the first default up the chain, else the text's for an ink and black
        QString now = roleDefault(r);
        if (now.isEmpty()) now = roleType(r) == QLatin1String("ink") ? QStringLiteral("#e0e0e0") : QStringLiteral("#000000");
        const QJsonValue ov = o.set ? o.entry : QJsonValue(legacyDefault(r)), nv = n.set ? n.entry : QJsonValue(now);
        if (ov != nv) pin(r, o, ov);
    }
    if (parts)
        for (const QString& r : std::as_const(roles)) {
            const Won o = legacyWon(was, r, edge), n = nowWon(raw, r, edge, {});
            if (o.set && (!n.set || n.entry != o.entry)) pin(selectorKey(r, edge, {}), o, {});
        }
    for (const QString& s : std::as_const(scopes))
        for (const QString& r : std::as_const(roles)) {
            for (const QString& part : parts ? QStringList{QString(), edge} : QStringList{QString()}) {
                const Won o = legacyWonIn(was, r, part, s), n = nowWon(raw, r, part, s);
                if (o.set && (!n.set || n.entry != o.entry)) pin(selectorKey(r, part, s), o, {});
                else if (reach && !o.set && n.set) {
                    // a scope that did not reach the role: its unscoped look, said in the scope
                    const Won u = legacyWon(was, r, part);
                    if (u.set) pin(selectorKey(r, part, s), u, {});
                    else if (part.isEmpty()) pin(selectorKey(r, part, s), {}, legacyDefault(r));
                }
            }
        }
    QJsonObject scopesOut, palette = splitScopes(raw, &scopesOut);
    // a null stays: it says the role is nothing, and stops what follows it
    const QJsonObject given = theme.value("palette").toObject();
    for (auto it = given.constBegin(); it != given.constEnd(); ++it)
        if (it->isNull() && !palette.contains(it.key())) palette[it.key()] = QJsonValue(QJsonValue::Null);
    theme["palette"] = palette;
    if (!scopesOut.isEmpty()) theme["scopes"] = scopesOut;
    // opacity: what each role drew at, named where the tree now gives another number
    const auto pinOpacity = [&](QJsonObject op) {
        for (const QString& r : std::as_const(roles)) {
            const double o = legacyOpacity(was, op, r), n = roleOpacity(raw, op, r, false);
            if (std::abs(o - n) > 1e-9) op[r] = o;
        }
        return op;
    };
    QJsonObject settings = theme.value("settings").toObject();
    if (settings.value("opacity").isObject()) {
        settings["opacity"] = pinOpacity(settings.value("opacity").toObject());
        theme["settings"] = settings;
    }
    QJsonObject presets = theme.value("presets").toObject();
    if (!presets.isEmpty()) {
        QJsonArray glass = presets.value("transparency").toArray();
        for (int i = 0; i < glass.size(); ++i) {
            QJsonObject g = glass[i].toObject();
            if (g.value("opacity").isObject()) { g["opacity"] = pinOpacity(g.value("opacity").toObject()); glass[i] = g; }
        }
        if (!glass.isEmpty()) presets["transparency"] = glass;
        // a preset that moves a colour moves its copies
        QJsonArray colours = presets.value("colours").toArray();
        for (int i = 0; i < colours.size(); ++i) {
            QJsonObject c = colours[i].toObject();
            QJsonObject refs = c.value("refs").toObject();
            QJsonArray adv = c.value("advanced").toArray();
            for (const auto& cp : std::as_const(copies)) {
                const QString to = pointerOf(cp.first), from = pointerOf(cp.second);
                refs = alsoAt(refs, from, to);
                for (int j = 0; j < adv.size(); ++j) {
                    QJsonObject a = adv[j].toObject();
                    for (const char* k : {"set", "add"})
                        if (a.value(QLatin1String(k)).isObject()) a[QLatin1String(k)] = alsoAt(a.value(QLatin1String(k)).toObject(), from, to);
                    adv[j] = a;
                }
            }
            if (c.contains("refs") || !refs.isEmpty()) c["refs"] = refs;
            if (c.contains("advanced")) c["advanced"] = adv;
            colours[i] = c;
        }
        if (!colours.isEmpty()) presets["colours"] = colours;
        theme["presets"] = presets;
    }
    return theme;
}

}
