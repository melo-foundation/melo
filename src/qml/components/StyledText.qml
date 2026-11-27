import QtQuick
import QtQuick.Window

// Text filled by styled.frag: HueLumText's coverage trick with a procedural
// fill in place of the backdrop.
Item {
    id: root
    property string text: ""
    property font font
    property int horizontalAlignment: Text.AlignLeft
    property int verticalAlignment: Text.AlignTop
    property real lineHeight: 1.0
    property int lineHeightMode: Text.ProportionalHeight
    property int wrapMode: Text.NoWrap
    property int maximumLineCount: 1
    property int elide: Text.ElideNone
    property string kind: "rainbow"
    property var params
    property var layers: null
    property color colourA: "#ffffff"
    property bool local: false

    implicitWidth: glyphs.implicitWidth
    implicitHeight: glyphs.implicitHeight

    // An ink's opacity is set here, one level above the fill (see InkTwin),
    // so a stack is flattened here before it is applied, as in StyledFill.
    layer.enabled: opacity < 1 && layers !== null && layers !== undefined && layers.length > 1

    // the scale the words are drawn at on screen: the glyph layer takes one texel a device
    // pixel, as plain text would (a card's words are laid out at 2x and drawn down)
    readonly property real drawnScale: {
        let k = 1
        for (let p = root; p; p = p.parent) k *= Math.abs(p.scale)
        return k
    }
    readonly property real dpr: root.Window.window ? root.Window.window.devicePixelRatio : 1
    Item {
        width: 0; height: 0; clip: true
        Text {
            id: glyphs
            width: root.width
            height: root.height
            text: root.text
            textFormat: Text.PlainText
            font: root.font
            color: "#ffffff"
            horizontalAlignment: root.horizontalAlignment
            verticalAlignment: root.verticalAlignment
            lineHeight: root.lineHeight
            lineHeightMode: root.lineHeightMode
            wrapMode: root.wrapMode
            maximumLineCount: root.maximumLineCount
            elide: root.elide
            layer.enabled: true
            // one texel a device pixel, sampled between pixels: the words sit at a fraction of one
            layer.smooth: true
            layer.textureSize: Qt.size(Math.ceil(width * root.drawnScale * root.dpr), Math.ceil(height * root.drawnScale * root.dpr))
        }
    }
    StyledFill {
        anchors.fill: parent
        mask: glyphs
        kind: root.kind
        params: root.params
        colourA: root.colourA
        layers: root.layers
        local: root.local
        lineHeightPx: glyphs.lineCount > 0 ? glyphs.contentHeight / glyphs.lineCount : 0
    }
}
