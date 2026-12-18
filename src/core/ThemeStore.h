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

class ThemeStore : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap palette READ palette NOTIFY paletteChanged)
    Q_PROPERTY(bool paletteMoves READ paletteMoves CONSTANT)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap authoredSettings READ authoredSettings NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap ownSettingKeys READ ownSettingKeys NOTIFY settingsChanged)
    Q_PROPERTY(QString activeId READ activeId NOTIFY themeChanged)
    Q_PROPERTY(QString activeName READ activeName NOTIFY themeChanged)
    Q_PROPERTY(bool activeBuiltIn READ activeBuiltIn NOTIFY themeChanged)
    Q_PROPERTY(bool dirty READ dirty NOTIFY themeChanged)
    Q_PROPERTY(QVariantList themes READ themes NOTIFY themesChanged)
    Q_PROPERTY(int layoutsGen READ layoutsGen NOTIFY layoutsChanged)
    Q_PROPERTY(QString lastError READ lastError NOTIFY lastErrorChanged)
    Q_PROPERTY(int importTicket READ importTicket NOTIFY importProgressChanged)
    Q_PROPERTY(int importDone READ importDone NOTIFY importProgressChanged)
    Q_PROPERTY(int importTotal READ importTotal NOTIFY importProgressChanged)
    Q_PROPERTY(bool canUndo READ canUndo NOTIFY historyChanged)
    Q_PROPERTY(bool canRedo READ canRedo NOTIFY historyChanged)
    Q_PROPERTY(QVariantList tints READ tints NOTIFY revisionChanged)
    Q_PROPERTY(QVariantMap allShift READ allShift NOTIFY revisionChanged)
    Q_PROPERTY(int revision READ revision NOTIFY revisionChanged)
    Q_PROPERTY(QVariantMap nodeParents READ nodeParents CONSTANT)
    Q_PROPERTY(QVariantMap nodeNames READ nodeNames CONSTANT)
    Q_PROPERTY(QString colourMode READ colourMode WRITE setColourMode NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList colourPresets READ colourPresets NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList transparencyPresets READ transparencyPresets NOTIFY presetsChanged)
    Q_PROPERTY(QVariantList themeOptions READ themeOptions NOTIFY presetsChanged)
    Q_PROPERTY(QString lightPick READ lightPick NOTIFY presetsChanged)
    Q_PROPERTY(QString darkPick READ darkPick NOTIFY presetsChanged)
    Q_PROPERTY(QString wornColour READ wornColour NOTIFY presetsChanged)
    Q_PROPERTY(QString wornTransparency READ wornTransparency NOTIFY presetsChanged)
    Q_PROPERTY(bool colourCustom READ colourCustom NOTIFY themeChanged)
    Q_PROPERTY(QVariantMap colourCustoms READ colourCustoms NOTIFY colourCustomsChanged)
    Q_PROPERTY(bool transparencyCustom READ transparencyCustom NOTIFY themeChanged)
    Q_PROPERTY(bool effectsForced READ effectsForced NOTIFY presetsChanged)
    Q_PROPERTY(bool recordAdvanced READ recordAdvanced WRITE setRecordAdvanced NOTIFY recordAdvancedChanged)

