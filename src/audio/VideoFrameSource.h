#pragma once
#include "VideoFrame.h"
#include <QString>
#include <memory>

struct VideoView {
    std::shared_ptr<const VideoPixels> main;
    std::shared_ptr<const VideoPixels> incoming;
    double mix = 0;
    QString trackId;
    bool behind = false;
    bool uncovered = false;
    double mixAt = -1;
};

class VideoFrameSource {
public:
    virtual ~VideoFrameSource() = default;
    virtual VideoView videoView() = 0;
};
