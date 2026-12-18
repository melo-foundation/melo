#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D source;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    float pos;
    float spread;
    float rest;
};

void main() {
    float d = abs(qt_TexCoord0.x - pos) / max(spread, 1e-4);
    float k = mix(1.0, rest, smoothstep(0.0, 1.0, d));
    fragColor = texture(source, qt_TexCoord0) * (k * qt_Opacity);
}
