#include "BlendItem.h"

#include <QSGGeometryNode>
#include <QSGTexture>
#include <QSGTextureProvider>
#include <QSGMaterial>
#include <QSGMaterialShader>
#include <QSet>
#include <cstdio>
#include <cmath>
#include <cstring>
#include <iterator>

namespace {

using GPS = QSGMaterialShader::GraphicsPipelineState;

struct ModeSpec {
    const char* name;
    GPS::BlendFactor src;
    GPS::BlendFactor dst;
    GPS::BlendOp op;
    GPS::BlendFactor texDst;
    bool texOk;
};

const ModeSpec kModes[] = {
    {"normal",   GPS::One,              GPS::OneMinusSrcAlpha, GPS::BlendOp::Add,
     GPS::OneMinusSrcAlpha, true},
    {"invert",   GPS::OneMinusDstColor, GPS::Zero,             GPS::BlendOp::Add,
     GPS::OneMinusSrcAlpha, true},
    {"multiply", GPS::DstColor,         GPS::Zero,             GPS::BlendOp::Add,
     GPS::OneMinusSrcAlpha, true},
    {"screen",   GPS::One,              GPS::OneMinusSrcColor, GPS::BlendOp::Add,
     GPS::OneMinusSrcColor, true},
    {"darken",   GPS::One,              GPS::One,              GPS::BlendOp::Min,
     GPS::One, false},
    {"lighten",  GPS::One,              GPS::One,              GPS::BlendOp::Max,
     GPS::One, true},
    {"subtract", GPS::One,              GPS::One,              GPS::BlendOp::ReverseSubtract,
     GPS::One, true},
};

int modeIndex(const QString& m) {
    for (int i = 0; i < int(std::size(kModes)); ++i)
        if (m == QLatin1String(kModes[i].name)) return i;
    return -1;
}

class BlendShader : public QSGMaterialShader {
public:
    BlendShader() {
        setShaderFileName(VertexStage, QStringLiteral(":/melo/shaders/blend.vert.qsb"));
        setShaderFileName(FragmentStage, QStringLiteral(":/melo/shaders/blend.frag.qsb"));
        setFlag(UpdatesGraphicsPipelineState, true);
    }
    bool updateUniformData(RenderState& state, QSGMaterial* newMat, QSGMaterial* oldMat) override;
    bool updateGraphicsPipelineState(RenderState& state, GraphicsPipelineState* ps,
                                     QSGMaterial* newMat, QSGMaterial* oldMat) override;
};

class BlendTexShader : public QSGMaterialShader {
public:
    BlendTexShader() {
        setShaderFileName(VertexStage, QStringLiteral(":/melo/shaders/blend_tex.vert.qsb"));
        setShaderFileName(FragmentStage, QStringLiteral(":/melo/shaders/blend_tex.frag.qsb"));
        setFlag(UpdatesGraphicsPipelineState, true);
    }
    bool updateUniformData(RenderState& state, QSGMaterial* newMat, QSGMaterial* oldMat) override;
    void updateSampledImage(RenderState& state, int binding, QSGTexture** texture,
                            QSGMaterial* newMat, QSGMaterial* oldMat) override;
    bool updateGraphicsPipelineState(RenderState& state, GraphicsPipelineState* ps,
                                     QSGMaterial* newMat, QSGMaterial* oldMat) override;
};

class BlendTexMaterial : public QSGMaterial {
public:
    BlendTexMaterial() { setFlag(Blending, true); }
    QSGMaterialType* type() const override { static QSGMaterialType t; return &t; }
    QSGMaterialShader* createShader(QSGRendererInterface::RenderMode) const override {
        return new BlendTexShader;
    }
    int compare(const QSGMaterial* o) const override {
        const auto* m = static_cast<const BlendTexMaterial*>(o);
        if (mode != m->mode) return mode < m->mode ? -1 : 1;
        if (provider != m->provider) return provider < m->provider ? -1 : 1;
        if (maskOnly != m->maskOnly) return maskOnly ? 1 : -1;
        const QRgb a = color.rgba(), b = m->color.rgba();
        return a == b ? 0 : (a < b ? -1 : 1);
    }
    QColor color = Qt::white;
    int mode = 0;
    QSGTextureProvider* provider = nullptr;
    bool maskOnly = false;
    float devW = 0, devH = 0;
};

class BlendMaterial : public QSGMaterial {
public:
    BlendMaterial() {
        setFlag(Blending, true);
    }
    QSGMaterialType* type() const override { static QSGMaterialType t; return &t; }
    QSGMaterialShader* createShader(QSGRendererInterface::RenderMode) const override {
        return new BlendShader;
    }
    int compare(const QSGMaterial* o) const override {
        const auto* m = static_cast<const BlendMaterial*>(o);
        if (mode != m->mode) return mode < m->mode ? -1 : 1;
        const QRgb a = color.rgba(), b = m->color.rgba();
        return a == b ? 0 : (a < b ? -1 : 1);
    }
    QColor color = Qt::white;
    int mode = 0;
};

static void writeBlendUniforms(QSGMaterialShader::RenderState& state, QByteArray* buf,
                               const QColor& c) {
    Q_ASSERT(buf->size() >= 84);
    if (state.isMatrixDirty()) {
        const QMatrix4x4 m = state.combinedMatrix();
        std::memcpy(buf->data(), m.constData(), 64);
    }
    const float rgba[4] = {float(c.redF()), float(c.greenF()),
                           float(c.blueF()), float(c.alphaF())};
    std::memcpy(buf->data() + 64, rgba, 16);
    if (state.isOpacityDirty()) {
        const float o = state.opacity();
        std::memcpy(buf->data() + 80, &o, 4);
    }
}

bool BlendTexShader::updateUniformData(RenderState& state, QSGMaterial* newMat, QSGMaterial*) {
    QByteArray* buf = state.uniformData();
    const auto* mat = static_cast<BlendTexMaterial*>(newMat);
    writeBlendUniforms(state, buf, mat->color);
    Q_ASSERT(buf->size() >= 88);
    const float mo = mat->maskOnly ? 1.f : 0.f;
    std::memcpy(buf->data() + 84, &mo, 4);
    return true;
}

void BlendTexShader::updateSampledImage(RenderState& state, int binding, QSGTexture** texture,
                                        QSGMaterial* newMat, QSGMaterial*) {
    if (binding != 1) return;
    QSGTextureProvider* p = static_cast<BlendTexMaterial*>(newMat)->provider;
    QSGTexture* t = p ? p->texture() : nullptr;
    if (t) {
        const auto* m = static_cast<BlendTexMaterial*>(newMat);
        const QSize ts = t->textureSize();
        const bool oneToOne = ts.isValid() && m->devW > 0
            && std::abs(ts.width() - m->devW) < 1.0f && std::abs(ts.height() - m->devH) < 1.0f;
        t->setFiltering(oneToOne ? QSGTexture::Nearest : QSGTexture::Linear);
        t->setMipmapFiltering(QSGTexture::None);
        t->setHorizontalWrapMode(QSGTexture::ClampToEdge);
        t->setVerticalWrapMode(QSGTexture::ClampToEdge);
        t->commitTextureOperations(state.rhi(), state.resourceUpdateBatch());
    }
    *texture = t;
}

bool BlendTexShader::updateGraphicsPipelineState(RenderState&, GraphicsPipelineState* ps,
                                                 QSGMaterial* newMat, QSGMaterial*) {
    const auto* mat = static_cast<BlendTexMaterial*>(newMat);
    const ModeSpec& sp = kModes[qBound(0, mat->mode, int(std::size(kModes)) - 1)];
    ps->blendEnable = true;
    ps->srcColor = sp.src;
    ps->dstColor = sp.texDst;
    ps->opColor = sp.op;
    ps->separateBlendFactors = true;
    ps->srcAlpha = GPS::One;
    ps->dstAlpha = GPS::OneMinusSrcAlpha;
    ps->opAlpha = GPS::BlendOp::Add;
    return true;
}

bool BlendShader::updateUniformData(RenderState& state, QSGMaterial* newMat, QSGMaterial*) {
    QByteArray* buf = state.uniformData();
    Q_ASSERT(buf->size() >= 84);
    if (state.isMatrixDirty()) {
        const QMatrix4x4 m = state.combinedMatrix();
        std::memcpy(buf->data(), m.constData(), 64);
    }
    const auto* mat = static_cast<BlendMaterial*>(newMat);
    const float c[4] = {float(mat->color.redF()), float(mat->color.greenF()),
                        float(mat->color.blueF()), float(mat->color.alphaF())};
    std::memcpy(buf->data() + 64, c, 16);
    if (state.isOpacityDirty()) {
        const float o = state.opacity();
        std::memcpy(buf->data() + 80, &o, 4);
    }
    return true;
}

bool BlendShader::updateGraphicsPipelineState(RenderState&, GraphicsPipelineState* ps,
                                              QSGMaterial* newMat, QSGMaterial*) {
    const auto* mat = static_cast<BlendMaterial*>(newMat);
    const ModeSpec& s = kModes[qBound(0, mat->mode, int(std::size(kModes)) - 1)];
    ps->blendEnable = true;
    ps->srcColor = s.src;
    ps->dstColor = s.dst;
    ps->opColor = s.op;
    ps->separateBlendFactors = true;
    ps->srcAlpha = GPS::One;
    ps->dstAlpha = GPS::OneMinusSrcAlpha;
    ps->opAlpha = GPS::BlendOp::Add;
    return true;
}

}

