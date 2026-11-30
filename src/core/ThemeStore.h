#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QFont>
#include <QHash>
#include <QMap>
#include <QObject>
#include <QVariantList>
#include <QVariantMap>
#include <QPair>
#include <QSet>
#include <functional>
class QTimer;
#include <memory>

class QThreadPool;

class SettingsStore;
class PictureBaker;
namespace PictureBake { struct Pic; }

// Theme system backend; the role model is at the top of ThemeStore.cpp, the
// format in ThemeFormat. Built-in themes are compiled in; user themes are
// <config>/melo/themes/<id>.json; the active id is ui.activeThemeId. QML's
// `Theme` singleton binds to the resolved palette/settings maps exposed
// here; components never read colours from ThemeStore directly.
// "systemaccent:#fallback" resolves to the OS accent (QPalette highlight,
// fed by the portal on Plasma/GNOME).
class ThemeStore : public QObject {
    Q_OBJECT
    // The palette and the settings change separately, so a window-radius
    // edit does not re-resolve every surface and ink and rebuild every fill.
    Q_PROPERTY(QVariantMap palette READ palette NOTIFY paletteChanged)
    // paletteMoved comes before every paletteChanged: Theme reads a role through the
    // keys it resolves from, so an edit re-runs the bindings of what changed only
    Q_PROPERTY(bool paletteMoves READ paletteMoves CONSTANT)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    // the settings as authored, before Amount, Transparency effects and Blur:
    // what an editor reads to write a value back
    Q_PROPERTY(QVariantMap authoredSettings READ authoredSettings NOTIFY settingsChanged)
    // the look keys the worn theme or a ui override sets, each true; the rest are defaults
    Q_PROPERTY(QVariantMap ownSettingKeys READ ownSettingKeys NOTIFY settingsChanged)
    Q_PROPERTY(QString activeId READ activeId NOTIFY themeChanged)
    Q_PROPERTY(QString activeName READ activeName NOTIFY themeChanged)
    Q_PROPERTY(bool activeBuiltIn READ activeBuiltIn NOTIFY themeChanged)
    // Edited is a state: the active theme with edits over it that no file
    // holds — palette overrides, an arranged bar, or any look setting that
    // differs from what the theme resolves to. Size and behaviour never count.
    Q_PROPERTY(bool dirty READ dirty NOTIFY themeChanged)
    Q_PROPERTY(QVariantList themes READ themes NOTIFY themesChanged)
    // a slot's unsaved arrangement moved: what draws a slot re-reads it; themes and their tiles stay
    Q_PROPERTY(int layoutsGen READ layoutsGen NOTIFY layoutsChanged)
    // Why the last importTheme() returned nothing. QML shows it rather than
    // leaving a refused import looking like a click that did not register.
    Q_PROPERTY(QString lastError READ lastError NOTIFY lastErrorChanged)
    // the import being read: its ticket (0 when none), files checked and of how many
    Q_PROPERTY(int importTicket READ importTicket NOTIFY importProgressChanged)
    Q_PROPERTY(int importDone READ importDone NOTIFY importProgressChanged)
    Q_PROPERTY(int importTotal READ importTotal NOTIFY importProgressChanged)
    Q_PROPERTY(bool canUndo READ canUndo NOTIFY historyChanged)
    Q_PROPERTY(bool canRedo READ canRedo NOTIFY historyChanged)
    // the worn theme's tints: [{id, name, colour, strength, places, roles}]
    Q_PROPERTY(QVariantList tints READ tints NOTIFY revisionChanged)
    // the All colours shift over every colour: {l, c, h}
    Q_PROPERTY(QVariantMap allShift READ allShift NOTIFY revisionChanged)
    // moves on every apply, also one that draws the same: a tint assigned or
    // made changes no colour, and what lists tints or places reads this
    Q_PROPERTY(int revision READ revision NOTIFY revisionChanged)
    // the kind tree: node -> parent node, and legacy role -> node
    Q_PROPERTY(QVariantMap nodeParents READ nodeParents CONSTANT)
    Q_PROPERTY(QVariantMap nodeNames READ nodeNames CONSTANT)
    // ---- colour and transparency presets of the worn theme ----
    // light · dark · auto (ui.colourMode)
    Q_PROPERTY(QString colourMode READ colourMode WRITE setColourMode NOTIFY presetsChanged)
    // [{id, name, mode, swatch: [hex…], builtIn}]; the swatch's first colour is the ground
    Q_PROPERTY(QVariantList colourPresets READ colourPresets NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList transparencyPresets READ transparencyPresets NOTIFY presetsChanged)
    // the worn theme's option rows: [{ id, name, values: [{ value, label }], value }]
    Q_PROPERTY(QVariantList themeOptions READ themeOptions NOTIFY presetsChanged)
    Q_PROPERTY(QString lightPick READ lightPick NOTIFY presetsChanged)
    Q_PROPERTY(QString darkPick READ darkPick NOTIFY presetsChanged)
    Q_PROPERTY(QString wornColour READ wornColour NOTIFY presetsChanged)
    Q_PROPERTY(QString wornTransparency READ wornTransparency NOTIFY presetsChanged)
    // the worn preset with edits over it
    Q_PROPERTY(bool colourCustom READ colourCustom NOTIFY themeChanged)
    // each row's Custom swatch, keyed light, dark, or "" on a one-kind theme:
    // { id: "custom", name, mode, swatch, picked }
    Q_PROPERTY(QVariantMap colourCustoms READ colourCustoms NOTIFY colourCustomsChanged)
    Q_PROPERTY(bool transparencyCustom READ transparencyCustom NOTIFY themeChanged)
    // the OS asks for reduced transparency: drawn as Transparency effects Off
    Q_PROPERTY(bool effectsForced READ effectsForced NOTIFY presetsChanged)
    // while on, palette and setting edits become entries of the worn colour
    // preset's advanced list, set at the pointer edited
    Q_PROPERTY(bool recordAdvanced READ recordAdvanced WRITE setRecordAdvanced NOTIFY recordAdvancedChanged)

public:
    explicit ThemeStore(SettingsStore* settings, QObject* parent = nullptr);
    ~ThemeStore() override;
    // Built-in themes with pictures: <dir>/<id>/theme.json, pictures beside it,
    // its "bars" (an older file's "layouts") built in too. Call before the settings load.
    void addBundledThemes(const QString& dir);
    // a theme's preview tile, {key, png}, into its export; and a tile an
    // import brought, handed on under the theme's new id
    using TileOut = std::function<QPair<QString, QByteArray>(const QString& id)>;
    using TileIn = std::function<void(const QString& id, const QString& key, const QByteArray& png)>;
    void setTileHooks(TileOut out, TileIn in) { tileOut_ = std::move(out); tileIn_ = std::move(in); }
    QString themesDir() const { return themesDir_; }

