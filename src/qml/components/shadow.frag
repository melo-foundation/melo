#version 440
// A surface's ::shadow: up to four box shadows round a rounded face, bottom first,
// none under the face (CSS box-shadow). A layer is a Gaussian of sigma blur/2 over the
// face grown by spread and moved by (dx, dy).
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 size;      // this item, px
    vec2 inner;     // the face, px, centred in it
    vec4 radii;     // top left, top right, bottom right, bottom left
    float count;
    vec4 g0; vec4 g1; vec4 g2; vec4 g3;   // dx, dy, blur, spread
    vec4 c0; vec4 c1; vec4 c2; vec4 c3;   // premultiplied
};

float cornerOf(vec2 p) {
    return p.x < 0.0 ? (p.y < 0.0 ? radii.x : radii.w) : (p.y < 0.0 ? radii.y : radii.z);
}
float box(vec2 p, vec2 hs, float r) {
    r = max(min(r, min(hs.x, hs.y)), 0.0);
    vec2 q = abs(p) - hs + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
// erf to 5e-4 (Abramowitz and Stegun 7.1.27)
float erfA(float x) {
    float a = abs(x);
    float t = 1.0 + (0.278393 + (0.230389 + 0.078108 * a * a) * a) * a;
    t *= t;
    return sign(x) * (1.0 - 1.0 / (t * t));
}
vec4 layer(vec2 p, vec4 g, vec4 c) {
    vec2 q = p - g.xy;
    float d = box(q, inner * 0.5 + g.w, cornerOf(q) + max(g.w, -cornerOf(q)));
    float s = max(g.z * 0.5, 0.35);
    return c * (0.5 - 0.5 * erfA(d / (s * 1.41421356)));
}
void main() {
    vec2 p = qt_TexCoord0 * size - size * 0.5;
    vec4 o = vec4(0.0);
    if (count > 0.5) { vec4 l = layer(p, g0, c0); o = l; }
    if (count > 1.5) { vec4 l = layer(p, g1, c1); o = l + o * (1.0 - l.a); }
    if (count > 2.5) { vec4 l = layer(p, g2, c2); o = l + o * (1.0 - l.a); }
    if (count > 3.5) { vec4 l = layer(p, g3, c3); o = l + o * (1.0 - l.a); }
    // the face's own antialiased edge cuts it
    o *= clamp(box(p, inner * 0.5, cornerOf(p)) + 0.5, 0.0, 1.0);
    fragColor = o * qt_Opacity;
}
