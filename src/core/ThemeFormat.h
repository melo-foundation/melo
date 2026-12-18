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

namespace ThemeFormat {
constexpr int kThemeVersion = 14;
constexpr int kRoleTreeVersion = 14;
constexpr int kTransparencyVersion = 12;
constexpr int kThemeMinVersion = 10;
constexpr int kLayoutFormat = 13;

QStringList surfaceRoles();
bool isSurfaceRole(const QString& key);
QStringList legacySurfaceRoles();
bool isLegacySurfaceRole(const QString& key);
bool isFloatingRole(const QString& key);
QJsonObject opacityJson(double content);
QJsonObject foldOpacityScale(const QJsonObject& settings);

QJsonObject migrateSettings(const QJsonObject& settings, const QStringList& partKeys = {});
QJsonObject normalisedBuiltIn(const QJsonObject& theme, QStringList* problems);
QJsonValue menuBlurValue(const QJsonValue& v);
QJsonValue mediaFilterFromArtTone(const QString& tone, const QJsonValue& dark, const QJsonValue& light);
QJsonObject migratePresetSet(const QJsonObject& set);
QJsonObject migratePresets(QJsonObject presets);

QJsonObject builtInLayout(const QString& id);
QStringList builtInLayoutIds();
QString builtInLayoutName(const QString& id);
bool isInlineValue(const QJsonValue& v);
QString inlineKey(const QJsonValue& v);
QStringList fontList(const QString& font);
QString pickFont(const QString& font, const std::function<bool(const QString&)>& has,
                 const QString& fixed);
QList<QJsonValue> inlineValues(const QJsonObject& doc);
QList<QJsonValue> facesWithoutHover(const QJsonObject& doc);
QString faceKey(const QJsonValue& v);
QJsonObject panelLayout(const QJsonObject& doc);
QJsonObject stackLayout(const QJsonObject& doc, int format = 0);
QStringList partKinds();
QStringList partsOf(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                    const std::function<QJsonObject(const QString&)>& lookup);
QJsonObject resolvedSettings(const QJsonObject& theme, const QMap<QString, QStringList>& keysOfPart,
                             const std::function<QJsonObject(const QString&)>& lookup);
QJsonObject resolvedPalette(const QJsonObject& theme, const std::function<QJsonObject(const QString&)>& lookup);
void migrateGroundOrder(QJsonObject& settings, const QJsonObject& palette);
QJsonObject partsPatch(const QJsonObject& themeSettings, const QJsonObject& current,
                       const QStringList& takenKeys, const QStringList& keptKeys);

QJsonObject importGlyphSvg(const QByteArray& svg);
QJsonObject importGlyphFile(const QString& localPath, const QByteArray& bytes);

QString nodeOf(const QString& role);
QString legacyOf(const QString& node);
QString canonicalKey(const QString& nodeOrRole);
QStringList legacyRoles();
QString roleParent(const QString& id);
QString roleType(const QString& id);
QString roleDefault(const QString& id);
QJsonArray roleTable();
QJsonObject nodeParents();
QString legacyParent(const QString& role);
bool isNewerRole(const QString& role);
QStringList unsetNewerKeys(const QStringList& drawnKeys, const QJsonObject& raw);
QStringList legacyChain(const QString& role);
QJsonObject pinRoleTree(QJsonObject theme, QStringList* pinned = nullptr, bool reach = true);
double legacyRoleOpacity(const QJsonObject& rawPalette, const QJsonObject& opacity, const QString& role);
struct RoleTreeEdits { QJsonObject palette, opacity; };
RoleTreeEdits editsForRoleTree(const QJsonObject& themeFlat, const QStringList& pinned, const QJsonObject& overrides,
                               const QJsonObject& themeOpacity, const QJsonObject& uiOpacity);
QStringList builtInPins(const QString& id);
QJsonValue drawnEntry(const QJsonObject& palette, const QString& role, bool legacy = false);
double roleOpacity(const QJsonObject& rawPalette, const QJsonObject& opacity, const QString& role, bool followTree);
QStringList kindChain(const QString& nodeOrRole);
QStringList scopeNames();
struct Selector { QString key, part, scope; };
Selector parseSelector(const QString& k);
inline const QString kOwnPrefix = QStringLiteral("own.");
bool isOwnKey(const QString& key);
QString ownKind(const QJsonValue& entry);
QString selectorKey(const QString& key, const QString& part, const QString& scope);

struct Rgb { double r = 0, g = 0, b = 0, a = 1; bool ok = false; };
Rgb parseHex(const QString& s);
QString toHex(const Rgb& c);
double greyOf(const Rgb& c);
double deltaE(const Rgb& a, const Rgb& b);
double cmax(double L, double da, double db);
struct Lch { double L, C, h; };
Lch lchOf(const Rgb& c);
Rgb fromLch(const Lch& c, double alpha);
constexpr double kGreyTint = 0.01;
constexpr double kGreyPlace = 0.015;
enum class TintApply { Follow, Forced, Always };
enum class TintPosition { Replace, Under, Over };
constexpr int kTintLayers = 8;
constexpr int kEntryLayers = 16;
struct TintDef {
    Rgb colour; double shiftL = 0, shiftC = 1, shiftH = 0; bool hueSet = false;
    QJsonArray layers;
    TintApply apply = TintApply::Follow;
    TintPosition position = TintPosition::Replace;
};
using TintMap = QHash<QString, TintDef>;
bool isDesktopColour(const QString& v);
QString desktopKind(const QString& v);
QString desktopRoleName(const QString& role);
QString desktopTintName(const QString& kind);
QString oldDesktopTintName(const QString& kind);
using DesktopColour = std::function<QString(const QString&)>;
TintMap tintMap(const QJsonArray& tints, const DesktopColour& desktop = {});
QJsonValue withDesktopColours(const QJsonValue& entry, const DesktopColour& desktop);
QJsonValue followDesktop(const QJsonValue& entry, const QHash<QString, QString>& idByKind, const TintMap& tints);
QJsonValue desktopAtZero(const QJsonValue& entry, const QHash<QString, QString>& colourById, const DesktopColour& desktop);
Lch shifted(const TintDef& t);
QJsonObject placeRef(const Rgb& place, const TintDef& t, const QString& id);
Rgb placeColour(const QJsonObject& ref, const TintDef& t, double alpha);
struct Shift {
    double l = 0, c = 1, h = 0;
    bool hueSet = false;
    bool none() const { return !hueSet && l == 0 && c == 1 && std::fmod(h, 360) == 0; }
};
inline const QString kAllShiftId = QStringLiteral("*");
Shift allShift(const QJsonArray& tints);
Rgb shiftColour(const Rgb& c, const Shift& s);
QJsonValue shiftEntry(const QJsonValue& entry, const Shift& s);
QJsonValue shiftAll(const QJsonValue& v, const Shift& s);
constexpr double kPictureRange = 0.35;
struct PictureMove {
    Rgb from, to;
    double range = kPictureRange;
    bool none() const;
    QString key() const;
};
PictureMove pictureMove(const QJsonObject& layer);
Rgb moveColour(const Rgb& c, const PictureMove& m);
int slotCount(const QJsonValue& entry);
QStringList slotNames(const QJsonValue& entry);
QJsonObject suggestTints(const QJsonObject& palette, const QStringList& takenIds, QJsonArray* tintsOut);
QJsonObject slotRef(const QJsonValue& entry, int index);
QJsonValue assignTint(const QJsonValue& entry, int index, const QString& id, const TintDef& t);
QJsonValue untint(const QJsonValue& entry, int index, const QString& id);
QJsonValue setOffsets(const QJsonValue& entry, int index, const QJsonObject& offsets);
QJsonValue setPlaceLayers(const QJsonValue& entry, int index, bool on);
QJsonValue setSlotColour(const QJsonValue& entry, int index, const QString& hex);
QJsonValue resolveRefs(const QJsonValue& e, const TintMap& tints);
QJsonValue expandTintLayers(const QJsonValue& entry, const TintMap& tints);
QJsonObject withLiterals(const QJsonObject& palette, const TintMap& tints);
QString firstColour(const QJsonValue& e);
QStringList tintsOf(const QJsonValue& entry);
QStringList literalsOf(const QJsonValue& entry);
QString roleClass(const QString& role);

QJsonObject resolveTree(const QJsonObject& raw, const TintMap& tints);
QJsonValue flatStack(const QJsonValue& e);
QJsonObject shadowOf(const QJsonValue& entry);
QJsonValue edgeEntry(const QJsonValue& entry);
struct Hit { QString key; QJsonValue entry; };
Hit resolveScoped(const QJsonObject& raw, const QString& nodeOrRole, const QStringList& scopes,
                  const QString& part);
QJsonObject flattenScopes(const QJsonObject& palette, const QJsonObject& scopes);
QJsonObject splitScopes(const QJsonObject& flat, QJsonObject* scopesOut);
}
