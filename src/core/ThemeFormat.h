#pragma once
#include <cmath>
#include <functional>
#include <QHash>
#include <QJsonArray>
#include <QMap>
#include <QJsonObject>
#include <QJsonValue>
#include <QString>
#include <QStringList>

// The theme FORMAT, apart from the store that holds themes: the role list,
// the version, and the parts a theme is made of. Pure Qt Core, so it can
// be linked into a test without the store's sidecar and settings behind it.
// See the top of ThemeStore.cpp for what the format is and why.
namespace ThemeFormat {
// 13: a theme's bars under `bars` as stacks (docs/bar-layout.md)
// 14: the role tree: a state follows its part, a narrower scope wins (pinRoleTree)
constexpr int kThemeVersion = 14;
constexpr int kRoleTreeVersion = 14;
// files from this version on fold transparency as the current format does
constexpr int kTransparencyVersion = 12;
// the oldest file this build reads as it is; older ones are skipped
constexpr int kThemeMinVersion = 10;
// a saved or exported bar layout's `format`; a newer file loads and keeps its own
constexpr int kLayoutFormat = 13;

QStringList surfaceRoles();                  // every role of type surface (the role table)
bool isSurfaceRole(const QString& key);
QStringList legacySurfaceRoles();            // format 12 and older: the 27 Amount scaled
bool isLegacySurfaceRole(const QString& key);
// panel, dialog, menu, toast, tooltip: their own opacity under Amount
bool isFloatingRole(const QString& key);
// one number per surface role, `content` for the ones contentOpacity used to multiply
QJsonObject opacityJson(double content);
// settings.opacityScale folded into the opacity map. A role's own opacity is
// absolute (see Theme.qml roleFrom) and a theme names every role, so the scale
// on its own reaches nothing; the non-floating surfaces are multiplied by it
// once, here.
QJsonObject foldOpacityScale(const QJsonObject& settings);

// The keys older files carry, read as today's: visualizerBg "transparent" is
// visualizerOpacityMode "master", any other value "opaque". With partKeys (a
// theme's transparency keys) a theme that has none of them drops the key
// instead, so it does not gain a transparency part.
QJsonObject migrateSettings(const QJsonObject& settings, const QStringList& partKeys = {});
// A built-in theme as its generators write it, the one normaliser they share:
// empty top-level blocks dropped. Each of these is a problem, its key named: a
// retired key, an app setting (size, behaviour), a look setting missing, a
// menuBlur that is not a bool. Keys sort when the document is written.
QJsonObject normalisedBuiltIn(const QJsonObject& theme, QStringList* problems);
// menuBlur as a bool: an older "on" is true, "off" false
QJsonValue menuBlurValue(const QJsonValue& v);
// artTone (with artDark, artLight) as the mediaFilter it reads as; `colour` is no layers
QJsonValue mediaFilterFromArtTone(const QString& tone, const QJsonValue& dark, const QJsonValue& light);
// presets' set pointers as today's: /settings/artTone becomes /settings/mediaFilter
QJsonObject migratePresetSet(const QJsonObject& set);
QJsonObject migratePresets(QJsonObject presets);

// The built-in bar layouts as stacked documents (docs/bar-layout.md): rows,
// centre, strip, ministrip.
QJsonObject builtInLayout(const QString& id);
QStringList builtInLayoutIds();
QString builtInLayoutName(const QString& id);   // "" for none
// A bar look or ink given inline (an object, or a string starting '#'),
// drawn under a palette key of its own: "~" + 16 hex digits of its SHA-1.
// Such keys are drawn only, never written.
bool isInlineValue(const QJsonValue& v);
QString inlineKey(const QJsonValue& v);
// A theme's `font`: one family or a comma list, quotes stripped.
QStringList fontList(const QString& font);
// The first family of `font` that `has` holds, `monospace` standing for
// `fixed`; "" when none is.
QString pickFont(const QString& font, const std::function<bool(const QString&)>& has,
                 const QString& fixed);
// every inline look, text, face, faceHover, facePress and glyphInk of a document's items and variants, at any depth
QList<QJsonValue> inlineValues(const QJsonObject& doc);
// every key cell's `face`, inline or a palette key, that has no `faceHover`, at any depth
QList<QJsonValue> facesWithoutHover(const QJsonObject& doc);
// the key a face's derived hover is drawn under, less "Hover": its inline key, or "~" + its palette key
QString faceKey(const QJsonValue& v);
// A bar layout with every row `role`/`ink` and cell `backing*` read as panels
// (docs/bar-layout.md); a document without them comes back equal.
QJsonObject panelLayout(const QJsonObject& doc);
// A bar layout as stacks (docs/bar-layout.md): its rows, edge rows, panels'
// rows and variants as containers, after panelLayout. A document from a
// source older than `format` 13, or one with rows, also takes format 13's
// renames; a current document comes back equal.
QJsonObject stackLayout(const QJsonObject& doc, int format = 0);
// A theme is the parts it has: `palette` when it has colours; a settings
// part when any of the part's keys is in `settings`; and a part named in
// `parts` as a pointer to another theme, when that theme has it. The parts,
// in the strip's order, and a theme's settings with its pointers resolved
// through `lookup` (a theme by id, or an empty object).
QStringList partKinds();
QStringList partsOf(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                    const std::function<QJsonObject(const QString&)>& lookup);
QJsonObject resolvedSettings(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                             const std::function<QJsonObject(const QString&)>& lookup);
QJsonObject resolvedPalette(const QJsonObject& theme, const std::function<QJsonObject(const QString&)>& lookup);
// windowOverBackground (the ground over the background) taken out of the settings and
// folded into the background's opacity
void migrateGroundOrder(QJsonObject& settings, const QJsonObject& palette);
// Taking parts of a theme: for the keys of the parts taken, the theme's
// value (merged with the defaults) is set and a key it lacks is cleared;
// for the keys of the parts kept, the current value is written down so the
// switch cannot replace it. Pure: settings and lists in, a patch and a
// clear list out. {"patch": {…}, "clear": [...]}
QJsonObject partsPatch(const QJsonObject& themeSettings, const QJsonObject& current,
                       const QStringList& takenKeys, const QStringList& keptKeys);

// An SVG file as a glyph entry. viewBox (or width/height) becomes `vb` and
// `ink`; every path, rect, circle, ellipse, polygon, polyline and line
// becomes path data; a translate — including a viewBox origin — is folded
// into the coordinates and any other transform is refused. Fill or stroke is
// whatever the first shape says. {"ok": true, "entry": {…}} or
// {"ok": false, "error": "…"}, the error being what the settings row shows.
QJsonObject importGlyphSvg(const QByteArray& svg);
// A file as a glyph entry: an SVG that reduces to paths is paths; any other
// SVG or picture is {"image": "<file url>"}, drawn in its own colours.
QJsonObject importGlyphFile(const QString& localPath, const QByteArray& bytes);

// ---- the role tree (docs/theme-format.md, "The role tree") ------------------
// One table, src/qml/style/roles.js: a role or a group, its parent, its type.
// A role's file key is its id ("card"); its node is its path ("Surface.Card",
// "Surface.Control.Button:hover"), what the editor shows.
QString nodeOf(const QString& role);         // "card" -> "Surface.Card"; "" when unknown
QString legacyOf(const QString& node);       // "Surface.Card" -> "card"; "" for a group
QString canonicalKey(const QString& nodeOrRole);   // a node's palette key: its id
QStringList legacyRoles();                   // every role, in table order
QString roleParent(const QString& id);       // the part a state is of, the role or group above a part
QString roleType(const QString& id);         // surface ink line knob accent; "" for a group
QString roleDefault(const QString& id);      // the first default up its chain, "" for none
QJsonArray roleTable();                      // every row, with its node and chain
QJsonObject nodeParents();                   // node -> parent node ("" for a root)
// format 13 and older: the role a role followed, "" for a root
QString legacyParent(const QString& role);
// a role the tree gained after format 13
bool isNewerRole(const QString& role);
// the drawn keys of newer roles the raw palette never names, bare, scoped or a part
QStringList unsetNewerKeys(const QStringList& drawnKeys, const QJsonObject& raw);
QStringList legacyChain(const QString& role);
// A file of format 13 or older with every role the old chain drew differently
// written out (palette, scopes, opacity maps, preset pointers): it draws the same.
// reach: also where a scope's key now reaches a role it did not, the role's own
// look said in that scope; a built-in says those itself, for what is drawn there.
QJsonObject pinRoleTree(QJsonObject theme, QStringList* pinned = nullptr, bool reach = true);
// what format 13 and older drew a role at from a map
double legacyRoleOpacity(const QJsonObject& rawPalette, const QJsonObject& opacity, const QString& role);
// Edits kept from a format 13 build (ui.paletteOverrides, ui.opacity), over the worn
// theme's flat palette and opacity map: the roles that followed an edited one then
// and would not now, each with what it drew, to add to the edits.
struct RoleTreeEdits { QJsonObject palette, opacity; };
RoleTreeEdits editsForRoleTree(const QJsonObject& themeFlat, const QStringList& pinned, const QJsonObject& overrides,
                               const QJsonObject& themeOpacity, const QJsonObject& uiOpacity);
// the keys format 14 wrote into a built-in of format 13 (pinRoleTree); pinned, above
QStringList builtInPins(const QString& id);
// the entry a role draws from a palette: the nearest set up its chain, else its default;
// legacy: by the chain format 13 and older drew by
QJsonValue drawnEntry(const QJsonObject& palette, const QString& role, bool legacy = false);
// a role's opacity from a map: its own, else its chain's while the palette
// leaves it unset; followTree: its chain's whether set or not
double roleOpacity(const QJsonObject& rawPalette, const QJsonObject& opacity, const QString& role, bool followTree);
// The ids an unset node draws from, itself first: a state's part at rest, the same
// state of the part's parent, that parent, and up to the groups.
QStringList kindChain(const QString& nodeOrRole);
QStringList scopeNames();                    // the containers; an element scope (<container>.<element>) besides
// Palette keys: <key>, <key>@<scope>, <key>::<part>, <key>::<part>@<scope>,
// and @<scope> for a scope's tint overrides.
struct Selector { QString key, part, scope; };
Selector parseSelector(const QString& k);
// A theme's own palette key: "own.<name>", a prefix no role takes. Its entry
// may carry "kind" (a role or class): scopes reach it as they reach that kind,
// and an entry holding only "kind" draws the kind's.
inline const QString kOwnPrefix = QStringLiteral("own.");
bool isOwnKey(const QString& key);
QString ownKind(const QJsonValue& entry);   // the canonical kind it names, "" for none
QString selectorKey(const QString& key, const QString& part, const QString& scope);

// ---- tints ------------------------------------------------------------------------
// A tint is a colour the theme names (A, B, … or Brass); a colour slot that
// follows one keeps its own offset from it in OKLCH, taken when it was
// assigned, so assigning moves nothing and moving the tint moves every place
// with its offset. Against a grey tint, where a chroma ratio has no meaning,
// the offset is in absolute chroma and the place keeps its own hue, and the
// tint's chroma and hue shift apply to the place itself.
// sRGB 0..1 with alpha; hex is #RRGGBB, or #AARRGGBB with alpha, Qt's order
struct Rgb { double r = 0, g = 0, b = 0, a = 1; bool ok = false; };
Rgb parseHex(const QString& s);   // #rgb, #rrggbb, #aarrggbb; ok false otherwise
QString toHex(const Rgb& c);
double greyOf(const Rgb& c);
double deltaE(const Rgb& a, const Rgb& b);   // OKLab distance
double cmax(double L, double da, double db);
struct Lch { double L, C, h; };   // h in degrees
Lch lchOf(const Rgb& c);
Rgb fromLch(const Lch& c, double alpha);
constexpr double kGreyTint = 0.01;   // below this chroma a tint has no hue to follow
constexpr double kGreyPlace = 0.015; // below this a slot is a grey: a whole-part assign leaves it
// a tint, and the shift it gives every place: lightness, chroma ×, hue °; with
// hueSet ("hmode": "set") shiftH is the hue every place takes
// which places draw a tint's layers: plain colours, every place but opt-outs, every place
enum class TintApply { Follow, Forced, Always };
// where the layers go in a place: in place of its layer, beneath it, above it
enum class TintPosition { Replace, Under, Over };
constexpr int kTintLayers = 8;      // layers on one tint
constexpr int kEntryLayers = 16;    // layers in one resolved entry
struct TintDef {
    Rgb colour; double shiftL = 0, shiftC = 1, shiftH = 0; bool hueSet = false;
    QJsonArray layers;
    TintApply apply = TintApply::Follow;
    TintPosition position = TintPosition::Replace;
};
using TintMap = QHash<QString, TintDef>;
// A desktop colour: "systemaccent[:#fallback]" or "system:<role>". Its kind is
// "systemaccent" for the first, the whole value for the second.
bool isDesktopColour(const QString& v);
QString desktopKind(const QString& v);
// a desktop role's name on screen: "borderStrong" is "Strong border"; "" for none
QString desktopRoleName(const QString& role);
// a desktop colour's tint name: "Desktop accent", "Desktop strong border"
QString desktopTintName(const QString& kind);
// the name an older melo gave it: "Desktop borderStrong"
QString oldDesktopTintName(const QString& kind);
// A desktop colour as it is now: a hex, or "" when the desktop gives none.
using DesktopColour = std::function<QString(const QString&)>;
// A tint's colour may be a desktop colour, drawn as `desktop` gives it; with
// none, "systemaccent:#x" draws #x and any other is no tint.
TintMap tintMap(const QJsonArray& tints, const DesktopColour& desktop = {});
// every slot of an entry holding a desktop colour, as `desktop` draws it now
QJsonValue withDesktopColours(const QJsonValue& entry, const DesktopColour& desktop);
// each slot whose colour is a desktop colour follows the tint `idByKind` names
// for its kind, at no offset; its literal is the colour it draws now
QJsonValue followDesktop(const QJsonValue& entry, const QHash<QString, QString>& idByKind, const TintMap& tints);
// each slot following a tint of `colourById` at no offset and at the alpha its
// desktop colour draws holds that desktop colour instead
QJsonValue desktopAtZero(const QJsonValue& entry, const QHash<QString, QString>& colourById, const DesktopColour& desktop);
Lch shifted(const TintDef& t);
// {id, l, c, h} or, for a grey tint, {id, l, dc, hue}
QJsonObject placeRef(const Rgb& place, const TintDef& t, const QString& id);
Rgb placeColour(const QJsonObject& ref, const TintDef& t, double alpha);
// The theme's shift of every colour (All colours), drawn over each slot's own
// colour, its tint's shift included: lightness, chroma ×, hue °. Kept with
// the tints as the entry of id kAllShiftId; a file holds it as "shift".
struct Shift {
    double l = 0, c = 1, h = 0;
    bool hueSet = false;   // h is the hue every coloured slot takes
    bool none() const { return !hueSet && l == 0 && c == 1 && std::fmod(h, 360) == 0; }
};
inline const QString kAllShiftId = QStringLiteral("*");
Shift allShift(const QJsonArray& tints);
Rgb shiftColour(const Rgb& c, const Shift& s);
// every colour slot of a resolved entry shifted; images and plugin fills keep theirs
QJsonValue shiftEntry(const QJsonValue& entry, const Shift& s);
// every colour anywhere in a value (a setting: a frame's bands); images and plugin fills keep theirs
QJsonValue shiftAll(const QJsonValue& v, const Shift& s);
// An image layer's picture that follows its colour: pixels near `from` (its
// params.from) move as `from` moves to `to` (the layer's colour), whole within
// half of `range` (OKLab distance, lightness at half weight), none past it.
constexpr double kPictureRange = 0.35;
struct PictureMove {
    Rgb from, to;
    double range = kPictureRange;
    bool none() const;
    QString key() const;   // empty for none
};
// from a resolved layer: params.from, params.range and colour
PictureMove pictureMove(const QJsonObject& layer);
Rgb moveColour(const Rgb& c, const PictureMove& m);
// slots, in the order an entry is walked: colour, layers, stops, halo
int slotCount(const QJsonValue& entry);
QStringList slotNames(const QJsonValue& entry);
// up to four tints (Ground, Surface, Accent, Ink) from a palette, and the
// palette with the slots that are their hue following them, colours unchanged
QJsonObject suggestTints(const QJsonObject& palette, const QStringList& takenIds, QJsonArray* tintsOut);
QJsonObject slotRef(const QJsonValue& entry, int index);
QJsonValue assignTint(const QJsonValue& entry, int index, const QString& id, const TintDef& t);
QJsonValue untint(const QJsonValue& entry, int index, const QString& id);
QJsonValue setOffsets(const QJsonValue& entry, int index, const QJsonObject& offsets);
// slot `index`'s ref with `layers: false` (on false) or without it
QJsonValue setPlaceLayers(const QJsonValue& entry, int index, bool on);
// WCAG contrast of two colours, 1 … 21
double contrastRatio(const Rgb& a, const Rgb& b);
QJsonValue setSlotColour(const QJsonValue& entry, int index, const QString& hex);
QJsonValue resolveRefs(const QJsonValue& e, const TintMap& tints);
// each place on a tint with layers drawn as that stack in its own colour; refs left for resolveRefs
QJsonValue expandTintLayers(const QJsonValue& entry, const TintMap& tints);
// refs kept, each literal brought up to date: what a file holds
QJsonObject withLiterals(const QJsonObject& palette, const TintMap& tints);
QString firstColour(const QJsonValue& e);
QStringList tintsOf(const QJsonValue& entry);
QStringList literalsOf(const QJsonValue& entry);
QString roleClass(const QString& role);      // Surfaces, Text, Accent, Lines, Knobs

// ---- resolution ----------------------------------------------------------------
// The palette QML reads, from the raw tree: legacy roles as the file and the
// overrides have them, a legacy root under a set class node filled from it,
// <role>@<scope> for a role a scope changes, <role>::edge[@scope] where a node
// sets the part; tints applied. Unchanged for a palette with no tree keys.
QJsonObject resolveTree(const QJsonObject& raw, const TintMap& tints);
// a stack of plain colours with the colour it composites to under `@flat`; any other entry as it is
QJsonValue flatStack(const QJsonValue& e);
// a ::shadow entry as QML draws it: { layers: 0 … 4 of { dx, dy, blur, spread, colour } }, clamped
QJsonObject shadowOf(const QJsonValue& entry);
// an ::edge entry as QML draws it: `width` whole px 1 … 8, dropped when not a number
QJsonValue edgeEntry(const QJsonValue& entry);
// the winning canonical key for a role's part in a scope chain, innermost first
struct Hit { QString key; QJsonValue entry; };
Hit resolveScoped(const QJsonObject& raw, const QString& nodeOrRole, const QStringList& scopes,
                  const QString& part);
// a theme's `scopes` block as flat keys, and back
QJsonObject flattenScopes(const QJsonObject& palette, const QJsonObject& scopes);
QJsonObject splitScopes(const QJsonObject& flat, QJsonObject* scopesOut);
}