public:
    explicit ThemeStore(SettingsStore* settings, QObject* parent = nullptr);
    ~ThemeStore() override;
    void addBundledThemes(const QString& dir);
    using TileOut = std::function<QPair<QString, QByteArray>(const QString& id)>;
    using TileIn = std::function<void(const QString& id, const QString& key, const QByteArray& png)>;
    void setTileHooks(TileOut out, TileIn in) { tileOut_ = std::move(out); tileIn_ = std::move(in); }
    QString themesDir() const { return themesDir_; }

    bool eventFilter(QObject* obj, QEvent* ev) override;

    QVariantMap palette() const { return resolvedPalette_; }
    bool paletteMoves() const { return true; }
    QVariantMap settings() const { return shownSettings_; }
    QVariantMap authoredSettings() const { return recordAdvanced_ ? mergedSettings_ : authoredBase_; }
    QVariantMap ownSettingKeys() const { return ownKeys_; }
    Q_INVOKABLE QVariant authoredSetting(const QString& key) const { return authoredSettings().value(key); }
    QString activeId() const { return activeId_; }
    QString activeName() const;
    bool activeBuiltIn() const;
    QVariantList themes() const;
    int layoutsGen() const { return layoutsGen_; }
    static QVariantMap tokensResolved(const QJsonObject& pal);
    static QVariantMap drawnPalette(const QJsonObject& raw, const QJsonArray& tints);

    Q_INVOKABLE void setActive(const QString& id);
    Q_INVOKABLE void applyThemeParts(const QString& id, const QStringList& parts);
    Q_INVOKABLE void previewTakeParts(const QString& id, const QStringList& parts);
    Q_INVOKABLE void endTakeParts(bool apply, const QString& id, const QStringList& parts);
    Q_INVOKABLE QStringList themeParts() const;
    Q_INVOKABLE QStringList partsOfTheme(const QString& id) const;
    Q_INVOKABLE QVariantList colourPresetsOf(const QString& id) const;
    Q_INVOKABLE bool partDirty(const QString& part) const;
    Q_INVOKABLE void discardPart(const QString& part);
    Q_INVOKABLE bool rolesDirty(const QStringList& roles, bool others = false) const;
    Q_INVOKABLE QStringList editedParts(const QString& id) const;
    Q_INVOKABLE void revertPart(const QString& id, const QString& part);
    Q_INVOKABLE void revertTheme(const QString& id);
    Q_INVOKABLE void discardRoles(const QStringList& roles, bool others = false);
    Q_INVOKABLE QVariant themeEntry(const QString& role) const;
    Q_INVOKABLE QVariant themeValue(const QString& key) const;
    bool dirty() const { return dirty_; }
    Q_INVOKABLE void discard();
    Q_INVOKABLE QString saveThemeAs(const QString& name, const QVariantMap& choices);
    Q_INVOKABLE bool saveActive();
    Q_INVOKABLE QString builtInMatching(const QString& part) const;
    QJsonObject themeSettingsOf(const QJsonObject& theme) const;
    Q_INVOKABLE void deleteTheme(const QString& id);
    Q_INVOKABLE bool exportTheme(const QString& id, const QString& path);
    Q_INVOKABLE bool exportLive(const QString& path);
    QString importTheme(const QString& path);
    Q_INVOKABLE int startImport(const QString& path);
    Q_INVOKABLE void cancelImport(int ticket);
    int importTicket() const { return importTicket_; }
    int importDone() const { return importDone_; }
    int importTotal() const { return importTotal_; }
    Q_INVOKABLE QString picture(const QString& src, double dpr) const;
    Q_INVOKABLE QString pictureColour(const QString& src, double x, double y) const;

    Q_INVOKABLE QVariantMap importGlyph(const QString& path) const;
    Q_INVOKABLE QStringList splashLooks() const;
    Q_INVOKABLE QVariantMap splashLook(const QString& name) const;
    Q_INVOKABLE QVariantMap startupFile(const QString& path) const;

    Q_INVOKABLE QVariantList themeSwatches(const QString& id = {}) const;
    Q_INVOKABLE void setThemeSwatches(const QVariantList& list);

    Q_INVOKABLE QVariantList presets(const QString& kind) const;
    Q_INVOKABLE QString savePreset(const QString& kind, const QString& name);
    Q_INVOKABLE void applyPreset(const QString& kind, const QString& id);
    Q_INVOKABLE void deletePreset(const QString& kind, const QString& id);
    Q_INVOKABLE bool exportCurrent(const QString& kind, const QString& name,
                                   const QString& path);
    Q_INVOKABLE QString presetSuffix(const QString& kind) const;
    Q_INVOKABLE QString importPreset(const QString& path, const QString& expectKind = QString());
    Q_INVOKABLE QString matchingPreset(const QString& kind) const;
    QVariantMap presetPatch(const QString& kind, const QJsonObject& body, const QVariantMap& cur) const;

    Q_INVOKABLE bool hasFont(const QString& family) const;
    Q_INVOKABLE QString resolveFont(const QString& family, bool load = true) const;
    Q_INVOKABLE double lineHeight(const QFont& font) const;
    void loadWornFont() const;
    Q_INVOKABLE void prefetchFont(const QString& id) const;
    Q_INVOKABLE QStringList fontFamilies() const;
    Q_INVOKABLE void setThemeSetting(const QString& key, const QVariant& value);
    Q_INVOKABLE void setPaletteColor(const QString& key, const QVariant& value);
    Q_INVOKABLE void setPalette(const QVariant& values);
    Q_INVOKABLE QVariantMap layoutDoc(const QString& id) const;
    Q_INVOKABLE QString saveLayoutDoc(const QVariantMap& doc, const QString& name);
    Q_INVOKABLE void setLayoutDoc(const QString& id, const QVariantMap& doc);
    QString addLayout(const QJsonObject& doc, const QString& name, int format);
    Q_INVOKABLE QString forkLayout(const QString& id, const QString& name);
    Q_INVOKABLE bool isBuiltInLayout(const QString& id) const;
    bool anyLayoutOverride() const;
    bool storedLayoutOverride(const QString& slot) const;
    QVariantMap storedEdit(const QString& slot) const;
    QVariantList storedEdits() const;
    QVariantMap editsPatch(const QVariantMap& bySlot) const;
    QString slotLayoutId(const QString& slot) const;
    QString themeSlotLayoutId(const QString& slot) const;
    Q_INVOKABLE QVariantMap layoutOverride(const QString& slot) const;
    Q_INVOKABLE bool hasLayoutOverride(const QString& slot) const;
    Q_INVOKABLE void setLayoutOverride(const QString& slot, const QVariantMap& doc);
    Q_INVOKABLE void clearLayoutOverride(const QString& slot);
    Q_INVOKABLE bool layoutSlotDirty(const QString& slot) const;
    Q_INVOKABLE void setSlotLayout(const QString& slot, const QString& id);
    Q_INVOKABLE void resetLayoutSlot(const QString& slot);
    Q_INVOKABLE bool exportLayoutDoc(const QVariantMap& doc, const QString& path, const QString& name = {}, const QString& id = {});
    Q_INVOKABLE QString layoutName(const QString& id) const;
    Q_INVOKABLE QString layoutSuffix(const QVariantMap& doc) const;
    Q_INVOKABLE QString inlineKey(const QVariant& v) const;
    Q_INVOKABLE void registerInline(const QVariant& v);
    Q_INVOKABLE void dropInlinePreviews();
    Q_INVOKABLE void renamePreset(const QString& kind, const QString& id, const QString& name);
    Q_INVOKABLE QString systemColour(const QString& sentinel) const;
    Q_INVOKABLE void previewPaletteColor(const QString& key, const QVariant& value);
    Q_INVOKABLE void previewPalette(const QVariant& values);
    Q_INVOKABLE bool endPreview();

    QString lastError() const { return lastError_; }
    int revision() const { return revision_; }

    bool canUndo() const { return !undo_.isEmpty(); }
    bool canRedo() const { return !redo_.isEmpty(); }
    Q_INVOKABLE void undo();
    Q_INVOKABLE void redo();
    Q_INVOKABLE int editCount() const;
    Q_INVOKABLE void renameTheme(const QString& id, const QString& name);
    Q_INVOKABLE QVariantMap themePalette(const QString& id) const;

    Q_INVOKABLE QVariantMap nodeValue(const QString& selector, const QString& scope,
                                      const QString& part, const QStringList& chain = {}) const;
    Q_INVOKABLE void setNode(const QString& selector, const QString& scope, const QString& part,
                             const QVariant& entry, const QStringList& chain = {}, bool coverInside = false);
    Q_INVOKABLE void setNodeColour(const QString& selector, const QString& scope, const QString& part,
                                   const QString& colour, const QStringList& chain = {}, int slot = 0,
                                   bool coverInside = false);
    Q_INVOKABLE void previewNode(const QString& selector, const QString& scope, const QString& part, int slot,
                                 const QVariant& value, const QStringList& chain = {}, bool coverInside = false);
    Q_INVOKABLE void previewTint(const QString& id, const QString& colour, const QString& scope = {});
    Q_INVOKABLE void assignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                    const QString& tintId, int slot = -1, const QStringList& chain = {},
                                    bool coverInside = false);
    Q_INVOKABLE void unassignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                      int slot = -1, const QStringList& chain = {});
    Q_INVOKABLE void releaseTintPlace(const QString& selector, const QString& scope, const QString& part,
                                      const QString& tintId, const QStringList& chain = {});
    Q_INVOKABLE void setNodeOffsets(const QString& selector, const QString& scope, const QString& part,
                                    int slot, const QVariantMap& offsets, const QStringList& chain = {},
                                    bool coverInside = false);
    Q_INVOKABLE void resetNode(const QString& selector, const QString& scope, const QString& part);
    Q_INVOKABLE void pushUpNode(const QString& selector, const QString& scope, const QString& part,
                                const QString& toScope);
    Q_INVOKABLE bool nodeSetHere(const QString& selector, const QString& scope, const QString& part) const;
    Q_INVOKABLE QStringList scopeKeys(const QString& scope) const;
    Q_INVOKABLE QVariantList ownInside(const QString& selector, const QString& scope, const QString& part,
                                        const QStringList& chain = {}) const;

    QVariantList tints() const;
    Q_INVOKABLE void setTint(const QString& id, const QString& colour);
    Q_INVOKABLE void setTintShift(const QString& id, double l, double c, double h, const QString& mode = {});
    Q_INVOKABLE void setTintLayers(const QString& id, const QVariantList& layers);
    Q_INVOKABLE void previewTintLayers(const QString& id, const QVariantList& layers);
    Q_INVOKABLE void setTintApply(const QString& id, const QString& apply);
    Q_INVOKABLE void setTintPosition(const QString& id, const QString& position);
    Q_INVOKABLE void previewTintEdit(const QString& id, const QVariantMap& edit);
    Q_INVOKABLE void setTintEdit(const QString& id, const QVariantMap& edit);
    Q_INVOKABLE void setNodeTintLayers(const QString& selector, const QString& scope, const QString& part,
                                       int slot, bool on, const QStringList& chain = {},
                                       bool coverInside = false);
    QVariantMap allShift() const;
    Q_INVOKABLE void setAllShift(double l, double c, double h, const QString& mode = {});
    Q_INVOKABLE double tintHue(const QString& id) const;
    Q_INVOKABLE QString hueColour(double h) const;
    Q_INVOKABLE void previewAllShift(double l, double c, double h, const QString& mode = {});
    Q_INVOKABLE QString addTint(const QString& colour, const QString& name = {});
    Q_INVOKABLE int suggestTints();
    Q_INVOKABLE QVariantMap tintRef(const QString& id, const QString& colour) const;
    Q_INVOKABLE QString tintColour(const QVariantMap& ref, double alpha = 1) const;
    QString tintColourOf(const QString& themeId, const QVariantMap& ref, double alpha = 1) const;
    Q_INVOKABLE QString drawnColour(const QString& colour) const;
    Q_INVOKABLE void renameTint(const QString& id, const QString& name);
    Q_INVOKABLE void deleteTint(const QString& id);
    Q_INVOKABLE QVariantMap scopeTints(const QString& scope) const;
    Q_INVOKABLE void setScopeTint(const QString& scope, const QString& id, const QString& colour);
    Q_INVOKABLE void resetScopeTint(const QString& scope, const QString& id);
    Q_INVOKABLE QStringList tintRoles(const QString& id) const;
    Q_INVOKABLE QVariantList tintPlaces(const QString& id) const;
    QVariantMap nodeParents() const;
    QVariantMap nodeNames() const;
    Q_INVOKABLE QVariantMap themeResolved(const QString& id) const;
    QVariantMap themeSaved(const QString& id) const;
    QVariantMap savedOwnKeys(const QString& id) const;
    Q_INVOKABLE QVariantMap themeLook(const QString& id) const;
    QVariantMap resolvedLook(const QString& id) const;
    Q_INVOKABLE QVariantList wearPictures(const QString& id) const;
    QJsonArray savedStamp(const QString& id) const;
    QJsonObject tileTheme(const QString& id) const;
    Q_INVOKABLE QVariant drawnSetting(const QString& key) const;

    QJsonObject wornTheme() const;
    QJsonObject wornBase() const;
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
    Q_INVOKABLE void pickCustomColours(const QString& row);
    Q_INVOKABLE QString drawnKind() const;
    bool effectsForced() const { return effectsForced_; }
    void setOsReducedTransparency(bool reduced);
    Q_INVOKABLE void pickColour(const QString& kind, const QString& id);
    Q_INVOKABLE void pickTransparency(const QString& id);
    Q_INVOKABLE void pickOption(const QString& option, const QString& value);
    Q_INVOKABLE QString saveColourPreset(const QString& name, const QString& mode);
    Q_INVOKABLE QString saveTransparencyPreset(const QString& name);
    Q_INVOKABLE void updatePreset(const QString& kind, const QString& id);
    Q_INVOKABLE void setPresetMode(const QString& id, const QString& mode);
    Q_INVOKABLE void setDefaultPreset(const QString& kind, const QString& id);
    bool recordAdvanced() const { return recordAdvanced_; }
    void setRecordAdvanced(bool on);
    Q_INVOKABLE QVariantList advancedEntries() const;
    Q_INVOKABLE void setAdvancedWhen(int index, const QVariantMap& when, const QVariantMap& entry = {});
    Q_INVOKABLE void removeAdvanced(int index, const QVariantMap& entry = {});
    Q_INVOKABLE void removeAdvancedPointer(int index, const QString& op, const QString& pointer, const QVariantMap& entry = {});
    Q_INVOKABLE QStringList ownKeys() const;
    Q_INVOKABLE bool renameOwnKey(const QString& from, const QString& to);
    Q_INVOKABLE void removeOwnKey(const QString& key);

    Q_INVOKABLE static QStringList surfaceRoles();
    Q_INVOKABLE static bool isSurfaceRole(const QString& key);
    Q_INVOKABLE static bool isFloatingRole(const QString& key);
    static QMap<QString, QStringList> keysOfParts();

