#pragma once
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>

enum class VideoFormat { RGBA, NV12, I420 };
enum class VideoMatrix { BT601, BT709, BT2020 };

struct VideoColor {
    VideoMatrix matrix = VideoMatrix::BT709;
    bool fullRange = false;
};

struct VideoPlane {
    const unsigned char* data = nullptr;
    int width = 0;
    int height = 0;
    int stride = 0;
};

struct VideoPixels {
    VideoFormat format = VideoFormat::RGBA;
    int width = 0;
    int height = 0;
    int planeCount = 1;
    VideoPlane planes[3];
    VideoColor color;
    double pts = 0;
    std::shared_ptr<void> keepAlive;
    std::function<std::shared_ptr<const VideoPixels>()> makeRgba;
    mutable std::mutex twinMutex;
    mutable std::shared_ptr<const VideoPixels> twin;
};

struct VideoFrame {
    double pts = 0;
    uint64_t gen = 0;
    std::shared_ptr<const VideoPixels> px;
    bool behind = false;
};

inline std::shared_ptr<const VideoPixels> rgbaOf(const std::shared_ptr<const VideoPixels>& px) {
    if (!px || px->format == VideoFormat::RGBA) return px;
    std::lock_guard<std::mutex> lk(px->twinMutex);
    if (!px->twin && px->makeRgba) px->twin = px->makeRgba();
    return px->twin;
}
