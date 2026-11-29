#version 440

// One stack layer over the layers under it, blended in the shader. BlendRect's
// seven modes are fixed-function blend factors that never read the destination;
// overlay, soft-light and the hue family need it. Inside a stack the layers below
// are available as a texture, so this does W3C compositing-and-blending: separable
// modes per channel, the four non-separable ones via luminosity and saturation.

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D belowTex;
layout(binding = 2) uniform sampler2D aboveTex;
layout(binding = 3) uniform sampler2D mask;       // the shape's coverage, for a filter's mask mode
layout(binding = 4) uniform sampler2D shapeMap;   // and its distance field
layout(binding = 5) uniform sampler2D noiseTex;   // the 64 x 64 blue-noise tile (bluenoise64.png)
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  par;      // x: mode, y: 1 when there is a backdrop, z: the layer's opacity, w: FILTER kind (0: none)
    vec4  msk;      // a filter's mask: mode (0 all, 1 edge, 2 core), band in px, phase, spare
    vec4  geo;      // the item's size in px, hasMask, spare
    vec4  par2;     // a filter's own options, four floats it names itself
    vec4  par3;     // and four more
    vec4  par4;     // and eight more, for a kind with that many (dither)
    vec4  par5;
    vec4  par6;     // and eight more again
    vec4  scr;      // device px per px, this item's scale on screen, spare, spare
    vec4  win;      // the backdrop is a texture of the window: this item's corner and size in it (uv); z 0: it is the item's own
    // a palette's colours: OKLab in xyz, rgb packed in w (r 65536 + g 256 + b), w < 0 past the last
    vec4  pal0; vec4 pal1; vec4 pal2; vec4 pal3; vec4 pal4; vec4 pal5; vec4 pal6; vec4 pal7;
    vec4  pal8; vec4 pal9; vec4 pal10; vec4 pal11; vec4 pal12; vec4 pal13; vec4 pal14; vec4 pal15;
};

