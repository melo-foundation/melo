#pragma once
#include <QJsonArray>
#include <QJsonObject>
#include <QJsonValue>
#include <QString>
#include <QStringList>

#include "ThemeFormat.h"

namespace ThemePresets {

QJsonValue pointerGet(const QJsonObject& doc, const QString& ptr);
bool pointerSet(QJsonObject& doc, const QString& ptr, const QJsonValue& v);
bool pointerAdd(QJsonObject& doc, const QString& ptr, const QJsonValue& v);
bool pointerRemove(QJsonObject& doc, const QString& ptr);

QString refPointer(const QString& key);
QJsonObject currentRefs(const QJsonObject& refs);
QJsonArray currentAdvanced(const QJsonArray& entries);
QJsonObject currentColourPreset(QJsonObject preset);
QJsonArray colourPresets(const QJsonObject& theme);
QJsonArray transparencyPresets(const QJsonObject& theme);
QJsonObject findPreset(const QJsonArray& list, const QString& id);
QJsonObject defaults(const QJsonObject& theme);
QStringList transparencyKeys();

QJsonObject withColours(QJsonObject theme, const QJsonObject& preset);
QJsonObject withTransparency(QJsonObject theme, const QJsonObject& preset);
bool holds(const QJsonObject& when, const QString& transparencyId, const QString& mode, bool effects = true);
QJsonObject withAdvanced(QJsonObject theme, const QJsonArray& entries, const QString& transparencyId,
                         const QString& mode, const QJsonObject& settingsBase = {}, bool effects = true);
QJsonObject wear(const QJsonObject& theme, const QString& colourId, const QString& transparencyId,
                 const QString& mode, const QJsonObject& settingsBase = {});

struct Stored { QJsonArray tints; QJsonObject overrides; };
Stored desktopColoursOnSlots(const QJsonArray& tints, const QJsonObject& overrides, const QJsonObject& worn,
                             const QJsonObject& preset, const ThemeFormat::DesktopColour& desktop);
QJsonObject desktopColoursInPreset(QJsonObject preset, const QJsonObject& theme, const ThemeFormat::DesktopColour& desktop);

QJsonObject wornAsOwn(QJsonObject theme, const QJsonObject& picks, const QJsonObject& settingsBase = {});

struct Drawn {
    QJsonObject opacity;
    double ground = 1;
    bool blur = false;
    bool menuBlur = false;
};
Drawn drawnTransparency(const QJsonObject& settings, double amount, bool effects);

}
