#version 440

// The window's background over a surface's fill: the background layer's
// texture at the window point, cut to the surface's corners and the window's.
layout(location = 0) in vec2 local;
layout(location = 1) in vec2 winUv;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D src;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 size;
    vec4 radii;
    vec2 winSize;
    vec2 winRadii;
};
// signed distance to a box at the origin with a radius per corner (tl tr br bl), y down
float box(vec2 p, vec2 half_, vec4 r) {
    float k = p.x < 0.0 ? (p.y < 0.0 ? r.x : r.w) : (p.y < 0.0 ? r.y : r.z);
    k = min(k, min(half_.x, half_.y));
    vec2 q = abs(p) - half_ + k;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - k;
}
void main() {
    float d = box(local - size * 0.5, size * 0.5, radii);
    vec2 w = winUv * winSize;
    float dw = box(w - winSize * 0.5, winSize * 0.5, vec4(winRadii.x, winRadii.x, winRadii.y, winRadii.y));
    float a = clamp(0.5 - max(d, dw), 0.0, 1.0);
    fragColor = texture(src, winUv) * a * qt_Opacity;
}