    // The desktop changed its colours — re-resolve. See the System theme in
    // ThemeStore.cpp: its palette is sentinels, so it is only ever as current
    // as the last time this ran.
    bool eventFilter(QObject* obj, QEvent* ev) override;

    QVariantMap palette() const { return resolvedPalette_; }
    bool paletteMoves() const { return true; }
    QVariantMap settings() const { return shownSettings_; }
    // before advanced entries, so a map an editor copies and writes back carries
    // no advanced value as an edit; while recording, what the recording writes over
    QVariantMap authoredSettings() const { return recordAdvanced_ ? mergedSettings_ : authoredBase_; }
    QVariantMap ownSettingKeys() const { return ownKeys_; }
    Q_INVOKABLE QVariant authoredSetting(const QString& key) const { return authoredSettings().value(key); }
    QString activeId() const { return activeId_; }
    QString activeName() const;
    bool activeBuiltIn() const;
    QVariantList themes() const;   // [{id, name, builtIn, modified}] (modified is the source file's epoch ms)
    int layoutsGen() const { return layoutsGen_; }
    // the desktop tokens resolved; a palette with none is as given
    static QVariantMap tokensResolved(const QJsonObject& pal);
    // what draws: the tree with its tints, the system tokens, then the All colours shift
    static QVariantMap drawnPalette(const QJsonObject& raw, const QJsonArray& tints);

    // selecting a theme COPIES its settings into the live
    // settings blob (ui.*); appearance edits afterwards are standalone
    Q_INVOKABLE void setActive(const QString& id);
    // the parts of a theme to take: with "palette" among them the theme
    // becomes the active one, without it the parts land on the current
    // theme; a part not taken keeps its values through the switch
    Q_INVOKABLE void applyThemeParts(const QString& id, const QStringList& parts);
    // Take parts…: another theme's parts shown on the worn one while chosen,
    // nothing recorded; ended with apply as edits of the worn theme in one
    // undo step, or put back. Colours come as the worn theme's palette
    // edits, with the tints and scoped values they use; the part
    // "palette:<preset>" takes them with that colour preset worn.
    Q_INVOKABLE void previewTakeParts(const QString& id, const QStringList& parts);
    Q_INVOKABLE void endTakeParts(bool apply, const QString& id, const QStringList& parts);
    Q_INVOKABLE QStringList themeParts() const;   // every part, in order
    Q_INVOKABLE QStringList partsOfTheme(const QString& id) const;   // the parts a theme has
    // a theme's colour presets [{id, name, mode}], its default first
    Q_INVOKABLE QVariantList colourPresetsOf(const QString& id) const;
    // One part at a time: whether it differs from the active theme's — an
    // edit, or another theme's preset over it — and the way back. A part the
    // theme lacks is measured against the defaults, which is what the theme
    // draws for it. The palette is asked by roles: a section owns some.
    Q_INVOKABLE bool partDirty(const QString& part) const;
    Q_INVOKABLE void discardPart(const QString& part);
    Q_INVOKABLE bool rolesDirty(const QStringList& roles, bool others = false) const;
    // a theme's parts that differ from it as shipped, "borders" among them;
    // a theme not worn has only the Custom colours it keeps
    Q_INVOKABLE QStringList editedParts(const QString& id) const;
    // one part back to the theme's own, one undo step
    Q_INVOKABLE void revertPart(const QString& id, const QString& part);
    // the worn theme as shipped, one undo step
    Q_INVOKABLE void revertTheme(const QString& id);
    Q_INVOKABLE void discardRoles(const QStringList& roles, bool others = false);
    // the active theme's own entry for a role, before any edit; invalid when
    // the theme does not name it
    Q_INVOKABLE QVariant themeEntry(const QString& role) const;
    // a setting as the active theme resolves it, edits aside: its own, else the default
    Q_INVOKABLE QVariant themeValue(const QString& key) const;
    bool dirty() const { return dirty_; }
    Q_INVOKABLE void discard();
    // Save as theme with a choice per part: "own" (kept) or "off" (left
    // out). A part kept that is identical to a built-in theme's part is
    // written as a pointer to that built-in, not asked about.
    Q_INVOKABLE QString saveThemeAs(const QString& name, const QVariantMap& choices);
    // the edits since, written into the active theme's own file; a built-in
    // cannot be, and says so by doing nothing
    Q_INVOKABLE bool saveActive();
    // the built-in whose part the current values equal, or empty
    Q_INVOKABLE QString builtInMatching(const QString& part) const;
    QJsonObject themeSettingsOf(const QJsonObject& theme) const;
    Q_INVOKABLE void deleteTheme(const QString& id);
    // a theme is already the whole look — palette plus every appearance key,
    // background included — so export is that object on disk
    Q_INVOKABLE bool exportTheme(const QString& id, const QString& path);
    // what is on screen, edits and unsaved bars included
    Q_INVOKABLE bool exportLive(const QString& path);
    // On the calling thread; QML imports with startImport.
    QString importTheme(const QString& path);
    // Reads and checks the file off the GUI thread, one import at a time in the
    // order asked; importFinished or importFailed carries the ticket. 0: refused.
    Q_INVOKABLE int startImport(const QString& path);
    // nothing is kept and neither signal comes
    Q_INVOKABLE void cancelImport(int ticket);
    int importTicket() const { return importTicket_; }
    int importDone() const { return importDone_; }
    int importTotal() const { return importTotal_; }
    // The picture to load for `src` at device ratio `dpr`: above 1, a local x.png's
    // x@2x.png when there is one (Qt reads an @2x file at half its pixel size).
    // "" for a local file whose content is not the format its name gives, for any
    // scheme but file: qrc: image: and data:, and for a data: URL that is no picture.
    Q_INVOKABLE QString picture(const QString& src, double dpr) const;
    // the colour of a local picture at (x, y), 0..1 across it, read from its
    // @2x when there is one: #rrggbb, or "" where it is transparent or unread
    Q_INVOKABLE QString pictureColour(const QString& src, double x, double y) const;

