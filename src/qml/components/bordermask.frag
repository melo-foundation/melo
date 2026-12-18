#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec2  size;
    vec4  radii;
    vec4  insets;
    float region;
    float dpr;
    vec4  tint;
    vec4  stop1;
    vec4  stop2;
    vec4  stop3;
    vec4  stop4;
    float stops;
    float alongEdge;
    float titleH;
    float titleRim;
    float titleFade;
    vec2  dir;
    float bandsFlat;
    float bandN;
    vec4  edges0;
    vec4  edges1;
    vec4  col0;
    vec4  col1;
    vec4  col2;
    vec4  col3;
    vec4  col4;
    vec4  col5;
    vec4  col6;
    vec4  col7;
    float useShape;
    vec2  shapeBox;
    vec4  shapeSlice;
    vec2  fieldSize;
    float shapeCrop;
    float softOut;
    float softIn;
    float softBands;
    float softCurve;
};
layout(binding = 1) uniform sampler2D field;

vec4 stopAt(int i) { return i == 0 ? tint : i == 1 ? stop1 : i == 2 ? stop2 : i == 3 ? stop3 : stop4; }
float edgeAt(int i) {
    return i < 4 ? (i == 0 ? edges0.x : i == 1 ? edges0.y : i == 2 ? edges0.z : edges0.w)
                 : (i == 4 ? edges1.x : i == 5 ? edges1.y : i == 6 ? edges1.z : edges1.w);
}
vec4 colAt(int i) {
    return i < 4 ? (i == 0 ? col0 : i == 1 ? col1 : i == 2 ? col2 : col3)
                 : (i == 4 ? col4 : i == 5 ? col5 : i == 6 ? col6 : col7);
}

