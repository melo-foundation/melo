#pragma once
#include <QString>
#include <algorithm>

struct DeckSpec {
    QString uri;
    QString trackId;
    double startAt = 0;
    int sourceRate = 0;
    double gainDb = 0;
    QString copy;
};

inline bool endsShort(double at, double length) {
    return length > 30 && at < length - std::max(5.0, length * 0.03);
}

struct SourceFormat {
    int rate = 0, channels = 0, depth = 0;
    bool isFloat = false;
    QString codec;
    int kbps = 0;
    bool kbpsAverage = false;
};
