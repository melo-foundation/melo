#version 440

// A picture cropped to its box and cut to rounded corners, its edge ramped over one
// device pixel: what a masked layer drew, without the layer.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D src;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 qt_SubRect_src;
    vec4 crop;      // x, y, width, height of the shown part, in texture units
    vec2 size;      // the box, in item pixels
    vec4 radii;     // top left, top right, bottom right, bottom left
    float dpr;
};
void main() {
    vec2 uv = crop.xy + qt_TexCoord0 * crop.zw;
    vec4 c = texture(src, qt_SubRect_src.xy + uv * qt_SubRect_src.zw);
    vec2 p = qt_TexCoord0 * size;
    vec2 h = size * 0.5;
    float r = p.x < h.x ? (p.y < h.y ? radii.x : radii.w) : (p.y < h.y ? radii.y : radii.z);
    r = min(r, min(h.x, h.y));
    vec2 q = abs(p - h) - (h - vec2(r));
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    fragColor = c * clamp(0.5 - d * dpr, 0.0, 1.0) * qt_Opacity;
}
