#pragma once
#include <QImage>
#include <QString>
#include <QVector4D>
#include <vector>

namespace mediafilter {

enum Kind { Pixelate = 1, Posterize, Threshold, Invert, Grey, Sepia, HueShift, Contrast, Saturate,
            Dither, Scanlines, Tint, Palette, Depth, KindCount = Depth };

struct Layer {
    int kind = 0;
    float opacity = 1;
    QVector4D p2, p3;
    QVector4D p4, p5;
    QVector4D p6, p7;
    std::vector<QRgb> palette;
    std::vector<float> ramp;
};
constexpr int kMaxPalette = 16;
void oklab(float r, float g, float b, float out[3]);
QVector4D paletteVec(QRgb c);

std::vector<Layer> parse(const QString& code);
constexpr int kMaxLayers = 4;

void packUniforms(const std::vector<Layer>& layers, float kinds[4], float opacity[4], float p2[16], float p3[16],
                  float palette[64], float palAt[4], float palN[4], float p4[16], float p5[16],
                  float p6[16]);

QImage apply(const QImage& img, const std::vector<Layer>& layers);

}
