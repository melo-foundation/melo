#pragma once
#include "VideoFrame.h"
#include "MediaFilter.h"
#include <QSGMaterial>
#include <QSGMaterialShader>
#include <QString>
#include <cstdint>
#include <memory>

class QQuickWindow;
class QRhi;
class QRhiResourceUpdateBatch;
class QSGTexture;
class VideoPlanesShader;

// The planes of one frame as textures the material samples;
// makeUploadTextures() uploads them from CPU memory.
class VideoTextures {
public:
    virtual ~VideoTextures() = default;
    virtual bool update(const VideoPixels& px, QRhi* rhi, QRhiResourceUpdateBatch* batch) = 0;   // false: cannot take this frame
    virtual QSGTexture* plane(int i) const = 0;
};

std::unique_ptr<VideoTextures> makeUploadTextures(QQuickWindow* window);

// Why this window cannot draw planes, or nullptr when it can.
const char* videoPlanesUnusable(QQuickWindow* window);

// The material's shader packs; tests point them at a pair that does not build.
struct VideoPlanesShaderFiles {
    QString vert, nv12, i420;
};
VideoPlanesShaderFiles& videoPlanesShaderFiles();

// Links the material's programs for both formats on a thread of its own, once a process, so the
// first picture finds them in Qt's program binary cache: a cold link held the GUI thread 5-8 s.
void videoPlanesWarm(QQuickWindow* window);
// The warm-up is over, or never started.
bool videoPlanesWarmDone();
// Call after the app's own teardown, before the QGuiApplication goes. A warm-up still linking
// ends the process here with `code`: its context cannot outlive the platform, and a cold link
// under load runs 13-20 s.
void videoPlanesExitIfLinking(int code);

// Whether the material's pipeline for `format` builds on this window's RHI.
// Tried once per RHI and format; a failure is logged once, and the caller draws RGBA.
bool videoPlanesBuild(QQuickWindow* window, VideoFormat format);

// Draws an NV12 or I420 frame: the planes sampled, YUV→RGB in the fragment
// shader. The frame's bytes are read at render time, so the frame is held
// until the next setFrame().
class VideoPlanesMaterial : public QSGMaterial {
public:
    VideoPlanesMaterial(QQuickWindow* window, VideoFormat format);
    QSGMaterialType* type() const override;
    QSGMaterialShader* createShader(QSGRendererInterface::RenderMode) const override;
    int compare(const QSGMaterial* other) const override;
    VideoFormat format() const { return format_; }
    void setFrame(std::shared_ptr<const VideoPixels> frame);
    // the theme's media filter for video, at most mediafilter::kMaxLayers; false when unchanged
    bool setFilter(const std::vector<mediafilter::Layer>& layers);

private:
    friend class VideoPlanesShader;
    QQuickWindow* window_;
    VideoFormat format_;
    std::shared_ptr<const VideoPixels> frame_;
    uint64_t serial_ = 0;      // bumped by setFrame
    uint64_t uploaded_ = 0;    // serial of the frame in the textures
    std::unique_ptr<VideoTextures> textures_;
    std::vector<mediafilter::Layer> filter_;
    std::unique_ptr<QSGTexture> noise_;   // the filter's blue-noise tile
};
