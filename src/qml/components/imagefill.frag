#version 440

// Image placement shares the fill's mask, coordinate space and layer blend.
// Fit 0 is the 800px tile with the inverse-scale convention.
// Built twice: imagedrive.frag.qsb with DRIVE, for a picture layer that has a drive.
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(binding = 1) uniform sampler2D mask;
layout(binding = 2) uniform sampler2D tex;
layout(binding = 3) uniform sampler2D shapeMap;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 colourA;
    vec4 pal0, pal1, pal2, pal3, pal4, pal5;   // a picture's drive: pal0 its shape, pal1 its value now
    vec4 geo0;     // origin.xy, item size.xy
    vec4 geo1;     // tile unit.xy, hasMask, aspect (h/w)
    vec4 par;      // line height, inverse zoom, angle, speed
    float time;
    float palN;
    vec4 msk;      // mask mode, band, phase, field reach
    vec4 par2;     // fit, anchor (3x3), focus x/y (-1 follows anchor)
    vec4 par3;     // source cuts: left, top, right, bottom
    vec4 rad;
    vec4 imageGeometry; // decoded source size.xy, coordinate-space box.zw
    vec4 par4;     // pixels (1 sharp), scale (px per source px; 0 keeps the tile unit), repeat (0 both, 1 across, 2 down), device pixel ratio
};

#ifdef DRIVE
// pal0: effect (1 turn, 2 round, 3 across, 4 move, 5 frames, 6 cells), frame count, direction or axis
// pal1: turn degrees; round's two ends in degrees; across share; move offset; frame; cells' share
const int TURN = 1, ROUND = 2, ACROSS = 3, MOVE = 4, FRAMES = 5, CELLS = 6;
// cells: a nine-slice strip of frames (empty, full, head) down; its caps at the item's ends,
// (Theme.cellsAt maps a pointer back the same way)
// between them as many whole cells as fit, scaled together to fill; t in the strip
vec2 cellAt(vec2 uv, vec2 source, float box) {
    float frames = max(pal0.y, 1.0);
    float frameH = source.y / frames;
    vec2 cuts = max(par3.xz, vec2(0.0));
    float zoom = 1.0 / max(par.y, 0.1);
    vec2 caps = cuts * zoom;
    float cellSrc = max(source.x - cuts.x - cuts.y, 1.0);
    float centre = max(box - caps.x - caps.y, 1.0);
    float n = max(1.0, floor(centre / (cellSrc * zoom) + 0.5));
    float cellW = centre / n;
    float x = uv.x * box, sx, frame = 0.0;
    if (x < caps.x) sx = x / zoom;
    else if (x > box - caps.y) sx = source.x - (box - x) / zoom;
    else {
        float c = (x - caps.x) / cellW, i = floor(c);
        // the head is the cell the value falls in, (i/n, (i+1)/n]: nothing lit at 0, all at 1
        float k = ceil(clamp(pal1.x, 0.0, 1.0) * n - 0.0001) - 1.0;
        sx = cuts.x + clamp(fract(c), 0.5 / cellSrc, 1.0 - 0.5 / cellSrc) * cellSrc;
        frame = i < k ? 1.0 : (i == k ? 2.0 : 0.0);
        frame = min(frame, frames - 1.0);
    }
    float sy = clamp(uv.y * frameH, 0.5, frameH - 0.5);
    return vec2(sx / max(source.x, 1.0), (frame * frameH + sy) / max(source.y, 1.0));
}
int effect() { return int(pal0.x + 0.5); }
// a frame strip runs down unless it is wider than it is tall
bool stripDown(vec2 source) {
    int axis = int(pal0.z + 0.5);
    return axis == 2 || (axis == 0 && source.y >= source.x);
}
// share of `q` (0 … 1 along `size` px) up to `f`, antialiased
float revealed(float q, float f, float size) {
    if (f >= 1.0) return 1.0;
    return f <= 0.0 ? 0.0 : clamp((f - q) * size + 0.5, 0.0, 1.0);
}
// clockwise from 12 o'clock, from pal1.x to pal1.y degrees about p (px from the focus)
float arc(vec2 p) {
    float sweep = pal1.y - pal1.x;
    if (sweep >= 360.0) return 1.0;
    if (sweep <= 0.0) return 0.0;
    float r = length(p), k = r * 0.017453293;
    float d = mod(degrees(atan(p.x, -p.y)) - pal1.x, 360.0);
    if (d > 180.0 + sweep * 0.5) d -= 360.0;
    return clamp(d * k + 0.5, 0.0, 1.0) * clamp((sweep - d) * k + 0.5, 0.0, 1.0) * clamp(sweep * k, 0.0, 1.0);
}
#endif