// The backdrop at uv. A window's shared texture (FillCache.fill) holds the bottom fill with no
// shape, so its place in the window is read and the shape's coverage applied here, as the
// layer's own texture has it.
vec4 below(vec2 uv) {
    if (win.z <= 0.0) return texture(belowTex, uv);
    return texture(belowTex, win.xy + uv * win.zw) * (geo.z > 0.5 ? texture(mask, uv).a : 1.0);
}
// Filters are rungs with no fill: they modify the layers below (belowTex), like
// an adjustment layer or backdrop-filter. On the bottom layer they draw nothing.
float lumOf(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 hueRotate(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float cs = cos(a), sn = sin(a);
    return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}
// 8x8 Bayer matrix by arithmetic: qsb's GLSL 1.20 target has no integer xor,
// and a compile failure there breaks every filter. M(2n) = 4·M(n) of the fine
// cell + M(2) of the coarse one, with M(2) = 2*((x + y) mod 2) + y. Threshold is
// centred, (i + 0.5) / 64, so a flat tone keeps its average.
float bayer2(float x, float y) { return 2.0 * mod(x + y, 2.0) + y; }
float bayer4(float x, float y) { return 4.0 * bayer2(mod(x, 2.0), mod(y, 2.0)) + bayer2(floor(x / 2.0), floor(y / 2.0)); }
float bayer8(vec2 p) {
    float x = mod(floor(p.x), 8.0), y = mod(floor(p.y), 8.0);
    return (4.0 * bayer4(mod(x, 4.0), mod(y, 4.0)) + bayer2(floor(x / 4.0), floor(y / 4.0)) + 0.5) / 64.0;
}
// 4x4 clustered dot, its rows as vectors rather than an array
float dots4(vec2 p) {
    float x = mod(p.x, 4.0), y = mod(p.y, 4.0);
    vec4 row = y < 0.5 ? vec4(12.0, 5.0, 6.0, 13.0) : y < 1.5 ? vec4(4.0, 0.0, 1.0, 7.0)
             : y < 2.5 ? vec4(11.0, 3.0, 2.0, 8.0) : vec4(15.0, 10.0, 9.0, 14.0);
    float v = x < 0.5 ? row.x : x < 1.5 ? row.y : x < 2.5 ? row.z : row.w;
    return (v + 0.5) / 16.0;
}
// interleaved gradient noise (Jimenez): a threshold per cell with no grid
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
// Pixelate and dither cells: whole device pixels on screen from the item's
// corner, whatever its size or scale. `size` px is round(size * dpr).
float cellPx(float size) { return max(1.0, floor(size * scr.x + 0.5)); }
// the device pixel a fragment falls in, by its centre
vec2 devPx(vec2 uv) { return floor((floor(uv * geo.xy * scr.x) + 0.5) * scr.y) + 0.5; }
// Which cell, and its box inside the item. fit 0: from the corner, the far
// edges cut; 1: centred, the cut split between both edges; 2: whole cells,
// as many as fit, at most a device pixel apart in size.
void cellOf(vec2 d, vec2 e, float cs, float fit, out vec2 cell, out vec2 a, out vec2 b) {
    if (fit > 1.5) {
        vec2 w = e / max(vec2(1.0), floor(e / cs + 0.5));
        cell = floor(d / w);
        a = cell * w; b = a + w;
    } else {
        vec2 o = fit > 0.5 ? floor(mod(e, cs) * 0.5) : vec2(0.0);
        cell = floor((d - o) / cs);
        a = max(o + cell * cs, vec2(0.0)); b = min(o + cell * cs + cs, e);
    }
}
// a cell's colour: four taps across its box
vec4 cellColour(vec2 a, vec2 b, vec2 e) {
    vec2 q0 = mix(a, b, 0.25) / e, q1 = mix(a, b, 0.75) / e;
    return below(q0) + below(vec2(q1.x, q0.y))
         + below(vec2(q0.x, q1.y)) + below(q1);
}
// dither's tone: levels (auto levels is a picture's alone), the midtone curve, brightness, contrast
vec3 toned(vec3 c) {
    float k = par3.z > 0.0 ? par3.z : 1.0;
    float mid = par4.z > 0.0 ? 1.0 / par4.z : 1.0;
    float white = par5.x > 0.0 ? par5.x : 1.0;
    c = clamp((c - par4.w) / max(white - par4.w, 1e-3), 0.0, 1.0);
    c = pow(c, vec3(mid));
    return clamp((c + par4.y - 0.5) * k + 0.5, 0.0, 1.0);
}
// how much of an edge the cell a..b sits on, 0..1: MediaFilter.cpp's edgesOf over the eight
// neighbouring cells, each its centre's toned colour, the far cells repeated
float edgeOf(vec2 a, vec2 b, vec2 e, float cs, float fit) {
    vec2 step = fit > 1.5 ? b - a : vec2(cs), mid = (a + b) * 0.5;
    vec3 n[9];
    n[4] = vec3(0.0);
    for (int y = 0; y < 3; ++y)
        for (int x = 0; x < 3; ++x) {
            if (x == 1 && y == 1) continue;
            vec4 s = below(clamp(mid + vec2(float(x - 1), float(y - 1)) * step, vec2(0.5), e - 0.5) / e);
            n[y * 3 + x] = toned(s.a > 0.0 ? s.rgb / s.a : vec3(0.0));
        }
    vec3 gx = (n[2] + 2.0 * n[5] + n[8]) - (n[0] + 2.0 * n[3] + n[6]);
    vec3 gy = (n[6] + 2.0 * n[7] + n[8]) - (n[0] + 2.0 * n[1] + n[2]);
    vec3 m = gx * gx + gy * gy;
    return smoothstep(0.15, 0.9, sqrt(max(m.r, max(m.g, m.b))) * 0.25);
}
// the same distance as styled.frag's, so a filter bands where a fill would
float edgeDistance(vec2 uv) {
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
    float reach = msk.w > 0.0 ? msk.w : 32.0;
    if (geo.z > 0.5) {
        vec2 packed = texture(shapeMap, uv).rg;
        return (packed.r + packed.g / 255.0) * reach;
    }
    vec2 d = min(uv, vec2(1.0) - uv) * geo.xy;
    return min(min(d.x, d.y), reach - 0.5);
}
// sRGB to OKLab (Ottosson), the distance palette mapping measures in
vec3 oklabOf(vec3 c) {
    vec3 l = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    vec3 lms = vec3(dot(l, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
                    dot(l, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
                    dot(l, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
    lms = pow(max(lms, vec3(0.0)), vec3(1.0 / 3.0));
    return vec3(dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
                dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
                dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 unpackRgb(float w) {
    float r = floor(w / 65536.0), g = floor((w - r * 65536.0) / 256.0);
    return vec3(r, g, w - r * 65536.0 - g * 256.0) / 255.0;
}
// the nearest of the palette's colours, by OKLab distance
void nearestStep(vec3 lab, vec4 p, inout float best, inout float bw) {
    if (p.w < 0.0) return;
    vec3 d = lab - p.xyz;
    float e = dot(d, d);
    if (e < best) { best = e; bw = p.w; }
}
// the two nearest chosen colours, for a dither between them
// `match`: 0 OKLab lightness alone, 1 OKLab, 2 sRGB, 3 OKLab with hue counted twice
void nearest2(vec3 c, float match, out vec3 first, out vec3 second) {
    vec3 cc = clamp(c, 0.0, 1.0);
    vec3 lab = oklabOf(cc);
    vec3 wt = match < 0.5 ? vec3(1.0, 0.0, 0.0) : match > 2.5 ? vec3(1.0, 4.0, 4.0) : vec3(1.0);
    float d1 = 1e9, d2 = 1e9, w1 = -1.0, w2 = -1.0;
    vec4 ps[16] = vec4[16](pal0, pal1, pal2, pal3, pal4, pal5, pal6, pal7, pal8, pal9, pal10, pal11, pal12, pal13, pal14, pal15);
    for (int i = 0; i < 16; ++i) {
        vec4 p = ps[i];
        if (p.w < 0.0) break;
        vec3 d = match > 1.5 && match < 2.5 ? cc - unpackRgb(p.w) : lab - p.xyz;
        float e = match > 1.5 && match < 2.5 ? dot(d, d) : dot(d * d, wt);
        if (e < d1) { d2 = d1; w2 = w1; d1 = e; w1 = p.w; }
        else if (e < d2) { d2 = e; w2 = p.w; }
    }
    first = w1 < 0.0 ? c : unpackRgb(w1);
    second = w2 < 0.0 ? first : unpackRgb(w2);
}
vec3 fromOklab(vec3 L) {
    vec3 lms = vec3(L.x + 0.3963377774 * L.y + 0.2158037573 * L.z, L.x - 0.1055613458 * L.y - 0.0638541728 * L.z,
                    L.x - 0.0894841775 * L.y - 1.2914855480 * L.z);
    lms = lms * lms * lms;
    vec3 l = clamp(vec3(dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
                        dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
                        dot(lms, vec3(-0.0041960863, -0.7034186147, 1.7076147010))), 0.0, 1.0);
    return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), l));
}
float blueAt(vec2 cell) { return (texture(noiseTex, (mod(floor(cell), 64.0) + 0.5) / 64.0).r * 255.0 + 0.5) / 256.0; }
vec3 lightOf(vec3 v) { return par3.x > 0.5 ? toLinear(v) : v; }
vec3 nearestOf(vec3 c) {
    vec3 lab = oklabOf(clamp(c, 0.0, 1.0));
    float best = 1e9, bw = 0.0;
    nearestStep(lab, pal0, best, bw); nearestStep(lab, pal1, best, bw); nearestStep(lab, pal2, best, bw); nearestStep(lab, pal3, best, bw);
    nearestStep(lab, pal4, best, bw); nearestStep(lab, pal5, best, bw); nearestStep(lab, pal6, best, bw); nearestStep(lab, pal7, best, bw);
    nearestStep(lab, pal8, best, bw); nearestStep(lab, pal9, best, bw); nearestStep(lab, pal10, best, bw); nearestStep(lab, pal11, best, bw);
    nearestStep(lab, pal12, best, bw); nearestStep(lab, pal13, best, bw); nearestStep(lab, pal14, best, bw); nearestStep(lab, pal15, best, bw);
    return unpackRgb(bw);
}
// how many chosen colours: those before the first past the last (w < 0)
float palCount() {
    float n = 0.0;
    n += step(0.0, pal0.w); n += step(0.0, pal1.w); n += step(0.0, pal2.w); n += step(0.0, pal3.w);
    n += step(0.0, pal4.w); n += step(0.0, pal5.w); n += step(0.0, pal6.w); n += step(0.0, pal7.w);
    n += step(0.0, pal8.w); n += step(0.0, pal9.w); n += step(0.0, pal10.w); n += step(0.0, pal11.w);
    n += step(0.0, pal12.w); n += step(0.0, pal13.w); n += step(0.0, pal14.w); n += step(0.0, pal15.w);
    return max(n, 1.0);
}
// a tint through its stops: evenly spaced over lightness, each pair blended in OKLab
vec3 tintRamp(float v) {
    float n = palCount();
    float t = v * (n - 1.0);
    vec4 ps[16] = vec4[16](pal0, pal1, pal2, pal3, pal4, pal5, pal6, pal7, pal8, pal9, pal10, pal11, pal12, pal13, pal14, pal15);
    vec3 a = ps[0].xyz, b = ps[1].xyz;
    float k = 0.0;
    for (int i = 0; i < 15; ++i) {
        if (float(i) > n - 2.0) break;
        if (t >= float(i)) { a = ps[i].xyz; b = ps[i + 1].xyz; k = float(i); }
    }
    return fromOklab(mix(a, b, clamp(t - k, 0.0, 1.0)));
}
vec4 filtered(int f, vec2 uv) {
    vec4 d = below(uv);
    vec3 c = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
    if (f == 1 || f == 10) {                          // pixelate, dither: one colour a cell, alpha a pixel
        float cs = cellPx(par2.x);
        vec2 e = geo.xy * scr.x * scr.y, cell, a, b;
        cellOf(devPx(uv), e, cs, f == 1 ? par2.y : par3.y, cell, a, b);
        vec4 s = cellColour(a, b, e);
        if (s.a > 0.0) c = s.rgb / s.a;
        if (f == 10) {                                // dither: the cell toned, then reduced to the set
            c = toned(c);
            // blue noise where error diffusion (pattern 4) cannot run
            float th = par2.w > 2.5 ? blueAt(cell) : par2.w > 1.5 ? dots4(cell) : par2.w > 0.5 ? ign(cell) : bayer8(cell);
            // edges: the dither eased where the toned cells step
            float ks = par2.z;
            if (par6.x > 0.0) ks *= 1.0 - clamp(par6.x, 0.0, 1.0) * edgeOf(a, b, e, cs, par3.y);
            // TIP's "Nearest (bias)": MediaFilter.cpp's ditherCell. The threshold's offset over the
            // set's count, added to the colour, then the nearest of the set
            bool chosen = par3.w > 0.5 && pal0.w >= 0.0;
            // levels a channel: `levels`, or a depth's above it (par6.yzw)
            vec3 lv = par6.y > 0.5 ? par6.yzw : vec3(max(par2.y, 2.0));
            // no further than Bayer 8's own offset, TIP's: MediaFilter.cpp's kBiasReach
            vec3 o = vec3(clamp((th - 0.5) * ks, -0.4921875 * par2.z, 0.4921875 * par2.z)) / (chosen ? vec3(palCount()) : lv);
            c = clamp(clamp(c, 0.0, 1.0) + o, 0.0, 1.0);
            if (chosen) {
                vec3 a, b;
                nearest2(c, par4.x, a, b);
                c = a;
            } else {
                vec3 n = lv - 1.0;
                c = floor(c * n + 0.5) / n;
            }
        }
    } else if (f == 2) {                              // posterize: its style
        if (par2.y > 2.5) {                           // the nearest chosen colour
            if (pal0.w >= 0.0) c = nearestOf(c);
        } else {                                      // bands of OKLab lightness (and chroma and hue)
            float k = max(par2.x, 2.0);
            vec3 L = oklabOf(clamp(c, 0.0, 1.0));
            if (par2.y > 1.5) L.x += (blueAt(devPx(uv)) - 0.5) / k;
            L.x = (floor(clamp(L.x, 0.0, 0.9999) * k) + 0.5) / k;
            if (par2.y > 0.5 && par2.y < 1.5) {
                float cs = 0.32 / max(1.0, k - 1.0), hs = 6.28318530718 / (4.0 * k);
                float C = floor(length(L.yz) / cs + 0.5) * cs, h = floor(atan(L.z, L.y) / hs + 0.5) * hs;
                L.yz = C * vec2(cos(h), sin(h));
            }
            c = fromOklab(L);
        }
    } else if (f == 3) {                              // threshold: black or white about a level
        c = vec3(lumOf(c) < par2.x ? 0.0 : 1.0);
    } else if (f == 4) {                              // invert
        c = 1.0 - c;
    } else if (f == 5) {                              // greyscale
        c = vec3(lumOf(c));
    } else if (f == 6) {                              // sepia
        c = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)),
                 dot(c, vec3(0.272, 0.534, 0.131)));
    } else if (f == 7) {                              // hue shift, degrees
        c = hueRotate(c, radians(par2.x));
    } else if (f == 8) {                              // contrast about mid grey
        c = (c - 0.5) * par2.x + 0.5;
    } else if (f == 9) {                              // saturate: away from its own grey
        c = mix(vec3(lumOf(c)), c, par2.x);
    } else if (f == 11) {                             // scanlines: every other band of `pitch` rows, darkened
        float pitch = max(par2.x, 2.0);
        float row = mod(uv.y * geo.y + msk.z * pitch, pitch);
        c *= 1.0 - par2.y * step(pitch * 0.5, row);
    } else if (f == 12) {                             // tint: lightness from par2's colour to par3's, or through its stops
        c = pal2.w >= 0.0 ? tintRamp(clamp(lumOf(c), 0.0, 1.0)) : mix(par2.rgb, par3.rgb, clamp(lumOf(c), 0.0, 1.0));
    } else if (f == 13) {                             // palette: the nearest colour, an ordered offset first
        if (par2.y > 0.5) {
            vec2 cell = floor(devPx(uv) / cellPx(max(par2.z, 1.0)));
            c += (bayer8(cell) - 0.5) / (max(par2.x, 2.0) - 1.0);
        }
        c = nearestOf(c);
    } else if (f == 14) {                             // depth: levels a channel, or the nearest of its colours
        if (par2.x > 0.5) {
            vec3 n = max(par3.xyz, vec3(2.0)) - 1.0;
            c = floor(clamp(c, 0.0, 1.0) * n + 0.5) / n;
        } else if (pal0.w >= 0.0) {
            vec3 a, b;
            nearest2(c, par2.y, a, b);
            c = a;
        }
    }
    return vec4(clamp(c, 0.0, 1.0) * d.a, d.a);
}

// --- separable, per channel ------------------------------------------------
float bMultiply(float b, float s)   { return b * s; }
float bScreen(float b, float s)     { return b + s - b * s; }
float bHardLight(float b, float s)  { return s <= 0.5 ? bMultiply(b, 2.0 * s)
                                                      : bScreen(b, 2.0 * s - 1.0); }
float bOverlay(float b, float s)    { return bHardLight(s, b); }
float bDodge(float b, float s)      { return b <= 0.0 ? 0.0 : (s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s))); }
float bBurn(float b, float s)       { return b >= 1.0 ? 1.0 : (s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s)); }
float bSoftLight(float b, float s) {
    float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
    return s <= 0.5 ? b - (1.0 - 2.0 * s) * b * (1.0 - b)
                    : b + (2.0 * s - 1.0) * (d - b);
}
float bDifference(float b, float s) { return abs(b - s); }
float bExclusion(float b, float s)  { return b + s - 2.0 * b * s; }
// --- the ones past the W3C set, from Krita and GIMP: still one line each ---
float bLinearBurn(float b, float s)  { return clamp(b + s - 1.0, 0.0, 1.0); }
float bLinearDodge(float b, float s) { return min(1.0, b + s); }
float bLinearLight(float b, float s) { return clamp(b + 2.0 * s - 1.0, 0.0, 1.0); }
float bVividLight(float b, float s)  { return s < 0.5 ? bBurn(b, 2.0 * s) : bDodge(b, 2.0 * s - 1.0); }
float bPinLight(float b, float s)    { return s < 0.5 ? min(b, 2.0 * s) : max(b, 2.0 * s - 1.0); }
float bHardMix(float b, float s)     { return bVividLight(b, s) < 0.5 ? 0.0 : 1.0; }
float bDivide(float b, float s)      { return s <= 0.0 ? 1.0 : min(1.0, b / s); }
float bGrainExtract(float b, float s){ return clamp(b - s + 0.5, 0.0, 1.0); }
float bGrainMerge(float b, float s)  { return clamp(b + s - 0.5, 0.0, 1.0); }
float bGeoMean(float b, float s)     { return sqrt(max(b * s, 0.0)); }
float bNegation(float b, float s)    { return 1.0 - abs(1.0 - b - s); }
float bReflect(float b, float s)     { return s >= 1.0 ? 1.0 : min(1.0, b * b / (1.0 - s)); }
float bGlow(float b, float s)        { return b >= 1.0 ? 1.0 : min(1.0, s * s / (1.0 - b)); }
float bAllanon(float b, float s)     { return (b + s) * 0.5; }
#define EACH(F) vec3(F(b.r, s.r), F(b.g, s.g), F(b.b, s.b))

