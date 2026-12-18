#pragma once
#include <QJsonObject>
#include <QList>

QJsonObject defaultSettingsJson();
QJsonObject schemeSolid();
QJsonObject schemeGlass();
QJsonObject schemeTransparent();
QList<QJsonObject> legacyBuiltIns();
