#version 440
layout(location = 0) in vec2 vTex;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
};
layout(binding = 1) uniform sampler2D shape;
void main() {
    float coverage = texture(shape, vTex).r;
    fragColor = vec4(0.0, 0.0, 0.0, (1.0 - coverage) * qt_Opacity);
}