vec3 perChannel(int m, vec3 b, vec3 s) {
    if (m == 1)  return vec3(bMultiply(b.r, s.r), bMultiply(b.g, s.g), bMultiply(b.b, s.b));
    if (m == 2)  return vec3(bScreen(b.r, s.r), bScreen(b.g, s.g), bScreen(b.b, s.b));
    if (m == 3)  return min(b, s);                      // darken
    if (m == 4)  return max(b, s);                      // lighten
    if (m == 5)  return clamp(b - s, 0.0, 1.0);         // subtract, melo's own
    if (m == 6)  return vec3(bOverlay(b.r, s.r), bOverlay(b.g, s.g), bOverlay(b.b, s.b));
    if (m == 7)  return vec3(bDodge(b.r, s.r), bDodge(b.g, s.g), bDodge(b.b, s.b));
    if (m == 8)  return vec3(bBurn(b.r, s.r), bBurn(b.g, s.g), bBurn(b.b, s.b));
    if (m == 9)  return vec3(bHardLight(b.r, s.r), bHardLight(b.g, s.g), bHardLight(b.b, s.b));
    if (m == 10) return vec3(bSoftLight(b.r, s.r), bSoftLight(b.g, s.g), bSoftLight(b.b, s.b));
    if (m == 11) return vec3(bDifference(b.r, s.r), bDifference(b.g, s.g), bDifference(b.b, s.b));
    if (m == 12) return vec3(bExclusion(b.r, s.r), bExclusion(b.g, s.g), bExclusion(b.b, s.b));
    // 13-16 are the non-separable four, handled in main
    if (m == 17) return EACH(bLinearBurn);
    if (m == 18) return EACH(bLinearDodge);
    if (m == 19) return EACH(bLinearLight);
    if (m == 20) return EACH(bVividLight);
    if (m == 21) return EACH(bPinLight);
    if (m == 22) return EACH(bHardMix);
    if (m == 23) return EACH(bDivide);
    if (m == 24) return EACH(bGrainExtract);
    if (m == 25) return EACH(bGrainMerge);
    if (m == 26) return EACH(bGeoMean);
    if (m == 27) return EACH(bNegation);
    if (m == 28) return EACH(bReflect);
    if (m == 29) return EACH(bGlow);
    if (m == 30) return EACH(bAllanon);
    return s;                                           // normal
}

