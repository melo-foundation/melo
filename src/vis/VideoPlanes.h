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

class VideoTextures {
public:
    virtual ~VideoTextures() = default;
    virtual bool update(const VideoPixels& px, QRhi* rhi, QRhiResourceUpdateBatch* batch) = 0;
    virtual QSGTexture* plane(int i) const = 0;
};

std::unique_ptr<VideoTextures> makeUploadTextures(QQuickWindow* window);

const char* videoPlanesUnusable(QQuickWindow* window);

struct VideoPlanesShaderFiles {
    QString vert, nv12, i420;
};
VideoPlanesShaderFiles& videoPlanesShaderFiles();

void videoPlanesWarm(QQuickWindow* window);
bool videoPlanesWarmDone();
void videoPlanesExitIfLinking(int code);

bool videoPlanesBuild(QQuickWindow* window, VideoFormat format);

class VideoPlanesMaterial : public QSGMaterial {
public:
    VideoPlanesMaterial(QQuickWindow* window, VideoFormat format);
    QSGMaterialType* type() const override;
    QSGMaterialShader* createShader(QSGRendererInterface::RenderMode) const override;
    int compare(const QSGMaterial* other) const override;
    VideoFormat format() const { return format_; }
    void setFrame(std::shared_ptr<const VideoPixels> frame);
    bool setFilter(const std::vector<mediafilter::Layer>& layers);

private:
    friend class VideoPlanesShader;
    QQuickWindow* window_;
    VideoFormat format_;
    std::shared_ptr<const VideoPixels> frame_;
    uint64_t serial_ = 0;
    uint64_t uploaded_ = 0;
    std::unique_ptr<VideoTextures> textures_;
    std::vector<mediafilter::Layer> filter_;
    std::unique_ptr<QSGTexture> noise_;
};
