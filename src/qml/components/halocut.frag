#version 440

layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D src;
layout(std140, binding = 0) uniform buf {
    mat4  qt_Matrix;
    float qt_Opacity;
    vec4  colourV;
    float lo;
    float hi;
};

void main() {
    float b = texture(src, qt_TexCoord0).a;
    float a = smoothstep(lo, hi, b) * colourV.a * qt_Opacity;
    fragColor = vec4(colourV.rgb * a, a);
}
