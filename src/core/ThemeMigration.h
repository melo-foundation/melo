#pragma once
#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QString>
#include <QStringList>
#include <QVariantMap>

// The colour-swap built-ins, opacityScale and glassBlur become Modern with
// presets: the ui patch that keeps every look as it draws. Pure:
// settings and theme documents in, a patch and theme files out.
namespace ThemeMigration {

// ui.themeModel once migrated
constexpr int kThemeModel = 12;
// the user theme Midnight Stars wearers get; taken by another theme, the first free -2, -3 …
inline const QString kStarsId = QStringLiteral("midnight-stars-migrated");

struct MigrationResult {
    QVariantMap set;
    QStringList unset;
    // user themes to write: Midnight Stars, and files rewritten without a retired pointer
    QList<QJsonObject> newThemes;
};

// `userThemes` as their files hold them, `legacy` legacyBuiltIns(), `bundled`
// the built-ins shipped (Modern, Hi-Fi), `keysOfPart` each settings part's live keys.
// Nothing when ui.themeModel is already kThemeModel.
MigrationResult migrateToPresets(const QVariantMap& ui, const QList<QJsonObject>& userThemes,
                                 const QList<QJsonObject>& legacy, const QList<QJsonObject>& bundled,
                                 const QMap<QString, QStringList>& keysOfPart);

// A theme file's opacityScale given to each non-floating surface its palette
// sets and its map lacks, then dropped; glassBlur read as `blur` and dropped.
QJsonObject foldTransparency(QJsonObject theme);
// a file as this build draws it: transparency folded, then the roles format 13 and older
// drew by their old chain written out (ThemeFormat::pinRoleTree)
QJsonObject upToFormat(const QJsonObject& theme, QStringList* pinned = nullptr);

// `parts` pointers to a retired built-in replaced by that built-in's values,
// then folded; the theme as it was when it points at none.
QJsonObject inlineRetired(QJsonObject theme, const QList<QJsonObject>& legacy,
                          const QMap<QString, QStringList>& keysOfPart);

}   // namespace ThemeMigration
