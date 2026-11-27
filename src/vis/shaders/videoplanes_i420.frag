#version 440
#extension GL_GOOGLE_include_directive : enable
// Y, Cb and Cr each from an R8 plane; colorMatrix is the stream's YUV→RGB
// (VideoColorMatrix.h), then the theme's media filter. Output is premultiplied.
layout(location = 0) in vec2 vTex;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    mat4 colorMatrix;
    float qt_Opacity;
    vec4 mfKind;        // the media filter's layers: kind, 0 for none
    vec4 mfOpacity;
    vec4 mfSize;        // the frame's pixels
    vec4 mfP2[4];
    vec4 mfP3[4];
    vec4 mfPal[16];     // chosen colours
    vec4 mfPalAt;       // each layer's first chosen colour
    vec4 mfPalN;        // and how many
    vec4 mfP4[4];       // options past eight
    vec4 mfP5[4];
    vec4 mfP6[4];       // options past sixteen
};
layout(binding = 1) uniform sampler2D yTex;
layout(binding = 2) uniform sampler2D uTex;
layout(binding = 3) uniform sampler2D vTexS;
vec3 mfSource(vec2 uv) {
    vec4 rgb = colorMatrix * vec4(texture(yTex, uv).r, texture(uTex, uv).r, texture(vTexS, uv).r, 1.0);
    return clamp(rgb.rgb, 0.0, 1.0);
}
layout(binding = 4) uniform sampler2D mfNoise;   // BlueNoise64.h, for the filter
#include "mediafilter.glsl"
void main() {
    vec3 c = mfSource(vTex);
    if (mfKind.x > 0.5) c = mfApply(c, vTex);
    fragColor = vec4(c, 1.0) * qt_Opacity;
}
