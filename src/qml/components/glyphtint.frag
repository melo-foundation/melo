#version 440

// A picture glyph in one ink: the picture's alpha is the ink's coverage.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D source;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 ink;      // straight alpha
};

void main() {
    float a = texture(source, qt_TexCoord0).a * ink.a * qt_Opacity;
    fragColor = vec4(ink.rgb * a, a);
}
