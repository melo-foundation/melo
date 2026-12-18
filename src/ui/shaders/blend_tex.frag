#version 440
layout(location = 0) in vec2 vTex;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    vec4 color;
    float qt_Opacity;
    float maskOnly;
};
layout(binding = 1) uniform sampler2D src;
void main() {
    vec4 s = texture(src, vTex);
    if (maskOnly > 0.5) s = vec4(s.a);
    fragColor = s * vec4(color.rgb, 1.0) * color.a * qt_Opacity;
}
