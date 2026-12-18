#include "ThemeMigration.h"
#include "LegacyThemes.h"
#include "ThemeFormat.h"
#include "ThemePresets.h"

#include <QJsonArray>
#include <QJsonValue>
#include <algorithm>
#include <cmath>
#include <functional>

namespace ThemeMigration {
namespace {

using Lookup = std::function<QJsonObject(const QString&)>;

struct Row { const char* id; const char* colours; const char* transparency; const char* mode; };
const Row kRows[] = {
    {"system", "system", "solid", "auto"},
    {"dark-default", "dark", "frosted", "dark"},
    {"midnight-blue", "midnight", "frosted", "dark"},
    {"midnight-stars", "midnight", "frosted", "dark"},
    {"rose", "rose", "frosted", "dark"},
    {"dark-solid", "dark", "solid", "dark"},
    {"oled-black", "oled-black", "solid", "dark"},
    {"charcoal", "charcoal", "solid", "dark"},
    {"forest", "forest", "solid", "dark"},
    {"dark-transparent", "dark", "clear", "dark"},
    {"midnight-transparent", "midnight", "clear", "dark"},
    {"light", "light", "solid", "light"},
    {"light-blue", "light-blue", "solid", "light"},
    {"light-glass", "light", "frosted", "light"},
    {"light-blue-glass", "light-blue", "frosted", "light"},
    {"light-transparent", "light", "clear", "light"},
};
const Row* rowOf(const QString& id) {
    for (const Row& r : kRows) if (id == QLatin1String(r.id)) return &r;
    return nullptr;
}
QString pairOf(const QString& c) {
    if (c == QLatin1String("light")) return QStringLiteral("dark");
    if (c == QLatin1String("midnight")) return QStringLiteral("light-blue");
    if (c == QLatin1String("light-blue")) return QStringLiteral("midnight");
    if (c == QLatin1String("system")) return c;
    return QStringLiteral("light");
}

QJsonObject findIn(const QList<QJsonObject>& list, const QString& id) {
    if (id.isEmpty()) return {};
    for (const QJsonObject& t : list) if (t.value(QStringLiteral("id")).toString() == id) return t;
    return {};
}
QJsonValue J(const QVariant& v) { return QJsonValue::fromVariant(v); }

bool same(const QJsonValue& a, const QJsonValue& b) {
    if (a.isDouble() && b.isDouble()) return std::abs(a.toDouble() - b.toDouble()) < 1e-12;
    if (a.isObject() && b.isObject()) {
        const QJsonObject x = a.toObject(), y = b.toObject();
        if (x.keys() != y.keys()) return false;
        for (auto it = x.begin(); it != x.end(); ++it) if (!same(it.value(), y.value(it.key()))) return false;
        return true;
    }
    if (a.isArray() && b.isArray()) {
        const QJsonArray x = a.toArray(), y = b.toArray();
        if (x.size() != y.size()) return false;
        for (qsizetype i = 0; i < x.size(); ++i) if (!same(x[i], y[i])) return false;
        return true;
    }
    return a == b;
}
bool sameMap(const QJsonObject& a, const QJsonObject& b) {
    if (a.keys() != b.keys()) return false;
    for (auto it = a.begin(); it != a.end(); ++it)
        if (std::abs(it.value().toDouble() - b.value(it.key()).toDouble()) > 1e-9) return false;
    return true;
}

QJsonObject setRoles(const QJsonObject& palette, const QJsonObject& scopes) {
    return ThemeFormat::resolveTree(ThemeFormat::flattenScopes(palette, scopes), {});
}
void fillMaster(QJsonObject& op, double scale, const QJsonObject& roles) {
    if (scale == 1.0) return;
    for (const QString& r : ThemeFormat::legacySurfaceRoles())
        if (!ThemeFormat::isFloatingRole(r) && !op.contains(r) && roles.contains(r) && !roles.value(r).isNull())
            op[r] = scale;
}
double oldOpacity(const QJsonObject& op, const QJsonObject& pal, double scale, const QString& role) {
    const QString base = role.contains(QStringLiteral("::")) ? QStringLiteral("border") : role.section(QLatin1Char('@'), 0, 0);
    if (base != role) {
        QString c = base;
        while (!op.contains(c) && !pal.contains(c) && !ThemeFormat::legacyParent(c).isEmpty()) c = ThemeFormat::legacyParent(c);
        if (op.contains(c)) return op.value(c).toDouble();
    }
    for (QString c = role; !pal.contains(c) && !ThemeFormat::legacyParent(c).isEmpty();) {
        c = ThemeFormat::legacyParent(c);
        if (op.contains(c)) return op.value(c).toDouble();
    }
    return ThemeFormat::isFloatingRole(base) || !ThemeFormat::isLegacySurfaceRole(base) ? 1.0 : scale;
}
double drawnOpacity(const QJsonObject& op, const QJsonObject& pal, double scale, const QString& role) {
    return op.contains(role) ? op.value(role).toDouble() : oldOpacity(op, pal, scale, role);
}
bool drawsNothing(const QJsonObject& pal, const QString& role) {
    const QString base = role.contains(QStringLiteral("::")) ? QStringLiteral("border") : role.section(QLatin1Char('@'), 0, 0);
    if (base != QLatin1String("page") && base != QLatin1String("row")) return false;
    if (pal.contains(role)) return false;
    for (QString c = base; !c.isEmpty(); c = ThemeFormat::legacyParent(c))
        if (pal.contains(c)) return false;
    return true;
}
QJsonObject keptEveryRole(QJsonObject now, const QJsonObject& before, const QJsonObject& oldPal, double scale,
                          const QJsonObject& newPal) {
    QStringList roles = ThemeFormat::legacyRoles() + oldPal.keys() + newPal.keys() + before.keys() + now.keys();
    roles.removeDuplicates();
    for (bool moved = true; moved;) {
        moved = false;
        for (const QString& r : std::as_const(roles)) {
            if (drawsNothing(oldPal, r) && drawsNothing(newPal, r)) continue;
            if (ThemeFormat::isNewerRole(r) && !ThemeFormat::nodeOf(r).contains(QLatin1Char(':'))
                && !oldPal.contains(r) && !newPal.contains(r)) continue;
            const double was = drawnOpacity(before, oldPal, scale, r);
            if (std::abs(drawnOpacity(now, newPal, 1.0, r) - was) > 1e-9) { now[r] = was; moved = true; }
        }
    }
    return now;
}
QJsonObject filledFrom(const QJsonObject& map, const QJsonObject& worn, const QJsonObject& before, const QJsonObject& pal,
                       double scale, const QJsonObject& newPal) {
    QJsonObject out = map;
    for (auto it = worn.begin(); it != worn.end(); ++it)
        if (!map.contains(it.key())) out[it.key()] = drawnOpacity(before, pal, scale, it.key());
    return keptEveryRole(out, before, pal, scale, newPal);
}
bool blurOf(const QJsonObject& s) {
    if (s.contains(QStringLiteral("blur"))) return s.value(QStringLiteral("blur")).toBool();
    return s.value(QStringLiteral("glassBlur")).toString(QStringLiteral("off")) != QLatin1String("off");
}
bool isBlurMode(const QString& m) {
    static const QStringList kModes{"off", "always", "focus", "unfocus", "hover", "away"};
    return kModes.contains(m);
}
QJsonObject inItsTransparency(const QJsonObject& theme, const QVariantMap& ui) {
    const QJsonArray list = ThemePresets::transparencyPresets(theme);
    if (list.isEmpty()) return theme;
    const QString id = theme.value(QStringLiteral("id")).toString();
    QString pick = ui.value(QStringLiteral("themePresets")).toMap().value(id).toMap().value(QStringLiteral("transparency")).toString();
    if (ThemePresets::findPreset(list, pick).isEmpty())
        pick = ThemePresets::defaults(theme).value(QStringLiteral("transparency")).toString();
    QJsonObject p = ThemePresets::findPreset(list, pick);
    if (p.isEmpty()) p = list.first().toObject();
    return ThemePresets::withTransparency(theme, p);
}
void keepMaster(QJsonObject& s, double scale, double ground) {
    if (std::abs(scale - ground) < 1e-9) return;
    for (const char* k : {"video", "visualizer"}) {
        const QString mode = QLatin1String(k) + QStringLiteral("OpacityMode");
        if (s.value(mode).toString() != QLatin1String("master")) continue;
        s[mode] = QStringLiteral("custom");
        s[QLatin1String(k) + QStringLiteral("Opacity")] = scale;
    }
}
QMap<QString, QStringList> withRetired(QMap<QString, QStringList> keysOfPart) {
    QStringList& t = keysOfPart[QStringLiteral("transparency")];
    for (const char* k : {"opacityScale", "glassBlur"})
        if (!t.contains(QLatin1String(k))) t << QLatin1String(k);
    return keysOfPart;
}
QJsonObject tintById(const QJsonArray& list, const QString& id) {
    for (const QJsonValue& v : list) if (v.toObject().value(QStringLiteral("id")).toString() == id) return v.toObject();
    return {};
}

}

QJsonObject foldTransparency(QJsonObject theme) {
    const QJsonObject given = theme.value(QStringLiteral("settings")).toObject();
    QJsonObject s = given;
    const QString scaleKey = QStringLiteral("opacityScale"), glassKey = QStringLiteral("glassBlur");
    const bool scaled = s.contains(scaleKey);
    const bool older = theme.value(QStringLiteral("version")).toInt() < ThemeFormat::kTransparencyVersion;
    if (!scaled && !s.contains(glassKey) && !older) return theme;
    const double k = s.value(scaleKey).toDouble(1);
    const bool pointed = !s.value(QStringLiteral("opacity")).isObject()
                         && theme.value(QStringLiteral("parts")).toObject().contains(QStringLiteral("surfaces"));
    if (k != 1.0 && !pointed) {
        const bool own = s.value(QStringLiteral("opacity")).isObject();
        QJsonObject op = own ? s.value(QStringLiteral("opacity")).toObject()
                             : defaultSettingsJson().value(QStringLiteral("opacity")).toObject();
        const QJsonObject was = op;
        const QJsonObject roles = setRoles(theme.value(QStringLiteral("palette")).toObject(),
                                           theme.value(QStringLiteral("scopes")).toObject());
        fillMaster(op, k, roles);
        op = keptEveryRole(op, was, roles, k, roles);
        if (own || op != was) s[QStringLiteral("opacity")] = op;
    }
    if ((scaled || older) && !pointed) {
        const QJsonObject op = s.value(QStringLiteral("opacity")).isObject()
            ? s.value(QStringLiteral("opacity")).toObject() : defaultSettingsJson().value(QStringLiteral("opacity")).toObject();
        keepMaster(s, k, op.value(QStringLiteral("window")).toDouble(1));
    }
    s.remove(scaleKey);
    if (s.contains(glassKey)) {
        if (!s.contains(QStringLiteral("blur")))
            s[QStringLiteral("blur")] = s.value(glassKey).toString() != QLatin1String("off");
        s.remove(glassKey);
    }
    if (s == given) return theme;
    theme[QStringLiteral("settings")] = s;
    return theme;
}

QJsonObject upToFormat(const QJsonObject& theme, QStringList* pinned) {
    QJsonObject t = foldTransparency(theme);
    if (t.value(QStringLiteral("version")).toInt() < ThemeFormat::kRoleTreeVersion
        && !t.value(QStringLiteral("palette")).toObject().isEmpty()
        && !t.value(QStringLiteral("parts")).toObject().contains(QStringLiteral("palette")))
        t = ThemeFormat::pinRoleTree(t, pinned);
    return t;
}

QJsonObject inlineRetired(QJsonObject theme, const QList<QJsonObject>& legacy,
                          const QMap<QString, QStringList>& livePartKeys) {
    const QMap<QString, QStringList> keysOfPart = withRetired(livePartKeys);
    QJsonObject parts = theme.value(QStringLiteral("parts")).toObject();
    if (parts.isEmpty()) return theme;
    const QJsonObject own = theme.value(QStringLiteral("settings")).toObject();
    QJsonObject s = own;
    bool changed = false;
    for (const QString& part : parts.keys()) {
        const QJsonObject from = findIn(legacy, parts.value(part).toString());
        if (from.isEmpty()) continue;
        changed = true;
        parts.remove(part);
        if (part == QLatin1String("palette")) {
            if (!theme.value(QStringLiteral("palette")).toObject().isEmpty()) continue;
            theme[QStringLiteral("palette")] = from.value(QStringLiteral("palette"));
            for (const char* k : {"tints", "shift", "scopes"}) {
                if (from.contains(QLatin1String(k))) theme[QLatin1String(k)] = from.value(QLatin1String(k));
                else theme.remove(QLatin1String(k));
            }
            continue;
        }
        const QStringList keys = keysOfPart.value(part);
        bool hasOwn = false;
        for (const QString& k : keys) hasOwn = hasOwn || own.contains(k);
        if (hasOwn) continue;
        const QJsonObject fs = from.value(QStringLiteral("settings")).toObject();
        for (const QString& k : keys) if (fs.contains(k)) s[k] = fs.value(k);
    }
    if (!changed) return theme;
    theme[QStringLiteral("settings")] = s;
    if (parts.isEmpty()) theme.remove(QStringLiteral("parts"));
    else theme[QStringLiteral("parts")] = parts;
    theme = upToFormat(theme);
    theme[QStringLiteral("version")] = ThemeFormat::kThemeVersion;
    return theme;
}

MigrationResult migrateToPresets(const QVariantMap& ui, const QList<QJsonObject>& userThemes,
                                 const QList<QJsonObject>& legacy, const QList<QJsonObject>& shipped,
                                 const QMap<QString, QStringList>& livePartKeys) {
    const QMap<QString, QStringList> keysOfPart = withRetired(livePartKeys);
    MigrationResult r;
    QList<QJsonObject> bundled;
    for (const QJsonObject& t : shipped) bundled << foldTransparency(t);
    if (ui.value(QStringLiteral("themeModel")).toInt() >= kThemeModel) return r;
    const QJsonObject modern = findIn(bundled, QStringLiteral("modern"));
    if (modern.isEmpty()) return r;

    QVariantMap set;
    QStringList unset;
    const auto put = [&](const QString& k, const QVariant& v) {
        unset.removeAll(k);
        if (ui.contains(k) && same(J(ui.value(k)), J(v))) set.remove(k);
        else set[k] = v;
    };
    const auto drop = [&](const QString& k) {
        set.remove(k);
        if (ui.contains(k) && !unset.contains(k)) unset << k;
    };
    const QJsonObject defs = defaultSettingsJson();
    const auto orDefault = [&defs](const QJsonObject& s, const QString& k) { return s.contains(k) ? s.value(k) : defs.value(k); };

    QList<QJsonObject> users = userThemes;
    for (QJsonObject& u : users) {
        const QJsonObject n = inlineRetired(u, legacy, keysOfPart);
        if (n != u) { r.newThemes << n; u = n; }
    }
    const Lookup before = [&](const QString& id) {
        QJsonObject t = findIn(legacy, id);
        if (t.isEmpty()) t = findIn(bundled, id);
        return t.isEmpty() ? findIn(userThemes, id) : t;
    };
    const Lookup after = [&](const QString& id) {
        const QJsonObject t = findIn(bundled, id);
        return foldTransparency(t.isEmpty() ? findIn(users, id) : t);
    };

    QStringList lookKeys;
    for (auto it = keysOfPart.begin(); it != keysOfPart.end(); ++it)
        if (it.key() != QLatin1String("behaviour") && it.key() != QLatin1String("size")) lookKeys += it.value();
    const QStringList transparencyKeys = keysOfPart.value(QStringLiteral("transparency"));

    QString id = ui.value(QStringLiteral("activeThemeId")).toString();
    bool looked = false;
    for (const QString& k : lookKeys) looked = looked || ui.contains(k);
    if ((id.isEmpty() && looked) || (!id.isEmpty() && before(id).isEmpty())) id = QStringLiteral("system");
    const Row* row = rowOf(id);
    const bool stars = row && id == QLatin1String("midnight-stars");
    QJsonObject theme = id.isEmpty() ? modern : before(id);
    if (!row) theme = inItsTransparency(theme, ui);

    const QJsonObject own = ThemeFormat::resolvedSettings(theme, keysOfPart, before);
    QJsonObject was = defs;
    for (auto it = own.begin(); it != own.end(); ++it) was[it.key()] = it.value();
    for (const QString& k : lookKeys) if (ui.contains(k)) was[k] = J(ui.value(k));
    const auto rolesOf = [&](const QJsonObject& t, const Lookup& lookup) {
        const QString from = t.value(QStringLiteral("parts")).toObject().value(QStringLiteral("palette")).toString();
        const QJsonObject src = t.value(QStringLiteral("palette")).toObject().isEmpty() && !from.isEmpty() ? lookup(from) : t;
        QJsonObject raw = ThemeFormat::flattenScopes(ThemeFormat::resolvedPalette(t, lookup),
                                                     src.value(QStringLiteral("scopes")).toObject());
        const QVariantMap over = ui.value(QStringLiteral("paletteOverrides")).toMap();
        for (auto it = over.begin(); it != over.end(); ++it) {
            if (it.value().isNull()) raw.remove(it.key());
            else raw[it.key()] = J(it.value());
        }
        return ThemeFormat::resolveTree(raw, {});
    };
    const QJsonObject roles = rolesOf(theme, before);
    const QJsonObject oldMap = was.value(QStringLiteral("opacity")).toObject();
    const double oldScale = was.value(QStringLiteral("opacityScale")).toDouble(1);
    QJsonObject map = oldMap;
    fillMaster(map, oldScale, roles);
    map = keptEveryRole(map, oldMap, roles, oldScale, roles);
    const auto filled = [&](const QJsonObject& worn, const QJsonObject& pal) {
        return filledFrom(map, worn, oldMap, roles, oldScale, pal);
    };
    if (ui.contains(QStringLiteral("opacityScale")) || own.contains(QStringLiteral("opacityScale"))
        || theme.value(QStringLiteral("version")).toInt() < ThemeFormat::kTransparencyVersion)
        keepMaster(was, was.value(QStringLiteral("opacityScale")).toDouble(1), map.value(QStringLiteral("window")).toDouble(1));
    const QString blurKey = QStringLiteral("blur"), glassKey = QStringLiteral("glassBlur");
    const bool blurWas = ui.contains(blurKey) ? ui.value(blurKey).toBool()
                       : ui.contains(glassKey) ? ui.value(glassKey).toString() != QLatin1String("off")
                                               : blurOf(own);
    QString mode = ui.contains(glassKey) ? ui.value(glassKey).toString() : own.value(glassKey).toString();
    if (!isBlurMode(mode)) mode = blurWas ? QStringLiteral("focus") : QStringLiteral("off");

    const QJsonObject starsDoc = findIn(legacy, QStringLiteral("midnight-stars"));
    QString starsId = kStarsId;
    for (int i = 2;; ++i) {
        const QJsonObject t = findIn(users, starsId);
        if (t.isEmpty() || (t.value(QStringLiteral("name")).toString() == QLatin1String("Midnight Stars")
                            && same(t.value(QStringLiteral("palette")), starsDoc.value(QStringLiteral("palette")))))
            break;
        starsId = kStarsId + QLatin1Char('-') + QString::number(i);
    }

    QString newId = id;
    QJsonObject is;
    QVariantMap picks;
    QString colourMode;
    if (stars) {
        QJsonObject n = findIn(users, starsId);
        if (n.isEmpty()) {
            n = theme;
            n[QStringLiteral("id")] = starsId;
            n[QStringLiteral("name")] = QStringLiteral("Midnight Stars");
            n.remove(QStringLiteral("builtIn"));
            n = upToFormat(n);
            n[QStringLiteral("version")] = ThemeFormat::kThemeVersion;
            r.newThemes << n;
        }
        newId = starsId;
        is = foldTransparency(n).value(QStringLiteral("settings")).toObject();
        colourMode = QLatin1String(row->mode);
        picks = {{"dark", QLatin1String(row->colours)}, {"light", pairOf(QLatin1String(row->colours))}};
    } else if (row) {
        const QString colours = QLatin1String(row->colours);
        const QString kind = QLatin1String(row->mode) == QLatin1String("light") ? QStringLiteral("light") : QStringLiteral("dark");
        const QJsonArray list = ThemePresets::transparencyPresets(modern);
        QStringList order{QLatin1String(row->transparency)};
        for (const QJsonValue& v : list) {
            const QString pid = v.toObject().value(QStringLiteral("id")).toString();
            if (!order.contains(pid)) order << pid;
        }
        const bool menuWas = ThemeFormat::menuBlurValue(was.value(QStringLiteral("menuBlur"))).toBool();
        const QJsonObject modernRoles = rolesOf(ThemePresets::wear(modern, colours, QLatin1String(row->transparency), kind, defs), before);
        QString pick;
        double amount = 1;
        bool agreed = false;
        for (const QString& pid : order) {
            const QJsonObject p = ThemePresets::findPreset(list, pid);
            const QJsonObject po = p.value(QStringLiteral("opacity")).toObject();
            const double level = po.value(QStringLiteral("window")).toDouble(1);
            double a = 1;
            if (level < 1) {
                a = (1 - map.value(QStringLiteral("window")).toDouble(1)) / (1 - level);
                if (a < 0 || a > 2) continue;
            }
            const QJsonObject drawn = ThemePresets::drawnTransparency(QJsonObject{{"opacity", po}}, a, true).opacity;
            QJsonObject mine = filled(po, modernRoles);
            static const QStringList content{"player", "card", "button", "hover", "selected", "scrollbar"};
            const auto at65 = [&](const QString& k) { return std::abs(mine.value(k).toDouble(-1) - 0.65) < 1e-9; };
            if (pid == QLatin1String("solid") && std::all_of(content.begin(), content.end(), at65))
                for (const QString& k : mine.keys()) {
                    if (at65(k) && (content.contains(k) || !oldMap.contains(k))) mine[k] = 1.0;
                    if (!drawn.contains(k) && mine.value(k).toDouble() == 1.0) mine.remove(k);
                }
            if (!sameMap(drawn, mine)) continue;
            const bool agrees = p.value(blurKey).toBool() == blurWas
                                && ThemeFormat::menuBlurValue(p.value(QStringLiteral("menuBlur"))).toBool() == menuWas;
            if (pick.isEmpty() || (agrees && !agreed)) { pick = pid; amount = a; agreed = agrees; }
            if (agrees) break;
        }
        const bool custom = pick.isEmpty();
        if (custom) pick = QLatin1String(row->transparency);
        const QJsonObject worn = ThemePresets::wear(modern, colours, pick, kind, defs);
        newId = QStringLiteral("modern");
        is = worn.value(QStringLiteral("settings")).toObject();
        colourMode = QLatin1String(row->mode);
        picks = {{kind, colours}, {kind == QLatin1String("light") ? "dark" : "light", pairOf(colours)}, {"transparency", pick}};
        if (custom)
            put(QStringLiteral("opacity"), filled(ThemePresets::findPreset(list, pick).value(QStringLiteral("opacity")).toObject(), modernRoles).toVariantMap());
        else drop(QStringLiteral("opacity"));
        if (std::abs(amount - 1) > 1e-12 || ui.contains(QStringLiteral("transparencyAmount")))
            put(QStringLiteral("transparencyAmount"), amount);

        if (ui.contains(QStringLiteral("tints"))) {
            const QJsonArray mine = J(ui.value(QStringLiteral("tints"))).toArray();
            const QJsonArray base = theme.value(QStringLiteral("tints")).toArray();
            const QJsonArray modernTints = worn.value(QStringLiteral("tints")).toArray();
            QJsonArray out;
            for (const QJsonValue& v : modernTints) {
                QJsonObject t = v.toObject();
                const QString tid = t.value(QStringLiteral("id")).toString();
                const QJsonObject e = tintById(mine, tid), b = tintById(base, tid);
                for (auto it = e.begin(); it != e.end(); ++it)
                    if (it.key() != QLatin1String("id") && !same(it.value(), b.value(it.key()))) t[it.key()] = it.value();
                out << t;
            }
            for (const QJsonValue& v : mine) {
                const QString tid = v.toObject().value(QStringLiteral("id")).toString();
                if (tid == ThemeFormat::kAllShiftId) out.prepend(v);
                else if (tintById(modernTints, tid).isEmpty()) out << v;
            }
            if (out == modernTints) drop(QStringLiteral("tints"));
            else put(QStringLiteral("tints"), out.toVariantList());
        }
    } else {
        const QJsonObject n = findIn(users, id).isEmpty() ? theme : inItsTransparency(findIn(users, id), ui);
        is = ThemeFormat::resolvedSettings(foldTransparency(n), keysOfPart, after);
    }
    const bool moves = newId != id || stars;

    if (!row || stars) {
        const QJsonObject theirs = orDefault(is, QStringLiteral("opacity")).toObject();
        const QJsonObject mine = filled(theirs, roles);
        if (moves && sameMap(mine, theirs)) drop(QStringLiteral("opacity"));
        else if (ui.contains(QStringLiteral("opacity")) || !sameMap(mine, theirs)) put(QStringLiteral("opacity"), mine.toVariantMap());
    }
    if (was.contains(QStringLiteral("menuBlur")))
        was[QStringLiteral("menuBlur")] = ThemeFormat::menuBlurValue(was.value(QStringLiteral("menuBlur")));
    for (const QString& k : transparencyKeys) {
        if (k == QLatin1String("opacityScale") || k == glassKey || k == blurKey) continue;
        if (!same(was.value(k), orDefault(is, k))) put(k, was.value(k).toVariant());
        else if (moves) drop(k);
        else if (ui.contains(k)) put(k, was.value(k).toVariant());
    }
    if (!ui.contains(blurKey)) {
        QJsonObject drawn = is;
        if (!drawn.contains(blurKey) && !drawn.contains(glassKey)) drawn[glassKey] = defs.value(glassKey);
        if (blurWas != blurOf(drawn)) put(blurKey, blurWas);
    }
    if (!ui.contains(QStringLiteral("blurMode")) && (row || mode != QLatin1String("off")))
        put(QStringLiteral("blurMode"), mode == QLatin1String("off") ? QStringLiteral("focus") : mode);

    if (moves) {
        for (const QString& k : lookKeys) {
            if (transparencyKeys.contains(k) || k == QLatin1String("opacity")) continue;
            if (ui.contains(k) && same(J(ui.value(k)), orDefault(own, k))) drop(k);
        }
    }
    if (row)
        for (const QString& k : keysOfPart.value(QStringLiteral("behaviour")))
            if (!ui.contains(k) && defs.contains(k)) put(k, defs.value(k).toVariant());

    if (!newId.isEmpty()) put(QStringLiteral("activeThemeId"), newId);
    if (!colourMode.isEmpty()) put(QStringLiteral("colourMode"), colourMode);
    if (!picks.isEmpty()) {
        QVariantMap all = ui.value(QStringLiteral("themePresets")).toMap();
        QVariantMap mine = all.value(QStringLiteral("modern")).toMap();
        for (auto it = picks.begin(); it != picks.end(); ++it) mine[it.key()] = it.value();
        all[QStringLiteral("modern")] = mine;
        put(QStringLiteral("themePresets"), all);
    }

    const bool starsKept = stars || !findIn(users, starsId).isEmpty();
    for (const char* key : {"themeFavourites", "themeRecents", "themePins"}) {
        const QString k = QLatin1String(key);
        if (!ui.contains(k)) continue;
        const QStringList list = ui.value(k).toStringList();
        QStringList out;
        for (QString t : list) {
            if (t == QLatin1String("midnight-stars") && starsKept) t = starsId;
            else if (rowOf(t)) t = QStringLiteral("modern");
            if (!out.contains(t)) out << t;
        }
        if (out != list) put(k, out);
    }

    drop(QStringLiteral("opacityScale"));
    drop(glassKey);
    put(QStringLiteral("themeModel"), kThemeModel);
    r.set = set;
    r.unset = unset;
    return r;
}

}
