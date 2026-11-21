#include "ThemePresets.h"

#include <algorithm>
#include <functional>

#include <QHash>
#include <QSet>

#include "ThemeFormat.h"

namespace ThemePresets {

namespace {

enum class Op { Set, Add, Remove };

// "" is the whole document; anything else must start with '/'
bool split(const QString& ptr, QStringList& out) {
    out.clear();
    if (ptr.isEmpty()) return true;
    if (!ptr.startsWith(u'/')) return false;
    const QStringList raw = ptr.mid(1).split(u'/');
    for (QString s : raw) {
        s.replace(QStringLiteral("~1"), QStringLiteral("/"));
        s.replace(QStringLiteral("~0"), QStringLiteral("~"));
        out << s;
    }
    return true;
}

QString escape(QString key) {
    key.replace(u'~', QStringLiteral("~0"));
    key.replace(u'/', QStringLiteral("~1"));
    return key;
}

// a decimal index without leading zeros, below `size + slack`; -1 otherwise
qsizetype indexOf(const QString& seg, qsizetype size, qsizetype slack) {
    if (seg.isEmpty() || (seg.size() > 1 && seg.startsWith(u'0'))) return -1;
    bool ok = false;
    const qsizetype i = seg.toLongLong(&ok);
    return ok && i >= 0 && i < size + slack ? i : -1;
}

bool apply(QJsonValue& node, const QStringList& segs, qsizetype at, Op op, const QJsonValue& v) {
    const QString& seg = segs[at];
    const bool last = at == segs.size() - 1;
    if (node.isObject()) {
        QJsonObject o = node.toObject();
        if (last) {
            if (op == Op::Remove) {
                if (!o.contains(seg)) return false;
                o.remove(seg);
            } else {
                o[seg] = v;
            }
        } else {
            QJsonValue child = o.value(seg);
            if (child.isUndefined() || child.isNull()) {
                if (op != Op::Set) return false;
                child = QJsonObject{};
            }
            if (!apply(child, segs, at + 1, op, v)) return false;
            o[seg] = child;
        }
        node = o;
        return true;
    }
    if (node.isArray()) {
        QJsonArray a = node.toArray();
        if (last) {
            if (op == Op::Add) {
                const qsizetype i = seg == u"-" ? a.size() : indexOf(seg, a.size(), 1);
                if (i < 0) return false;
                a.insert(i, v);
            } else {
                const qsizetype i = indexOf(seg, a.size(), 0);
                if (i < 0) return false;
                if (op == Op::Remove) a.removeAt(i);
                else a[i] = v;
            }
        } else {
            const qsizetype i = indexOf(seg, a.size(), 0);
            if (i < 0) return false;
            QJsonValue child = a.at(i);
            if (!apply(child, segs, at + 1, op, v)) return false;
            a[i] = child;
        }
        node = a;
        return true;
    }
    return false;
}

bool edit(QJsonObject& doc, const QString& ptr, Op op, const QJsonValue& v) {
    QStringList segs;
    if (!split(ptr, segs) || segs.isEmpty()) return false;
    QJsonValue root = doc;
    if (!apply(root, segs, 0, op, v)) return false;
    doc = root.toObject();
    return true;
}

QJsonArray presetList(const QJsonObject& theme, const QString& kind) {
    return theme.value(QStringLiteral("presets")).toObject().value(kind).toArray();
}

// A ref on a `params/tints` element replaces it; any other slot keeps its
// value and takes the ref in its `tint` field.
void applyRef(QJsonObject& theme, const QString& key, const QJsonValue& ref) {
    const QString ptr = refPointer(key);
    QStringList segs;
    if (!split(ptr, segs) || segs.size() < 2) return;
    const qsizetype n = segs.size();
    if (n >= 3 && segs[n - 2] == u"tints" && segs[n - 3] == u"params") {
        pointerSet(theme, ptr, ref);
        return;
    }
    const QJsonValue cur = pointerGet(theme, ptr);
    if (cur.isString())
        pointerSet(theme, ptr, QJsonObject{{QStringLiteral("colour"), cur}, {QStringLiteral("tint"), ref}});
    else if (cur.isObject())
        pointerSet(theme, ptr + QStringLiteral("/tint"), ref);
    else
        pointerSet(theme, ptr, QJsonObject{{QStringLiteral("tint"), ref}});
}

}   // namespace

QString refPointer(const QString& key) {
    if (key.startsWith(QStringLiteral("/palette/")) || key.startsWith(QStringLiteral("/scopes/"))) return key;
    return QStringLiteral("/palette") + key;
}
QJsonObject currentRefs(const QJsonObject& refs) {
    QJsonObject out;
    for (auto it = refs.begin(); it != refs.end(); ++it) out[refPointer(it.key())] = it.value();
    return out;
}
QJsonArray currentAdvanced(const QJsonArray& entries) {
    QJsonArray out;
    for (const QJsonValue& v : entries) {
        QJsonObject e = v.toObject();
        if (e.contains(QStringLiteral("set"))) {
            QJsonObject set;
            const QJsonObject given = e.value(QStringLiteral("set")).toObject();
            for (auto it = given.begin(); it != given.end(); ++it)
                set[it.key().startsWith(u'/') ? it.key() : QStringLiteral("/settings/") + escape(it.key())] = it.value();
            e[QStringLiteral("set")] = set;
        }
        // an older melo wore `solid` with Transparency effects off: the entry holds
        // with effects on as it says, and a twin holds with them off
        const QJsonObject when = e.value(QStringLiteral("when")).toObject();
        const QJsonValue t = when.value(QStringLiteral("transparency"));
        if (!when.contains(QStringLiteral("effects"))
            && ((t.isString() && t.toString() == u"solid") || (t.isArray() && t.toArray().contains(QStringLiteral("solid"))))) {
            QJsonObject on = when, off = when;
            on[QStringLiteral("effects")] = true;
            off.remove(QStringLiteral("transparency"));
            off[QStringLiteral("effects")] = false;
            e[QStringLiteral("when")] = on;
            out << e;
            QJsonObject twin = e;
            twin[QStringLiteral("when")] = off;
            out << twin;
            continue;
        }
        out << e;
    }
    return out;
}
QJsonObject currentColourPreset(QJsonObject preset) {
    if (preset.contains(QStringLiteral("refs")))
        preset[QStringLiteral("refs")] = currentRefs(preset.value(QStringLiteral("refs")).toObject());
    if (preset.contains(QStringLiteral("advanced")))
        preset[QStringLiteral("advanced")] = currentAdvanced(preset.value(QStringLiteral("advanced")).toArray());
    return preset;
}

bool holds(const QJsonObject& when, const QString& transparencyId, const QString& mode, bool effects) {
    const QJsonValue fx = when.value(QStringLiteral("effects"));
    if (fx.isBool() && fx.toBool() != effects) return false;
    const QJsonValue t = when.value(QStringLiteral("transparency"));
    if (!effects && (t.isString() || t.isArray())) return false;
    if (t.isString() && t.toString() != transparencyId) return false;
    if (t.isArray() && !t.toArray().contains(transparencyId)) return false;
    const QJsonValue m = when.value(QStringLiteral("mode"));
    if (m.isString() && m.toString() != mode) return false;
    return true;
}

QJsonValue pointerGet(const QJsonObject& doc, const QString& ptr) {
    QStringList segs;
    if (!split(ptr, segs)) return QJsonValue(QJsonValue::Undefined);
    QJsonValue node = doc;
    for (const QString& seg : segs) {
        if (node.isObject()) {
            node = node.toObject().value(seg);
        } else if (node.isArray()) {
            const QJsonArray a = node.toArray();
            const qsizetype i = indexOf(seg, a.size(), 0);
            if (i < 0) return QJsonValue(QJsonValue::Undefined);
            node = a.at(i);
        } else {
            return QJsonValue(QJsonValue::Undefined);
        }
    }
    return node;
}

bool pointerSet(QJsonObject& doc, const QString& ptr, const QJsonValue& v) { return edit(doc, ptr, Op::Set, v); }
bool pointerAdd(QJsonObject& doc, const QString& ptr, const QJsonValue& v) { return edit(doc, ptr, Op::Add, v); }
bool pointerRemove(QJsonObject& doc, const QString& ptr) { return edit(doc, ptr, Op::Remove, {}); }

QJsonArray colourPresets(const QJsonObject& theme) {
    QJsonArray out;
    for (const QJsonValue& v : presetList(theme, QStringLiteral("colours"))) out << currentColourPreset(v.toObject());
    return out;
}
QJsonArray transparencyPresets(const QJsonObject& theme) {
    QJsonArray out;
    for (const QJsonValue& v : presetList(theme, QStringLiteral("transparency"))) {
        QJsonObject p = v.toObject();
        if (p.contains(QStringLiteral("menuBlur"))) p[QStringLiteral("menuBlur")] = ThemeFormat::menuBlurValue(p.value(QStringLiteral("menuBlur")));
        out << p;
    }
    return out;
}

QJsonObject findPreset(const QJsonArray& list, const QString& id) {
    for (const QJsonValue& v : list) {
        const QJsonObject p = v.toObject();
        if (!id.isEmpty() && p.value(QStringLiteral("id")).toString() == id) return p;
    }
    return {};
}

QJsonObject defaults(const QJsonObject& theme) {
    return theme.value(QStringLiteral("presets")).toObject().value(QStringLiteral("default")).toObject();
}

QStringList transparencyKeys() {
    return {QStringLiteral("opacity"),          QStringLiteral("blur"),
            QStringLiteral("menuBlur"),         QStringLiteral("glassContrast"),
            QStringLiteral("glassSaturation"),  QStringLiteral("videoOpacityMode"),
            QStringLiteral("videoOpacity"),     QStringLiteral("visualizerOpacityMode"),
            QStringLiteral("visualizerOpacity")};
}

QJsonObject withColours(QJsonObject theme, const QJsonObject& preset) {
    const QJsonObject given = preset.value(QStringLiteral("tints")).toObject();
    if (!given.isEmpty()) {
        QJsonArray tints = theme.value(QStringLiteral("tints")).toArray();
        QSet<QString> had;
        for (qsizetype i = 0; i < tints.size(); ++i) {
            QJsonObject t = tints[i].toObject();
            had.insert(t.value(QStringLiteral("id")).toString());
            const QJsonValue g = given.value(t.value(QStringLiteral("id")).toString());
            // a merge patch by id: null takes the tint away
            if (g.isNull()) { tints.removeAt(i--); continue; }
            if (g.isString()) {
                t[QStringLiteral("colour")] = g;
            } else if (g.isObject()) {
                // field by field: null takes the field away
                const QJsonObject go = g.toObject();
                for (auto f = go.begin(); f != go.end(); ++f) {
                    if (f.key() == QLatin1String("id")) continue;
                    if (f.value().isNull()) t.remove(f.key()); else t[f.key()] = f.value();
                }
            } else {
                continue;
            }
            tints[i] = t;
        }
        // a named tint the theme lacks is added
        for (auto it = given.begin(); it != given.end(); ++it) {
            const QJsonObject go = it.value().toObject();
            if (had.contains(it.key()) || !go.contains(QStringLiteral("name"))) continue;
            QJsonObject t{{QStringLiteral("id"), it.key()}};
            for (auto f = go.begin(); f != go.end(); ++f) t[f.key()] = f.value();
            tints.append(t);
        }
        theme[QStringLiteral("tints")] = tints;
    }
    const QJsonObject refs = preset.value(QStringLiteral("refs")).toObject();
    for (auto it = refs.begin(); it != refs.end(); ++it) applyRef(theme, it.key(), it.value());
    return theme;
}

QJsonObject withTransparency(QJsonObject theme, const QJsonObject& preset) {
    QJsonObject settings = theme.value(QStringLiteral("settings")).toObject();
    for (const QString& key : transparencyKeys())
        if (preset.contains(key)) settings[key] = preset.value(key);
    theme[QStringLiteral("settings")] = settings;
    return theme;
}

QJsonObject withAdvanced(QJsonObject theme, const QJsonArray& entries, const QString& transparencyId,
                         const QString& mode, const QJsonObject& settingsBase, bool effects) {
    for (const QJsonValue& ev : currentAdvanced(entries)) {
        const QJsonObject e = ev.toObject();
        if (!holds(e.value(QStringLiteral("when")).toObject(), transparencyId, mode, effects)) continue;
        const QJsonObject set = e.value(QStringLiteral("set")).toObject();
        for (auto it = set.begin(); it != set.end(); ++it) {
            QJsonValue v = it.value();
            // the opacity map merges: the roles it does not name keep theirs
            if (it.key() == u"/settings/opacity" && v.isObject()) {
                const QJsonObject settings = theme.value(QStringLiteral("settings")).toObject();
                const QJsonValue cur = settings.contains(QStringLiteral("opacity")) ? settings.value(QStringLiteral("opacity"))
                                                                                   : settingsBase.value(QStringLiteral("opacity"));
                if (cur.isObject()) {
                    QJsonObject m = cur.toObject();
                    const QJsonObject given = v.toObject();
                    for (auto r = given.begin(); r != given.end(); ++r) m[r.key()] = r.value();
                    v = m;
                }
            }
            pointerSet(theme, it.key(), v);
        }
        const QJsonObject add = e.value(QStringLiteral("add")).toObject();
        for (auto it = add.begin(); it != add.end(); ++it) pointerAdd(theme, it.key(), it.value());
        for (const QJsonValue& p : e.value(QStringLiteral("remove")).toArray()) pointerRemove(theme, p.toString());
    }
    return theme;
}

QJsonObject wear(const QJsonObject& theme, const QString& colourId, const QString& transparencyId,
                 const QString& mode, const QJsonObject& settingsBase) {
    QJsonObject out = theme;
    const QJsonObject tp = findPreset(transparencyPresets(theme), transparencyId);
    if (!tp.isEmpty()) out = withTransparency(out, tp);
    const QJsonObject cp = findPreset(colourPresets(theme), colourId);
    if (!cp.isEmpty()) {
        out = withColours(out, cp);
        out = withAdvanced(out, cp.value(QStringLiteral("advanced")).toArray(), transparencyId, mode, settingsBase);
    }
    return out;
}

namespace {
// the ref `key` reaches in the theme as it is, Undefined where the slot follows no tint
QJsonValue refAt(const QJsonObject& theme, const QString& key) {
    const QString ptr = refPointer(key);
    QStringList segs;
    if (!split(ptr, segs) || segs.size() < 2) return QJsonValue(QJsonValue::Undefined);
    const qsizetype n = segs.size();
    const QJsonValue cur = pointerGet(theme, ptr);
    if (n >= 3 && segs[n - 2] == u"tints" && segs[n - 3] == u"params") return cur.isObject() ? cur : QJsonValue(QJsonValue::Undefined);
    const QJsonValue tint = cur.isObject() ? cur.toObject().value(QStringLiteral("tint")) : QJsonValue(QJsonValue::Undefined);
    return tint.isObject() ? tint : QJsonValue(QJsonValue::Undefined);
}
}   // namespace

QJsonObject wornAsOwn(QJsonObject theme, const QJsonObject& picks, const QJsonObject& settingsBase) {
    QJsonObject presets = theme.value(QStringLiteral("presets")).toObject();
    if (presets.isEmpty()) return theme;
    QJsonArray colours = presets.value(QStringLiteral("colours")).toArray();
    const QJsonObject cp = findPreset(colours, picks.value(QStringLiteral("colours")).toString());
    if (!cp.isEmpty() && !theme.value(QStringLiteral("palette")).toObject().isEmpty()) {
        // only a ref over a ref is taken in: another preset can give that one back
        QJsonObject refs;
        const QJsonObject given = cp.value(QStringLiteral("refs")).toObject();
        for (auto it = given.begin(); it != given.end(); ++it)
            if (!refAt(theme, it.key()).isUndefined()) refs[it.key()] = it.value();
        const QJsonObject tints = cp.value(QStringLiteral("tints")).toObject();
        QHash<QString, QJsonObject> ownTints;
        for (const QJsonValue& v : theme.value(QStringLiteral("tints")).toArray())
            ownTints.insert(v.toObject().value(QStringLiteral("id")).toString(), v.toObject());
        // each other preset takes, as its own, what it drew from the values replaced
        for (qsizetype i = 0; i < colours.size(); ++i) {
            QJsonObject p = currentColourPreset(colours[i].toObject());
            if (p.value(QStringLiteral("id")) == cp.value(QStringLiteral("id"))) continue;
            QJsonObject pr = p.value(QStringLiteral("refs")).toObject(), pt = p.value(QStringLiteral("tints")).toObject();
            for (auto it = refs.begin(); it != refs.end(); ++it)
                if (!pr.contains(it.key())) pr[it.key()] = refAt(theme, it.key());
            for (auto it = tints.begin(); it != tints.end(); ++it) {
                const QJsonValue mine = pt.value(it.key());
                // a tint the picked preset adds is one this preset takes away
                if (!ownTints.contains(it.key())) {
                    if (it.value().toObject().contains(QStringLiteral("name")) && mine.isUndefined()) pt[it.key()] = QJsonValue::Null;
                    continue;
                }
                const QJsonObject t = ownTints.value(it.key());
                // a tint the picked preset takes away is one this preset adds, as the theme had it
                if (it.value().isNull()) {
                    if (mine.isNull()) continue;
                    QJsonObject add = t;
                    add.remove(QStringLiteral("id"));
                    if (mine.isString()) add[QStringLiteral("colour")] = mine;
                    const QJsonObject mo = mine.toObject();
                    for (auto f = mo.begin(); f != mo.end(); ++f) add[f.key()] = f.value();
                    pt[it.key()] = add;
                    continue;
                }
                // a shift the picked preset sets is given back as the theme's, none being 0, 1, 0
                const bool shifts = it.value().toObject().contains(QStringLiteral("shift"));
                const QJsonValue shift = t.contains(QStringLiteral("shift"))
                    ? t.value(QStringLiteral("shift"))
                    : QJsonValue(QJsonObject{{QStringLiteral("l"), 0}, {QStringLiteral("c"), 1}, {QStringLiteral("h"), 0}});
                if (mine.isNull()) continue;
                if (mine.isObject() && mine.toObject().contains(QStringLiteral("shift"))) continue;
                if (!mine.isUndefined() && !shifts) continue;
                const QJsonValue colour = mine.isUndefined() ? t.value(QStringLiteral("colour"))
                                        : mine.isObject() ? mine.toObject().value(QStringLiteral("colour")) : mine;
                pt[it.key()] = shifts || t.contains(QStringLiteral("shift"))
                    ? QJsonValue(QJsonObject{{QStringLiteral("colour"), colour}, {QStringLiteral("shift"), shift}})
                    : colour;
            }
            // a tint's other fields the picked preset sets are given back as the theme's, absent as null
            for (auto it = tints.begin(); it != tints.end(); ++it) {
                if (!it.value().isObject() || !ownTints.contains(it.key())) continue;
                const QJsonValue mine = pt.value(it.key());
                if (mine.isNull()) continue;
                QJsonObject mo = mine.isObject() ? mine.toObject()
                               : mine.isString() ? QJsonObject{{QStringLiteral("colour"), mine}} : QJsonObject{};
                const QJsonObject t = ownTints.value(it.key()), given = it.value().toObject();
                bool added = false;
                for (auto f = given.begin(); f != given.end(); ++f) {
                    if (f.key() == QLatin1String("colour") || f.key() == QLatin1String("shift") || mo.contains(f.key())) continue;
                    mo[f.key()] = t.contains(f.key()) ? t.value(f.key()) : QJsonValue(QJsonValue::Null);
                    added = true;
                }
                if (added) pt[it.key()] = mo;
            }
            if (!pr.isEmpty()) p[QStringLiteral("refs")] = pr;
            if (!pt.isEmpty()) p[QStringLiteral("tints")] = pt;
            colours[i] = p;
        }
        presets[QStringLiteral("colours")] = colours;
        theme = withColours(theme, QJsonObject{{QStringLiteral("tints"), tints}, {QStringLiteral("refs"), refs}});
    }
    QJsonArray glass = presets.value(QStringLiteral("transparency")).toArray();
    const QJsonObject tp = findPreset(glass, picks.value(QStringLiteral("transparency")).toString());
    if (!tp.isEmpty()) {
        const QJsonObject own = theme.value(QStringLiteral("settings")).toObject();
        for (qsizetype i = 0; i < glass.size(); ++i) {
            QJsonObject p = glass[i].toObject();
            for (const QString& k : transparencyKeys()) {
                if (!tp.contains(k) || p.contains(k)) continue;
                const QJsonValue was = own.contains(k) ? own.value(k) : settingsBase.value(k);
                if (!was.isUndefined()) p[k] = was;
            }
            glass[i] = p;
        }
        presets[QStringLiteral("transparency")] = glass;
        theme = withTransparency(theme, tp);
    }
    QJsonObject def;
    for (const char* k : {"colours", "light", "dark", "transparency"}) {
        const QString v = picks.value(QLatin1String(k)).toString();
        if (!v.isEmpty()) def[QLatin1String(k)] = v;
    }
    if (def.isEmpty()) presets.remove(QStringLiteral("default"));
    else presets[QStringLiteral("default")] = def;
    theme[QStringLiteral("presets")] = presets;
    return theme;
}

namespace {
// a desktop colour's tint under the name melo gave it, unshifted and not one of `own`
bool melosDesktopTint(const QJsonObject& t, const QSet<QString>& own) {
    const QString kind = ThemeFormat::desktopKind(t.value(QStringLiteral("colour")).toString());
    const QString name = t.value(QStringLiteral("name")).toString();
    return !kind.isEmpty() && !own.contains(t.value(QStringLiteral("id")).toString()) && !t.contains(QStringLiteral("shift"))
        && (name == ThemeFormat::desktopTintName(kind) || name == ThemeFormat::oldDesktopTintName(kind));
}
// a shifted tint of `role`'s old id: each slot of `palette` holding the role's
// colour follows it at no offset, as it did when the slot followed the tint
void followShifted(const QJsonObject& t, const QJsonObject& palette, const ThemeFormat::TintMap& live,
                   const std::function<void(const QString&, const QJsonValue&)>& put) {
    const QString colour = t.value(QStringLiteral("colour")).toString(), id = t.value(QStringLiteral("id")).toString();
    if (!t.contains(QStringLiteral("shift")) || !colour.startsWith(QLatin1String("system:"))
        || id != QStringLiteral("desktop-") + colour.mid(7))
        return;
    for (auto it = palette.begin(); it != palette.end(); ++it)
        if (it.value().toString() == colour)
            put(it.key(), ThemeFormat::followDesktop(it.value(), {{colour, id}}, live));
}
}   // namespace

Stored desktopColoursOnSlots(const QJsonArray& tints, const QJsonObject& overrides, const QJsonObject& worn,
                             const QJsonObject& preset, const ThemeFormat::DesktopColour& desktop) {
    const QJsonObject given = preset.value(QStringLiteral("tints")).toObject();
    QHash<QString, QString> ownNames;
    QSet<QString> own;
    for (const QJsonValue& v : worn.value(QStringLiteral("tints")).toArray()) {
        own.insert(v.toObject().value(QStringLiteral("id")).toString());
        ownNames.insert(v.toObject().value(QStringLiteral("id")).toString(), v.toObject().value(QStringLiteral("name")).toString());
    }
    Stored out{{}, overrides};
    QHash<QString, QString> made;
    QJsonArray list;
    for (const QJsonValue& v : tints) {
        QJsonObject t = v.toObject();
        const QString id = t.value(QStringLiteral("id")).toString(), colour = t.value(QStringLiteral("colour")).toString();
        const bool melos = melosDesktopTint(t, {});
        if (melosDesktopTint(t, own)) made.insert(id, colour);
        // the desktop accent a preset now gives fixed, at the same fallback, is that colour
        if (colour.startsWith(QLatin1String("systemaccent:")) && (melos || t.value(QStringLiteral("name")).toString() == ownNames.value(id))
            && given.value(id).toString() == colour.mid(13))
            t[QStringLiteral("colour")] = given.value(id);
        list.append(t);
    }
    // a desktop role's tint the theme had and has no more, still followed
    QSet<QString> ids;
    for (const QJsonValue& v : list) ids.insert(v.toObject().value(QStringLiteral("id")).toString());
    for (auto it = overrides.begin(); it != overrides.end(); ++it) {
        if (it.key().startsWith(u'@')) continue;
        for (const QString& id : ThemeFormat::tintsOf(it.value())) {
            const QString role = id.mid(8);
            if (ids.contains(id) || !id.startsWith(QLatin1String("desktop-")) || ThemeFormat::desktopRoleName(role).isEmpty()) continue;
            const QString colour = QStringLiteral("system:") + role;
            list.append(QJsonObject{{QStringLiteral("id"), id}, {QStringLiteral("name"), ThemeFormat::desktopTintName(colour)},
                                    {QStringLiteral("colour"), colour}});
            ids.insert(id);
            made.insert(id, colour);
        }
    }
    const ThemeFormat::TintMap live = ThemeFormat::tintMap(list, desktop);
    for (const QJsonValue& v : list)
        followShifted(v.toObject(), worn.value(QStringLiteral("palette")).toObject(), live, [&](const QString& key, const QJsonValue& e) {
            if (!out.overrides.contains(key)) out.overrides[key] = e;
        });
    QSet<QString> followed;
    for (auto it = out.overrides.begin(); it != out.overrides.end(); ++it) {
        if (it.key().startsWith(u'@')) continue;
        it.value() = ThemeFormat::desktopAtZero(it.value(), made, desktop);
        for (const QString& id : ThemeFormat::tintsOf(it.value())) followed.insert(id);
    }
    for (const QJsonValue& v : list) {
        const QString id = v.toObject().value(QStringLiteral("id")).toString();
        if (!made.contains(id) || followed.contains(id)) out.tints.append(v);
    }
    return out;
}

QJsonObject desktopColoursInPreset(QJsonObject preset, const QJsonObject& theme, const ThemeFormat::DesktopColour& desktop) {
    QJsonObject given = preset.value(QStringLiteral("tints")).toObject();
    if (given.isEmpty()) return preset;
    QSet<QString> own;
    for (const QJsonValue& v : theme.value(QStringLiteral("tints")).toArray()) own.insert(v.toObject().value(QStringLiteral("id")).toString());
    // what a tint the theme lacks gave: a desktop colour, a shift
    QHash<QString, QString> made;
    QJsonArray shifted;
    for (auto it = given.begin(); it != given.end();) {
        if (own.contains(it.key())) { ++it; continue; }
        const QJsonObject go = it.value().toObject();
        const QString colour = it.value().isString() ? it.value().toString() : go.value(QStringLiteral("colour")).toString();
        if (it.value().isNull()) { it = given.erase(it); continue; }
        if (go.contains(QStringLiteral("name")) || !ThemeFormat::isDesktopColour(colour)) { ++it; continue; }
        const QString name = ThemeFormat::desktopTintName(ThemeFormat::desktopKind(colour));
        if (go.contains(QStringLiteral("shift"))) {
            shifted.append(QJsonObject{{QStringLiteral("id"), it.key()}, {QStringLiteral("name"), name},
                                       {QStringLiteral("colour"), colour}, {QStringLiteral("shift"), go.value(QStringLiteral("shift"))}});
            it.value() = QJsonObject{{QStringLiteral("name"), name}, {QStringLiteral("colour"), colour}, {QStringLiteral("shift"), go.value(QStringLiteral("shift"))}};
        } else {
            made.insert(it.key(), colour);
            it.value() = QJsonObject{{QStringLiteral("name"), name}, {QStringLiteral("colour"), colour}};
        }
        ++it;
    }
    if (made.isEmpty() && shifted.isEmpty() && given == preset.value(QStringLiteral("tints")).toObject()) return preset;
    QJsonObject refs = currentRefs(preset.value(QStringLiteral("refs")).toObject());
    QJsonArray advanced = currentAdvanced(preset.value(QStringLiteral("advanced")).toArray());
    // a ref onto one of them at no offset: the slot holds the desktop colour
    QSet<QString> followed;
    QJsonObject set;
    QJsonArray remove;
    for (auto it = refs.begin(); it != refs.end();) {
        const QString id = it.value().toObject().value(QStringLiteral("id")).toString();
        const QString ptr = refPointer(it.key());
        const QJsonValue there = pointerGet(theme, ptr);
        const QJsonValue at = ThemeFormat::desktopAtZero(QJsonObject{{QStringLiteral("colour"), there.isObject() ? there.toObject().value(QStringLiteral("colour")) : there},
                                                                     {QStringLiteral("tint"), it.value()}}, made, desktop);
        if (!made.contains(id) || !at.isString()) {
            if (!id.isEmpty()) followed.insert(id);
            ++it; continue;
        }
        const QJsonObject o = there.toObject();
        bool plain = true;
        for (auto k = o.begin(); k != o.end(); ++k) plain = plain && (k.key() == QLatin1String("colour") || k.key() == QLatin1String("tint"));
        if (plain) {
            set[ptr] = at;
        } else {
            set[ptr + QStringLiteral("/colour")] = at;
            remove.append(ptr + QStringLiteral("/tint"));
        }
        it = refs.erase(it);
    }
    for (auto it = made.begin(); it != made.end(); ++it)
        if (!followed.contains(it.key())) given.remove(it.key());
    // a shifted one: the theme's slots holding its colour follow it
    const ThemeFormat::TintMap live = ThemeFormat::tintMap(shifted, desktop);
    for (const QJsonValue& v : shifted)
        followShifted(v.toObject(), theme.value(QStringLiteral("palette")).toObject(), live, [&](const QString& key, const QJsonValue& e) {
            const QString k = QStringLiteral("/palette/") + key;
            if (!refs.contains(k) && e.toObject().value(QStringLiteral("tint")).isObject()) refs[k] = e.toObject().value(QStringLiteral("tint"));
        });
    if (!set.isEmpty()) {
        QJsonObject entry{{QStringLiteral("set"), set}};
        if (!remove.isEmpty()) entry[QStringLiteral("remove")] = remove;
        advanced.append(entry);
        preset[QStringLiteral("advanced")] = advanced;
    }
    if (refs.isEmpty()) preset.remove(QStringLiteral("refs")); else preset[QStringLiteral("refs")] = refs;
    preset[QStringLiteral("tints")] = given;
    return preset;
}

Drawn drawnTransparency(const QJsonObject& settings, double amount, bool effects) {
    // effects off draws as amount 0
    if (!effects) amount = 0;
    QJsonObject op = settings.value(QStringLiteral("opacity")).toObject();
    const double level = op.value(QStringLiteral("window")).toDouble(1);
    // the floor is 0.05, or the authored level when it is lower: amount 1 changes nothing
    const double ground = std::clamp(1 - (1 - level) * amount, std::min(0.05, level), 1.0);
    // a scoped key ("card@home") is its role's
    const auto roleOf = [](const QString& k) { const qsizetype at = k.indexOf(QLatin1Char('@')); return at > 0 ? k.left(at) : k; };
    if (level < 1) {
        for (auto it = op.begin(); it != op.end(); ++it) {
            const QString r = roleOf(it.key());
            if (!ThemeFormat::isSurfaceRole(r) || ThemeFormat::isFloatingRole(r)) continue;
            const double o = it.value().toDouble();
            // a ground of 0 has no ratios: amount scales each surface's see-through
            it.value() = level <= 0 ? std::clamp(1 - (1 - o) * amount, 0.0, 1.0) : std::min(1.0, o / level * ground);
        }
    }
    Drawn d;
    d.ground = level <= 0 ? op.value(QStringLiteral("window")).toDouble(1) : level < 1 ? ground : 1;
    d.blur = effects && settings.value(QStringLiteral("blur")).toBool();
    const QJsonValue mb = settings.value(QStringLiteral("menuBlur"));
    d.menuBlur = effects && ThemeFormat::menuBlurValue(mb).toBool();
    if (!effects) {
        op[QStringLiteral("menu")] = 1.0;
        op[QStringLiteral("tooltip")] = 1.0;
        for (auto it = op.begin(); it != op.end(); ++it)
            if (it.key() != roleOf(it.key()) && (roleOf(it.key()) == QLatin1String("menu") || roleOf(it.key()) == QLatin1String("tooltip"))) it.value() = 1.0;
    }
    d.opacity = op;
    return d;
}

}   // namespace ThemePresets
