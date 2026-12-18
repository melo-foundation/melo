#include "AudioSettings.h"
#include "SettingsStore.h"

AudioSettings audioSettingsOf(const SettingsStore& store) {
    QVariantMap ui;
    for (const char* key : {"gapless", "sampleRate", "outputMode", "leveling", "levelingTarget", "crossfeed", "peq"}) {
        const QVariant v = store.uiGet(QLatin1String(key));
        if (v.isValid()) ui.insert(QLatin1String(key), v);
    }
    const QVariant peq = ui.value(QStringLiteral("peq"));
    if (peq.typeId() == QMetaType::QString && !peq.toString().isEmpty())
        ui.insert(QStringLiteral("peqPresets"), store.uiGet(QStringLiteral("peqPresets")));
    if (peq.typeId() == QMetaType::QString && peq.toString().startsWith(QLatin1String("autoeq:")))
        ui.insert(QStringLiteral("peqAutoEq"), store.uiGet(QStringLiteral("peqAutoEq")));
    return audioSettingsOf(ui);
}