BlendItem::BlendItem(QQuickItem* parent) : QQuickItem(parent) {
    setFlag(ItemHasContents, true);
}

bool BlendItem::supportsMode(const QString& m) { return modeIndex(m) >= 0; }

void BlendItem::setMaskOnly(bool on) {
    if (on == maskOnly_) return;
    maskOnly_ = on;
    emit maskOnlyChanged();
    update();
}

void BlendItem::setColor(const QColor& c) {
    if (c == color_) return;
    color_ = c;
    update();
    emit colorChanged();
}

void BlendItem::setSource(QQuickItem* item) {
    if (item == source_) return;
    if (source_) disconnect(source_, nullptr, this, nullptr);
    source_ = item;
    if (source_)
        connect(source_, &QQuickItem::destroyed, this, [this] { source_ = nullptr; update(); });
    update();
    emit sourceChanged();
}

void BlendItem::setMode(const QString& m) {
    if (m == mode_) return;
    if (!m.isEmpty() && modeIndex(m) < 0) {
        static QSet<QString> warned;
        if (!warned.contains(m)) {
            warned.insert(m);
            std::fprintf(stderr, "[melo] BlendRect: no blend mode named '%s' — drawing nothing. "
                                 "Known: normal invert multiply screen darken lighten subtract\n",
                         qPrintable(m));
        }
    }
    mode_ = m;
    update();
    emit modeChanged();
}

