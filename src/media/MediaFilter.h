#pragma once
#include <QImage>
#include <QString>
#include <QVector4D>
#include <vector>

// The theme's media filter as Theme.mediaCode() writes it: per layer
// "<kind>:<opacity>:<eight floats>", ";" between layers. Kinds are Theme.filterKinds'
// indices from 1; the floats are the layer's par2 and par3, as stackblend.frag reads them.
namespace mediafilter {

enum Kind { Pixelate = 1, Posterize, Threshold, Invert, Grey, Sepia, HueShift, Contrast, Saturate,
            Dither, Scanlines, Tint, KindCount = Tint };

struct Layer {
    int kind = 0;
    float opacity = 1;
    QVector4D p2, p3;
};

std::vector<Layer> parse(const QString& code);   // an unknown kind or a bad field drops that layer
constexpr int kMaxLayers = 4;                     // what the video shader draws

// The layers over `img`, in its own pixels: pixelate, dither and scanlines count the
// picture's pixels. Returns `img` itself when there is nothing to do.
QImage apply(const QImage& img, const std::vector<Layer>& layers);

}  // namespace mediafilter
