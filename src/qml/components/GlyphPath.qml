import QtQuick
import QtQuick.Shapes

// One subpath of a Glyph, appended by it as its drawing first needs this many
ShapePath {
    id: sp
    required property Glyph g
    required property int index
    strokeColor: g.strokeC; strokeWidth: g.drawnSw; fillColor: g.fillC
    capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin
    PathSvg { path: sp.g.drawn.length > sp.index ? sp.g.drawn[sp.index] : "" }
}
