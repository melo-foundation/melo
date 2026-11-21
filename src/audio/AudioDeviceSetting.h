#pragma once
#include "AudioDevices.h"
#include "SettingsStore.h"

// The Playback device choice lives in ui.audioDevice: read on every settings
// change, written when the user picks.
inline void bindAudioDeviceSetting(SettingsStore& settings, AudioDevices& devices) {
    const QString key = QString::fromLatin1(AudioDevices::kSettingKey);
    const auto read = [&settings, &devices, key] { devices.restore(settings.uiGet(key)); };
    read();
    QObject::connect(&settings, &SettingsStore::changed, &devices, read);
    QObject::connect(&devices, &AudioDevices::picked, &settings,
                     [&settings, &devices, key] { settings.uiSet(key, devices.setting()); });
}
