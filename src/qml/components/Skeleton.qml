import QtQuick
import QtQuick.Effects
import ".."

// Skeleton placeholder and rounded thumbnail container.
// - Ground: the skeleton role. A flat role is a plain Rectangle; a role with a
//   fill gets a Surface under it. Hundreds are live and a GridView builds dozens
//   mid-drag inside polish, so Theme.skeletonStyled is asked once, not per item.
// - Style (Theme.skeletonStyle): shimmer, pulse or still. The shimmer is
//   SkeletonClock's gradient on the ground Rectangle, so it stays inside the
//   rounded shape (an overlaid sweep clips square).
// - Children (thumbnails, badges) are masked to the rounded shape, since QML
//   clip is rectangular. bottomRadius can differ (grid cards: square bottom).
Item {
    id: skel
    property bool shimmer: true      // the site's: false is a plain container
    // The styled fill (a whole Surface chain) is built only for a skeleton that is
    // seen; built always, a tile's three skeletons took it from 1.87 to 4.78 ms.
    // A text bar hides via `visible` when its words arrive; the artwork container
    // stays visible under its picture, which only the caller knows: `needed`. Once
    // shown it is kept, so a shimmer does not churn it.
    property bool needed: true
    property bool everShown: false
    // `shown` debounces `needed`: a recycled card's cached picture takes a frame or
    // two to decode, so `needed` flicks on every reuse. `shown` drops at once but
    // rises only after 120ms true; at construction it is bound to `needed`, so a
    // first load shows placeholders immediately. `loading` (refresh, chip change)
    // also shows them at once, whichever property changes first.
    property bool loading: false
    property bool shown: needed
    property Timer appearTimer: Timer { interval: 120; onTriggered: skel.shown = skel.needed }
    onNeededChanged: {
        if (!needed) { appearTimer.stop(); shown = false }
        else if (loading) { appearTimer.stop(); shown = true }
        else appearTimer.restart()
    }
    onLoadingChanged: if (loading && needed) { appearTimer.stop(); shown = true }
    // While building, the latch waits for Component.onCompleted: one set inside the
    // fill Loader's first read of `shown` would be a binding loop on `active`.
    property int latch: 0   // 0 building, 1 building and shown, 2 built
    function seen() { if (latch === 2) everShown = true; else latch = 1 }
    onShownChanged: if (shown && visible) seen()
    onVisibleChanged: if (visible && shown) seen()
    // A skeleton shown from the start latches too: `visible` never changes on one
    // built visible, so its fill chain would be torn down when the picture arrives and
    // rebuilt on reuse, each teardown walking the window's connection list once per
    // `Window` attached property in the subtree. Latching: -16% cycles a card.
    Component.onCompleted: { if (latch === 1 || (visible && shown)) everShown = true; latch = 2; recount() }
    property real radius: Theme.radii.small   // theme-reactive: rounded/squared corner style
    property real bottomRadius: radius
    readonly property string style: Theme.skeletonStyle
    readonly property bool sweeping: shimmer && style === "shimmer"
    readonly property bool pulsing: shimmer && style === "pulse"

    // the skeleton role's colour; the sweep's colours are SkeletonClock's
    property color base: Theme.skeleton
    // only a role that would blend gets a Surface built
    readonly property bool styled: Theme.skeletonStyled

    // children declared at usage sites land in contentItem and get masked
    default property alias content: contentItem.data

    Rectangle {
        id: ground
        objectName: "skeletonGround"
        anchors.fill: parent
        color: skel.styled ? "transparent" : skel.base
        topLeftRadius: skel.radius
        topRightRadius: skel.radius
        bottomLeftRadius: skel.bottomRadius
        bottomRightRadius: skel.bottomRadius
        opacity: skel.breathing ? SkeletonClock.breath : 1
        // the clock's, shared: only a sweeping skeleton on screen listens to it
        gradient: skel.moving ? SkeletonClock.gradient : null
        // z below the ground's own content: the sheen draws over the fill
        Loader {
            objectName: "skeletonFill"
            anchors.fill: parent
            z: -1
            active: skel.styled && (skel.everShown || (skel.visible && skel.shown))
            // Hidden, not destroyed, once the picture covers it — the latch
            // above keeps the chain and this stops it drawing. An invisible
            // subtree is not rendered, so a covered fill costs nothing a frame.
            visible: skel.shown
            sourceComponent: Surface {
                role: "skeleton"
                topLeftRadius: skel.radius
                topRightRadius: skel.radius
                bottomLeftRadius: skel.bottomRadius
                bottomRightRadius: skel.bottomRadius
            }
        }
    }
    // The sweep and the breath are SkeletonClock's, one for every placeholder, so a
    // row that appears late moves in step with the rest. Each counts itself in while
    // it shows one, and the clock runs while any does.
    readonly property bool moving: visible && sweeping && opacity > 0
    readonly property bool breathing: visible && pulsing && opacity > 0
    property bool countedSweep: false
    property bool countedBreath: false
    function recount() {
        if (moving !== countedSweep) { SkeletonClock.sweepers += moving ? 1 : -1; countedSweep = moving }
        if (breathing !== countedBreath) { SkeletonClock.pulsers += breathing ? 1 : -1; countedBreath = breathing }
    }
    onMovingChanged: recount()
    onBreathingChanged: recount()
    Component.onDestruction: {
        if (countedSweep) SkeletonClock.sweepers -= 1
        if (countedBreath) SkeletonClock.pulsers -= 1
    }

    // An Image filling the container, drawn rounded by a shader that samples it: no
    // layer. A masked layer per card was re-rendered at every size of a window resize,
    // 10% of a resize frame. With square corners the Image draws itself, as before; with
    // rounded ones the site's Image goes to opacity 0 (it stays the texture's provider)
    // and its other children are left unmasked.
    property Image picture: null
    readonly property bool rounded: radius > 0 || bottomRadius > 0
    Binding { target: skel.picture; property: "opacity"; value: 0; when: skel.picture !== null && skel.rounded }
    Loader {
        objectName: "skeletonPicture"
        anchors.fill: parent
        active: skel.picture !== null && skel.rounded
        sourceComponent: ShaderEffect {
            objectName: "skeletonPictureShader"
            visible: skel.picture.status === Image.Ready
            // the picture's own fade, which its Image gives up here
            opacity: visible ? 1 : 0
            Behavior on opacity { enabled: Theme.fades && !Theme.held; NumberAnimation { duration: 150 } }
            // qt_SubRect_src reads it in place in the atlas; supportsAtlasTextures would
            // move qt_TexCoord0 into atlas space instead
            property var src: skel.picture
            // the part PreserveAspectCrop shows, centred, in texture units: Image's own
            // whole-texel arithmetic (qquickimage.cpp), or it sits a third of a texel off
            readonly property real iw: Math.max(1, skel.picture.implicitWidth)
            readonly property real ih: Math.max(1, skel.picture.implicitHeight)
            property vector4d crop: {
                const ws = width / iw, hs = height / ih
                if (ws > hs) { const n = Math.trunc(hs / ws * ih); return Qt.vector4d(0, Math.ceil((ih - n) / 2) / ih, 1, n / ih) }
                const n = Math.trunc(ws / hs * iw)
                return Qt.vector4d(Math.ceil((iw - n) / 2) / iw, 0, n / iw, 1)
            }
            property vector2d size: Qt.vector2d(width, height)
            property vector4d radii: Qt.vector4d(skel.radius, skel.radius, skel.bottomRadius, skel.bottomRadius)
            // GridUi's, not Window.window's: each Window attached user lengthens teardown
            property real dpr: GridUi.dpr
            fragmentShader: Qt.resolvedUrl("roundpicture.frag.qsb")
        }
    }

    Item {
        id: contentItem
        objectName: "skeletonContent"
        anchors.fill: parent
        // only pay for the mask when there's content and actual rounding
        layer.enabled: skel.picture === null && children.length > 0 && skel.rounded
        layer.effect: MultiEffect {
            maskEnabled: true
            maskSource: maskRect
            maskThresholdMin: 0.5
            maskSpreadAtMin: 1.0
        }
    }
    Rectangle {
        id: maskRect
        anchors.fill: parent
        topLeftRadius: skel.radius
        topRightRadius: skel.radius
        bottomLeftRadius: skel.bottomRadius
        bottomRightRadius: skel.bottomRadius
        color: "#ffffff"
        visible: false
        // a texture only while the content above is masked by it
        layer.enabled: contentItem.layer.enabled
        layer.smooth: true
    }
}
