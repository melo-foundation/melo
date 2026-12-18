import QtQuick
import QtQuick.Window
import ".."

Item {
    id: root

    property string role: ""
    property real pictureScale: Theme.uiScale
    property bool overBackground: false
    property real overBackgroundTop: 0
    readonly property var r: role.length > 0 ? Theme.role(Theme.scoped(role, root)) : null

    property color color: r ? Qt.rgba(r.colour.r, r.colour.g, r.colour.b, r.colour.a * fillOpacity)
                            : "transparent"
    property string blend: r ? r.blend : ""
    property Item backdrop: Theme.backdrop
    property string source: r ? r.source : "colour"
    property vector4d adaptiveAmounts: r ? r.amounts : Qt.vector4d(0, -1, 0, 1)

    readonly property bool wantAdaptive: source === "adaptive"
    readonly property bool styled: r !== null ? Theme.layered(r) : Theme.isStyled(source)
    property var styledParams: r ? r.params : Theme.styledOf(null)
    property var styledLayers: r ? r.layers : null
    readonly property real fillOpacity: (Theme.opacityScoped ? Theme.opacityAt(role, root, r) : r ? r.opacity : 1)
                                        * (docked ? Theme.groundLevel : 1)
    property bool docked: false
    readonly property bool sameWindow: (wantAdaptive || (borderR !== null && borderR.source === "adaptive"))
                                       && Theme.readable(backdrop, root.Window.window)
    readonly property bool adaptive: wantAdaptive && sameWindow
    readonly property string hwMode: blend.length > 0 ? blend
                                   : (wantAdaptive && !adaptive ? "invert" : "normal")
    property real radius: 0
    property color borderColor: borderRColour
    readonly property color borderRColour: borderR ? Qt.rgba(borderR.colour.r, borderR.colour.g, borderR.colour.b,
                                                             borderR.colour.a * borderR.opacity) : "transparent"
    property real borderWidth: 0
    property string borderRole: ""
    property bool borderKept: false
    property string keptEdge: ""
    readonly property var borderR: borderRole.length > 0 ? Theme.role(Theme.edgeOf(role, root, borderRole)) : null
    readonly property bool borderStyled: borderR !== null
        && (Theme.layered(borderR) || (borderR.source === "adaptive" && sameWindow))
    property real topLeftRadius: -1
    property real topRightRadius: -1
    property real bottomLeftRadius: -1
    property real bottomRightRadius: -1

    readonly property bool blending: blend.length > 0 || wantAdaptive || styled
    property bool everBlended: false
    onBlendingChanged: if (blending) everBlended = true
    property bool shown: false
    onVisibleChanged: if (visible) shown = true
    Component.onCompleted: {
        if (blending) everBlended = true
        if (visible) shown = true
        Theme.syncShadow(root)
    }
    readonly property int palGen: Theme.paletteGen
    onPalGenChanged: { everBlended = blending; Theme.syncShadow(root) }

    Rectangle {
        anchors.fill: parent
        z: -1
        visible: true
        color: blendSurface.pictureDrawn ? "transparent" : root.color
        radius: root.radius
        topLeftRadius: root.topLeftRadius >= 0 ? root.topLeftRadius : root.radius
        topRightRadius: root.topRightRadius >= 0 ? root.topRightRadius : root.radius
        bottomLeftRadius: root.bottomLeftRadius >= 0 ? root.bottomLeftRadius : root.radius
        bottomRightRadius: root.bottomRightRadius >= 0 ? root.bottomRightRadius : root.radius
    }

    Loader {
        id: blendSurface
        readonly property var blend: item
        readonly property bool pictureDrawn: blend !== null && blend.pictureDrawn === true
        anchors.fill: parent
        z: -1
        active: root.shown && (root.blending || root.everBlended)
        visible: root.blending
        source: "BlendSurface.qml"
        onLoaded: {
            item.host = root
            blend.pictureScale = Qt.binding(() => root.pictureScale)
        }
    }

    readonly property bool bgOverWanted: overBackground && Theme.bgOverDrawn
    property Item bgOverPart: null
    onBgOverWantedChanged: syncBgOver()
    function syncBgOver() {
        if (bgOverWanted && !bgOverPart) {
            const p = Parts.make("BackgroundOver.qml", root, { host: root, z: -0.75 })
            if (!p) return
            p.anchors.fill = root
            p.anchors.topMargin = Qt.binding(() => root.overBackgroundTop)
            bgOverPart = p
        } else if (!bgOverWanted && bgOverPart) {
            bgOverPart.visible = false
            bgOverPart.destroy()
            bgOverPart = null
        }
    }
    property Item borderPart: null
    readonly property bool borderWanted: borderWidth > 0
    onBorderWantedChanged: syncBorder()
    function syncBorder() {
        if (borderWidth > 0 && !borderPart) {
            const p = Parts.make("SurfaceBorder.qml", root, { host: root, z: -0.5 })
            if (!p) return
            borderPart = p
        } else if (!(borderWidth > 0) && borderPart) {
            borderPart.visible = false
            borderPart.destroy()
            borderPart = null
        }
    }
}
