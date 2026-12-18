#pragma once
#include "SoundServer.h"
#include <QObject>
#include <QTimer>
#include <cstdlib>
#include <cstring>
#include <memory>

inline int parsePwRate(const char* s) {
    if (!s) return 0;
    if (const char* slash = std::strchr(s, '/')) {
        char* end = nullptr;
        if (std::strtol(s, &end, 10) != 1 || end != slash) return 0;
        s = slash + 1;
    }
    char* end = nullptr;
    const long rate = std::strtol(s, &end, 10);
    return end != s && *end == '\0' && rate > 0 && rate <= 1536000 ? int(rate) : 0;
}

class PipeWireVolume : public QObject {
    Q_OBJECT
public:
    explicit PipeWireVolume(const QByteArray& tag, QObject* parent = nullptr);
    ~PipeWireVolume() override;
    static constexpr const char* kTagKey = "melo.output";
    bool set(double gain);
    int graphRate() const;
    int deviceRate() const;
    unsigned readings() const;
    ServerReading reading() const;
    static int formatRate(const struct spa_pod* format);
    static QString formatName(const struct spa_pod* format, int* depth = nullptr);
    struct DeviceGain {
        double volume = 1, soft = 1;
        bool muted = false;
        double applied() const { return volume * soft; }
    };
    static void readDeviceProps(const struct spa_pod* props, DeviceGain& gain);
    static int graphAfterFormat(int graphRate, int deviceRate, int formatRate) {
        return formatRate == deviceRate ? graphRate : 0;
    }

private:
    struct Impl;
    std::unique_ptr<Impl> d_;
    QTimer settle_;
    double pending_ = -1;
    float rampTo_ = -1;
    void apply(double gain);
    void finishRamp();
};
