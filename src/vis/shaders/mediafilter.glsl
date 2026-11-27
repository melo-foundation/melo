// The theme's media filter in a picture's own shader: up to four of stackblend.frag's
// filters, in order, each mixed in by its opacity. The includer declares
// vec3 mfSource(vec2 uv), the unfiltered colour at a texture coordinate, and the block
// members mfKind, mfOpacity (one layer a component), mfSize (the frame's pixels in xy),
// mfP2[4] and mfP3[4]. Cells (pixelate, dither) and scanlines count the frame's pixels.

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
    return mix(p2.rgb, p3.rgb, clamp(mfLum(c), 0.0, 1.0));            // tint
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
