#pragma once
#include <QJsonObject>
#include <QList>

// The built-in themes as melo shipped them before Modern: frozen, so the
// migration and the exactness test can draw each one as it was.

// melo's default settings; every built-in carries them under its scheme
QJsonObject defaultSettingsJson();
// the transparency schemes, before menuOpacity and opacityScale are folded
QJsonObject schemeSolid();
QJsonObject schemeGlass();
QJsonObject schemeTransparent();
// System, Dark Glass, … Light Transparent, each a whole theme document
QList<QJsonObject> legacyBuiltIns();