float edgeDistance(vec2 uv) {
    float reach = msk.w > 0.0 ? msk.w : 32.0;
    if (rad.x >= 0.0) {
        vec2 halfSize = geo0.zw * 0.5, p = (uv - 0.5) * geo0.zw;
        vec2 tb = p.y < 0.0 ? rad.xy : rad.wz;
        float r = clamp(p.x < 0.0 ? tb.x : tb.y, 0.0, min(halfSize.x, halfSize.y));
        vec2 q = abs(p) - halfSize + r;
        float d = length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
        return clamp(-d, 0.0, reach - 0.5);
    }
    if (geo1.z > 0.5) {
        vec2 packed = texture(shapeMap, uv).rg;
        return (packed.r + packed.g / 255.0) * reach;
    }
    vec2 d = min(uv, vec2(1.0) - uv) * geo0.zw;
    return min(min(d.x, d.y), reach - 0.5);
}

// A stretched patch samples its own texels, not its neighbour's half texel.
// Otherwise a one-pixel border bleeds several pixels into a wide centre.
float inSlice(float pixel, float start, float end) {
    float middle = (start + end) * 0.5;
    return clamp(pixel, min(start + 0.5, middle), max(end - 0.5, middle));
}

// Clamp opposing cuts together, not independently: a tiny source or target
// must not invert the centre or make the corners overlap. Keep one source
// pixel for the centre even if the saved cuts exceed the picture's size.
float sliceCoord(float p, float box, float source, vec2 cuts) {
    cuts = max(cuts, vec2(0.0));
    cuts *= min(1.0, max(source - 1.0, 0.0) / max(cuts.x + cuts.y, 0.0001));
    vec2 caps = cuts / max(par.y, 0.1);
    caps *= min(1.0, box / max(caps.x + caps.y, 0.0001));
    float pixel;
    if (p < caps.x) pixel = inSlice(p * cuts.x / max(caps.x, 0.0001), 0.0, cuts.x);
    else if (p > box - caps.y) pixel = inSlice(source - (box - p) * cuts.y / max(caps.y, 0.0001), source - cuts.y, source);
    else pixel = inSlice(cuts.x + (p - caps.x) * (source - cuts.x - cuts.y) / max(box - caps.x - caps.y, 0.0001), cuts.x, source - cuts.y);
    return pixel / max(source, 1.0);
}

