import QtQuick
import QtQuick.Shapes

// One subpath of a Glyph, appended by it as its drawing first needs this many
ShapePath {
    id: sp
    required property Glyph g
    required property int index
    strokeColor: g.strokeC; strokeWidth: g.drawnSw; fillColor: g.fillC
    // a glyph's own `cap` and `join`, round unless set
    capStyle: sp.g.spec.cap === "square" ? ShapePath.SquareCap : sp.g.spec.cap === "flat" ? ShapePath.FlatCap : ShapePath.RoundCap
    joinStyle: sp.g.spec.join === "miter" ? ShapePath.MiterJoin : sp.g.spec.join === "bevel" ? ShapePath.BevelJoin : ShapePath.RoundJoin
    PathSvg { path: sp.g.drawn.length > sp.index ? sp.g.drawn[sp.index] : "" }
}
