import QtQuick
import QtQuick.Window
import ".."

// A themed background that is either a colour or a blend mode, per the palette.
// Two items, not one swappable material: only one of BlendRect (C++) and
// Rectangle is visible, and the other costs a node that is never drawn.
Item {
    id: root

    // Name one of Theme.surfaceRoles and the colour, opacity, source, blend and amounts all come from it; the
    // individual properties below stay settable for the few callers that
    // paint something the palette has no role for.
    property string role: ""
    // the scale a native or nine-slice picture is drawn at: the interface's, or a control's
    property real pictureScale: Theme.uiScale
    // A large structural surface (title, header, page, panel): the window's
    // background draws over its fill and under what sits on it
    property bool overBackground: false
    // ...from this far below its top, so a band that holds the title bar leaves the title clear
    property real overBackgroundTop: 0
    // ...as the innermost scope that changes it has it (Theme.scoped);
    // "<role>|<set>" is another theme's (Theme.setPreview)
    readonly property var r: role.length > 0 ? Theme.role(Theme.scoped(role, root)) : null

    // The palette colour to paint when this is not a blend.
    property color color: r ? Qt.rgba(r.colour.r, r.colour.g, r.colour.b, r.colour.a * fillOpacity)
                            : "transparent"
    // "" for plain alpha-over; otherwise one of BlendRect's modes. This is the
    // MODE axis only — where the colour comes from is `source`.
    property string blend: r ? r.blend : ""
    // The item adaptive samples; defaults to Theme.backdrop (Main's background
    // layer). A hardware blend reads the framebuffer, the shader needs an item.
    property Item backdrop: Theme.backdrop
    // "colour" or "adaptive". Independent of blend: the source fills the
    // surface, the mode decides how that is combined with what is behind it.
    property string source: r ? r.source : "colour"
    // x hue, y luminosity, z saturation, w opacity
    property vector4d adaptiveAmounts: r ? r.amounts : Qt.vector4d(0, -1, 0, 1)

    readonly property bool wantAdaptive: source === "adaptive"
    // Any layer counts, not only the bottom one: a plain colour under a fill
    // is still an entry with a fill in it.
    readonly property bool styled: r !== null ? Theme.layered(r) : Theme.isStyled(source)
    property var styledParams: r ? r.params : Theme.styledOf(null)
    property var styledLayers: r ? r.layers : null
    // The role's own opacity, apart from `color`'s alpha: for a stack that
    // alpha is the bottom layer's, so a styled surface reads the master
    // opacity from here.
    readonly property real fillOpacity: Theme.opacityScoped ? Theme.opacityAt(role, root, r) : r ? r.opacity : 1
    // A ShaderEffectSource renders nothing for an item in another window, so a
    // window with no ground of its own falls back to the hardware inversion.
    // Asked only of an adaptive role or border: the Window attached object it creates is
    // walked on every teardown in the window.
    readonly property bool sameWindow: (wantAdaptive || (borderR !== null && borderR.source === "adaptive"))
                                       && Theme.readable(backdrop, root.Window.window)
    readonly property bool adaptive: wantAdaptive && sameWindow
    readonly property string hwMode: blend.length > 0 ? blend
                                   : (wantAdaptive && !adaptive ? "invert" : "normal")
    // Per-corner radii default to -1 (Rectangle's "use radius"); the title bar
    // rounds only its top corners, and a plain radius rounded the header's bottom edge.
    property real radius: 0
    // A border, for the callers whose Rectangle had one. Drawn as a ring over
    // the fill so it sits on top of a blend the same way it sat on a colour.
    property color borderColor: borderRColour
    // the border role's colour at its opacity
    readonly property color borderRColour: borderR ? Qt.rgba(borderR.colour.r, borderR.colour.g, borderR.colour.b,
                                                             borderR.colour.a * borderR.opacity) : "transparent"
    property real borderWidth: 0
    // A border naming a role takes that role's colour; a fill or contrast role
    // draws the ring as coverage filled like a styled surface. A plain colour keeps
    // Rectangle's border.
    property string borderRole: ""
    // a fill ring built with the surface, hidden while no edge names one: a state edge
    // that is a fill is not built on hover
    property bool borderKept: false
    // the fill edge a kept ring holds at rest, where it is not a row's state edge (Theme.stateFillOf)
    property string keptEdge: ""
    readonly property var borderR: borderRole.length > 0 ? Theme.role(Theme.edgeOf(role, root, borderRole)) : null
    readonly property bool borderStyled: borderR !== null
        && (Theme.layered(borderR) || (borderR.source === "adaptive" && sameWindow))
    property real topLeftRadius: -1
    property real topRightRadius: -1
    property real bottomLeftRadius: -1
    property real bottomRightRadius: -1

    readonly property bool blending: blend.length > 0 || wantAdaptive || styled
    // Latches on so a hover does not rebuild a fill: a row flipping `role`
    // between "" and "hover" would otherwise build and tear down the whole chain.
    // Once blended, the chain stays built and hidden at rest (no per-frame cost),
    // and the resting Rectangle stays batchable.
    property bool everBlended: false
    onBlendingChanged: if (blending) everBlended = true
    // The chain is built once the surface has been shown, before that frame: a page
    // never opened builds none (196 of Hi-Fi's 244 in the main window).
    property bool shown: false
    onVisibleChanged: if (visible) shown = true
    Component.onCompleted: {
        if (blending) everBlended = true
        if (visible) shown = true
        Theme.syncShadow(root)
    }
    // The latch resets on every palette change (Theme.paletteGen), so a flat
    // theme drops the hidden chain.
    readonly property int palGen: Theme.paletteGen
    onPalGenChanged: { everBlended = blending; Theme.syncShadow(root) }
    // A surface that declares `shadow` (its face at rest: "card", "menu") draws that face's
    // ::shadow under it while the face or a state of it has one (Theme.syncShadow)

    // Stacking is by z, as parts built later are appended after the caller's children:
    // ground and fill -1, background -0.75, border -0.5, the caller's children 0.
    Rectangle {
        anchors.fill: parent
        z: -1
        // Stays visible behind the fill: a styled fill that draws nothing (a shared
        // corner mask not rendered yet, likely after Refresh) would otherwise be a hole
        // through the window. Costs ~8% of render on a fully styled theme. None
        // under a picture once it is drawn: the picture's transparent pixels are see-through.
        visible: true
        color: blendSurface.pictureDrawn ? "transparent" : root.color
        radius: root.radius
        // Explicit fallback rather than passing -1 through and trusting that
        // Rectangle still reads it as "unset": a corner nobody asked about
        // takes the plain radius.
        topLeftRadius: root.topLeftRadius >= 0 ? root.topLeftRadius : root.radius
        topRightRadius: root.topRightRadius >= 0 ? root.topRightRadius : root.radius
        bottomLeftRadius: root.bottomLeftRadius >= 0 ? root.bottomLeftRadius : root.radius
        bottomRightRadius: root.bottomRightRadius >= 0 ? root.bottomRightRadius : root.radius
    }

    // Melo-module items load by source, only when the role blends: qmltestrunner
    // and the offscreen platform lack BlendRect, so a top-level `import Melo` would
    // fail every component containing a Surface there.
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

    // Built while wanted, hidden as they are dropped, as a Loader does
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
    // Built only for a surface with a border: the two kinds cost 10 KB a surface
    property Item borderPart: null
    // a binding, not onBorderWidthChanged: a literal width sends no change, and building
    // from onCompleted instead loops borderR (tst_bindingloops)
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
