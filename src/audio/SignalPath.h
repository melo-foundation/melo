#pragma once
#include <QString>

struct SignalPath {
    int sourceRate = 0, sourceChannels = 0, sourceDepth = 0;
    bool sourceFloat = false;
    int bitrate = 0;
    bool bitrateAverage = false;
    int outputRate = 0;
    QString outputFormat;
    int systemRate = 0;
    QString mixerFormat;
    QString mixerBluetooth;
    double mixerVolume = 1;
    bool mixerMuted = false;
    bool exclusive = false;
    double gainDb = 0;
    bool eq = false;
    QString parametric;
    int crossfeed = 0;
    double balance = 0;
    double volume = 1;
    bool fading = false;
    bool bitPerfect = false;
    QString device;
    QString trackId, copy, codec;

    bool operator==(const SignalPath& o) const {
        return sourceRate == o.sourceRate && sourceChannels == o.sourceChannels && sourceDepth == o.sourceDepth
            && sourceFloat == o.sourceFloat && bitrate == o.bitrate && bitrateAverage == o.bitrateAverage
            && outputRate == o.outputRate && outputFormat == o.outputFormat
            && systemRate == o.systemRate && exclusive == o.exclusive && gainDb == o.gainDb && eq == o.eq
            && parametric == o.parametric && crossfeed == o.crossfeed && balance == o.balance && volume == o.volume
            && fading == o.fading && bitPerfect == o.bitPerfect && trackId == o.trackId && copy == o.copy
            && codec == o.codec && device == o.device && mixerFormat == o.mixerFormat
            && mixerBluetooth == o.mixerBluetooth && mixerVolume == o.mixerVolume && mixerMuted == o.mixerMuted;
    }
    bool operator!=(const SignalPath& o) const { return !(*this == o); }
};