    // An SVG as a glyph entry: {ok: true, entry: {vb, ink, fill, sw, paths}}
    // or {ok: false, error} — the settings row shows the error as it is.
    Q_INVOKABLE QVariantMap importGlyph(const QString& path) const;
    // the names of melo's splash looks (<qml>/splash/looks.json)
    Q_INVOKABLE QStringList splashLooks() const;
    // one of them, as looks.json has it; empty for a name it lacks
    Q_INVOKABLE QVariantMap splashLook(const QString& name) const;
    // A picture or a sound for the theme's splash or startup sound: {ok, ref} with
    // ref a file URL, or {ok: false, error}
    Q_INVOKABLE QVariantMap startupFile(const QString& path) const;

    // The swatches a theme travels with. An entry applied from a swatch keeps
    // its id as `from`, and a saved or exported theme inlines the ones its
    // roles were stamped with; the shelf shows them and copies one on request.
    // Edits are an override in ui.themeSwatches: read here while set, written
    // by Save as theme and Export (union by id), dropped by Discard or a switch.
    Q_INVOKABLE QVariantList themeSwatches(const QString& id = {}) const;
    Q_INVOKABLE void setThemeSwatches(const QVariantList& list);

    // ---- parts -----------------------------------------------------------
    // A preset is one part of a look (kPresetKinds in ThemeStore.cpp), saved,
    // listed, applied, exported and deleted on its own. Applying one leaves
    // the other parts as they were.
    Q_INVOKABLE QVariantList presets(const QString& kind) const;  // [{id,name,builtIn}]
    Q_INVOKABLE QString savePreset(const QString& kind, const QString& name);
    Q_INVOKABLE void applyPreset(const QString& kind, const QString& id);
    Q_INVOKABLE void deletePreset(const QString& kind, const QString& id);
    Q_INVOKABLE bool exportCurrent(const QString& kind, const QString& name,
                                   const QString& path);
    Q_INVOKABLE QString presetSuffix(const QString& kind) const;   // what exportCurrent writes
    // kind is in the file; expectKind refuses any other
    Q_INVOKABLE QString importPreset(const QString& path, const QString& expectKind = QString());
    // Which preset, if any, this section currently IS. Compared by value, so
    // it stops naming one the moment you change something in that section
    // rather than claiming to still be it.
    Q_INVOKABLE QString matchingPreset(const QString& kind) const;
    // the settings a settings-kind preset writes over `cur`, as applyPreset writes them
    QVariantMap presetPatch(const QString& kind, const QJsonObject& body, const QVariantMap& cur) const;

    // A theme carries a font by NAME, so a shared one names a family the
    // machine opening it may not have. Qt substitutes silently, which is the
    // worst of the options: the theme looks wrong and never says so.
    Q_INVOKABLE bool hasFont(const QString& family) const;
    // the first family of the list that is here (`monospace`: the system fixed
    // font), otherwise the one melo ships
    // load false: name it without registering a bundled family
    Q_INVOKABLE QString resolveFont(const QString& family, bool load = true) const;
    // the font's own line height, as a Text lays out a line of it alone
    Q_INVOKABLE double lineHeight(const QFont& font) const;
    // loads the bundled family the worn theme names; before any window, so none re-lays out
    void loadWornFont() const;
    // loads the bundled family theme `id` (or a "variant:<kind>:<preset>") names: before a pick
    Q_INVOKABLE void prefetchFont(const QString& id) const;
    // every family the system draws plus the bundled ones, sorted
    Q_INVOKABLE QStringList fontFamilies() const;
    // live appearance edit (writes ui.<key>, applies immediately)
    Q_INVOKABLE void setThemeSetting(const QString& key, const QVariant& value);
    // palette edit, an override in ui.paletteOverrides until Save as theme:
    // a colour string, or a surface object {colour, source, blend, amounts}
    Q_INVOKABLE void setPaletteColor(const QString& key, const QVariant& value);
    // Many roles, one write. A recolour in Simple mode touches every role a
    // colour appears in; one setPaletteColor each is a settings write and an
    // applyPalette cascade per role, and the interface repaints through all of
    // them. The keys given are merged over the overrides already there.
    Q_INVOKABLE void setPalette(const QVariant& values);
    // ---- bar layouts -------------------------------------------------------
    // A layout is a preset of kind "layout" whose body is a document
    // (docs/bar-layout.md): the four built-ins (rows, centre, strip,
    // ministrip) and any saved. A slot key (barMain, barNp, barMini) names one by id.
    Q_INVOKABLE QVariantMap layoutDoc(const QString& id) const;
    Q_INVOKABLE QString saveLayoutDoc(const QVariantMap& doc, const QString& name);   // a new custom layout
    Q_INVOKABLE void setLayoutDoc(const QString& id, const QVariantMap& doc);         // rewrite a custom one
    QString addLayout(const QJsonObject& doc, const QString& name, int format);       // saveLayoutDoc, from a source of that format
    Q_INVOKABLE QString forkLayout(const QString& id, const QString& name);           // a copy, custom
    Q_INVOKABLE bool isBuiltInLayout(const QString& id) const;
    bool anyLayoutOverride() const;
    bool storedLayoutOverride(const QString& slot) const;   // any, identical ones included
    QVariantMap storedEdit(const QString& slot) const;       // as stored, before stackLayout
    QVariantList storedEdits() const;                        // ui.barEdits and ui.layoutOverrides, to compare
    QVariantMap editsPatch(const QVariantMap& bySlot) const; // the ui patch writing these slots' edits
    QString slotLayoutId(const QString& slot) const;        // the id the slot names now
    QString themeSlotLayoutId(const QString& slot) const;   // the id the worn theme names
    // A slot's unsaved layout: arranging edits a document that no file holds,
    // kept in ui.barEdits by slot, until Save writes it. As Custom is for a
    // theme. An older melo's ui.layoutOverrides entry is read while barEdits
    // has none, and every write empties it.
    Q_INVOKABLE QVariantMap layoutOverride(const QString& slot) const;
    // An override identical to the layout the slot names counts as none.
    Q_INVOKABLE bool hasLayoutOverride(const QString& slot) const;
    Q_INVOKABLE void setLayoutOverride(const QString& slot, const QVariantMap& doc);
    Q_INVOKABLE void clearLayoutOverride(const QString& slot);
    // The slot draws something other than the theme's own layout for it.
    Q_INVOKABLE bool layoutSlotDirty(const QString& slot) const;
    // One undo step: the slot names `id`, its override dropped; the theme's own id clears the key.
    Q_INVOKABLE void setSlotLayout(const QString& slot, const QString& id);
    Q_INVOKABLE void resetLayoutSlot(const QString& slot);
    // as a layout file; `id` names the folder its pictures are kept in
    Q_INVOKABLE bool exportLayoutDoc(const QVariantMap& doc, const QString& path, const QString& name = {}, const QString& id = {});
    Q_INVOKABLE QString layoutName(const QString& id) const;   // a layout's name, by id
    Q_INVOKABLE QString layoutSuffix(const QVariantMap& doc) const;   // what exportLayoutDoc writes: .melolayout or .json
    // An inline look or ink (docs/bar-layout.md) is drawn under its key: the
    // slots' documents' values always, a registered one until the next commit.
    Q_INVOKABLE QString inlineKey(const QVariant& v) const;
    Q_INVOKABLE void registerInline(const QVariant& v);
    Q_INVOKABLE void dropInlinePreviews();   // the registered previews go; the documents' keys stay
    Q_INVOKABLE void renamePreset(const QString& kind, const QString& id, const QString& name);
    // While the picker is open. setPaletteColor is a settings write, so
    // driving it from a drag would be a write per mouse move. This moves the
    // resolved palette only: the interface repaints and nothing is saved.
    // "systemaccent[:x]" or "system:<role>" as the colour it is now; "" otherwise
    Q_INVOKABLE QString systemColour(const QString& sentinel) const;
    Q_INVOKABLE void previewPaletteColor(const QString& key, const QVariant& value);
    Q_INVOKABLE void previewPalette(const QVariant& values);
    // Cancel: a picker's preview goes, the store drawn as it is; false when none is shown
    Q_INVOKABLE bool endPreview();

