import QtQuick
import ".."

// A label's loading state, in Theme.skeletonStyle, on its words only:
//   shimmer: the words rest dimmed and a band at full ink sweeps across them
//   pulse:   the words breathe between full and dimmed
//   still:   the words hold dimmed
// The host multiplies its label's opacity by `inkScale`. Built only while loading.
// A blending ink draws against what is under it, which a texture cannot hold, so
// there the shimmer lifts the whole word as the band passes.
Item {
    id: sheen
    property InkText label: null
    readonly property real rest: 0.7
    readonly property string style: Theme.skeletonStyle
    readonly property bool blended: label !== null && (label.inkRole.blend.length > 0 || label.adaptive)
    readonly property bool textured: style === "shimmer" && !blended
    // under 0.999 while it moves: an opacity crossing it rebuilds every render list
    readonly property real inkScale: textured ? 1 : Math.min(0.998,
          style === "pulse" ? 1 - (1 - SkeletonClock.breath) * (1 - rest) / 0.55
        : style === "still" ? rest
        : rest + (1 - rest) * (1 - Math.min(1, Math.abs(SkeletonClock.sheen - 0.5) / 0.8)))

    // SkeletonClock runs while anyone counts in, as Skeleton does
    readonly property bool moving: label !== null && label.visible && style === "shimmer"
    readonly property bool breathing: label !== null && label.visible && style === "pulse"
    property bool countedSweep: false
    property bool countedBreath: false
    function recount() {
        if (moving !== countedSweep) { SkeletonClock.sweepers += moving ? 1 : -1; countedSweep = moving }
        if (breathing !== countedBreath) { SkeletonClock.pulsers += breathing ? 1 : -1; countedBreath = breathing }
    }
    onMovingChanged: recount()
    onBreathingChanged: recount()
    Component.onCompleted: recount()
    Component.onDestruction: {
        if (countedSweep) SkeletonClock.sweepers -= 1
        if (countedBreath) SkeletonClock.pulsers -= 1
    }

    ShaderEffect {
        id: band
        objectName: "sheenBand"
        visible: sheen.textured && sheen.label !== null
        // the label and its halo, on whole pixels so the words stay sharp
        readonly property real m: sheen.label && sheen.label.halo ? Math.ceil((sheen.label.halo as TextHalo).pad) + 2 : 2
        readonly property real lx: sheen.label ? sheen.label.x : 0
        x: Math.floor(lx) - m
        y: Math.floor(sheen.label ? sheen.label.y : 0) - m
        width: (sheen.label ? Math.ceil(sheen.label.width + lx - Math.floor(lx)) : 0) + 2 * m
        height: (sheen.label ? Math.ceil(sheen.label.height + sheen.label.y - Math.floor(sheen.label.y)) : 0) + 2 * m
        opacity: sheen.label ? sheen.label.opacity : 1
        property var source: ShaderEffectSource {
            sourceItem: sheen.visible && sheen.textured ? sheen.label : null
            hideSource: true
            sourceRect: sheen.label ? Qt.rect(band.x - sheen.label.x, band.y - sheen.label.y, band.width, band.height)
                                    : Qt.rect(0, 0, 0, 0)
        }
        // the band's centre and half-width in texture x; it meets the word's
        // edges at either end of the clock's -0.3..1.3, so the loop never jumps
        readonly property real u0: sheen.label ? (sheen.label.x - x) / Math.max(1, width) : 0
        readonly property real uw: sheen.label ? sheen.label.width / Math.max(1, width) : 1
        property real pos: u0 + uw * SkeletonClock.sheen
        property real spread: 0.3 * uw
        property real rest: sheen.rest
        fragmentShader: Qt.resolvedUrl("textsheen.frag.qsb")
    }
}
