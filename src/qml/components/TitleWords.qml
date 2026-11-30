import QtQuick
import QtQuick.Window
import ".."

// A page's big title in the pageTitle step (`role` "windowTitle": a window's heading, under
// `windowHeading`), drawn by the font engine (a distance-field glyph this large shifts a few steps
// from run to run). Under `fit` "caps" the capitals fill the title box: `capH` is the box's inner
// height, from the font's own measure of an H, and the size shrinks until the words fit `availW`;
// with `capFit` set the capitals are that tall instead of the step's size. A caller sets
// y = (inner top) - capTop, which puts the cap tops on the top rule and the baseline on the bottom.
// Under `pageTitle.gap` each letter is its own Text, set `gap` px from the ink before it (the first
// from this item's left edge): even spacing that tracking cannot give (Inter Black at -2: R|I 1 device
// px, M|E 8). The words' own Text stays for the layout and draws nothing. Fitted, the letters are a
// device px taller than the box at each end and clipped to it: a Text's baseline lands where its
// layout rounds it (0.3–0.8 device px off), and the overscan puts the edges' shaded rows under the
// rules instead of inside the box.
InkText {
    id: tw
    property real availW: 1e9
    // placed by its own cap height (capTop, capH), not by capCentre's padding
    readonly property bool capCentreOff: true
    // the type step and its base size and weight; a window's heading reads `windowHeading`
    property string role: "pageTitle"
    property real base: 20
    property int baseWeight: Theme.weightBold
    readonly property bool heading: role === "windowTitle"
    // the capitals' height to fill, px; 0: the step's size
    property real capFit: 0
    readonly property bool caps: heading ? Theme.windowHeadingCaps : Theme.pageTitleCaps
    readonly property real gap: heading ? Theme.windowHeadingGap : Theme.pageTitleGap
    readonly property bool lettered: gap >= 0 && text.length > 0
    // the step's size with fontScale; a fitted size only ever shrinks from it
    readonly property real rampPx: Theme.fs(base, role)
    // the face, read by the measures from the theme and not from this font, which they size
    readonly property string face: Theme.fontFamily
    readonly property int faceWeight: Theme.fw(baseWeight, role + "@" + base)
    renderType: Text.NativeRendering
    ink: "text"
    // lettered, the word's own Text is the layout and its letters the paint
    layoutOnly: lettered
    // a layered ink over the letters: one fill masked by all of them, the letters plain white
    readonly property bool letterFill: lettered && styled
    color: lettered || twin ? "transparent" : resolved
    step: Theme.typeOn ? role + "@" + base : ""
    // set in points, the one size a font takes in fractions: a fitted cap height is whole device px
    font { pointSize: sizePx / pxPerPt; weight: faceWeight; family: face }
    // the words at the step's own size, measured once a size and never drawn
    InkText {
        id: probe
        visible: false
        renderType: tw.renderType
        text: tw.lettered ? "" : tw.text
        step: tw.step
        font { pixelSize: Theme.fs(tw.base, tw.role); weight: tw.faceWeight; family: tw.face }
    }
    // refined measure at the shrunk point size so native hinting cannot push the title past availW
    readonly property real estPx: !lettered && probe.implicitWidth > 0 ? rampPx * availW / probe.implicitWidth : 1e9
    InkText {
        id: probe2
        visible: false
        renderType: tw.renderType
        text: !tw.lettered && tw.caps && probe.implicitWidth > tw.availW ? tw.text : ""
        step: tw.step
        font { pointSize: Math.max(8, Math.min(tw.wantPx, tw.estPx)) / tw.pxPerPt; weight: tw.faceWeight; family: tw.face }
    }
    // the letters as drawn: the step's case applied here, as each letter's own Text takes none
    readonly property var glyphs: {
        const c = step.length ? Theme.step(step).caps : Theme.labelCaps  // the step's, as the font's own moves with the size
        const s = c === Font.AllUppercase ? text.toUpperCase() : c === Font.AllLowercase ? text.toLowerCase() : text
        return lettered ? Array.from(s) : []
    }
    // each letter's ink from its pen position, per px of font size; a space is its advance. Measured
    // at 10000 px, as at the title's own size the boxes come back rounded out to whole pixels
    readonly property var inks: {
        if (fm.ascent <= 0) return []
        return glyphs.map(g => {
            const r = fm.tightBoundingRect(g)
            return r.width > 0 ? { l: r.x / 10000, r: (r.x + r.width) / 10000, t: r.y / 10000 }
                               : { l: 0, r: fm.advanceWidth(g) / 10000, t: 0 }
        })
    }
    // the letters' width at 1 px, and the gaps' fixed px
    readonly property real perPx: inks.reduce((a, k) => a + k.r - k.l, 0)
    readonly property real gapsW: inks.length * Math.max(0, gap)
    // the size the words wanted (the step's, or the one whose capitals are capFit) and the most
    // their room takes
    readonly property real wantPx: capFit > 0 && capRatio > 0 ? capFit / capRatio : rampPx
    readonly property real roomPx: lettered ? (availW - gapsW) / Math.max(1e-6, perPx)
                                            : probe2.implicitWidth > availW ? Math.min(wantPx, estPx) * availW / probe2.implicitWidth
                                            : estPx
    readonly property real fitPx: Math.max(8, Math.floor(Math.min(wantPx, roomPx)))
    // fitted: the size whose H is a whole number of device px, so its top meets the rule on a pixel
    // edge as the baseline does (a whole px size falls 0.4 device px short, a half-shaded row);
    // with capFit, H is the whole device px inside it (rounded up, the baseline goes under the rule below) unless the room is shorter
    // the box's inside in device px: the capitals' height
    readonly property int boxDev: !caps || capRatio <= 0 ? 0
        : Math.max(1, Math.min(capFit > 0 ? Math.floor(capFit * dpr + 0.01) : Math.floor(Math.min(wantPx, roomPx) * capRatio * dpr),
                               Math.floor(Math.max(8, roomPx) * capRatio * dpr) - 2 * overscan))
    // device px the letters run past the box at the top and at the bottom, under its rules
    readonly property int overscan: caps && lettered ? 1 : 0
    readonly property real sizePx: boxDev <= 0 ? rampPx : (boxDev + 2 * overscan) / (capRatio * dpr)
    // each letter's pen x: its ink `gap` from the ink before it, the first's from this item's left
    // each ink's left edge on a device px, so a stem's left side is one crisp column; rounded down,
    // so letters that touch overlap the pixel the one before only part covers (rounded, a hairline)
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
    // the first ink's distance from this item's left: the gap set before it, or the first capital's
    // own side bearing (for textAxis)
    readonly property real inkLead: lettered ? Math.round(gap * dpr) / dpr
        : fm.ascent > 0 && text.length ? fm.tightBoundingRect(text.charAt(0).toUpperCase()).x / 10000 * sizePx : 0
    // the letters, clipped to the box: the cap tops and the baseline a device px past its edges
    Item {
        id: lettersBox
        y: tw.capTop
        // whole device px width so layer.enabled renders 1:1 without horizontal resampling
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
                // curves, not the native rasteriser: native text takes the system's subpixel order and
                // fringes a stem in colour
                renderType: Text.CurveRendering
                ink: tw.ink
                // under the one fill: coverage only
                layoutOnly: tw.letterFill
                color: tw.letterFill ? "#ffffff" : twin ? "transparent" : resolved
                text: modelData
                x: pen
                y: (tw.caps ? tw.capH + tw.overscan / tw.dpr : tw.baselineOffset - lettersBox.y) - baselineOffset
                // unhinted, as the cap measure is: a hinted H snaps to whole pixels, a few short of
                // the box at heading sizes and the cap tops cut under the rule;
                // the glyphs carry the case already
                font { pointSize: tw.sizePx / tw.pxPerPt; weight: tw.faceWeight; family: tw.face; hintingPreference: Font.PreferNoHinting
                       capitalization: Font.MixedCase }
            }
        }
    }
    // the heading's fill over its letters' coverage, as StyledText's over its glyphs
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
    // px a point comes to here (4/3 at 96 dpi), from the same font set both ways
    FontMetrics { id: fmPt; font { family: tw.face; weight: tw.faceWeight; pointSize: 750; hintingPreference: Font.PreferNoHinting } }
    readonly property real pxPerPt: fm.ascent > 0 && fmPt.ascent > 0 ? fmPt.ascent / fm.ascent * 10000 / 750 : 4 / 3
    readonly property real capRatio: fm.ascent > 0 ? -fm.tightBoundingRect("H").y / 10000 : 0
    readonly property real dpr: tw.Window.window ? tw.Window.window.devicePixelRatio : Screen.devicePixelRatio
    // an H's height above the baseline, on whole device pixels
    readonly property real capH: boxDev > 0 ? boxDev / dpr : Math.round(sizePx * capRatio * dpr) / dpr
    // the cap tops below this item's top, the baseline on a whole device pixel
    readonly property real capTop: baselineOffset - capH
    // the width the title takes: the letters' own, or the words'
    readonly property real wordsW: lettered ? lettersW : implicitWidth
    // the width at the size the words want, whatever availW is
    readonly property int fullDev: !caps || capRatio <= 0 ? 0
        : Math.max(1, capFit > 0 ? Math.floor(capFit * dpr + 0.01) : Math.floor(wantPx * capRatio * dpr))
    readonly property real fullPx: fullDev <= 0 ? rampPx : (fullDev + 2 * overscan) / (capRatio * dpr)
    readonly property real fullW: lettered ? perPx * fullPx + gapsW
                                           : probe.implicitWidth * fullPx / Math.max(1e-6, rampPx)
}