    QString lastError() const { return lastError_; }
    int revision() const { return revision_; }

    // ---- undo ----------------------------------------------------------------
    // One step per commit; a switch, Save and Discard clear both stacks. Not persisted.
    bool canUndo() const { return !undo_.isEmpty(); }
    bool canRedo() const { return !redo_.isEmpty(); }
    Q_INVOKABLE void undo();
    Q_INVOKABLE void redo();
    // what a switch or Discard would lose, counted: palette keys, look keys,
    // arranged slots, moved tints
    Q_INVOKABLE int editCount() const;
    Q_INVOKABLE void renameTheme(const QString& id, const QString& name);
    // a theme's resolved palette, for a tile; tokens resolved
    Q_INVOKABLE QVariantMap themePalette(const QString& id) const;

    // ---- the kind tree ---------------------------------------------------------
    // A node at a reach: selector is a node or a legacy role, scope "" for
    // everywhere, part "" for the face or "edge". chain is the item's scopes,
    // innermost first, for the winner. {key, from, set, colour, grey, tint, entry, refs}
    Q_INVOKABLE QVariantMap nodeValue(const QString& selector, const QString& scope,
                                      const QString& part, const QStringList& chain = {}) const;
    Q_INVOKABLE void setNode(const QString& selector, const QString& scope, const QString& part,
                             const QVariant& entry, const QStringList& chain = {}, bool coverInside = false);
    // a part's first colour; a slot following a tint keeps following it
    // coverInside: also change places inside the reach with their own entry
    Q_INVOKABLE void setNodeColour(const QString& selector, const QString& scope, const QString& part,
                                   const QString& colour, const QStringList& chain = {}, int slot = 0,
                                   bool coverInside = false);
    // the picker's live preview: a whole entry (slot -1) or one slot's colour at a
    // reach, or a tint's colour (in a scope when given); nothing is written
    Q_INVOKABLE void previewNode(const QString& selector, const QString& scope, const QString& part, int slot,
                                 const QVariant& value, const QStringList& chain = {}, bool coverInside = false);
    Q_INVOKABLE void previewTint(const QString& id, const QString& colour, const QString& scope = {});
    // slot `slot` (every slot for -1) follows a tint from its colour now: nothing moves
    // coverInside: also change places inside the reach with their own entry
    Q_INVOKABLE void assignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                    const QString& tintId, int slot = -1, const QStringList& chain = {},
                                    bool coverInside = false);
    Q_INVOKABLE void unassignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                      int slot = -1, const QStringList& chain = {});
    // A part at a reach handed back from a tint: the theme's own colour for it where
    // that follows something else, the default where the theme names nothing and the
    // tint was assigned here; else (the theme ties it to this tint) the colour the
    // theme gives it, following nothing
    Q_INVOKABLE void releaseTintPlace(const QString& selector, const QString& scope, const QString& part,
                                      const QString& tintId, const QStringList& chain = {});
    // a place's offset from its tint: {l, c, h} (or {l, dc, hue} against a grey tint)
    // coverInside: also change places inside the reach with their own entry
    Q_INVOKABLE void setNodeOffsets(const QString& selector, const QString& scope, const QString& part,
                                    int slot, const QVariantMap& offsets, const QStringList& chain = {},
                                    bool coverInside = false);
    Q_INVOKABLE void resetNode(const QString& selector, const QString& scope, const QString& part);
    Q_INVOKABLE void pushUpNode(const QString& selector, const QString& scope, const QString& part,
                                const QString& toScope);
    Q_INVOKABLE bool nodeSetHere(const QString& selector, const QString& scope, const QString& part) const;
    // keys set in a scope (nodes and tints)
    Q_INVOKABLE QStringList scopeKeys(const QString& scope) const;
    // places inside a reach with their own entry for the kind: [{scope, key, colour}]
    Q_INVOKABLE QVariantList ownInside(const QString& selector, const QString& scope, const QString& part,
                                        const QStringList& chain = {}) const;

    // ---- tints --------------------------------------------------------------------
    // The theme's named tints (A, B, … or what they are renamed), each
    // {id, name, colour, entry, desktop, shift: {l, c, h}, places, roles}:
    // colour as it draws, entry as written ("systemaccent:#x" for a desktop one).
    QVariantList tints() const;
    Q_INVOKABLE void setTint(const QString& id, const QString& colour);
    // what the tint adds to every place: lightness, chroma ×, hue °
    // mode "set": h is the hue every place takes; else h turns the hue
    Q_INVOKABLE void setTintShift(const QString& id, double l, double c, double h, const QString& mode = {});
    // the stack every place following the tint draws (at most 8); none removes it
    Q_INVOKABLE void setTintLayers(const QString& id, const QVariantList& layers);
    Q_INVOKABLE void previewTintLayers(const QString& id, const QVariantList& layers);
    // which places draw it: "follow" (plain colours), "forced" (all but opt-outs), "always"
    Q_INVOKABLE void setTintApply(const QString& id, const QString& apply);
    // where it goes in a place: "replace", "under", "over"
    Q_INVOKABLE void setTintPosition(const QString& id, const QString& position);
    // A tint's picker edits as one: `edit` holds any of colour, shift {l, c, h, hmode}, layers,
    // apply, position. Preview writes nothing; set writes them all as one undo step.
    Q_INVOKABLE void previewTintEdit(const QString& id, const QVariantMap& edit);
    Q_INVOKABLE void setTintEdit(const QString& id, const QVariantMap& edit);
    // slot `slot` of a place draws its tint's layers (on) or its own entry (off)
    // coverInside: also change places inside the reach with their own entry
    Q_INVOKABLE void setNodeTintLayers(const QString& selector, const QString& scope, const QString& part,
                                       int slot, bool on, const QStringList& chain = {},
                                       bool coverInside = false);
    // All colours: lightness, chroma ×, hue ° over every colour slot; preview writes nothing
    QVariantMap allShift() const;
    Q_INVOKABLE void setAllShift(double l, double c, double h, const QString& mode = {});
    // the hue (LCh °) a tint draws at, its shift included; a hue as a colour, for a hue track
    Q_INVOKABLE double tintHue(const QString& id) const;
    Q_INVOKABLE QString hueColour(double h) const;
    Q_INVOKABLE void previewAllShift(double l, double c, double h, const QString& mode = {});
    Q_INVOKABLE QString addTint(const QString& colour, const QString& name = {});
    // Ground, Surface, Accent and Ink from the theme, places assigned; nothing moves.
    // Only when asked. Returns how many tints it made.
    Q_INVOKABLE int suggestTints();
    // a colour as a place on a tint: {ref: {id, l, c, h}, grey, colour}; the
    // colour is the place drawn, which is the colour given
    Q_INVOKABLE QVariantMap tintRef(const QString& id, const QString& colour) const;
    // what a place on a tint draws now
    Q_INVOKABLE QString tintColour(const QVariantMap& ref, double alpha = 1) const;
    // a tint ref resolved against one saved theme's own tints (for off-screen preview baking)
    QString tintColourOf(const QString& themeId, const QVariantMap& ref, double alpha = 1) const;
    // a colour as drawn: under the All colours shift shown now (a preview's included)
    Q_INVOKABLE QString drawnColour(const QString& colour) const;
    Q_INVOKABLE void renameTint(const QString& id, const QString& name);
    Q_INVOKABLE void deleteTint(const QString& id);
    Q_INVOKABLE QVariantMap scopeTints(const QString& scope) const;
    Q_INVOKABLE void setScopeTint(const QString& scope, const QString& id, const QString& colour);
    Q_INVOKABLE void resetScopeTint(const QString& scope, const QString& id);
    // the roles a tint colours, for the outlines a tint row's Select places shows
    Q_INVOKABLE QStringList tintRoles(const QString& id) const;
    // a tint's places, one per slot that follows it: {key, node, part, scope, slot}
    // in palette order; as many as tints()'s "places"
    Q_INVOKABLE QVariantList tintPlaces(const QString& id) const;
    QVariantMap nodeParents() const;
    QVariantMap nodeNames() const;
    // a theme's palette and settings as the app would resolve them, for a preview
    Q_INVOKABLE QVariantMap themeResolved(const QString& id) const;
    // as themeResolved, without unsaved edits: what a preview tile draws
    QVariantMap themeSaved(const QString& id) const;
    // the look keys themeSaved(id)'s theme or style sets itself, each true (ownSettingKeys of a tile)
    QVariantMap savedOwnKeys(const QString& id) const;
    // what the picker sorts a theme by: themeResolved's palette.window, settings.opacity.window, cornerStyle and windowRadius
    Q_INVOKABLE QVariantMap themeLook(const QString& id) const;
    QVariantMap resolvedLook(const QString& id) const;   // themeLook worked out, for the shipped table's test
    // the pictures wearing `id` draws, each once: [{src, size, url}], size "fill" (a layer at
    // most 1024 wide), "native" (a layer at its own pixels) or "natural" (the background);
    // url is picture(src) at the highest screen ratio
    Q_INVOKABLE QVariantList wearPictures(const QString& id) const;
    // what themeSaved(id) reads, as shared copies: an equal stamp is an equal result, and comparing is a pointer check
    QJsonArray savedStamp(const QString& id) const;
    // the theme a tile draws: its file, a desktop default swapped for a fixed one
    QJsonObject tileTheme(const QString& id) const;
    // a setting as drawn: its colours under the All colours shift the palette has
    Q_INVOKABLE QVariant drawnSetting(const QString& key) const;

    // ---- presets ---------------------------------------------------------------
    // The worn theme: the active one in its colour and transparency presets,
    // with the colour preset's advanced entries. What draws reads this.
    QJsonObject wornTheme() const;
    // the same before the colour preset's advanced entries
    QJsonObject wornBase() const;
    // themeSettingsOf() of each, cached with them
    QJsonObject wornSettings() const;
    QJsonObject wornBaseSettings() const;
    QString colourMode() const;
    void setColourMode(const QString& mode);
    QVariantList colourPresets() const;
    QVariantList transparencyPresets() const;
    QVariantList themeOptions() const;
    QString lightPick() const { return pickOf(QStringLiteral("light")); }
    QString darkPick() const { return pickOf(QStringLiteral("dark")); }
    QString wornColour() const;
    QString wornTransparency() const;
    bool colourCustom() const;
    bool transparencyCustom() const;
    QVariantMap colourCustoms() const;
    // a row's Custom worn again: its edits over the preset they were made on;
    // row is light, dark, or "" on a one-kind theme
    Q_INVOKABLE void pickCustomColours(const QString& row);
    // light or dark, as the window is drawn now
    Q_INVOKABLE QString drawnKind() const;
    bool effectsForced() const { return effectsForced_; }
    // the OS asks for no transparency (Windows Transparency effects off)
    void setOsReducedTransparency(bool reduced);
    // kind is light or dark; a desktop preset is both picks
    Q_INVOKABLE void pickColour(const QString& kind, const QString& id);
    Q_INVOKABLE void pickTransparency(const QString& id);
    Q_INVOKABLE void pickOption(const QString& option, const QString& value);
    // ---- the editor's presets: kind is "colours" or "transparency" ----
    // what is on screen as a new preset of the active theme, worn; its id
    // mode is light, dark or desktop
    Q_INVOKABLE QString saveColourPreset(const QString& name, const QString& mode);
    Q_INVOKABLE QString saveTransparencyPreset(const QString& name);
    // the worn values written into the user's preset `id`, which must be worn
    Q_INVOKABLE void updatePreset(const QString& kind, const QString& id);
    // the user's own colour preset to light, dark or desktop; its pick moves with it
    Q_INVOKABLE void setPresetMode(const QString& id, const QString& mode);
    // presets.default of a user theme
    Q_INVOKABLE void setDefaultPreset(const QString& kind, const QString& id);
    bool recordAdvanced() const { return recordAdvanced_; }
    void setRecordAdvanced(bool on);
    // the worn colour preset's advanced entries as drawn, edits included
    Q_INVOKABLE QVariantList advancedEntries() const;
    // {transparency: id or [ids], mode: light|dark, effects: bool}; an empty map clears it.
    // `entry` is the entry as listed: nothing happens when the list has moved under it
    Q_INVOKABLE void setAdvancedWhen(int index, const QVariantMap& when, const QVariantMap& entry = {});
    Q_INVOKABLE void removeAdvanced(int index, const QVariantMap& entry = {});
    // removes one pointer from an advanced entry's set/add/remove (and drops the entry if emptied)
    Q_INVOKABLE void removeAdvancedPointer(int index, const QString& op, const QString& pointer, const QVariantMap& entry = {});
    // the theme's custom palette keys (`own.<name>`)
    Q_INVOKABLE QStringList ownKeys() const;
    Q_INVOKABLE bool renameOwnKey(const QString& from, const QString& to);
    Q_INVOKABLE void removeOwnKey(const QString& key);

    // The role model, for QML and for tests. Static: they describe the
    // format, not a store.
    Q_INVOKABLE static QStringList surfaceRoles();
    Q_INVOKABLE static bool isSurfaceRole(const QString& key);
    Q_INVOKABLE static bool isFloatingRole(const QString& key);
    // each part's settings keys, size and behaviour included
    static QMap<QString, QStringList> keysOfParts();