// --- non-separable: the four that move a whole colour, not three channels ---
float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 clipColour(vec3 c) {
    float l = lum(c), lo = min(min(c.r, c.g), c.b), hi = max(max(c.r, c.g), c.b);
    if (lo < 0.0) c = l + (c - l) * l / max(l - lo, 1e-5);
    if (hi > 1.0) c = l + (c - l) * (1.0 - l) / max(hi - l, 1e-5);
    return c;
}
vec3 setLum(vec3 c, float l) { return clipColour(c + (l - lum(c))); }
float sat(vec3 c) { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
vec3 setSat(vec3 c, float s) {
    float lo = min(min(c.r, c.g), c.b), hi = max(max(c.r, c.g), c.b);
    return hi > lo ? (c - lo) * s / (hi - lo) : vec3(0.0);
}

void main() {
    int f = int(par.w + 0.5);
    if (f > 0) {
        // the filtered backdrop in place of the backdrop, within the mask,
        // by the layer's opacity: nothing under it, nothing to filter
        if (par.y < 0.5) { fragColor = vec4(0.0); return; }
        vec4 was = below(qt_TexCoord0);
        vec4 now = filtered(f, qt_TexCoord0);
        float cover = geo.z > 0.5 ? texture(mask, qt_TexCoord0).a : 1.0;
        int mmode = int(msk.x + 0.5);
        if (mmode > 0) {
            float band = max(msk.y, 0.0);
            float near = 1.0 - smoothstep(band - 0.5, band + 0.5, edgeDistance(qt_TexCoord0));
            cover *= mmode == 1 ? near : 1.0 - near;
        }
        fragColor = mix(was, now, cover * par.z) * qt_Opacity;
        return;
    }
    vec4 s = texture(aboveTex, qt_TexCoord0) * par.z;
    vec4 d = par.y > 0.5 ? below(qt_TexCoord0) : vec4(0.0);
    // the textures are premultiplied; the arithmetic below is not
    vec3 Cs = s.a > 0.0 ? s.rgb / s.a : vec3(0.0);
    vec3 Cb = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
    int m = int(par.x + 0.5);
    vec3 B;
    if (m == 13)      B = setLum(setSat(Cs, sat(Cb)), lum(Cb));   // hue
    else if (m == 14) B = setLum(setSat(Cb, sat(Cs)), lum(Cb));   // saturation
    else if (m == 15) B = setLum(Cs, lum(Cb));                    // colour
    else if (m == 16) B = setLum(Cb, lum(Cs));                    // luminosity
    else              B = perChannel(m, Cb, Cs);
    // source-over with the blend applied where the two overlap
    vec3 Cr = (1.0 - d.a) * Cs + d.a * B;
    float ar = s.a + d.a * (1.0 - s.a);
    fragColor = vec4((1.0 - s.a) * d.a * Cb + s.a * Cr, ar) * qt_Opacity;
}
