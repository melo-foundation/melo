#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QJsonValue>
#include <QString>
#include <QStringList>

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

// `theme.presets.colours|transparency`, [] when none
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
// whether an advanced entry's `when` holds for the worn transparency and mode
bool holds(const QJsonObject& when, const QString& transparencyId, const QString& mode);
// Applies the entries whose `when` holds for the worn transparency and mode.
// A map set at a settings key merges key by key into the theme's map, else into
// `settingsBase`'s (the settings the theme resolves to, defaults included).
QJsonObject withAdvanced(QJsonObject theme, const QJsonArray& entries, const QString& transparencyId,
                         const QString& mode, const QJsonObject& settingsBase = {});
// `mode` is `light` or `dark`; an empty or unknown id skips its step. `settingsBase`
// is withAdvanced's: the settings a key the theme lacks resolves to.
QJsonObject wear(const QJsonObject& theme, const QString& colourId, const QString& transparencyId,
                 const QString& mode, const QJsonObject& settingsBase = {});

// A stored tints list (ui.tints, a Custom's) worn over `preset`: without each
// desktop tint under a name melo gave it that the preset takes away, has no
// shift and no slot of `overrides` follows; a melo-given name `theme` now
// spells otherwise takes the theme's; a melo-named "systemaccent:#x" the preset
// gives as "#x" is "#x".
QJsonArray withoutTakenTints(const QJsonArray& stored, const QJsonObject& preset, const QJsonArray& themeTints,
                             const QJsonObject& overrides);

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
