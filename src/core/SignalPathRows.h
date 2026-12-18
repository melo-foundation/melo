#pragma once
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <algorithm>
#include <cmath>
#include "SignalPath.h"
#include "PlayLine.h"

namespace SignalPathText {
inline QString kHz(int rate) { return QString::number(std::round(rate / 100.0) / 10); }

inline QString format(const QString& f) {
    if (f.size() < 2) return {};
    const QChar kind = f.at(0);
    if (kind != u'S' && kind != u'U' && kind != u'F') return {};
    int i = 1, bits = 0;
    while (i < f.size() && f.at(i).isDigit()) bits = bits * 10 + f.at(i++).digitValue();
    if (bits <= 0) return {};
    return QString::number(bits) + (kind == u'F' ? QStringLiteral("-bit float") : QStringLiteral("-bit"));
}

inline QString channels(int n) {
    return n == 1 ? QStringLiteral("Mono") : n == 2 ? QStringLiteral("Stereo") : n > 2 ? QString::number(n) + QStringLiteral(" ch") : QString();
}

inline QString joined(QStringList parts) {
    parts.removeAll(QString());
    return parts.join(QStringLiteral(" · "));
}
}

inline QVariantList signalPathRows(const SignalPath& p, const QJsonObject& quality, const QString& copyName,
                                   const QString& deviceName, bool windows) {
    using namespace SignalPathText;
    QVariantList rows;
    const auto add = [&rows](const char* label, const QString& value) {
        if (!value.isEmpty()) rows.append(QVariantMap{{"label", QString::fromUtf8(label)}, {"value", value}});
    };
    add("Path", p.bitPerfect ? QStringLiteral("Bit-perfect") : QStringLiteral("Processed"));

    QJsonObject stated = quality;
    const int ch = stated.contains(QStringLiteral("channels")) ? stated.take(QStringLiteral("channels")).toInt()
                                                               : p.sourceChannels;
    add("Copy", joined({copyName, PlayLine::quality(stated), channels(ch)}));

    if (p.sourceRate > 0 && p.outputRate > 0 && p.sourceRate != p.outputRate)
        add("Resample", kHz(p.sourceRate) + QStringLiteral(" → ") + kHz(p.outputRate) + QStringLiteral(" kHz"));
    if (p.sourceChannels > 0 && p.sourceChannels != 2)
        add("Channels", QString::number(p.sourceChannels) + QStringLiteral(" → 2"));
    const double gain = std::round(p.gainDb * 10) / 10;
    if (gain != 0)
        add("Leveling", (gain < 0 ? QStringLiteral("−") : QStringLiteral("+")) + QString::number(std::abs(gain), 'f', 1)
                            + QStringLiteral(" dB"));
    if (p.eq) add("Equalizer", QStringLiteral("On"));
    add("Parametric EQ", p.parametric);
    static const char* const feeds[] = {"", "Light", "Medium", "Strong"};
    if (p.crossfeed > 0 && p.crossfeed <= 3) add("Crossfeed", QString::fromLatin1(feeds[p.crossfeed]));
    const int bal = int(std::lround(p.balance * 100));
    if (bal != 0) add("Balance", (bal < 0 ? QStringLiteral("L ") : QStringLiteral("R ")) + QString::number(std::abs(bal)) + u'%');
    const int vol = int(std::lround(p.volume * 100));
    if (vol != 100) add("Volume", QString::number(vol) + u'%');
    if (p.fading) add("Crossfade", QStringLiteral("On"));

    add("Output", joined({deviceName, p.outputRate > 0 ? kHz(p.outputRate) + QStringLiteral(" kHz") : QString(),
                          format(p.outputFormat),
                          windows ? (p.exclusive ? QStringLiteral("Exclusive") : QStringLiteral("Shared")) : QString()}));
    const bool rated = p.systemRate > 0 && p.outputRate > 0 && p.systemRate != p.outputRate;
    const int deviceVol = int(std::lround(std::cbrt(std::max(p.mixerVolume, 0.0)) * 100));
    add("System mixer", joined({rated ? kHz(p.outputRate) + QStringLiteral(" → ") + kHz(p.systemRate) + QStringLiteral(" kHz") : QString(),
                                format(p.mixerFormat), p.mixerBluetooth,
                                p.mixerMuted ? QStringLiteral("Muted") : deviceVol != 100 ? QString::number(deviceVol) + u'%' : QString()}));
    return rows;
}
