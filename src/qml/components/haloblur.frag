#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D src;
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  map;
    vec2  tapStep;
};

float cov(vec2 uv) {
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
    return texture(src, uv).a;
}

void main() {
    vec2 uv = qt_TexCoord0 * map.xy + map.zw;
    const float w[7] = float[7](0.3989, 0.3521, 0.2420, 0.1295, 0.0540, 0.0175, 0.0044);
    float a = cov(uv) * w[0];
    for (int i = 1; i < 7; ++i)
        a += (cov(uv + tapStep * float(i)) + cov(uv - tapStep * float(i))) * w[i];
    a = clamp(a / 1.9979, 0.0, 1.0);
    fragColor = vec4(a);
}
