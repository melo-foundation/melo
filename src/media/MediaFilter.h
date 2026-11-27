#pragma once
#include <QImage>
#include <QString>
#include <QVector4D>
#include <vector>

// The theme's media filter as Theme.mediaCode() writes it: per layer
// "<kind>:<opacity>:<eight floats>" (or sixteen, or twenty-four), a palette's colours after "@" (RRGGBB, "," between),
// ";" between layers. Kinds are Theme.filterKinds'
// indices from 1; the floats are the layer's par2 and par3, as stackblend.frag reads them.
namespace mediafilter {

enum Kind { Pixelate = 1, Posterize, Threshold, Invert, Grey, Sepia, HueShift, Contrast, Saturate,
            Dither, Scanlines, Tint, Palette, Depth, KindCount = Depth };

struct Layer {
    int kind = 0;
    float opacity = 1;
    QVector4D p2, p3;
    QVector4D p4, p5;            // a kind with more than eight options (dither): eight more
    QVector4D p6, p7;            // and more than sixteen: eight more again
    std::vector<QRgb> palette;   // chosen colours (palette, posterize, dither, depth, a tint's stops), at most kMaxPalette
    std::vector<float> ramp;     // a tint through three colours or more: rgb at 256 steps of lightness
};
constexpr int kMaxPalette = 16;
// sRGB 0..1 to OKLab, the distance palette mapping measures in
void oklab(float r, float g, float b, float out[3]);
// a palette's colours as the shaders take them: OKLab in xyz, rgb packed in w as r 65536 + g 256 + b
QVector4D paletteVec(QRgb c);

std::vector<Layer> parse(const QString& code);   // an unknown kind or a bad field drops that layer
constexpr int kMaxLayers = 4;                     // what the video shader draws

// The first kMaxLayers layers as mediafilter.glsl's uniforms: kinds[4], opacity[4], p2[16],
// p3[16] and palette[64], sixteen colours shared by the layers that carry colours, in order;
// palAt[4] and palN[4] each layer's first and count. A layer with an earlier layer's colours
// shares them; colours past sixteen are dropped.
void packUniforms(const std::vector<Layer>& layers, float kinds[4], float opacity[4], float p2[16], float p3[16],
                  float palette[64], float palAt[4], float palN[4], float p4[16], float p5[16],
                  float p6[16]);

// The layers over `img`, in its own pixels: pixelate, dither and scanlines count the
// picture's pixels. Returns `img` itself when there is nothing to do.
QImage apply(const QImage& img, const std::vector<Layer>& layers);

}  // namespace mediafilter
