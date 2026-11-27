// The theme's media filter in a picture's own shader: up to four of stackblend.frag's
// filters, in order, each mixed in by its opacity. The includer declares
// vec3 mfSource(vec2 uv), the unfiltered colour at a texture coordinate, the sampler mfNoise
// (BlueNoise64.h's tile, 64 x 64, one channel) and the block members mfKind, mfOpacity (one
// layer a component), mfSize (the frame's pixels in xy), mfP2[4], mfP3[4], mfP4[4], mfP5[4], mfP6[4] (options past eight), mfPal[16] (chosen
// colours: OKLab in xyz, rgb packed in w as r 65536 + g 256 + b), mfPalAt and mfPalN (each
// layer's first chosen colour and how many). Cells (pixelate, dither), scanlines and the
// noise count the frame's pixels. Error diffusion is sequential: here it is blue noise.

float mfLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
vec3 mfHue(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float cs = cos(a), sn = sin(a);
    return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}
float mfBayer2(float x, float y) { return 2.0 * mod(x + y, 2.0) + y; }
float mfBayer4(float x, float y) { return 4.0 * mfBayer2(mod(x, 2.0), mod(y, 2.0)) + mfBayer2(floor(x / 2.0), floor(y / 2.0)); }
float mfBayer8(vec2 p) {
    float x = mod(floor(p.x), 8.0), y = mod(floor(p.y), 8.0);
    return (4.0 * mfBayer4(mod(x, 4.0), mod(y, 4.0)) + mfBayer2(floor(x / 4.0), floor(y / 4.0)) + 0.5) / 64.0;
}
float mfDots4(vec2 p) {
    float x = mod(p.x, 4.0), y = mod(p.y, 4.0);
    vec4 row = y < 0.5 ? vec4(12.0, 5.0, 6.0, 13.0) : y < 1.5 ? vec4(4.0, 0.0, 1.0, 7.0)
             : y < 2.5 ? vec4(11.0, 3.0, 2.0, 8.0) : vec4(15.0, 10.0, 9.0, 14.0);
    float v = x < 0.5 ? row.x : x < 1.5 ? row.y : x < 2.5 ? row.z : row.w;
    return (v + 0.5) / 16.0;
}
float mfIgn(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 mfLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

vec3 mfOklab(vec3 c) {
    vec3 l = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    vec3 lms = vec3(dot(l, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
                    dot(l, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
                    dot(l, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
    lms = pow(max(lms, vec3(0.0)), vec3(1.0 / 3.0));
    return vec3(dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
                dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
                dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 mfFromOklab(vec3 L) {
    vec3 lms = vec3(L.x + 0.3963377774 * L.y + 0.2158037573 * L.z, L.x - 0.1055613458 * L.y - 0.0638541728 * L.z,
                    L.x - 0.0894841775 * L.y - 1.2914855480 * L.z);
    lms = lms * lms * lms;
    vec3 l = clamp(vec3(dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
                        dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
                        dot(lms, vec3(-0.0041960863, -0.7034186147, 1.7076147010))), 0.0, 1.0);
    return mix(l * 12.92, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), l));
}
float mfBlue(vec2 cell) { return (texture(mfNoise, (mod(floor(cell), 64.0) + 0.5) / 64.0).r * 255.0 + 0.5) / 256.0; }
vec3 mfUnpack(float w) {
    float r = floor(w / 65536.0), g = floor((w - r * 65536.0) / 256.0);
    return vec3(r, g, w - r * 65536.0 - g * 256.0) / 255.0;
}
// the nearest of a layer's chosen colours and the second nearest; `match` measures nearness:
// 0 OKLab lightness alone, 1 OKLab, 2 sRGB, 3 OKLab with hue counted twice
void mfNearest2m(vec3 c, float at, float n, float match, out vec3 first, out vec3 second) {
    vec3 cc = clamp(c, 0.0, 1.0);
    vec3 lab = mfOklab(cc);
    vec3 wt = match < 0.5 ? vec3(1.0, 0.0, 0.0) : match > 2.5 ? vec3(1.0, 4.0, 4.0) : vec3(1.0);
    float d1 = 1e9, d2 = 1e9, w1 = -1.0, w2 = -1.0;
    for (int i = 0; i < 16; ++i) {
        float k = float(i) - at;
        if (k < -0.5) continue;
        if (k > n - 0.5) break;
        vec4 p = mfPal[i];
        vec3 d = match > 1.5 && match < 2.5 ? cc - mfUnpack(p.w) : lab - p.xyz;
        float e = match > 1.5 && match < 2.5 ? dot(d, d) : dot(d * d, wt);
        if (e < d1) { d2 = d1; w2 = w1; d1 = e; w1 = p.w; }
        else if (e < d2) { d2 = e; w2 = p.w; }
    }
    first = w1 < 0.0 ? c : mfUnpack(w1);
    second = w2 < 0.0 ? first : mfUnpack(w2);
}
void mfNearest2(vec3 c, float at, float n, out vec3 first, out vec3 second) { mfNearest2m(c, at, n, 1.0, first, second); }
// a palette layer: the nearest of its colours by OKLab distance, an ordered offset first
vec3 mfPalette(vec3 c, vec4 p2, float at, float n, vec2 px) {
    if (p2.y > 0.5) c += (mfBayer8(floor(px / max(1.0, floor(p2.z + 0.5)))) - 0.5) / (max(p2.x, 2.0) - 1.0);
    vec3 a, b;
    mfNearest2(c, at, n, a, b);
    return a;
}
// Posterize's styles: 0 bands of OKLab lightness, the colour kept; 1 bands of lightness,
// chroma and hue; 2 the bands' edges broken with blue noise; 3 the nearest chosen colour
vec3 mfPosterize(vec3 c, vec4 p2, float at, float n, vec2 px) {
    if (p2.y > 2.5) { vec3 a, b; mfNearest2(c, at, n, a, b); return a; }
    float k = max(p2.x, 2.0);
    vec3 L = mfOklab(clamp(c, 0.0, 1.0));
    if (p2.y > 1.5) L.x += (mfBlue(px) - 0.5) / k;
    L.x = (floor(clamp(L.x, 0.0, 0.9999) * k) + 0.5) / k;
    if (p2.y > 0.5 && p2.y < 1.5) {
        float cs = 0.32 / max(1.0, k - 1.0), hs = 6.28318530718 / (4.0 * k);
        float C = floor(length(L.yz) / cs + 0.5) * cs, h = floor(atan(L.z, L.y) / hs + 0.5) * hs;
        L.yz = C * vec2(cos(h), sin(h));
    }
    return mfFromOklab(L);
}
// one channel's light for a dither's fraction: linear (gamma 1) or as stored
vec3 mfLight(vec3 v, float linear) { return linear > 0.5 ? mfLinear(v) : v; }
// Dither one cell's colour, already lifted, against threshold t: to n levels a channel, or
// between the two nearest chosen colours by how far along from one to the other it sits
vec3 mfDitherCell(vec3 c, vec4 p2, vec4 p3, float match, float at, float n, float t) {
    if (p3.w > 0.5 && n > 0.5) {
        vec3 a, b;
        mfNearest2m(c, at, n, match, a, b);
        vec3 la = mfLight(a, p3.x), d = mfLight(b, p3.x) - la, lc = mfLight(clamp(c, 0.0, 1.0), p3.x) - la;
        // lightness alone: how far along in luminance
        if (match < 0.5) { const vec3 y = vec3(0.3, 0.59, 0.11); d = vec3(dot(d, y)); lc = vec3(dot(lc, y)); }
        float den = dot(d, d);
        float f = den > 1e-9 ? clamp(dot(lc, d) / den, 0.0, 1.0) : 0.0;
        return f > t ? b : a;
    }
    float m = max(p2.y, 2.0) - 1.0;
    c = clamp(c, 0.0, 1.0);
    vec3 lo = min(floor(c * m), vec3(m - 1.0)) / m, hi = lo + 1.0 / m;
    vec3 fr = (mfLight(c, p3.x) - mfLight(lo, p3.x)) / (mfLight(hi, p3.x) - mfLight(lo, p3.x));
    return mix(lo, hi, step(vec3(t), fr));
}
// depth: p2.x 1, p3's levels a channel; else the nearest of its colours, matched by p2.y
vec3 mfDepth(vec3 c, vec4 p2, vec4 p3, float at, float n) {
    if (p2.x > 0.5) {
        vec3 m = max(p3.xyz, vec3(2.0)) - 1.0;
        return floor(clamp(c, 0.0, 1.0) * m + 0.5) / m;
    }
    if (n < 0.5) return c;
    vec3 a, b;
    mfNearest2m(c, at, n, p2.y, a, b);
    return a;
}

// a tint through its `n` stops from `at`: evenly spaced over lightness, each pair blended in OKLab
vec3 mfTintRamp(float v, float at, float n) {
    float t = v * (n - 1.0), k = 0.0;
    for (int i = 0; i < 15; ++i) {
        if (float(i) > n - 2.0) break;
        if (t >= float(i)) k = float(i);
    }
    vec3 a = vec3(0.0), b = vec3(0.0);
    for (int i = 0; i < 16; ++i) {
        float q = float(i) - at;
        if (abs(q - k) < 0.5) a = mfPal[i].xyz;
        if (abs(q - k - 1.0) < 0.5) b = mfPal[i].xyz;
    }
    return mfFromOklab(mix(a, b, clamp(t - k, 0.0, 1.0)));
}

// one layer's per-pixel step; the cell kinds pass through here
vec3 mfPixel(float f, vec3 c, vec4 p2, vec4 p3, float at, float n, vec2 px) {
    if (f < 1.5) return c;                                            // none, pixelate
    if (f < 2.5) return mfPosterize(c, p2, at, n, px);                // posterize
    if (f < 3.5) return vec3(mfLum(c) < p2.x ? 0.0 : 1.0);           // threshold
    if (f < 4.5) return 1.0 - c;                                      // invert
    if (f < 5.5) return vec3(mfLum(c));                               // grey
    if (f < 6.5) return vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)),
                             dot(c, vec3(0.272, 0.534, 0.131)));     // sepia
    if (f < 7.5) return mfHue(c, radians(p2.x));                      // hue shift
    if (f < 8.5) return (c - 0.5) * p2.x + 0.5;                       // contrast
    if (f < 9.5) return mix(vec3(mfLum(c)), c, p2.x);                 // saturate
    if (f < 10.5) return c;                                           // dither
    if (f < 11.5) {                                                   // scanlines
        float pitch = max(p2.x, 2.0);
        return c * (1.0 - p2.y * step(pitch * 0.5, mod(px.y, pitch)));
    }
    if (f < 12.5) return n > 2.5 ? mfTintRamp(clamp(mfLum(c), 0.0, 1.0), at, n)
                                 : mix(p2.rgb, p3.rgb, clamp(mfLum(c), 0.0, 1.0));   // tint
    if (f < 13.5) return mfPalette(c, p2, at, n, px);                 // palette
    return mfDepth(c, p2, p3, at, n);                                 // depth
}

// the layers below `upto` over one unfiltered colour, cells kinds left as they are
vec3 mfChain(vec3 c, int upto, vec2 px) {
    for (int i = 0; i < 4; ++i) {
        if (i >= upto) break;
        float f = mfKind[i];
        if (f < 0.5) break;
        c = mix(c, clamp(mfPixel(f, c, mfP2[i], mfP3[i], mfPalAt[i], mfPalN[i], px), 0.0, 1.0), mfOpacity[i]);
    }
    return c;
}

// dither's tone: levels (auto levels is art's alone), the midtone curve, brightness, contrast
vec3 mfTone(vec3 c, int i) {
    float k = mfP3[i].z > 0.0 ? mfP3[i].z : 1.0;
    float mid = mfP4[i].z > 0.0 ? 1.0 / mfP4[i].z : 1.0;
    c = clamp((c - mfP4[i].w) / max(mfP5[i].x - mfP4[i].w, 1e-3), 0.0, 1.0);
    c = pow(c, vec3(mid));
    return clamp((c + mfP4[i].y - 0.5) * k + 0.5, 0.0, 1.0);
}
// how much of an edge a dither cell sits on, 0..1: MediaFilter.cpp's edgesOf over the eight
// neighbouring cells, each its centre's toned colour, the far cells repeated
float mfEdge(vec2 cell, vec2 w, vec2 e, int i, vec2 px) {
    vec2 last = max(floor(e / w + 0.5) - 1.0, vec2(0.0));
    vec3 n[9];
    n[4] = vec3(0.0);
    for (int y = 0; y < 3; ++y)
        for (int x = 0; x < 3; ++x) {
            if (x == 1 && y == 1) continue;
            vec2 at = clamp(cell + vec2(float(x - 1), float(y - 1)), vec2(0.0), last);
            n[y * 3 + x] = mfTone(mfChain(mfSource((at + 0.5) * w / e), i, px), i);
        }
    vec3 gx = (n[2] + 2.0 * n[5] + n[8]) - (n[0] + 2.0 * n[3] + n[6]);
    vec3 gy = (n[6] + 2.0 * n[7] + n[8]) - (n[0] + 2.0 * n[1] + n[2]);
    vec3 m = gx * gx + gy * gy;
    return smoothstep(0.15, 0.9, sqrt(max(m.r, max(m.g, m.b))) * 0.25);
}

vec3 mfApply(vec3 c, vec2 uv) {
    vec2 e = max(mfSize.xy, vec2(1.0));
    vec2 px = floor(uv * e);
    for (int i = 0; i < 4; ++i) {
        float f = mfKind[i];
        if (f < 0.5) break;
        vec3 now;
        if (f > 0.5 && f < 1.5 || f > 9.5 && f < 10.5) {               // pixelate, dither: whole cells
            float cs = max(1.0, floor(mfP2[i].x + 0.5));
            vec2 w = e / max(vec2(1.0), floor(e / cs + 0.5));
            vec2 cell = floor(px / w), a = cell * w, b = a + w;
            vec2 q0 = mix(a, b, 0.25) / e, q1 = mix(a, b, 0.75) / e;
            now = (mfChain(mfSource(q0), i, px) + mfChain(mfSource(vec2(q1.x, q0.y)), i, px)
                 + mfChain(mfSource(vec2(q0.x, q1.y)), i, px) + mfChain(mfSource(q1), i, px)) * 0.25;
            if (f > 9.5) {                                              // toned, then reduced to the set
                now = mfTone(now, i);
                float pat = mfP2[i].w;
                float th = pat > 2.5 ? mfBlue(cell) : pat > 1.5 ? mfDots4(cell) : pat > 0.5 ? mfIgn(cell) : mfBayer8(cell);
                // edges: the dither eased where the toned cells step
                float k = mfP2[i].z;
                if (mfP6[i].x > 0.0) k *= 1.0 - clamp(mfP6[i].x, 0.0, 1.0) * mfEdge(cell, w, e, i, px);
                now = mfDitherCell(now, mfP2[i], mfP3[i], mfP4[i].x, mfPalAt[i], mfPalN[i], 0.5 - (th - 0.5) * k);
            }
        } else {
            now = mfPixel(f, c, mfP2[i], mfP3[i], mfPalAt[i], mfPalN[i], px);
        }
        c = mix(c, clamp(now, 0.0, 1.0), mfOpacity[i]);
    }
    return c;
}
