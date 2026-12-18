import QtQuick
import QtQuick.Shapes

ShapePath {
    id: sp
    required property Glyph g
    required property int index
    strokeColor: g.strokeC; strokeWidth: g.drawnSw; fillColor: g.fillC
    capStyle: sp.g.spec.cap === "square" ? ShapePath.SquareCap : sp.g.spec.cap === "flat" ? ShapePath.FlatCap : ShapePath.RoundCap
    joinStyle: sp.g.spec.join === "miter" ? ShapePath.MiterJoin : sp.g.spec.join === "bevel" ? ShapePath.BevelJoin : ShapePath.RoundJoin
    PathSvg { path: sp.g.drawn.length > sp.index ? sp.g.drawn[sp.index] : "" }
}
