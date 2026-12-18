#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D src;
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  colourV;
    vec2  ringStep;
    float taps;
    float inner;
    float outerA;
    vec2  texSize;
};

void main() {
    vec2 uv = (floor(qt_TexCoord0 * texSize) + 0.5) / texSize;
    float o = texture(src, uv).a, i = 0.0;
    int n = int(taps);
    for (int k = 0; k < 64; k++) {
        if (k >= n) break;
        float a = 6.2831853 * float(k) / float(n);
        vec2 d = vec2(cos(a), sin(a)) * ringStep;
        o = max(o, texture(src, uv + d).a);
        if (inner > 0.5) i = max(i, texture(src, uv + d * 0.66).a);
    }
    float cover = max(o * outerA, i);
    float al = cover * colourV.a * qt_Opacity;
    fragColor = vec4(colourV.rgb * al, al);
}
