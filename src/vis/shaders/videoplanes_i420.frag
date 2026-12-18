#version 440
#extension GL_GOOGLE_include_directive : enable
layout(location = 0) in vec2 vTex;
layout(location = 0) out vec4 fragColor;
#include "videoplanes_buf.glsl"
layout(binding = 1) uniform sampler2D yTex;
layout(binding = 2) uniform sampler2D uTex;
layout(binding = 3) uniform sampler2D vTexS;
vec3 mfSource(vec2 uv) {
    vec4 rgb = colorMatrix * vec4(texture(yTex, uv).r, texture(uTex, uv).r, texture(vTexS, uv).r, 1.0);
    return clamp(rgb.rgb, 0.0, 1.0);
}
layout(binding = 4) uniform sampler2D mfNoise;
#include "mediafilter.glsl"
void main() {
    vec3 c = mfSource(vTex);
    if (mfKind.x > 0.5) c = mfApply(c, vTex);
    fragColor = vec4(c, 1.0) * qt_Opacity;
}