signals:
    // just before the settings or the palette move: what changes now is an apply,
    // not a state (Theme.picking)
    void applying();
    // the keys whose value changed, just before paletteChanged; `all` when keys
    // came or went: every reader then runs once
    void paletteMoved(const QStringList& keys, bool all);
    // A lever step on a tint's layers: only numbers in their params moved, so the fills that draw
    // them take the values with no palette published. An empty id ends it: the palette holds again.
    void tintLevers(const QString& id, const QVariantList& layers);
    void themeChanged();
    void paletteChanged();
    void settingsChanged();
    void themesChanged();
    void layoutsChanged();
    // the theme's swatches, as edited — no appearance key moves, so neither
    // of the two above fires for them
    void themeSwatchesChanged();

    void lastErrorChanged();
    void importProgressChanged();
    void importFinished(int ticket, const QString& id);
    void importFailed(int ticket, const QString& error);
    void historyChanged();
    // just before a step is pushed or an Undo or Redo puts a draft back
    void stepping();
    // just after an Undo or Redo put a draft back
    void stepped();
    void revisionChanged();
    void presetsChanged();
    void recordAdvancedChanged();
    void colourCustomsChanged();
private:
    bool recordAdvanced_ = false;
    // a palette key's pointer into the theme document
    static QString pointerOf(const QString& key);
    // the worn colour preset's advanced list, its edits included
    QJsonArray wornAdvanced() const;
    // `theme` as an export carries it: the worn picks its own values and default
    QJsonObject exported(const QJsonObject& theme) const;
    // a palette borrowed from a user theme as the theme's own; a built-in's stays a pointer
    QJsonObject lenderInlined(QJsonObject theme) const;
    // `list` as the worn colour preset's edited list; the preset's own drops the edit
    void writeAdvanced(const QJsonArray& list, QVariantMap patch = {}, const QStringList& clear = {});
    // set at a pointer or settings key, replacing the last entry in force that sets
    // only it; null or `drop` takes that entry out (null with none: a remove entry)
    void recordInto(QJsonArray& list, const QString& ptr, const QJsonValue& v, bool drop = false) const;
    // the transparency id advanced entries are evaluated against
    QString advancedTransparency() const;
    // list[index] is still the entry a menu showed (an empty entry is any)
    static bool advancedAt(const QJsonArray& list, int index, const QVariantMap& entry);
    // a settings key an edit records while Record is on; size and behaviour never are
    bool recordsSetting(const QString& key) const;
    // settings keys taken as advanced entries of the worn colour preset; ui.<key> is cleared
    void recordSettings(const QVariantMap& values);
    // palette keys taken as advanced entries while recording; false when not recording
    bool recordPalette(const QVariantMap& set, const QStringList& unset = {});
    // a theme's preset of a kind, user-made: in a user theme's file or the presets folder
    bool userPreset(const QString& kind, const QString& id) const;
    mutable QSet<QString> userThemePresets_;   // "<kind>/<themeId>/<id>" saved beside a built-in
    void loadThemePresets(QJsonObject& theme) const;
    // the active theme with `list` as its presets of `kind`, written where it lives
    void writePresets(const QString& kind, const QJsonArray& list, const QJsonObject& def = {}, bool withDef = false);
    QString freePresetId(const QString& kind, const QString& name) const;
    QJsonObject currentColourBody() const;
    QJsonObject currentTransparencyBody() const;
    // a new or updated preset stored where the active theme keeps its presets
    void storePreset(const QString& kind, const QJsonObject& preset, QJsonArray list, const QJsonObject& def = {});
    // edits now held by a preset: overrides, tints and the left preset's edits
    // dropped, the All colours shift kept
    void settleColourEdits(const QString& leftId, QVariantMap patch);
    // light or dark: the mode's, Auto following the desktop
    QString wornKind() const;
    QString pickOf(const QString& kind) const;
    QString transparencyPickOf() const;
    bool effectsOn() const;
    QString lastWornColour_, lastWornTheme_, lastWornKind_;
    // Custom colours: live in ui.paletteOverrides, ui.tints and the worn preset's
    // advanced edits; left behind, kept per theme and slot in ui.customColours
    QString customKey(const QString& kind) const;   // light, dark, or colours on a one-kind theme
    QVariantMap customsOf(const QString& themeId) const;
    QVariantMap customsShown_;
    void refreshCustoms();
    // ui.presetEdits colour stashes of an older melo, as Custom swatches
    bool foldPresetEdits();
    // once, below ui.tintsModel 3: stored tints lists and overrides with slots
    // holding desktop colours (ThemePresets::desktopColoursOnSlots); true when it wrote
    bool desktopColoursOnSlots();
    // the live Custom as a new preset of its slot's kind, named after the one it was made on
    QString saveCustomAsPreset();
    QJsonObject presetEdits() const;   // ui.presetEdits.<active theme>
    // after picks or the mode moved: the Custom colours left are kept under
    // ui.customColours and the arriving slot's put back when it is worn there;
    // `leave` leaves the Custom worn now for its own preset
    void wearPicks(const QVariantMap& patch, bool leave = false, bool recordUndo = true);
    // re-reads what the worn theme is; presetsChanged when it moved
    void rewear();
    QString wornKey() const;
    mutable QString wornAt_, baseAt_, wornSettingsAt_;   // wornKey() each was built at
    mutable QJsonObject wornCache_, baseCache_, baseSettings_, wornSettings_;
    mutable QString presetsAt_;   // colourPresets(): the active theme, its file and the desktop's colours
    mutable QVariantList presetsCache_;
    QString lastWorn_;
    int themesGen_ = 0;
    int layoutsGen_ = 0;
    QVariantList lastLayouts_;   // the stored edits layoutsChanged last announced
    bool layoutsRead_ = false;
    QVariantList lastPaletteEdits_;   // ui.paletteOverrides and ui.tints last drawn
    bool paletteRead_ = false;
    // stale before the signal: QML bindings hear a signal before its connections do
    void announceThemes();
    bool effectsForced_ = false;   // high contrast or osReduced_
    bool highContrast_ = false, osReduced_ = false;
    void updateEffectsForced();
    QVariantMap drawnSettings_;   // mergedSettings_ under Amount, Transparency effects and Blur
    QVariantMap withDrawn(const QVariantMap& merged) const;
    QString drawnGlassBlur(bool presetBlur) const;
    void syncGlassBlur();
    void foldLayoutOverrides(const QString& ownerThemeId, const QString& themeName);
    QJsonObject liveTheme(const QString& name, const QVariantMap& choices, bool embedLayouts) const;
    void carryPresets(QJsonObject& t, const QString& name, const QString& kind) const;
    bool writeExport(const QJsonObject& t, const QString& path, const QPair<QString, QByteArray>& tile = {});
    TileOut tileOut_;
    TileIn tileIn_;
    QPair<QString, QByteArray> liveTile() const;
    QVariantMap withStyle(const QString& id, QVariantMap r, const QJsonArray& tints) const;
    QJsonObject adoptPictures(const QJsonObject& t) const;
    bool layoutUsedElsewhere(const QString& layoutId, const QString& ownerThemeId) const;
    QString lastError_;
    // imports: read on importPool_, applied here
    struct ImportJob;
    std::unique_ptr<QThreadPool> importPool_;
    std::unique_ptr<ImportJob> importJob_;   // the one being read
    QList<QPair<int, QString>> importQueue_;   // ticket, file
    int importSeq_ = 0, importTicket_ = 0, importDone_ = 0, importTotal_ = 0;
    QString stagingDir(int seq) const;
    void nextImport();
    void importRead();
    struct ImportRead;
    static ImportRead readImport(const QString& file, const QString& staged, const std::function<bool(int, int)>& step);
    QString applyImport(const QString& path, ImportRead&& read);
    QString trustedPictures_;   // pictures under here were checked by the import being applied
    QList<QVariantMap> undo_, redo_;
    int editDepth_ = 0;   // nested entry points are one step
    QVariantMap takeSnap_;   // the draft before Take parts… began
    bool taking_ = false;
    void takePartsInto(const QString& id, const QStringList& parts);
    void takePaletteFrom(const QString& id, const QString& preset = {});
    void takeBordersFrom(const QString& id);
    bool hasBorders(const QJsonObject& theme) const;
    QStringList borderOverrides() const;   // the palette overrides on border keys
    QJsonObject themeInPreset(const QString& id, const QString& preset) const;
    friend struct EditStep;
    friend class TestBarPanels;   // the syncInline benchmark
    void pushUndo();
    void clearHistory();
    QVariantMap draftSnapshot() const;
    void applySnapshot(const QVariantMap& s);
    QJsonValue slotColoured(const QString& selector, const QString& scope, const QString& part,
                            const QString& colour, const QStringList& chain, int slot) const;
    void showPreview(const QJsonObject& raw, const QJsonArray& tints);
    QVariantMap drawFrom(const QJsonObject& raw, const QJsonArray& tints);
    QJsonObject paletteSource(const QJsonObject& theme) const;
    QJsonObject themeTree(const QJsonObject& theme) const;
    QJsonArray baseTints(const QString& id) const;
    QJsonArray currentTints() const;
    bool tintsDirty() const;
    void writeTints(const QJsonArray& list);
    void writeOverrides(const QVariantMap& set, const QStringList& unset = {});
    bool overridesHold(const QVariantMap& set) const;
    QJsonValue literalsAt(const QString& key, const QJsonValue& e) const;
    // a write at a reach: the picked thing's own scopes inside it give way for the kind
    void giveWayInside(QVariantMap& set, QStringList& unset, const QString& selector, const QString& scope,
                       const QString& part, const QStringList& chain) const;
    // what Save writes: palette, scopes and tints
    QJsonObject savedPalette(QJsonObject* scopes, QJsonArray* tints) const;
    QJsonObject winningEntry(const QString& selector, const QString& scope, const QString& part,
                             const QStringList& chain) const;
    mutable QHash<QString, QJsonArray> tintCache_;
    mutable QHash<QString, bool> pictureOk_;   // picture(): a local file's checkPictureFile, by path
    int placesGen_ = 0;
    int revision_ = 0;
    mutable int placesAt_ = -1;
    mutable QHash<QString, QPair<int, QStringList>> places_;
    mutable QHash<QString, QVariantList> placeList_;
    void countPlaces() const;
    QJsonObject findTheme(const QString& id) const;
    // A theme in the list. Its document is read from its file when asked for:
    // holding every document costs 7.7 MB at 82 themes.
    struct ListedTheme {
        QString id, name, path;   // path: a built-in's folder, a user theme's file
        bool builtIn = false;
        QJsonObject parts;        // the themes it points at
        quint64 rev = 0;          // moves with every change to its document
        QByteArray hash;          // of its document as read: names it across runs
        bool ownPresets = false;  // a built-in with the user's presets or edits beside it
    };
    const ListedTheme* listed(const QString& id) const;
    QJsonObject readTheme(const ListedTheme& e) const;
    void putTheme(const QJsonObject& t);   // a document changed or made here: held, its entry moved
    void dropTheme(const QString& id);
    // read documents: the worn theme, what it points at and the last kParsed asked for
    static constexpr int kParsed = 3;
    mutable QHash<QString, QPair<quint64, QJsonObject>> parsed_;
    mutable quint64 parseClock_ = 0;
    QHash<QString, QJsonObject> held_;   // changed here or not read back as loaded: never dropped
    quint64 revs_ = 0;
    QJsonArray revsOf(const QString& id) const;   // its revision and those of the themes it points at
    // the layouts a theme's three bars name, "" for none, read once per revsOf
    QStringList barsOf(const QString& id) const;
    mutable QHash<QString, QPair<QJsonArray, QStringList>> bars_;
    // themeLook by lookKey, kept on disk: a first All themes open read all 83 themes
    QByteArray lookKey(const QString& id) const;
    mutable QHash<QByteArray, QVariantMap> looks_;
    mutable bool looksRead_ = false, looksQueued_ = false;
    QString looksPath() const;
    void writeLooks() const;
    void readLooks() const;
    std::function<bool()> fillWhen_;
    QTimer* fillTimer_ = nullptr;
    int fillAt_ = 0;
    bool fillRead_ = false;   // the current theme's file is read; its look is the next step
    void fillStep();
