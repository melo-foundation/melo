#pragma once
#include <QJsonObject>
#include <QList>
#include <QMap>
#include <QString>
#include <QStringList>
#include <QVariantMap>

namespace ThemeMigration {

constexpr int kThemeModel = 12;
inline const QString kStarsId = QStringLiteral("midnight-stars-migrated");

struct MigrationResult {
    QVariantMap set;
    QStringList unset;
    QList<QJsonObject> newThemes;
};

MigrationResult migrateToPresets(const QVariantMap& ui, const QList<QJsonObject>& userThemes,
                                 const QList<QJsonObject>& legacy, const QList<QJsonObject>& bundled,
                                 const QMap<QString, QStringList>& keysOfPart);

QJsonObject foldTransparency(QJsonObject theme);
QJsonObject upToFormat(const QJsonObject& theme, QStringList* pinned = nullptr);

QJsonObject inlineRetired(QJsonObject theme, const QList<QJsonObject>& legacy,
                          const QMap<QString, QStringList>& keysOfPart);

}