QSGNode* BlendItem::updatePaintNode(QSGNode* old, UpdatePaintNodeData*) {
    const int idx = modeIndex(mode_);
    if (idx < 0 || width() <= 0 || height() <= 0) { delete old; return nullptr; }

    QSGTextureProvider* provider = nullptr;
    if (source_) {
        if (source_->isTextureProvider()) provider = source_->textureProvider();
        if (provider && provider != watched_) {
            if (watchConn_) disconnect(watchConn_);
            watched_ = provider;
            watchConn_ = connect(provider, &QSGTextureProvider::textureChanged,
                                 this, [this] { update(); });
        }
        if (!provider) { delete old; return nullptr; }
    }
    const bool textured = provider != nullptr;

    if (textured && !kModes[idx].texOk) {
        static QSet<QString> warned;
        if (!warned.contains(mode_)) {
            warned.insert(mode_);
            std::fprintf(stderr, "[melo] BlendRect: '%s' cannot blend a texture — it is a Min/Max "
                                 "blend, and an uncovered pixel would go black rather than being "
                                 "left alone. Drawing nothing.\n", qPrintable(mode_));
        }
        delete old;
        return nullptr;
    }

    auto* node = static_cast<QSGGeometryNode*>(old);
    if (node && (dynamic_cast<BlendTexMaterial*>(node->material()) != nullptr) != textured) {
        delete node;
        node = nullptr;
    }
    if (!node) {
        node = new QSGGeometryNode;
        auto* g = new QSGGeometry(textured ? QSGGeometry::defaultAttributes_TexturedPoint2D()
                                           : QSGGeometry::defaultAttributes_Point2D(), 4);
        g->setDrawingMode(QSGGeometry::DrawTriangleStrip);
        node->setGeometry(g);
        node->setFlag(QSGNode::OwnsGeometry, true);
        node->setMaterial(textured ? static_cast<QSGMaterial*>(new BlendTexMaterial)
                                   : static_cast<QSGMaterial*>(new BlendMaterial));
        node->setFlag(QSGNode::OwnsMaterial, true);
    }

    auto* g = node->geometry();
    const float w = float(width()), h = float(height());
    if (textured) {
        QRectF sub(0, 0, 1, 1);
        if (provider)
            if (QSGTexture* t = provider->texture())
                if (t->textureSize().isValid()) sub = t->normalizedTextureSubRect();
        if (qEnvironmentVariableIsSet("MELO_BLEND_DEBUG")) {
            QSGTexture* t = provider ? provider->texture() : nullptr;
            const qreal dpr = window() ? window()->effectiveDevicePixelRatio() : 1;
            std::fprintf(stderr, "[blend] item %.1fx%.1f (x%.2f = %.1fx%.1f dev)  texture %dx%d  sub %.4f,%.4f %.4fx%.4f\n",
                         double(w), double(h), double(dpr), double(w * dpr), double(h * dpr),
                         t ? t->textureSize().width() : -1, t ? t->textureSize().height() : -1,
                         sub.x(), sub.y(), sub.width(), sub.height());
        }
        const float u0 = float(sub.left()), v0 = float(sub.top());
        const float u1 = float(sub.right()), v1 = float(sub.bottom());
        QSGGeometry::TexturedPoint2D* v = g->vertexDataAsTexturedPoint2D();
        v[0].set(0, 0, u0, v0); v[1].set(w, 0, u1, v0);
        v[2].set(0, h, u0, v1); v[3].set(w, h, u1, v1);
    } else {
        QSGGeometry::Point2D* v = g->vertexDataAsPoint2D();
        v[0].set(0, 0); v[1].set(w, 0); v[2].set(0, h); v[3].set(w, h);
    }
    node->markDirty(QSGNode::DirtyGeometry);

    if (textured) {
        auto* m = static_cast<BlendTexMaterial*>(node->material());
        const qreal dpr = window() ? window()->effectiveDevicePixelRatio() : 1;
        const float devW = float(width() * dpr), devH = float(height() * dpr);
        if (m->color != color_ || m->mode != idx || m->provider != provider
            || m->maskOnly != maskOnly_ || m->devW != devW || m->devH != devH) {
            m->color = color_; m->mode = idx; m->provider = provider; m->maskOnly = maskOnly_;
            m->devW = devW; m->devH = devH;
            node->markDirty(QSGNode::DirtyMaterial);
        }
    } else {
        auto* m = static_cast<BlendMaterial*>(node->material());
        if (m->color != color_ || m->mode != idx) {
            m->color = color_; m->mode = idx;
            node->markDirty(QSGNode::DirtyMaterial);
        }
    }
    return node;
}