public:
    // every theme's look resolved ahead of the picker, one theme a step while `quiet` holds
    void fillLooks(std::function<bool()> quiet);
private:
    // a built-in's settings, by its revision: builtInMatching reads all five per part
    mutable QHash<QString, QPair<quint64, QJsonObject>> builtInSettings_;
    void loadUserThemes();
    // An older melo's settings and theme files as Modern with presets;
    // false, and nothing applied, when a theme file could not be written
    bool migrateModel();
    bool migrationFailed_ = false;   // tried once this run; the next start tries again
    void applyPalette();
    QJsonObject rawPalette() const;
    // the inline values of the three slots' documents, and the registered ones, by key
    QHash<QString, QJsonValue> inline_, previewInline_;
    // what refreshInline last read: the slots' ids, their stored edits and themesGen_
    QStringList inlineIds_;
    QVariant inlineOver_;
    quint64 inlineGen_ = ~quint64(0);
    QHash<QString, QString> inlineHovers_;   // a face's derived hover key (~<face>Hover) -> the face's key
    void deriveInlineHovers(QVariantMap& drawn) const;
    QJsonObject inlineDocs_;   // the three slots' documents previewInline_ was registered over
    QJsonObject withInline(QJsonObject raw) const;
    bool refreshInline();   // whether the set moved
    void syncInline();      // refreshInline, and the palette drawn again when it moved
    void rebuildSettings();
    // false when the file was not written; asIs keeps the file's version as it is,
    // for a load-time move the model migration reads after
    bool writeUserTheme(const QJsonObject& theme, bool asIs = false);
    QJsonObject centreScrubMoved(QJsonObject theme);   // format 13: settings.centreScrub onto a document

    SettingsStore* settings_;
    QString themesDir_;
    QString presetsDir_;
    QList<QJsonObject> userPresets_;      // each carries its own "kind"
    QList<QJsonObject> builtInPresets_;
    void loadUserPresets();
    void writeUserPreset(const QJsonObject& preset);
    QJsonObject findPreset(const QString& kind, const QString& id) const;
    QJsonObject currentBody(const QString& kind) const;
    mutable QSet<QString> fontFamilies_;   // enumerating them is not cheap
    mutable QSet<QString> fontPrefetched_; // ids prefetchFont has done
    QJsonObject defaults_;            // defaultSettingsJson()
    QList<ListedTheme> builtIns_;
    // themes() as last built, shared: a deep copy per QML reader costs +32 MB after Settings
    mutable QVariantList themesCache_;
    mutable bool themesStale_ = true;
    QString splashDir_;   // <qml>/splash
    QStringList bundledLayouts_;   // layout ids the bundled themes bring
    QList<ListedTheme> userThemes_;
    // a user theme of format 13 or older: the keys pinRoleTree wrote into it at load
    QHash<QString, QStringList> pinnedKeys_;
    QString activeId_;
    QString announcedId_, announcedName_;
    bool announcedBuiltIn_ = false;
    bool dirty_ = false;
    bool colourCustom_ = false;
    bool transparencyCustom_ = false;
    QVariantMap resolvedPalette_;
    // the palette QML reads becomes `next`: paletteMoved, then paletteChanged
    void publishPalette(const QVariantMap& next);
    bool leverStep(const QString& id, const QJsonArray& next);
    QString leverTint_;       // the tint whose layers are shown by tintLevers, not by the palette
    QJsonArray shownTints_;   // the tints resolvedPalette_ was drawn with, a preview's included
    bool paletteQueued_ = false;   // an apply is already on the event loop
    QVariantMap mergedSettings_;      // defaults <- theme.settings <- ui.*
    QVariantMap ownKeys_;             // the keys of mergedSettings_ not from defaults
    QVariantMap authoredBase_;        // the same over the worn theme before advanced entries
    // Pictures under the All colours shift or following a colour: what QML
    // reads is the drawn palette and the settings with each picture swapped
    // for its baked copy
    PictureBaker* baker_ = nullptr;
    bool previewShown_ = false;   // a picker's preview is drawn, not the store
    QVariantMap lastDrawn_;           // drawnPalette's last result, pictures as the theme names them
    QVariantMap shownSettings_;       // mergedSettings_ with baked pictures
    QList<PictureBake::Pic> pictureSources() const;
    QVariantMap withPictures(const QVariantMap& palette) const;
    QVariantMap withSettingPictures(const QVariantMap& settings) const;
    void wantPictures();
    void showPictures();
};
