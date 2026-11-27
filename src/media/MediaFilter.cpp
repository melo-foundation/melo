#include "MediaFilter.h"
#include "BlueNoise64.h"
#include "Ostromoukhov.h"
#include <QStringList>
#include <algorithm>
#include <cmath>

namespace mediafilter {

std::vector<float> tintRampOf(const std::vector<QRgb>& stops);

std::vector<Layer> parse(const QString& code) {
    std::vector<Layer> out;
    for (const QString& part : code.split(QLatin1Char(';'), Qt::SkipEmptyParts)) {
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
        out.push_back(l);
    }
    return out;
}

namespace {

struct RGB { float r, g, b; };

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
                    const float t = 0.5f - (ditherThreshold(pattern, cx, cy) - 0.5f) * k;
                    grid[at] = ditherCell(l, pm, grid[at], t);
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
void rowLayer(const Layer& l, float* __restrict r, float* __restrict g, float* __restrict b, int w, int y) {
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
            for (const Layer& l : layers) rowLayer(l, r, g, b, w, y);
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
        for (const Layer& l : layers) rowLayer(l, r, g, b, w, y);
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
        if (l.kind == Pixelate || l.kind == Dither) cells(l, px, w, h);
        else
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