signals:
    void applying();
    void paletteMoved(const QStringList& keys, bool all);
    void tintLevers(const QString& id, const QVariantList& layers);
    void themeChanged();
    void paletteChanged();
    void settingsChanged();
    void themesChanged();
    void layoutsChanged();
    void themeSwatchesChanged();

    void lastErrorChanged();
    void importProgressChanged();
    void importFinished(int ticket, const QString& id);
    void importFailed(int ticket, const QString& error);
    void historyChanged();
    void stepping();
    void stepped();
    void revisionChanged();
    void presetsChanged();
    void recordAdvancedChanged();
    void colourCustomsChanged();
private:
    bool recordAdvanced_ = false;
    static QString pointerOf(const QString& key);
    QJsonArray wornAdvanced() const;
    QJsonObject exported(const QJsonObject& theme) const;
    QJsonObject lenderInlined(QJsonObject theme) const;
    void writeAdvanced(const QJsonArray& list, QVariantMap patch = {}, const QStringList& clear = {});
    void recordInto(QJsonArray& list, const QString& ptr, const QJsonValue& v, bool drop = false) const;
    QString advancedTransparency() const;
    static bool advancedAt(const QJsonArray& list, int index, const QVariantMap& entry);
    bool recordsSetting(const QString& key) const;
    void recordSettings(const QVariantMap& values);
    bool recordPalette(const QVariantMap& set, const QStringList& unset = {});
    bool userPreset(const QString& kind, const QString& id) const;
    mutable QSet<QString> userThemePresets_;
    void loadThemePresets(QJsonObject& theme) const;
    void writePresets(const QString& kind, const QJsonArray& list, const QJsonObject& def = {}, bool withDef = false);
    QString freePresetId(const QString& kind, const QString& name) const;
    QJsonObject currentColourBody() const;
    QJsonObject currentTransparencyBody() const;
    void storePreset(const QString& kind, const QJsonObject& preset, QJsonArray list, const QJsonObject& def = {});
    void settleColourEdits(const QString& leftId, QVariantMap patch);
    QString wornKind() const;
    QString pickOf(const QString& kind) const;
    QString transparencyPickOf() const;
    bool effectsOn() const;
    QString lastWornColour_, lastWornTheme_, lastWornKind_;
    QString customKey(const QString& kind) const;
    QVariantMap customsOf(const QString& themeId) const;
    QVariantMap customsShown_;
    void refreshCustoms();
    bool foldPresetEdits();
    bool desktopColoursOnSlots();
    QString saveCustomAsPreset();
    QJsonObject presetEdits() const;
    void wearPicks(const QVariantMap& patch, bool leave = false, bool recordUndo = true);
    void rewear();
    QString wornKey() const;
    mutable QString wornAt_, baseAt_, wornSettingsAt_;
    mutable QJsonObject wornCache_, baseCache_, baseSettings_, wornSettings_;
    mutable QString presetsAt_;
    mutable QVariantList presetsCache_;
    QString lastWorn_;
    int themesGen_ = 0;
    int layoutsGen_ = 0;
    QVariantList lastLayouts_;
    bool layoutsRead_ = false;
    QVariantList lastPaletteEdits_;
    bool paletteRead_ = false;
    void announceThemes();
    bool effectsForced_ = false;
    bool highContrast_ = false, osReduced_ = false;
    void updateEffectsForced();
    QVariantMap drawnSettings_;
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
    struct ImportJob;
    std::unique_ptr<QThreadPool> importPool_;
    std::unique_ptr<ImportJob> importJob_;
    QList<QPair<int, QString>> importQueue_;
    int importSeq_ = 0, importTicket_ = 0, importDone_ = 0, importTotal_ = 0;
    QString stagingDir(int seq) const;
    void nextImport();
    void importRead();
    struct ImportRead;
    static ImportRead readImport(const QString& file, const QString& staged, const std::function<bool(int, int)>& step);
    QString applyImport(const QString& path, ImportRead&& read);
    QString trustedPictures_;
    QList<QVariantMap> undo_, redo_;
    int editDepth_ = 0;
    QVariantMap takeSnap_;
    bool taking_ = false;
    void takePartsInto(const QString& id, const QStringList& parts);
    void takePaletteFrom(const QString& id, const QString& preset = {});
    void takeBordersFrom(const QString& id);
    bool hasBorders(const QJsonObject& theme) const;
    QStringList borderOverrides() const;
    QJsonObject themeInPreset(const QString& id, const QString& preset) const;
    friend struct EditStep;
    friend class TestBarPanels;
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
    void giveWayInside(QVariantMap& set, QStringList& unset, const QString& selector, const QString& scope,
                       const QString& part, const QStringList& chain) const;
    QJsonObject savedPalette(QJsonObject* scopes, QJsonArray* tints) const;
    QJsonObject winningEntry(const QString& selector, const QString& scope, const QString& part,
                             const QStringList& chain) const;
    mutable QHash<QString, QJsonArray> tintCache_;
    mutable QHash<QString, bool> pictureOk_;
    int placesGen_ = 0;
    int revision_ = 0;
    mutable int placesAt_ = -1;
    mutable QHash<QString, QPair<int, QStringList>> places_;
    mutable QHash<QString, QVariantList> placeList_;
    void countPlaces() const;
    QJsonObject findTheme(const QString& id) const;
    struct ListedTheme {
        QString id, name, path;
        bool builtIn = false;
        QJsonObject parts;
        quint64 rev = 0;
        QByteArray hash;
        bool ownPresets = false;
    };
    const ListedTheme* listed(const QString& id) const;
    QJsonObject readTheme(const ListedTheme& e) const;
    void putTheme(const QJsonObject& t);
    void dropTheme(const QString& id);
    static constexpr int kParsed = 3;
    mutable QHash<QString, QPair<quint64, QJsonObject>> parsed_;
    mutable quint64 parseClock_ = 0;
    QHash<QString, QJsonObject> held_;
    quint64 revs_ = 0;
    QJsonArray revsOf(const QString& id) const;
    QStringList barsOf(const QString& id) const;
    mutable QHash<QString, QPair<QJsonArray, QStringList>> bars_;
    QByteArray lookKey(const QString& id) const;
    mutable QHash<QByteArray, QVariantMap> looks_;
    mutable bool looksRead_ = false, looksQueued_ = false;
    QString looksPath() const;
    void writeLooks() const;
    void readLooks() const;
    std::function<bool()> fillWhen_;
    QTimer* fillTimer_ = nullptr;
    int fillAt_ = 0;
    bool fillRead_ = false;
    void fillStep();
