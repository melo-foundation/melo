#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QJsonValue>
#include <QString>
#include <QStringList>

#include "ThemeFormat.h"

// Colour and transparency presets a theme carries under `presets` (format
// v12), and wearing them: theme -> transparency preset -> colour preset ->
// its advanced entries. Pure: theme documents in, theme documents out.
namespace ThemePresets {

// RFC 6901 pointers into a JSON document; `~1` is `/`, `~0` is `~`.
// Missing -> QJsonValue::Undefined.
QJsonValue pointerGet(const QJsonObject& doc, const QString& ptr);
// Replaces the value, creating missing objects along the way.
bool pointerSet(QJsonObject& doc, const QString& ptr, const QJsonValue& v);
// Inserts into an array at an index, or appends at `-`; sets an object key.
bool pointerAdd(QJsonObject& doc, const QString& ptr, const QJsonValue& v);
bool pointerRemove(QJsonObject& doc, const QString& ptr);

// Every preset pointer starts at the theme: a ref's key is `/palette/…` or
// `/scopes/…`, an advanced `set` key a pointer. An older one reads as today's: a
// ref key `/hover` is `/palette/hover`, a set key `fontWeight` is
// `/settings/fontWeight`, and an entry whose `when.transparency` names `solid`
// holds as well where Transparency effects are off (`when.effects: false`).
QString refPointer(const QString& key);
QJsonObject currentRefs(const QJsonObject& refs);
QJsonArray currentAdvanced(const QJsonArray& entries);
QJsonObject currentColourPreset(QJsonObject preset);
// `theme.presets.colours|transparency`, [] when none; colour presets as currentColourPreset
QJsonArray colourPresets(const QJsonObject& theme);
QJsonArray transparencyPresets(const QJsonObject& theme);
// the entry with `id`, {} when none
QJsonObject findPreset(const QJsonArray& list, const QString& id);
// `theme.presets.default`, {} when none
QJsonObject defaults(const QJsonObject& theme);
// the settings keys of the transparency part
QStringList transparencyKeys();

// Sets `tints[].colour` (and `shift` for a `{colour, shift}` value) by tint
// id, removes a tint given null, adds one the theme lacks given `{name, colour}`,
// and applies `refs`. Never touches settings or the All colours shift.
QJsonObject withColours(QJsonObject theme, const QJsonObject& preset);
// Writes every transparencyKeys() key the preset has into `theme.settings`.
QJsonObject withTransparency(QJsonObject theme, const QJsonObject& preset);
// whether an advanced entry's `when` holds for the worn transparency, mode and
// Transparency effects; with effects off no `transparency` holds
bool holds(const QJsonObject& when, const QString& transparencyId, const QString& mode, bool effects = true);
// Applies the entries whose `when` holds for the worn transparency and mode.
// A map set at `/settings/opacity` merges role by role into the theme's map, else into
// `settingsBase`'s (the settings the theme resolves to, defaults included).
QJsonObject withAdvanced(QJsonObject theme, const QJsonArray& entries, const QString& transparencyId,
                         const QString& mode, const QJsonObject& settingsBase = {}, bool effects = true);
// `mode` is `light` or `dark`; an empty or unknown id skips its step. `settingsBase`
// is withAdvanced's: the settings a key the theme lacks resolves to.
QJsonObject wear(const QJsonObject& theme, const QString& colourId, const QString& transparencyId,
                 const QString& mode, const QJsonObject& settingsBase = {});

// A stored tints list (ui.tints, a Custom's) and its overrides from before a
// slot could hold a desktop colour itself, worn over `worn` (the theme under
// `preset`). Each slot following a desktop tint melo named, unshifted, at no
// offset holds the desktop colour, and the tint goes when nothing follows it; a
// shifted `desktop-<role>` tint is followed by the slots of `worn` holding that
// role; a melo-named "systemaccent:#x" the preset gives as "#x" is "#x".
struct Stored { QJsonArray tints; QJsonObject overrides; };
Stored desktopColoursOnSlots(const QJsonArray& tints, const QJsonObject& overrides, const QJsonObject& worn,
                             const QJsonObject& preset, const ThemeFormat::DesktopColour& desktop);
// A colour preset saved before then, over `theme`: a tint it gives that the
// theme lacks as a desktop colour is named, as a tint a preset adds; a ref onto
// one at no offset is an `advanced` set of the desktop colour, and the tint goes
// when no ref is left on it; a null for a tint the theme lacks goes.
QJsonObject desktopColoursInPreset(QJsonObject preset, const QJsonObject& theme, const ThemeFormat::DesktopColour& desktop);

// The picked presets' tints, refs and transparency keys as the theme's own, and
// `presets.default` = picks ({colours, light, dark, transparency}). A ref onto a
// slot that follows no tint stays the preset's. Every other preset gains what it
// drew from the values replaced; `settingsBase` stands for a key the theme lacks.
QJsonObject wornAsOwn(QJsonObject theme, const QJsonObject& picks, const QJsonObject& settingsBase = {});

// What melo draws from the worn transparency under the global Amount and
// Transparency effects.
struct Drawn {
    QJsonObject opacity;
    double ground = 1;   // the drawn `window` level; master video and visualizer read it
    bool blur = false;
    bool menuBlur = false;
};
// `settings` holds the worn `opacity` map, `blur` and `menuBlur`.
Drawn drawnTransparency(const QJsonObject& settings, double amount, bool effects);

}   // namespace ThemePresets
