import QtQuick
import QtQuick.Window
import ".."

InkText {
    id: tw
    property real availW: 1e9
    readonly property bool capCentreOff: true
    property string role: "pageTitle"
    property real base: 20
    property int baseWeight: Theme.weightBold
    readonly property bool heading: role === "windowTitle"
    property real capFit: 0
    readonly property bool caps: heading ? Theme.windowHeadingCaps : Theme.pageTitleCaps
    readonly property real gap: heading ? Theme.windowHeadingGap : Theme.pageTitleGap
    readonly property bool lettered: gap >= 0 && text.length > 0
    readonly property real rampPx: Theme.fs(base, role)
    readonly property string face: Theme.fontFamily
    readonly property int faceWeight: Theme.fw(baseWeight, role + "@" + base)
    renderType: Text.NativeRendering
    ink: "text"
    layoutOnly: lettered
    readonly property bool letterFill: lettered && styled
    color: lettered || twin ? "transparent" : resolved
    step: Theme.typeOn ? role + "@" + base : ""
    font { pointSize: sizePx / pxPerPt; weight: faceWeight; family: face }
    InkText {
        id: probe
        visible: false
        renderType: tw.renderType
        text: tw.lettered ? "" : tw.text
        step: tw.step
        font { pixelSize: Theme.fs(tw.base, tw.role); weight: tw.faceWeight; family: tw.face }
    }
    readonly property real estPx: !lettered && probe.implicitWidth > 0 ? rampPx * availW / probe.implicitWidth : 1e9
    InkText {
        id: probe2
        visible: false
        renderType: tw.renderType
        text: !tw.lettered && tw.caps && probe.implicitWidth > tw.availW ? tw.text : ""
        step: tw.step
        font { pointSize: Math.max(8, Math.min(tw.wantPx, tw.estPx)) / tw.pxPerPt; weight: tw.faceWeight; family: tw.face }
    }
    readonly property var glyphs: {
        const c = step.length ? Theme.step(step).caps : Theme.labelCaps
        const s = c === Font.AllUppercase ? text.toUpperCase() : c === Font.AllLowercase ? text.toLowerCase() : text
        return lettered ? Array.from(s) : []
    }
    readonly property var inks: {
        if (fm.ascent <= 0) return []
        return glyphs.map(g => {
            const r = fm.tightBoundingRect(g)
            return r.width > 0 ? { l: r.x / 10000, r: (r.x + r.width) / 10000, t: r.y / 10000 }
                               : { l: 0, r: fm.advanceWidth(g) / 10000, t: 0 }
        })
    }
    readonly property real perPx: inks.reduce((a, k) => a + k.r - k.l, 0)
    readonly property real gapsW: inks.length * Math.max(0, gap)
    readonly property real wantPx: capFit > 0 && capRatio > 0 ? capFit / capRatio : rampPx
    readonly property real roomPx: lettered ? (availW - gapsW) / Math.max(1e-6, perPx)
                                            : probe2.implicitWidth > availW ? Math.min(wantPx, estPx) * availW / probe2.implicitWidth
                                            : estPx
    readonly property real fitPx: Math.max(8, Math.floor(Math.min(wantPx, roomPx)))
    readonly property int boxDev: !caps || capRatio <= 0 ? 0
        : Math.max(1, Math.min(capFit > 0 ? Math.floor(capFit * dpr + 0.01) : Math.floor(Math.min(wantPx, roomPx) * capRatio * dpr),
                               Math.floor(Math.max(8, roomPx) * capRatio * dpr) - 2 * overscan))
    readonly property int overscan: caps && lettered ? 1 : 0
    readonly property real sizePx: boxDev <= 0 ? rampPx : (boxDev + 2 * overscan) / (capRatio * dpr)
    readonly property var pens: {
        const s = sizePx, out = []
        let ink = 0
        for (let i = 0; i < inks.length; ++i) {
            const left = Math.floor((ink + gap) * dpr + 0.001) / dpr
            out.push(left - inks[i].l * s)
            ink = left + (inks[i].r - inks[i].l) * s
        }
        return out
    }
    readonly property real lettersW: !inks.length ? 0 : pens[pens.length - 1] + inks[inks.length - 1].r * sizePx
    readonly property real inkLead: lettered ? Math.round(gap * dpr) / dpr
        : fm.ascent > 0 && text.length ? fm.tightBoundingRect(text.charAt(0).toUpperCase()).x / 10000 * sizePx : 0
    Item {
        id: lettersBox
        y: tw.capTop
        width: Math.ceil((tw.lettersW + Math.max(0, tw.gap)) * tw.dpr) / tw.dpr
        height: tw.caps ? tw.capH : tw.height
        clip: tw.caps
        layer.enabled: tw.letterFill
        layer.effect: tw.letterFill ? letterFillFx : null
        Repeater {
            model: tw.glyphs
            InkText {
                required property string modelData
                required property int index
                objectName: "titleLetter"
                readonly property real pen: tw.pens[index] ?? 0
                renderType: Text.CurveRendering
                ink: tw.ink
                layoutOnly: tw.letterFill
                color: tw.letterFill ? "#ffffff" : twin ? "transparent" : resolved
                text: modelData
                x: pen
                y: (tw.caps ? tw.capH + tw.overscan / tw.dpr : tw.baselineOffset - lettersBox.y) - baselineOffset
                font { pointSize: tw.sizePx / tw.pxPerPt; weight: tw.faceWeight; family: tw.face; hintingPreference: Font.PreferNoHinting
                       capitalization: Font.MixedCase }
            }
        }
    }
    Component {
        id: letterFillFx
        Item {
            id: lfx
            property var source: null
            opacity: tw.inkRole.opacity
            StyledFill {
                anchors.fill: parent
                mask: lfx.source
                kind: tw.inkRole.source
                params: tw.inkRole.params
                colourA: tw.inkRole.colour
                layers: tw.inkRole.layers
                lineHeightPx: tw.capH
            }
        }
    }
    FontMetrics { id: fm; font { family: tw.face; weight: tw.faceWeight; pixelSize: 10000; hintingPreference: Font.PreferNoHinting } } // measuring size
    FontMetrics { id: fmPt; font { family: tw.face; weight: tw.faceWeight; pointSize: 750; hintingPreference: Font.PreferNoHinting } }
    readonly property real pxPerPt: fm.ascent > 0 && fmPt.ascent > 0 ? fmPt.ascent / fm.ascent * 10000 / 750 : 4 / 3
    readonly property real capRatio: fm.ascent > 0 ? -fm.tightBoundingRect("H").y / 10000 : 0
    readonly property real dpr: tw.Window.window ? tw.Window.window.devicePixelRatio : Screen.devicePixelRatio
    readonly property real capH: boxDev > 0 ? boxDev / dpr : Math.round(sizePx * capRatio * dpr) / dpr
    readonly property real capTop: baselineOffset - capH
    readonly property real wordsW: lettered ? lettersW : implicitWidth
    readonly property int fullDev: !caps || capRatio <= 0 ? 0
        : Math.max(1, capFit > 0 ? Math.floor(capFit * dpr + 0.01) : Math.floor(wantPx * capRatio * dpr))
    readonly property real fullPx: fullDev <= 0 ? rampPx : (fullDev + 2 * overscan) / (capRatio * dpr)
    readonly property real fullW: lettered ? perPx * fullPx + gapsW
                                           : probe.implicitWidth * fullPx / Math.max(1e-6, rampPx)
}