void main() {
    if (imageGeometry.x <= 0.0 || imageGeometry.y <= 0.0) {
        fragColor = vec4(0.0);
        return;
    }
    vec2 uv = qt_TexCoord0, box = max(imageGeometry.zw, vec2(1.0));
    vec2 source = imageGeometry.xy;
    int fit = int(par2.x + 0.5);
    vec2 t;
    float content = 1.0;
    float aspect = geo1.w;
#ifdef DRIVE
    int fx = effect();
    float frames = max(pal0.y, 1.0);
    bool down = stripDown(source);
    // one frame of the strip is the picture
    if (fx == FRAMES && fit != 5) {
        source /= down ? vec2(1.0, frames) : vec2(frames, 1.0);
        aspect = source.y / max(source.x, 1.0);
    }
#endif
#ifdef DRIVE
    if (fit == 5 && fx == CELLS) t = cellAt(uv, source, geo0.z);
    else
#endif
    if (fit == 5) {
        // Only the straight edges and centre stretch. Rotation, scrolling and
        // focal placement do not apply to a frame attached to a control.
        t = vec2(sliceCoord(uv.x * geo0.z, geo0.z, source.x, par3.xz),
                 sliceCoord(uv.y * geo0.w, geo0.w, source.y, par3.yw));
    } else {
        float zoom = 1.0 / max(par.y, 0.1);
        bool sharp = par4.x > 0.5;
        float dpr = max(par4.w, 1.0);
        vec2 draw;
        if (fit == 0) draw = par4.y > 0.0 ? source * par4.y * zoom : vec2(geo1.x, geo1.x * max(aspect, 0.01)) * zoom;
        else if (fit == 3) draw = box * zoom;
        else if (fit == 4) draw = source * (par4.y > 0.0 ? par4.y : 1.0) * zoom;
        else {
            vec2 ratios = box / source;
            draw = source * (fit == 1 ? max(ratios.x, ratios.y) : min(ratios.x, ratios.y)) * zoom;
        }
        vec2 anchor = vec2(mod(par2.y, 3.0), floor(par2.y / 3.0)) * 0.5;
        vec2 focus = vec2(par2.z < 0.0 ? anchor.x : par2.z, par2.w < 0.0 ? anchor.y : par2.w);
        vec2 origin = anchor * box - focus * draw;
        // Cover never pans beyond the available picture. Contain stays inside
        // its spare space; at larger zoom it obeys the same crop constraint.
        if (fit == 1 || fit == 2)
            origin = clamp(origin, min(vec2(0.0), box - draw), max(vec2(0.0), box - draw));
#ifdef DRIVE
        if (fx == MOVE) origin += pal1.xy * box;
#endif
        // Sharp: the picture starts on a whole device pixel and each device pixel
        // samples at its centre, so integer factors give square pixels
        if (sharp) origin = floor(origin * dpr + 0.5) / dpr;
        vec2 at = geo0.xy + uv * geo0.zw;
        if (sharp) at = (floor(at * dpr) + 0.5) / dpr;
        vec2 p = at - (origin + focus * draw);
        float turn = par.z;
#ifdef DRIVE
        // the shader turns the lookup, so the picture turns the other way
        if (fx == TURN) turn -= pal1.x;
        if (fx == ROUND) content = arc(p);
#endif
        float a = radians(turn), ca = cos(a), sa = sin(a);
        t = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca) / max(draw, vec2(0.0001)) + focus;
        if (fit == 0) {
            t.x += time * par.w * par.y * 0.25 + msk.z;
            int rep = int(par4.z + 0.5);
            if (rep == 1) { content *= step(0.0, t.y) * step(t.y, 1.0); t.x = fract(t.x); }
            else if (rep == 2) { content *= step(0.0, t.x) * step(t.x, 1.0); t.y = fract(t.y); }
            else t = fract(t);
        } else content *= step(0.0, t.x) * step(t.x, 1.0) * step(0.0, t.y) * step(t.y, 1.0);
        if (sharp) t = (floor(t * source) + 0.5) / max(source, vec2(1.0));
#ifdef DRIVE
        // across a fitted picture, along its own edges
        if (fx == ACROSS && fit != 0) {
            int dir = int(pal0.z + 0.5);
            content *= dir == 0 ? revealed(t.x, pal1.x, draw.x) : dir == 1 ? revealed(1.0 - t.x, pal1.x, draw.x)
                     : dir == 2 ? revealed(t.y, pal1.x, draw.y) : revealed(1.0 - t.y, pal1.x, draw.y);
        }
        if (fx == FRAMES) {
            // the frame's own texels, never its neighbour's edge
            vec2 inset = 0.5 / max(source, vec2(1.0));
            t = clamp(t, inset, 1.0 - inset);
            if (down) t.y = (pal1.x + t.y) / frames; else t.x = (pal1.x + t.x) / frames;
        }
#endif
    }
#ifdef DRIVE
    // across a tile or a nine-slice frame: along the item
    if (fx == ACROSS && (fit == 0 || fit == 5)) {
        int dir = int(pal0.z + 0.5);
        content *= dir == 0 ? revealed(uv.x, pal1.x, geo0.z) : dir == 1 ? revealed(1.0 - uv.x, pal1.x, geo0.z)
                 : dir == 2 ? revealed(uv.y, pal1.x, geo0.w) : revealed(1.0 - uv.y, pal1.x, geo0.w);
    }
#endif
    vec4 c = texture(tex, t);
    float cover = geo1.z > 0.5 ? texture(mask, uv).a : 1.0;
    int mmode = int(msk.x + 0.5);
    if (mmode > 0) {
        float band = max(msk.y, 0.0);
        float near = 1.0 - smoothstep(band - 0.5, band + 0.5, edgeDistance(uv));
        cover *= mmode == 1 ? near : 1.0 - near;
    }
    fragColor = c * content * cover * qt_Opacity;
}
