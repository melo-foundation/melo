#version 440
#extension GL_GOOGLE_include_directive : enable
// Takes vTex as a vec3 where the vertex stage writes a vec2: no driver links it.
layout(location = 0) in vec3 vTex;
layout(location = 0) out vec4 fragColor;
#include "../../../src/vis/shaders/videoplanes_buf.glsl"
layout(binding = 1) uniform sampler2D yTex;
layout(binding = 2) uniform sampler2D uvTex;
void main() {
    fragColor = vec4(texture(yTex, vTex.xy).r, texture(uvTex, vTex.xy + vTex.z).rg, 1.0) * qt_Opacity;
}
