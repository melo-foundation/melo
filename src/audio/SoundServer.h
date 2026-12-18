#pragma once
#include <QString>
#include <algorithm>
#include <vector>

struct ServerReading {
    bool present = false;
    int graphRate = 0;
    int deviceRate = 0;
    unsigned readings = 0;
    std::vector<int> allowedRates;
    int defaultRate = 0;
    QString deviceFormat;
    int deviceDepth = 0;
    QString api;
    QString codec;
    QString deviceName;
    double volume = 1;
    bool muted = false;

    int takes(int rate) const {
        if (!present) return -1;
        if (!allowedRates.empty()) return std::find(allowedRates.cbegin(), allowedRates.cend(), rate) != allowedRates.cend();
        if (graphRate) return graphRate == rate;
        return -1;
    }
    int fallbackRate() const { return graphRate ? graphRate : defaultRate; }
    bool keeps(int depth) const {
        return present && deviceDepth >= depth && depth > 0 && api == QLatin1String("alsa") && volume == 1.0 && !muted;
    }
};

inline std::vector<int> parseRateList(const char* s) {
    std::vector<int> out;
    if (!s) return out;
    long cur = -1;
    for (const char* p = s;; ++p) {
        const char c = *p;
        if (c >= '0' && c <= '9') {
            cur = (cur < 0 ? 0 : cur) * 10 + (c - '0');
            if (cur > 1536000) return {};
            continue;
        }
        if (cur > 0) out.push_back(int(cur));
        cur = -1;
        if (!c) break;
        if (c != ' ' && c != ',' && c != '[' && c != ']' && c != '\t' && c != '\n') return {};
    }
    return out;
}

inline QString bluetoothCodecName(const QString& codec) {
    static const std::pair<const char*, const char*> names[] = {
        {"sbc", "SBC"}, {"sbc_xq", "SBC XQ"}, {"aac", "AAC"}, {"aac_eld", "AAC-ELD"}, {"aptx", "aptX"},
        {"aptx_hd", "aptX HD"}, {"aptx_ll", "aptX LL"}, {"aptx_ll_duplex", "aptX LL"}, {"ldac", "LDAC"},
        {"lc3", "LC3"}, {"lc3plus_hr", "LC3plus"}, {"faststream", "FastStream"}, {"opus_05", "Opus"},
        {"opus_g", "Opus"}, {"msbc", "mSBC"}, {"cvsd", "CVSD"}};
    for (const auto& [key, name] : names)
        if (codec == QLatin1String(key)) return QString::fromLatin1(name);
    return codec.toUpper();
}
