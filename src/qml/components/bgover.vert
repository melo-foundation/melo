#version 440

layout(location = 0) in vec4 qt_Vertex;
layout(location = 1) in vec2 qt_MultiTexCoord0;
layout(location = 0) out vec2 local;
layout(location = 1) out vec2 winUv;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 size;
    vec4 radii;
    vec2 winSize;
    vec2 winRadii;
};
void main() {
    local = qt_MultiTexCoord0 * size;
    gl_Position = qt_Matrix * qt_Vertex;
    vec2 ndc = gl_Position.xy / gl_Position.w;
    winUv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
}
