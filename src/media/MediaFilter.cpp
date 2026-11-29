#include "MediaFilter.h"
#include "BlueNoise64.h"
#include "Ostromoukhov.h"
#include <QStringList>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <cstdint>

namespace mediafilter {

std::vector<float> tintRampOf(const std::vector<QRgb>& stops);

std::vector<Layer> parse(const QString& code) {
    std::vector<Layer> out;
    for (const QString& whole : code.split(QLatin1Char(';'), Qt::SkipEmptyParts)) {
        const qsizetype at = whole.indexOf(QLatin1Char('@'));
        const QString part = at < 0 ? whole : whole.left(at);
        const QStringList f = part.split(QLatin1Char(':'));
        if (f.size() != 10 && f.size() != 18 && f.size() != 26) continue;
        bool ok = true;
        float v[26] = {};
        for (int i = 0; i < int(f.size()) && ok; ++i) v[i] = f[i].toFloat(&ok);
        if (!ok) continue;
        Layer l;
        l.kind = int(v[0]);
        if (l.kind < 1 || l.kind > KindCount) continue;
        l.opacity = std::clamp(v[1], 0.0f, 1.0f);
        l.p2 = QVector4D(v[2], v[3], v[4], v[5]);
        l.p3 = QVector4D(v[6], v[7], v[8], v[9]);
        if (f.size() >= 18) { l.p4 = QVector4D(v[10], v[11], v[12], v[13]); l.p5 = QVector4D(v[14], v[15], v[16], v[17]); }
        else if (l.kind == Dither) {   // an older dither: the later options at their old behaviour
            l.p4 = QVector4D(1, 0, 1, 0); l.p5 = QVector4D(1, 0, 1, 1);
        }
        if (f.size() == 26) { l.p6 = QVector4D(v[18], v[19], v[20], v[21]); l.p7 = QVector4D(v[22], v[23], v[24], v[25]); }
        // a palette, a posterize to chosen colours and a dither to them carry their colours
        if (at >= 0)
            for (const QString& hex : whole.mid(at + 1).split(QLatin1Char(','), Qt::SkipEmptyParts)) {
                bool good = false;
                const uint rgb = hex.toUInt(&good, 16);
                if (good && hex.size() == 6 && int(l.palette.size()) < kMaxPalette) l.palette.push_back(0xff000000u | rgb);
            }
        if (l.kind == Palette && l.palette.empty()) continue;
        if (l.kind == Tint && l.palette.size() >= 3) l.ramp = tintRampOf(l.palette);
        out.push_back(l);
    }
    return out;
}

namespace {
float srgbLinear(float v) { return v <= 0.04045f ? v / 12.92f : std::pow((v + 0.055f) / 1.055f, 2.4f); }
// sRGB to linear in 4096 steps: a palette maps every pixel through it
struct LinearTable {
    float t[4097];
    LinearTable() { for (int i = 0; i <= 4096; ++i) t[i] = srgbLinear(i / 4096.0f); }
    float operator()(float v) const { return t[int(std::clamp(v, 0.0f, 1.0f) * 4096.0f + 0.5f)]; }
};
const LinearTable& linearTable() { static const LinearTable t; return t; }
// a cube root to float precision: a bit-level guess and two Newton steps, 4x std::cbrt's speed
float fastCbrt(float x) {
    if (x <= 0.0f) return 0.0f;
    uint32_t i;
    std::memcpy(&i, &x, 4);
    i = i / 3 + 709921077u;
    float y;
    std::memcpy(&y, &i, 4);
    y = (2.0f * y + x / (y * y)) * (1.0f / 3.0f);
    y = (2.0f * y + x / (y * y)) * (1.0f / 3.0f);
    return y;
}
void oklabLinear(float r, float g, float b, float out[3]) {
    const float l = fastCbrt(0.4122214708f * r + 0.5363325363f * g + 0.0514459929f * b);
    const float m = fastCbrt(0.2119034982f * r + 0.6806995451f * g + 0.1073969566f * b);
    const float s = fastCbrt(0.0883024619f * r + 0.2817188376f * g + 0.6299787005f * b);
    out[0] = 0.2104542553f * l + 0.7936177850f * m - 0.0040720468f * s;
    out[1] = 1.9779984951f * l - 2.4285922050f * m + 0.4505937099f * s;
    out[2] = 0.0259040371f * l + 0.7827717662f * m - 0.8086757660f * s;
}
}  // namespace

void oklab(float r, float g, float b, float out[3]) {
    const LinearTable& lin = linearTable();
    oklabLinear(lin(r), lin(g), lin(b), out);
}

void packUniforms(const std::vector<Layer>& layers, float kinds[4], float opacity[4], float p2[16], float p3[16],
                  float palette[64], float palAt[4], float palN[4], float p4[16], float p5[16], float p6[16]) {
    for (int i = 0; i < 4; ++i) { kinds[i] = 0; opacity[i] = 0; palAt[i] = 0; palN[i] = 0; }
    for (int i = 0; i < 16; ++i) { p2[i] = 0; p3[i] = 0; p4[i] = 0; p5[i] = 0; p6[i] = 0; }
    for (int i = 0; i < 64; ++i) palette[i] = i % 4 == 3 ? -1.0f : 0.0f;
    int used = 0;
    for (size_t i = 0; i < layers.size() && i < size_t(kMaxLayers); ++i) {
        const Layer& l = layers[i];
        kinds[i] = float(l.kind);
        opacity[i] = l.opacity;
        for (int k = 0; k < 4; ++k) { p2[i * 4 + k] = l.p2[k]; p3[i * 4 + k] = l.p3[k]; p4[i * 4 + k] = l.p4[k]; p5[i * 4 + k] = l.p5[k]; p6[i * 4 + k] = l.p6[k]; }
        if (l.palette.empty()) continue;
        // a dither fed by the depth over it carries the depth's colours too
        bool shared = false;
        for (size_t j = 0; j < i && !shared; ++j)
            if (layers[j].palette == l.palette && palN[j] == float(l.palette.size())) {
                palAt[i] = palAt[j]; palN[i] = palN[j]; shared = true;
            }
        if (shared) continue;
        const int n = std::min<int>(int(l.palette.size()), kMaxPalette - used);
        palAt[i] = float(used);
        palN[i] = float(n);
        for (int k = 0; k < n; ++k) {
            const QVector4D v = paletteVec(l.palette[size_t(k)]);
            for (int c = 0; c < 4; ++c) palette[(used + k) * 4 + c] = v[c];
        }
        used += n;
    }
}

QVector4D paletteVec(QRgb c) {
    float L[3];
    oklab(qRed(c) / 255.0f, qGreen(c) / 255.0f, qBlue(c) / 255.0f, L);
    return QVector4D(L[0], L[1], L[2], float(qRed(c) * 65536 + qGreen(c) * 256 + qBlue(c)));
}

namespace {

struct RGB { float r, g, b; };

// A palette's colours with their OKLab, for the nearest-colour search
struct PaletteMap {
    int n = 0;
    // how nearness is measured: 0 OKLab lightness alone, 1 OKLab, 2 sRGB, 3 OKLab with hue counted twice
    int match = 1;
    float lab[kMaxPalette][3];
    float rgb[kMaxPalette][3];
    float distance(const float L[3], float r, float g, float b, int i) const {
        if (match == 2) { const float d0 = r - rgb[i][0], d1 = g - rgb[i][1], d2 = b - rgb[i][2]; return d0 * d0 + d1 * d1 + d2 * d2; }
        const float d0 = L[0] - lab[i][0], d1 = L[1] - lab[i][1], d2 = L[2] - lab[i][2];
        return match == 0 ? d0 * d0 : match == 3 ? d0 * d0 + 4.0f * (d1 * d1 + d2 * d2) : d0 * d0 + d1 * d1 + d2 * d2;
    }
    explicit PaletteMap(const Layer& l) {
        if (l.kind == Dither) match = std::clamp(int(l.p4.x() + 0.5f), 0, 3);
        else if (l.kind == Depth) match = std::clamp(int(l.p2.y() + 0.5f), 0, 3);
        n = int(std::min<size_t>(l.palette.size(), kMaxPalette));
        for (int i = 0; i < n; ++i) {
            const QRgb c = l.palette[size_t(i)];
            rgb[i][0] = qRed(c) / 255.0f; rgb[i][1] = qGreen(c) / 255.0f; rgb[i][2] = qBlue(c) / 255.0f;
            oklab(rgb[i][0], rgb[i][1], rgb[i][2], lab[i]);
        }
    }
    // the search's answers by the colour's 8-bit value: a picture repeats its colours, so most
    // pixels are a lookup (a 360 px card, palette of 4: 17 ms searched, see paletteCost)
    // made on first use: a layer with no colours of its own pays nothing
    mutable std::vector<uint32_t> seenKey;
    mutable std::vector<uint8_t> seenAt;
    int nearest(float r, float g, float b) const {
        if (seenKey.empty()) { seenKey.assign(1 << 16, 0xffffffffu); seenAt.assign(1 << 16, 0); }
        const uint32_t key = (uint32_t(r * 255.0f + 0.5f) << 16) | (uint32_t(g * 255.0f + 0.5f) << 8) | uint32_t(b * 255.0f + 0.5f);
        const uint32_t slot = (key * 2654435761u) >> 16;
        if (seenKey[slot] == key) return seenAt[slot];
        const int i = search(float(key >> 16) / 255.0f, float((key >> 8) & 0xff) / 255.0f, float(key & 0xff) / 255.0f);
        seenKey[slot] = key;
        seenAt[slot] = uint8_t(i);
        return i;
    }
    // A per-colour result by the colour's 8-bit value, for a layer whose result depends on the
    // colour alone (posterize's bands): a picture repeats its colours
    mutable std::vector<uint32_t> memoKey, memoVal;
    template <typename F> uint32_t memo(uint32_t key, F make) const {
        if (memoKey.empty()) { memoKey.assign(1 << 16, 0xffffffffu); memoVal.assign(1 << 16, 0); }
        const uint32_t slot = (key * 2654435761u) >> 16;
        if (memoKey[slot] != key) { memoKey[slot] = key; memoVal[slot] = make(); }
        return memoVal[slot];
    }
    // the two nearest, for an ordered dither between them
    void nearest2(float r, float g, float b, int& first, int& second) const {
        const LinearTable& lin = linearTable();
        float L[3];
        oklabLinear(lin(r), lin(g), lin(b), L);
        float d1 = 1e9f, d2 = 1e9f;
        first = second = 0;
        for (int i = 0; i < n; ++i) {
            const float d = distance(L, r, g, b, i);
            if (d < d1) { d2 = d1; second = first; d1 = d; first = i; }
            else if (d < d2) { d2 = d; second = i; }
        }
        if (n < 2) second = first;
    }
    int search(float r, float g, float b) const {
        const LinearTable& lin = linearTable();
        float L[3];
        oklabLinear(lin(r), lin(g), lin(b), L);
        int best = 0;
        float bd = 1e9f;
        for (int i = 0; i < n; ++i) {
            const float d = distance(L, r, g, b, i);
            if (d < bd) { bd = d; best = i; }
        }
        return best;
    }
};

// stackblend.frag's lumOf
float lumOf(const RGB& c) { return 0.3f * c.r + 0.59f * c.g + 0.11f * c.b; }
float clamp01(float v) { return std::clamp(v, 0.0f, 1.0f); }

RGB hueRotate(const RGB& c, float a) {
    // stackblend.frag's: c cos a + (k × c) sin a + k (k · c)(1 − cos a), k the grey axis
    const float k = 0.57735f, cs = std::cos(a), sn = std::sin(a);
    const float axis = k * k * (c.r + c.g + c.b) * (1.0f - cs);
    return {c.r * cs + k * (c.b - c.g) * sn + axis, c.g * cs + k * (c.r - c.b) * sn + axis,
            c.b * cs + k * (c.g - c.r) * sn + axis};
}

float bayer2(float x, float y) { return 2.0f * std::fmod(x + y, 2.0f) + y; }
float bayer4(float x, float y) {
    return 4.0f * bayer2(std::fmod(x, 2.0f), std::fmod(y, 2.0f)) + bayer2(std::floor(x / 2), std::floor(y / 2));
}
float bayer8(float px, float py) {
    const float x = std::fmod(std::floor(px), 8.0f), y = std::fmod(std::floor(py), 8.0f);
    return (4.0f * bayer4(std::fmod(x, 4.0f), std::fmod(y, 4.0f)) + bayer2(std::floor(x / 4), std::floor(y / 4)) + 0.5f) / 64.0f;
}
float dots4(float px, float py) {
    static const float m[4][4] = {{12, 5, 6, 13}, {4, 0, 1, 7}, {11, 3, 2, 8}, {15, 10, 9, 14}};
    const int x = int(std::fmod(px, 4.0f)), y = int(std::fmod(py, 4.0f));
    return (m[y][x] + 0.5f) / 16.0f;
}
float ign(float x, float y) {
    const float a = 0.06711056f * x + 0.00583715f * y;
    const float f = 52.9829189f * (a - std::floor(a));
    return f - std::floor(f);
}
// v^2.2 and v^(1/2.2) in 4096 steps, and linear light back to sRGB in 16384: the dither and
// posterize passes take them per pixel (a 360 px card's posterize: 9 ms through std::pow)
struct PowTables {
    float to[4097], from[4097], srgb[16385];
    PowTables() {
        for (int i = 0; i <= 4096; ++i) { to[i] = std::pow(i / 4096.0f, 2.2f); from[i] = std::pow(i / 4096.0f, 1.0f / 2.2f); }
        for (int i = 0; i <= 16384; ++i) {
            const float v = i / 16384.0f;
            srgb[i] = v <= 0.0031308f ? v * 12.92f : 1.055f * std::pow(v, 1.0f / 2.4f) - 0.055f;
        }
    }
};
const PowTables& powTables() { static const PowTables t; return t; }
float toLinear(float v) { return powTables().to[int(std::clamp(v, 0.0f, 1.0f) * 4096.0f + 0.5f)]; }
float fromLinear22(float v) { return powTables().from[int(std::clamp(v, 0.0f, 1.0f) * 4096.0f + 0.5f)]; }
// the 64 x 64 blue-noise tile's threshold at a cell
float blueNoise(int x, int y) { return (kBlueNoise64[(y & 63) * 64 + (x & 63)] + 0.5f) / 256.0f; }
float linearSrgb(float v) { return powTables().srgb[int(std::clamp(v, 0.0f, 1.0f) * 16384.0f + 0.5f)]; }
RGB fromOklab(float L, float a, float b) {
    const float l = L + 0.3963377774f * a + 0.2158037573f * b, m = L - 0.1055613458f * a - 0.0638541728f * b,
                s = L - 0.0894841775f * a - 1.2914855480f * b;
    const float l3 = l * l * l, m3 = m * m * m, s3 = s * s * s;
    return {linearSrgb(4.0767416621f * l3 - 3.3077115913f * m3 + 0.2309699292f * s3),
            linearSrgb(-1.2684380046f * l3 + 2.6097574011f * m3 - 0.3413193965f * s3),
            linearSrgb(-0.0041960863f * l3 - 0.7034186147f * m3 + 1.7076147010f * s3)};
}
// Posterize's styles: 0 bands of OKLab lightness, the colour kept; 1 bands of lightness,
// chroma and hue; 2 the bands' edges broken with blue noise; 3 the nearest chosen colour
RGB posterize(const Layer& l, const PaletteMap* pm, RGB c, int x, int y) {
    // 10 and 11: bands and poster, asked by the memo with no memo of their own
    const int asked = int(l.p2.y() + 0.5f), style = asked >= 10 ? asked - 10 : asked;
    if (style == 3) {
        if (!pm || pm->n == 0) return c;
        const int i = pm->nearest(clamp01(c.r), clamp01(c.g), clamp01(c.b));
        return {pm->rgb[i][0], pm->rgb[i][1], pm->rgb[i][2]};
    }
    const float n = std::max(l.p2.x(), 2.0f);
    if (style != 2 && pm) {
        auto q8 = [](float v) { return uint32_t(std::clamp(v, 0.0f, 1.0f) * 255.0f + 0.5f); };
        const uint32_t key = q8(c.r) << 16 | q8(c.g) << 8 | q8(c.b);
        const uint32_t v = pm->memo(key, [&] {
            Layer flat = l;
            flat.p2.setY(float(style) + 10.0f);   // the same bands, worked out once
            const RGB o = posterize(flat, nullptr, {(key >> 16) / 255.0f, ((key >> 8) & 0xff) / 255.0f, (key & 0xff) / 255.0f}, 0, 0);
            return q8(o.r) << 16 | q8(o.g) << 8 | q8(o.b);
        });
        return {(v >> 16) / 255.0f, ((v >> 8) & 0xff) / 255.0f, (v & 0xff) / 255.0f};
    }
    float L[3];
    oklab(c.r, c.g, c.b, L);
    float lv = L[0], a = L[1], b = L[2];
    if (style == 2) lv += (blueNoise(x, y) - 0.5f) / n;
    lv = (std::floor(std::clamp(lv, 0.0f, 0.9999f) * n) + 0.5f) / n;
    if (style == 1) {
        const float cs = 0.32f / std::max(1.0f, n - 1.0f), hs = 2.0f * float(M_PI) / (4.0f * n);
        const float C = std::round(std::hypot(a, b) / cs) * cs, h = std::round(std::atan2(b, a) / hs) * hs;
        a = C * std::cos(h); b = C * std::sin(h);
    }
    return fromOklab(lv, a, b);
}

// n levels a channel, each the nearest: v * (n - 1) rounded, then back over 0..1
float toLevel(float v, float n) {
    const float m = std::max(n, 2.0f) - 1.0f;
    return std::round(clamp01(v) * m) / m;
}

// one pixel through a per-pixel kind; the cell kinds are done whole-picture below
RGB pixel(const Layer& l, RGB c, int x, int row, const PaletteMap* pm) {
    switch (l.kind) {
    case Depth:   // p2.x 1: p3's levels a channel; else the nearest of its colours
        if (l.p2.x() > 0.5f) return {toLevel(c.r, l.p3.x()), toLevel(c.g, l.p3.y()), toLevel(c.b, l.p3.z())};
        if (pm && pm->n > 0) {
            const int i = pm->nearest(clamp01(c.r), clamp01(c.g), clamp01(c.b));
            return {pm->rgb[i][0], pm->rgb[i][1], pm->rgb[i][2]};
        }
        return c;
    case Posterize: return posterize(l, pm, c, x, row);
    case Threshold: { const float v = lumOf(c) < l.p2.x() ? 0.0f : 1.0f; return {v, v, v}; }
    case Invert: return {1 - c.r, 1 - c.g, 1 - c.b};
    case Grey: { const float v = lumOf(c); return {v, v, v}; }
    case Sepia:
        return {0.393f * c.r + 0.769f * c.g + 0.189f * c.b, 0.349f * c.r + 0.686f * c.g + 0.168f * c.b,
                0.272f * c.r + 0.534f * c.g + 0.131f * c.b};
    case HueShift: return hueRotate(c, l.p2.x() * float(M_PI) / 180.0f);
    case Contrast: {
        const float k = l.p2.x();
        return {(c.r - 0.5f) * k + 0.5f, (c.g - 0.5f) * k + 0.5f, (c.b - 0.5f) * k + 0.5f};
    }
    case Saturate: {
        const float g = lumOf(c), k = l.p2.x();
        return {g + (c.r - g) * k, g + (c.g - g) * k, g + (c.b - g) * k};
    }
    case Scanlines: {
        const float pitch = std::max(l.p2.x(), 2.0f);
        const float dark = std::fmod(float(row), pitch) >= pitch * 0.5f ? 1.0f - l.p2.y() : 1.0f;
        return {c.r * dark, c.g * dark, c.b * dark};
    }
    case Tint: {
        const float v = clamp01(lumOf(c));
        if (!l.ramp.empty()) { const size_t i = size_t(v * 255.0f + 0.5f) * 3; return {l.ramp[i], l.ramp[i + 1], l.ramp[i + 2]}; }
        return {l.p2.x() + (l.p3.x() - l.p2.x()) * v, l.p2.y() + (l.p3.y() - l.p2.y()) * v,
                l.p2.z() + (l.p3.z() - l.p2.z()) * v};
    }
    default: return c;
    }
}

// Palette: the nearest of its colours, after an ordered offset when it dithers; cells of
// `size` picture pixels, as the shaders count them
// bayer8's 64 thresholds, by cell, so a pixel is a lookup
struct Bayer8Table {
    float t[8][8];
    Bayer8Table() { for (int y = 0; y < 8; ++y) for (int x = 0; x < 8; ++x) t[y][x] = bayer8(float(x), float(y)); }
};
const Bayer8Table& bayer8Table() { static const Bayer8Table t; return t; }
RGB paletteAt(const Layer& l, const PaletteMap& pm, RGB c, int x, int y) {
    if (pm.n == 0) return c;
    if (l.p2.y() > 0.5f) {
        const int size = std::max(1, int(std::floor(l.p2.z() + 0.5f)));
        const float o = (bayer8Table().t[(y / size) & 7][(x / size) & 7] - 0.5f) / (std::max(l.p2.x(), 2.0f) - 1.0f);
        c = {c.r + o, c.g + o, c.b + o};
    }
    const int i = pm.nearest(clamp01(c.r), clamp01(c.g), clamp01(c.b));
    return {pm.rgb[i][0], pm.rgb[i][1], pm.rgb[i][2]};
}

// Dither's threshold at a cell: 0 Bayer 8 x 8, 1 noise, 2 dots, 3 and 4 blue noise (4, error
// diffusion, takes it only where diffusion cannot run: the shaders)
float ditherThreshold(int pattern, int cx, int cy) {
    // Bayer from its table: the formula's fmods doubled a card's ordered dither (16.5 ms to 8)
    return pattern == 2 ? dots4(cx, cy) : pattern == 1 ? ign(cx, cy) : pattern >= 3 ? blueNoise(cx, cy) : bayer8Table().t[cy & 7][cx & 7];
}
// the nearest of the colour set: n levels a channel, or the chosen colours
RGB nearestOfSet(const Layer& l, const PaletteMap* pm, RGB c) {
    if (l.p3.w() > 0.5f && pm && pm->n > 0) {
        const int i = pm->nearest(clamp01(c.r), clamp01(c.g), clamp01(c.b));
        return {pm->rgb[i][0], pm->rgb[i][1], pm->rgb[i][2]};
    }
    if (l.p6.y() > 0.5f) return {toLevel(c.r, l.p6.y()), toLevel(c.g, l.p6.z()), toLevel(c.b, l.p6.w())};
    const float n = l.p2.y();
    return {toLevel(c.r, n), toLevel(c.g, n), toLevel(c.b, n)};
}
constexpr float kBiasReach = 31.5f / 64.0f;
// Ordered dither as TIP's "Nearest (bias)": the threshold's offset (bias, -0.5..0.5 times the
// strength) over the set's count is added to the colour as stored, and the nearest of the set
// taken. A colour on one of the set, or near it, stays that colour: flat ground stays flat, and
// only a tone between two of the set breaks into both.
RGB ditherCell(const Layer& l, const PaletteMap* pm, RGB c, float bias) {
    const bool chosen = l.p3.w() > 0.5f && pm && pm->n > 0;
    // the offset reaches no further than Bayer 8's own, TIP's: 31.5/64 either way, so a colour a
    // hair past a quarter step from a level stays it under blue noise's extremes too
    const float b = std::clamp(bias, -kBiasReach * l.p2.z(), kBiasReach * l.p2.z());
    // over the set's count: the colours, or the levels a channel (a depth's over it in p6.yzw)
    const bool fed = l.p6.y() > 0.5f;
    const float n = std::max(l.p2.y(), 2.0f);
    const float nr = chosen ? float(pm->n) : fed ? l.p6.y() : n, ng = chosen ? float(pm->n) : fed ? l.p6.z() : n,
                nb = chosen ? float(pm->n) : fed ? l.p6.w() : n;
    auto push = [&](float v, float k) { return clamp01(clamp01(v) + b / k); };
    return nearestOfSet(l, pm, {push(c.r, nr), push(c.g, ng), push(c.b, nb)});
}

// How much of an edge each cell sits on, 0..1: the strongest channel's Sobel step over its eight
// neighbours (the far edges repeated), a full black-to-white step reading 1, eased in between
// 0.15 and 0.9; mediafilter.glsl's mfEdge. Into `out`, one a cell.
void edgesOf(const std::vector<RGB>& g, int gw, int gh, std::vector<float>& out) {
    out.resize(g.size());
    for (int cy = 0; cy < gh; ++cy) {
        const RGB* up = &g[size_t(std::max(cy - 1, 0)) * gw];
        const RGB* row = &g[size_t(cy) * gw];
        const RGB* dn = &g[size_t(std::min(cy + 1, gh - 1)) * gw];
        for (int cx = 0; cx < gw; ++cx) {
            const int l = std::max(cx - 1, 0), r = std::min(cx + 1, gw - 1);
            auto step = [&](float RGB::*c) {
                const float gx = (up[r].*c + 2 * row[r].*c + dn[r].*c) - (up[l].*c + 2 * row[l].*c + dn[l].*c);
                const float gy = (dn[l].*c + 2 * dn[cx].*c + dn[r].*c) - (up[l].*c + 2 * up[cx].*c + up[r].*c);
                return gx * gx + gy * gy;
            };
            const float most = std::max({step(&RGB::r), step(&RGB::g), step(&RGB::b)});
            const float t = std::clamp((std::sqrt(most) * 0.25f - 0.15f) * (1.0f / 0.75f), 0.0f, 1.0f);
            out[size_t(cy) * gw + cx] = t * t * (3.0f - 2.0f * t);
        }
    }
}

// Pixelate and dither: whole cells across the picture (fit 2), one colour a cell, the
// cell's average; fit 0 and 1 cut at the far edge, 1 centring the cut. Dither then reduces
// the cells to its colour set: lifted about mid grey by its contrast, and either thresholded
// (ordered) or with each cell's error carried to the next (Ostromoukhov's shares by level,
// serpentine, in the light the gamma option names), either eased at the picture's edges.
void cells(const Layer& l, const PaletteMap* pm, std::vector<RGB>& px, int w, int h) {
    const float size = std::max(1.0f, std::floor(l.p2.x() + 0.5f));
    const float fit = l.kind == Pixelate ? l.p2.y() : l.p3.y();
    auto edges = [&](int extent, std::vector<int>& at) {
        at.clear();
        if (fit > 1.5f) {
            const int n = std::max(1, int(std::floor(extent / size + 0.5f)));
            for (int i = 0; i <= n; ++i) at.push_back(int(std::lround(double(extent) * i / n)));
        } else {
            const int o = fit > 0.5f ? int(std::floor(std::fmod(float(extent), size) * 0.5f)) : 0;
            at.push_back(0);
            for (float e = float(o); e < extent; e += size) if (e > 0) at.push_back(int(e));
            at.push_back(extent);
        }
    };
    std::vector<int> xs, ys;
    edges(w, xs); edges(h, ys);
    const int gw = int(xs.size()) - 1, gh = int(ys.size()) - 1;
    if (gw <= 0 || gh <= 0) return;
    std::vector<RGB> grid(size_t(gw) * gh);
    for (int cy = 0; cy < gh; ++cy)
        for (int cx = 0; cx < gw; ++cx) {
            RGB sum{0, 0, 0};
            int count = 0;
            for (int y = ys[cy]; y < ys[cy + 1]; ++y)
                for (int x = xs[cx]; x < xs[cx + 1]; ++x) {
                    const RGB& p = px[size_t(y) * w + x];
                    sum.r += p.r; sum.g += p.g; sum.b += p.b; ++count;
                }
            grid[size_t(cy) * gw + cx] = count ? RGB{sum.r / count, sum.g / count, sum.b / count} : RGB{0, 0, 0};
        }
    if (l.kind == Dither) {
        // Tone, before the reduction: levels (the picture's own 1st and 99th percentile of
        // lightness with auto levels, else black and white), the midtone curve, the brightness
        // offset, then contrast about mid grey
        float black = l.p4.w(), white = l.p5.x();
        if (l.p5.y() > 0.5f && !grid.empty()) {
            std::vector<float> lum(grid.size());
            for (size_t i = 0; i < grid.size(); ++i) lum[i] = lumOf(grid[i]);
            const size_t lo = lum.size() / 100, hi = lum.size() - 1 - lum.size() / 100;
            std::nth_element(lum.begin(), lum.begin() + lo, lum.end());
            black = lum[lo];
            std::nth_element(lum.begin(), lum.begin() + hi, lum.end());
            white = lum[hi];
            // a picture of near one tone is left as it is: the stretch fades in from a range of
            // 0.04 to full at 0.15, so a flat or one-colour picture is never blown up into texture
            const float w = std::clamp((white - black - 0.04f) / 0.11f, 0.0f, 1.0f);
            black *= w; white = 1.0f - (1.0f - white) * w;
        }
        const float span = std::max(white - black, 1e-3f), mid = l.p4.z() > 0.0f ? 1.0f / l.p4.z() : 1.0f;
        const float lift = l.p4.y(), k = l.p3.z() > 0.0f ? l.p3.z() : 1.0f;
        auto tone = [&](float v) {
            v = clamp01((v - black) / span);
            if (mid != 1.0f) v = std::pow(v, mid);
            return clamp01((v + lift - 0.5f) * k + 0.5f);
        };
        for (RGB& c : grid) c = {tone(c.r), tone(c.g), tone(c.b)};
        const int pattern = int(l.p2.w() + 0.5f);
        // edges: where the toned cells step, the dither or the carried error eased by this much
        const float keepEdges = std::clamp(l.p6.x(), 0.0f, 1.0f);
        std::vector<float> ease;
        if (keepEdges > 0.0f) {
            edgesOf(grid, gw, gh, ease);
            for (float& e : ease) e = 1.0f - keepEdges * e;
        }
        if (pattern == 4) {
            const bool linear = l.p3.x() > 0.5f;
            auto toL = [&](float v) { return linear ? toLinear(v) : v; };
            auto fromL = [&](float v) { return linear ? fromLinear22(v) : v; };
            // Ostromoukhov's shares by each cell's own level, before any carried error
            std::vector<unsigned char> level(grid.size());
            for (size_t i = 0; i < grid.size(); ++i) level[i] = (unsigned char)std::lround(clamp01(lumOf(grid[i])) * 255.0f);
            std::vector<RGB> lin(grid.size());
            for (size_t i = 0; i < grid.size(); ++i) lin[i] = {toL(grid[i].r), toL(grid[i].g), toL(grid[i].b)};
            // spread: the share of the error passed on; serpentine: every other row right to left
            const float spread = std::clamp(l.p5.z(), 0.0f, 1.0f);
            const bool serpentine = l.p5.w() > 0.5f;
            for (int cy = 0; cy < gh; ++cy) {
                const int s = !serpentine || cy % 2 == 0 ? 1 : -1;
                for (int i = 0; i < gw; ++i) {
                    const int cx = s > 0 ? i : gw - 1 - i;
                    const size_t at = size_t(cy) * gw + cx;
                    RGB& v = lin[at];
                    const RGB want{clamp01(fromL(v.r)), clamp01(fromL(v.g)), clamp01(fromL(v.b))};
                    const RGB got = nearestOfSet(l, pm, want);
                    grid[at] = got;
                    const float k = spread * (ease.empty() ? 1.0f : ease[at]);
                    const RGB err{(v.r - toL(got.r)) * k, (v.g - toL(got.g)) * k, (v.b - toL(got.b)) * k};
                    const unsigned short* c = kOstromoukhov[level[at]];
                    const float sum = float(c[0] + c[1] + c[2]), right = c[0] / sum, downLeft = c[1] / sum;
                    auto give = [&](int dx, int dy, float wt) {
                        const int x = cx + dx * s, y = cy + dy;
                        if (x < 0 || x >= gw || y >= gh) return;
                        RGB& n = lin[size_t(y) * gw + x];
                        n.r += err.r * wt; n.g += err.g * wt; n.b += err.b * wt;
                    };
                    give(1, 0, right); give(-1, 1, downLeft); give(0, 1, 1.0f - right - downLeft);
                }
            }
        } else {
            for (int cy = 0; cy < gh; ++cy)
                for (int cx = 0; cx < gw; ++cx) {
                    const size_t at = size_t(cy) * gw + cx;
                    const float k = l.p2.z() * (ease.empty() ? 1.0f : ease[at]);
                    grid[at] = ditherCell(l, pm, grid[at], (ditherThreshold(pattern, cx, cy) - 0.5f) * k);
                }
        }
    }
    for (int cy = 0; cy < gh; ++cy)
        for (int cx = 0; cx < gw; ++cx) {
            const RGB c = grid[size_t(cy) * gw + cx];
            for (int y = ys[cy]; y < ys[cy + 1]; ++y)
                for (int x = xs[cx]; x < xs[cx + 1]; ++x) px[size_t(y) * w + x] = c;
        }
}

}  // namespace

// a tint through its stops at 256 steps of lightness, evenly spaced, each pair blended in OKLab,
// as the shaders draw it
std::vector<float> tintRampOf(const std::vector<QRgb>& stops) {
    const int n = int(stops.size());
    std::vector<float> lab(size_t(n) * 3), out(256 * 3);
    for (int i = 0; i < n; ++i)
        oklab(qRed(stops[size_t(i)]) / 255.0f, qGreen(stops[size_t(i)]) / 255.0f, qBlue(stops[size_t(i)]) / 255.0f, &lab[size_t(i) * 3]);
    for (int s = 0; s < 256; ++s) {
        const float t = s / 255.0f * float(n - 1);
        const int k = std::min(int(t), n - 2);
        const float f = t - float(k), *a = &lab[size_t(k) * 3], *b = &lab[size_t(k + 1) * 3];
        const RGB c = fromOklab(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
        out[size_t(s) * 3] = c.r; out[size_t(s) * 3 + 1] = c.g; out[size_t(s) * 3 + 2] = c.b;
    }
    return out;
}

// No cells: a row at a time, each layer a tight loop over the row's channels.
void rowLayer(const Layer& l, float* __restrict r, float* __restrict g, float* __restrict b, int w, int y,
              const PaletteMap* pm = nullptr) {
    const float o = l.opacity;
    // the new colour, clamped, mixed in by the layer's opacity: loops the compiler can vectorise
#define MF_PUT(NR, NG, NB) do { \
        const float nr_ = std::clamp(NR, 0.0f, 1.0f), ng_ = std::clamp(NG, 0.0f, 1.0f), nb_ = std::clamp(NB, 0.0f, 1.0f); \
        r[x] += (nr_ - r[x]) * o; g[x] += (ng_ - g[x]) * o; b[x] += (nb_ - b[x]) * o; } while (0)
    switch (l.kind) {
    case Grey:
        for (int x = 0; x < w; ++x) { const float v = 0.3f * r[x] + 0.59f * g[x] + 0.11f * b[x]; MF_PUT(v, v, v); }
        break;
    case Tint: {
        if (!l.ramp.empty()) {
            const float* ramp = l.ramp.data();
            for (int x = 0; x < w; ++x) {
                const size_t i = size_t(std::clamp(0.3f * r[x] + 0.59f * g[x] + 0.11f * b[x], 0.0f, 1.0f) * 255.0f + 0.5f) * 3;
                MF_PUT(ramp[i], ramp[i + 1], ramp[i + 2]);
            }
            break;
        }
        const float r0 = l.p2.x(), g0 = l.p2.y(), b0 = l.p2.z();
        const float dr = l.p3.x() - r0, dg = l.p3.y() - g0, db = l.p3.z() - b0;
        for (int x = 0; x < w; ++x) {
            const float v = std::clamp(0.3f * r[x] + 0.59f * g[x] + 0.11f * b[x], 0.0f, 1.0f);
            MF_PUT(r0 + dr * v, g0 + dg * v, b0 + db * v);
        }
        break;
    }
    case Invert: for (int x = 0; x < w; ++x) MF_PUT(1 - r[x], 1 - g[x], 1 - b[x]); break;
    case Palette:
        if (!pm) break;
        for (int x = 0; x < w; ++x) { const RGB n = paletteAt(l, *pm, RGB{r[x], g[x], b[x]}, x, y); MF_PUT(n.r, n.g, n.b); }
        break;
    case Contrast: {
        const float k = l.p2.x();
        for (int x = 0; x < w; ++x) MF_PUT((r[x] - 0.5f) * k + 0.5f, (g[x] - 0.5f) * k + 0.5f, (b[x] - 0.5f) * k + 0.5f);
        break;
    }
    case Saturate: {
        const float k = l.p2.x();
        for (int x = 0; x < w; ++x) {
            const float v = 0.3f * r[x] + 0.59f * g[x] + 0.11f * b[x];
            MF_PUT(v + (r[x] - v) * k, v + (g[x] - v) * k, v + (b[x] - v) * k);
        }
        break;
    }
    case Threshold: {
        const float level = l.p2.x();
        for (int x = 0; x < w; ++x) { const float v = 0.3f * r[x] + 0.59f * g[x] + 0.11f * b[x] < level ? 0.0f : 1.0f; MF_PUT(v, v, v); }
        break;
    }
    case Sepia:
        for (int x = 0; x < w; ++x)
            MF_PUT(0.393f * r[x] + 0.769f * g[x] + 0.189f * b[x], 0.349f * r[x] + 0.686f * g[x] + 0.168f * b[x],
                   0.272f * r[x] + 0.534f * g[x] + 0.131f * b[x]);
        break;
    case HueShift: {
        // hueRotate, its angle's sine and cosine taken once a row
        const float a = l.p2.x() * float(M_PI) / 180.0f, k = 0.57735f, cs = std::cos(a), sn = std::sin(a);
        for (int x = 0; x < w; ++x) {
            const float axis = k * k * (r[x] + g[x] + b[x]) * (1.0f - cs);
            MF_PUT(r[x] * cs + k * (b[x] - g[x]) * sn + axis, g[x] * cs + k * (r[x] - b[x]) * sn + axis,
                   b[x] * cs + k * (g[x] - r[x]) * sn + axis);
        }
        break;
    }
    case Scanlines: {
        const float pitch = std::max(l.p2.x(), 2.0f);
        const float dark = std::fmod(float(y), pitch) >= pitch * 0.5f ? 1.0f - l.p2.y() : 1.0f;
        for (int x = 0; x < w; ++x) MF_PUT(r[x] * dark, g[x] * dark, b[x] * dark);
        break;
    }
    default:
        for (int x = 0; x < w; ++x) {
            const RGB n = pixel(l, RGB{r[x], g[x], b[x]}, x, y, pm);
            MF_PUT(n.r, n.g, n.b);
        }
    }
#undef MF_PUT
}

QImage applyPerPixel(const QImage& in, const std::vector<Layer>& layers, bool opaque) {
    const int w = in.width(), h = in.height();
    std::vector<PaletteMap> maps;
    maps.reserve(layers.size());
    for (const Layer& l : layers) maps.emplace_back(l);
    QImage out(w, h, opaque ? QImage::Format_RGB32 : QImage::Format_ARGB32_Premultiplied);
    std::vector<float> buf(size_t(w) * 4);
    float *r = buf.data(), *g = r + w, *b = g + w, *a = b + w;
    for (int y = 0; y < h; ++y) {
        const QRgb* row = reinterpret_cast<const QRgb*>(in.constScanLine(y));
        QRgb* to = reinterpret_cast<QRgb*>(out.scanLine(y));
        if (opaque) {   // a decoded JPEG: no alpha to divide out, and the loops vectorise
            for (int x = 0; x < w; ++x) {
                const QRgb p = row[x];
                r[x] = float((p >> 16) & 0xff) * (1.0f / 255); g[x] = float((p >> 8) & 0xff) * (1.0f / 255);
                b[x] = float(p & 0xff) * (1.0f / 255);
            }
            for (size_t i = 0; i < layers.size(); ++i) rowLayer(layers[i], r, g, b, w, y, &maps[i]);
            for (int x = 0; x < w; ++x)
                to[x] = 0xff000000u | (quint32(r[x] * 255 + 0.5f) << 16) | (quint32(g[x] * 255 + 0.5f) << 8) | quint32(b[x] * 255 + 0.5f);
            continue;
        }
        for (int x = 0; x < w; ++x) {
            const QRgb p = row[x];
            a[x] = qAlpha(p) / 255.0f;
            const float k = a[x] > 0 ? 1.0f / (255.0f * a[x]) : 0.0f;
            r[x] = qRed(p) * k; g[x] = qGreen(p) * k; b[x] = qBlue(p) * k;
        }
        for (size_t i = 0; i < layers.size(); ++i) rowLayer(layers[i], r, g, b, w, y, &maps[i]);
        for (int x = 0; x < w; ++x) {
            const float m = a[x] * 255.0f;
            to[x] = qRgba(int(r[x] * m + 0.5f), int(g[x] * m + 0.5f), int(b[x] * m + 0.5f), int(m + 0.5f));
        }
    }
    return out;
}

QImage apply(const QImage& src, const std::vector<Layer>& layers) {
    if (layers.empty() || src.isNull()) return src;
    const QImage in = src.convertToFormat(QImage::Format_ARGB32_Premultiplied);
    bool cellKinds = false;
    for (const Layer& l : layers) cellKinds |= l.kind == Pixelate || l.kind == Dither;
    if (!cellKinds) return applyPerPixel(in, layers, !src.hasAlphaChannel());
    const int w = in.width(), h = in.height();
    std::vector<RGB> px(size_t(w) * h), was;
    std::vector<float> alpha(size_t(w) * h);
    for (int y = 0; y < h; ++y) {
        const QRgb* row = reinterpret_cast<const QRgb*>(in.constScanLine(y));
        for (int x = 0; x < w; ++x) {
            const QRgb p = row[x];
            const float a = qAlpha(p) / 255.0f;
            alpha[size_t(y) * w + x] = a;
            px[size_t(y) * w + x] = a > 0 ? RGB{qRed(p) / 255.0f / a, qGreen(p) / 255.0f / a, qBlue(p) / 255.0f / a}
                                          : RGB{0, 0, 0};
        }
    }
    for (const Layer& l : layers) {
        if (l.opacity < 1) was = px;
        const PaletteMap pm(l);
        if (l.kind == Pixelate || l.kind == Dither) cells(l, &pm, px, w, h);
        else if (l.kind == Palette) {
            for (int y = 0; y < h; ++y)
                for (int x = 0; x < w; ++x) px[size_t(y) * w + x] = paletteAt(l, pm, px[size_t(y) * w + x], x, y);
        } else
            for (int y = 0; y < h; ++y)
                for (int x = 0; x < w; ++x) px[size_t(y) * w + x] = pixel(l, px[size_t(y) * w + x], x, y, &pm);
        for (size_t i = 0; i < px.size(); ++i) {
            RGB& c = px[i];
            c = {clamp01(c.r), clamp01(c.g), clamp01(c.b)};
            if (l.opacity < 1) {
                const RGB& o = was[i];
                c = {o.r + (c.r - o.r) * l.opacity, o.g + (c.g - o.g) * l.opacity, o.b + (c.b - o.b) * l.opacity};
            }
        }
    }
    const bool opaque = !src.hasAlphaChannel();
    QImage out(w, h, opaque ? QImage::Format_RGB32 : QImage::Format_ARGB32_Premultiplied);
    for (int y = 0; y < h; ++y) {
        QRgb* row = reinterpret_cast<QRgb*>(out.scanLine(y));
        for (int x = 0; x < w; ++x) {
            const RGB& c = px[size_t(y) * w + x];
            const float a = alpha[size_t(y) * w + x];
            row[x] = qRgba(int(c.r * a * 255 + 0.5f), int(c.g * a * 255 + 0.5f), int(c.b * a * 255 + 0.5f),
                           int(a * 255 + 0.5f));
        }
    }
    return out;
}

}  // namespace mediafilter