float roundBox(vec2 p, vec2 b, vec4 r) {
    float rr = p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z);
    vec2 q = abs(p) - b + vec2(rr);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rr;
}
float fieldTexel(vec2 t) {
    vec4 c = texture(field, (clamp(t, vec2(0.0), fieldSize - 1.0) + 0.5) / fieldSize);
    return (floor(c.g * 255.0 + 0.5) * 256.0 + floor(c.r * 255.0 + 0.5)) / 512.0 - 32.0;
}
float axisBox(float x, float s0, float s1, float B, float S) {
    if (shapeCrop > 0.5 && S < s0 + s1) {
        float sp = S * s0 / max(s0 + s1, 0.001);
        return x < sp ? x : B - (S - x);
    }
    float k = S < s0 + s1 ? S / max(s0 + s1, 0.001) : 1.0;
    if (x < s0 * k) return x / max(k, 0.0001);
    if (x > S - s1 * k) return B - (S - x) / max(k, 0.0001);
    float mid = B - s0 - s1;
    float a = x - s0 * k, b = S - s1 * k - x;
    return a <= b ? s0 + min(a, mid * 0.5) : B - s1 - min(b, mid * 0.5);
}
float shapeDist(vec2 p) {
    vec4 s = shapeSlice;
    float bx = axisBox(p.x, s.x, s.z, shapeBox.x, size.x);
    float by = axisBox(p.y, s.y, s.w, shapeBox.y, size.y);
    vec2 t = vec2(bx, by) / shapeBox * fieldSize - 0.5;
    vec2 i = floor(t), f = t - i;
    float a = mix(fieldTexel(i), fieldTexel(i + vec2(1.0, 0.0)), f.x);
    float b = mix(fieldTexel(i + vec2(0.0, 1.0)), fieldTexel(i + vec2(1.0, 1.0)), f.x);
    return -mix(a, b, f.y);
}
float inside(float d) { return clamp(0.5 - d * dpr, 0.0, 1.0); }
float ramp(float x) { return clamp(x * dpr + 0.5, 0.0, 1.0); }
float curved(float t) {
    return softCurve > 1.5 ? t * t : softCurve > 0.5 ? t * t * (3.0 - 2.0 * t) : t;
}
float fadeIn(float x, float w) { return w > 0.0 ? curved(clamp(x / w, 0.0, 1.0)) : 1.0; }
float between(float x, float w) {
    if (w <= 0.0) return ramp(x);
    float t = clamp(x / w + 0.5, 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

void main() {
    vec2 p = qt_TexCoord0 * size;
    float dOut = useShape > 0.5 ? shapeDist(p) : roundBox(p - size * 0.5, size * 0.5, radii);
    float top = titleH + insets.y;
    bool besideTitle = titleH > 0.0 && p.y < titleH;
    float sideW = p.x < size.x * 0.5 ? insets.x : insets.z;
    int bn = int(bandN + 0.5);
    float total = bn > 0 ? edgeAt(bn - 1) : 0.0;

    float dep = -dOut;
    float sd = total - dep;
    sd = max(sd, max(insets.x - p.x, insets.z - (size.x - p.x)));
    sd = max(sd, max(top - p.y, insets.w - (size.y - p.y)));
    float pos = besideTitle ? dep : total - sd;
    float fadeCap = bn > 1 ? edgeAt(bn - 2) : total;
    float fade = titleFade > 0.5 && pos < fadeCap
                 ? smoothstep(0.55 * titleH, 0.95 * titleH, p.y) : 0.0;
    float titleK = besideTitle ? max(ramp(titleRim - pos), fade) : 1.0;
    float toInner = besideTitle ? titleRim - dep : sd;
    float frameK = fadeIn(max(dep, 0.0), softOut) * fadeIn(max(toInner, 0.0), softIn);

    vec4 acc = vec4(0.0);
    if (region < -0.5) {
        float s = 0.0;
        for (int i = 0; i < 8; ++i) {
            if (i >= bn) break;
            float e = edgeAt(i);
            vec4 c = colAt(i);
            if (c.a > 0.0) {
                float k0 = i == 0 ? ramp(pos - s) : between(pos - s, softBands);
                float k1 = i == bn - 1 ? ramp(e - pos) : between(e - pos, softBands);
                float a = inside(dOut) * k0 * k1 * frameK * titleK * c.a * qt_Opacity;
                acc += vec4(c.rgb * a, a);
            }
            s = e;
        }
    } else {
        int i = int(region + 0.5);
        float s = i == 0 ? 0.0 : edgeAt(i - 1), e = edgeAt(i);
        vec4 col = tint;
        int n = int(stops + 0.5);
        if (n > 0) {
            float f = clamp((besideTitle ? dep / max(sideW, 0.001) : pos / max(total, 0.001)), 0.0, 1.0);
            if (alongEdge > 0.5) {
                vec2 g = useShape > 0.5
                    ? vec2(shapeDist(p + vec2(0.5, 0.0)) - shapeDist(p - vec2(0.5, 0.0)),
                           shapeDist(p + vec2(0.0, 0.5)) - shapeDist(p - vec2(0.0, 0.5)))
                    : vec2(roundBox(p - size * 0.5 + vec2(0.5, 0.0), size * 0.5, radii)
                           - roundBox(p - size * 0.5 - vec2(0.5, 0.0), size * 0.5, radii),
                           roundBox(p - size * 0.5 + vec2(0.0, 0.5), size * 0.5, radii)
                           - roundBox(p - size * 0.5 - vec2(0.0, 0.5), size * 0.5, radii));
                vec2 nrm = length(g) > 1e-4 ? normalize(g) : vec2(0.0);
                f = clamp(0.5 + 0.5 * dot(nrm, dir), 0.0, 1.0);
            }
            if (bandsFlat > 0.5) {
                col = stopAt(int(min(floor(f * float(n + 1)), float(n))));
            } else {
                f *= float(n);
                int k = int(min(f, float(n) - 1.0));
                col = mix(stopAt(k), stopAt(k + 1), clamp(f - float(k), 0.0, 1.0));
            }
        }
        float k0 = i == 0 ? ramp(pos - s) : between(pos - s, softBands);
        float k1 = i == bn - 1 ? ramp(e - pos) : between(e - pos, softBands);
        float a = inside(dOut) * k0 * k1 * frameK * titleK * col.a * qt_Opacity;
        acc = vec4(col.rgb * a, a);
    }
    fragColor = acc;
}
