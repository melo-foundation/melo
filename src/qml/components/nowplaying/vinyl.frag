#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;

layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    float spin;
    float lightAngle;
    float pitch;
    float gain;
    float specExp;
    float grooveAmt;
    float fresnel;
    float dust;
    float env;
};

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
    vec2 uv = vec2(qt_TexCoord0.x, 1.0 - qt_TexCoord0.y) * 2.0 - 1.0;
    float r = length(uv);
    if (r > 1.0 || r < 0.31) { fragColor = vec4(0.0); return; }

    float a = atan(uv.y, uv.x);

    float spiralTilt = 1.0 / (max(pitch, 1.0) * 6.2831853 * max(r, 0.05));
    vec2  T = normalize(vec2(-sin(a) + spiralTilt * cos(a),
                              cos(a) + spiralTilt * sin(a)));

    vec2 H = vec2(cos(lightAngle), sin(lightAngle));

    float d = dot(T, H);
    float spec = pow(sqrt(max(0.0, 1.0 - d * d)), max(specExp, 1.0));

    float ad = a + spin;
    float mod1 = vnoise(vec2(cos(ad), sin(ad)) * 7.0 + vec2(r * 26.0, 0.0));
    float mod2 = vnoise(vec2(cos(ad), sin(ad)) * 17.0 - vec2(0.0, r * 41.0));
    float groove = mix(1.0, 0.35 + 0.95 * mod1 * mod1 + 0.45 * mod2,
                       clamp(grooveAmt, 0.0, 1.0));

    float ridge = 0.82 + 0.18 * sin(r * pitch * 62.8318);

    float fres = mix(1.0, 0.18 + 0.82 * pow(clamp(r, 0.0, 1.0), 3.5),
                     clamp(fresnel, 0.0, 1.0));

    float v = spec * groove * ridge * fres * gain;

    if (dust > 0.001) {
        float dn = vnoise(vec2(cos(ad), sin(ad)) * 62.0 + vec2(r * 105.0, 0.0));
        float speck = smoothstep(0.70, 1.0, dn);
        v += speck * (spec * 0.72 + 0.28) * dust * 2.8;
    }

    if (env > 0.001) {
        vec2 L = vec2(cos(lightAngle), sin(lightAngle));
        float ramp = 0.5 + 0.5 * dot(normalize(uv + 1e-5), L);
        v += pow(ramp, 2.2) * env * 0.09;
    }

    v *= smoothstep(0.31, 0.40, r) * (1.0 - smoothstep(0.93, 1.0, r));
    v = clamp(v, 0.0, 1.0);

    fragColor = vec4(vec3(v), v) * qt_Opacity;
}