public:
    void fillLooks(std::function<bool()> quiet);
private:
    mutable QHash<QString, QPair<quint64, QJsonObject>> builtInSettings_;
    void loadUserThemes();
    bool migrateModel();
    bool migrationFailed_ = false;
    void applyPalette();
    QJsonObject rawPalette() const;
    QHash<QString, QJsonValue> inline_, previewInline_;
    QStringList inlineIds_;
    QVariant inlineOver_;
    quint64 inlineGen_ = ~quint64(0);
    QHash<QString, QString> inlineHovers_;
    void deriveInlineHovers(QVariantMap& drawn) const;
    QJsonObject inlineDocs_;
    QJsonObject withInline(QJsonObject raw) const;
    bool refreshInline();
    void syncInline();
    void rebuildSettings();
    bool writeUserTheme(const QJsonObject& theme, bool asIs = false);
    QJsonObject centreScrubMoved(QJsonObject theme);

    SettingsStore* settings_;
    QString themesDir_;
    QString presetsDir_;
    QList<QJsonObject> userPresets_;
    QList<QJsonObject> builtInPresets_;
    void loadUserPresets();
    void writeUserPreset(const QJsonObject& preset);
    QJsonObject findPreset(const QString& kind, const QString& id) const;
    QJsonObject currentBody(const QString& kind) const;
    mutable QSet<QString> fontFamilies_;
    mutable QSet<QString> fontPrefetched_;
    QJsonObject defaults_;
    QList<ListedTheme> builtIns_;
    mutable QVariantList themesCache_;
    mutable bool themesStale_ = true;
    QString splashDir_;
    QStringList bundledLayouts_;
    QList<ListedTheme> userThemes_;
    QHash<QString, QStringList> pinnedKeys_;
    QString activeId_;
    QString announcedId_, announcedName_;
    bool announcedBuiltIn_ = false;
    bool dirty_ = false;
    bool colourCustom_ = false;
    bool transparencyCustom_ = false;
    QVariantMap resolvedPalette_;
    void publishPalette(const QVariantMap& next);
    bool leverStep(const QString& id, const QJsonArray& next);
    QString leverTint_;
    QJsonArray shownTints_;
    bool paletteQueued_ = false;
    QVariantMap mergedSettings_;
    QVariantMap ownKeys_;
    QVariantMap authoredBase_;
    PictureBaker* baker_ = nullptr;
    bool previewShown_ = false;
    QVariantMap lastDrawn_;
    QVariantMap shownSettings_;
    QList<PictureBake::Pic> pictureSources() const;
    QVariantMap withPictures(const QVariantMap& palette) const;
    QVariantMap withSettingPictures(const QVariantMap& settings) const;
    void wantPictures();
    void showPictures();
};
