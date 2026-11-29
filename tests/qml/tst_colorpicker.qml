// ctest: own run: test_fit
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 900; height: 800
    // The picker is a window of its own: what things have to fit inside is
    // its content area.
    ColorPicker { id: picker }
    MetadataEditor { id: mdEditor }
    ColorPicker {
        id: tintPicker; single: true
        property int glassed: 0
        function applyGlass() { ++glassed }
    }
    // a source's own picker for Colour from's swatch
    ColorPicker { id: keyPicker; single: true; function applyGlass() {} }
    TestCase {
        name: "ColorPicker"
        when: windowShown
        property var committed: null
        readonly property var stops: ["#14345a", "#277b8a", "#7dc4af", "#cbbc85", "#de799e", "#a3abff"]

        function initTestCase() { Theme.held = true }
        // Per test function: failOnWarning is scoped to its caller. Advanced by
        // default; the simple surface has its own cases. Allowed warnings: the
        // offscreen platform refusing size hints, and the Melo module, which
        // lives in melo's binary (blended layers do not draw here, as Surface
        // degrades too).
        function init() {
            failOnWarning(/^(?!This plugin does not support propagateSizeHints)(?!.*module "Melo" is not installed)/)
            picker.setAdvanced(true)
        }
        function cleanup() {
            picker.reject()
            delete Theme.ts.uiScale
            delete Theme.ts.fontScale
            delete Theme.ts.controlScale
            delete Theme.ts.windowBorder; delete Theme.ts.windowBorderWidth; delete Theme.ts.borderTitle
            Theme.tsChanged()
            delete Theme.p.accent; delete Theme.p.vfd; Theme.pChanged()
            committed = null
        }
        function cleanupTestCase() { Theme.held = false }
        // resolved on first use: the window's contents exist by then
        property Item hostItem: null
        function host() { if (!hostItem) hostItem = findChild(picker, "pickerBody"); return hostItem }
        function part(name) { return findChild(host(), name) }
        // the gallery of fills is a window of its own
        function sel() { return findChild(picker, "fillSelect") }
        function selPart(name) { return findChild(findChild(sel(), "fillSelectBody"), name) }
        function openSel() { sel().openBeside(); wait(40); return sel() }
        function open(w, h, scale, kind, colours, fontScale, controlScale) {
            // The standalone singleton has a plain settings object, not a
            // backend. Emit its change signal just as a backend update would.
            Theme.ts.uiScale = scale
            Theme.ts.fontScale = fontScale || 1
            Theme.ts.controlScale = controlScale || 1
            Theme.tsChanged()
            picker.open({ colour: "#315080", source: kind, params: { speed: 0, colours: colours || [] } },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            // At or above the window's own minimum. The offscreen platform
            // does not enforce a minimum size, so a test can put the window
            // somewhere no window manager would let a person drag it.
            // ...and no shorter than it opened at: it opens to what the entry needs, and keeps it
            wait(40)
            picker.width = Math.max(picker.minimumWidth, w)
            picker.height = Math.max(picker.minimumHeight, picker.fitted, h)
            wait(40)
            return part("colourPickerDialog")
        }
        function insideOf(area, item) {
            verify(item && item.visible, "control is visible")
            const tl = item.mapToItem(area, 0, 0)
            const br = item.mapToItem(area, item.width, item.height)
            verify(tl.x >= -0.5 && tl.y >= -0.5 && br.x <= area.width + 0.5 && br.y <= area.height + 0.5,
                   item.objectName + " outside " + area.width + "x" + area.height + ": " + tl + " .. " + br)
        }
        function inside(item) {
            verify(item && item.visible, "control is visible")
            const h = host()
            const tl = item.mapToItem(h, 0, 0)
            const br = item.mapToItem(h, item.width, item.height)
            verify(tl.x >= -0.5 && tl.y >= -0.5 && br.x <= h.width + 0.5 && br.y <= h.height + 0.5,
                   item.objectName + " outside " + h.width + "x" + h.height + ": " + tl + " .. " + br)
        }
        // Nothing scrolls at these sizes: the pane and the Filter window's colour column may (it is
        // how the window keeps one size while its content changes), but here everything fits without it
        function noScroll(item) {
            if (item.objectName === "pickerPaneScroll" || item.objectName === "pickerFilterColour")
                verify(!item.interactive, item.objectName + " fits: " + item.contentHeight + " in " + item.height)
            else verify(item.contentY === undefined, "no scrolling container in the picker")
            for (const child of item.children) noScroll(child)
        }
        // the pane scrolled so `item` shows, as a person would wheel to it
        function reveal(item) {
            const pane = part("pickerPaneScroll")
            const y = item.mapToItem(pane.contentItem, 0, 0).y
            if (y < pane.contentY || y + item.height > pane.contentY + pane.height)
                pane.contentY = Math.max(0, Math.min(pane.contentHeight - pane.height, y - Theme.gap(8)))
            wait(20)
        }
        function test_fit_data() {
            return [
                { tag: "settings", w: 480, h: 520, scale: 1 },
                { tag: "minimum-settings", w: 400, h: 380, scale: 1 },
                { tag: "short-host", w: 400, h: 320, scale: 1 },
                { tag: "scaled-settings", w: 480, h: 520, scale: 1.25 },
                { tag: "scaled-short", w: 400, h: 380, scale: 1.25 },
                { tag: "large-controls", w: 600, h: 650, scale: 1.5 },
                { tag: "large-font", w: 400, h: 380, scale: 1, fontScale: 1.3 },
                { tag: "control-scale", w: 400, h: 380, scale: 1, controlScale: 1.4 }
            ]
        }
        function test_fit(data) {
            for (const kind of ["colour", "adaptive", "image", "rainbow", "agate", "opal", "nebula", "mercury", "lucent", "gyroid", "kaleido", "raster", "bevel", "contour", "rim", "trace", "tidal", "cloud", "toon", "comic", "doodle"]) {
                const dialog = open(data.w, data.h, data.scale, kind, Theme.fillPalette(kind) ? stops : [], data.fontScale, data.controlScale)
                fuzzyCompare(Theme.uiScale, data.scale, 0.001)
                inside(dialog)
                inside(part("pickerAccept"))
                // the hex belongs to the colour: a fill with none hides it
                if (picker.needsColour) inside(part("pickerCode"))
                inside(part("pickerEditor"))
                inside(part("pickerFill"))
                inside(part("pickerLayers"))
                if (picker.needsColour) {
                    inside(part("saturationValue"))
                    inside(part("hueStrip"))
                    inside(part("alphaStrip"))
                }
                for (const lever of picker.levers) inside(part("pickerLever_" + lever.key))
                if (picker.twoColours) {
                    const palette = part("paletteStops")
                    for (const swatch of palette.children) if (swatch.visible && swatch.width > 0) inside(swatch)
                }
                noScroll(host())
                openSel()
                const area = findChild(sel(), "fillSelectBody")
                for (const source of sel().kinds) {
                    const tile = selPart("fillTile_" + source)
                    insideOf(area, tile)
                    verify(!findChild(tile, "fillLabel_" + source).truncated,
                           "the gallery still shows the full name: " + source)
                }
                verify(selPart("fillTile_" + kind) !== null, "tile for " + kind + " kinds=" + JSON.stringify(sel().kinds))
                mouseClick(selPart("fillTile_" + kind))
                wait(30)
                sel().visible = false
                compare(picker.sourceMode, kind)
                inside(part("pickerAccept"))
                mouseClick(part("pickerAccept"))
                verify(!picker.visible)
                verify(committed !== null)
                compare(Theme.sourceOf(committed), kind)
                committed = null
            }
        }
        // the picker's tool windows and the metadata editor wear the Colour window's frame: a thick border with the title in it
        function test_fill_window_frame_data() {
            return [ { tag: "plain", border: false, width: 1, inTitle: false },
                     { tag: "thick", border: true, width: 10, inTitle: true },
                     { tag: "thick-apart", border: true, width: 6, inTitle: false } ]
        }
        function test_fill_window_frame(data) {
            Theme.ts.windowBorder = data.border
            Theme.ts.windowBorderWidth = data.width
            Theme.ts.borderTitle = data.inTitle
            Theme.tsChanged()
            open(480, 520, 1, "raster")
            // the words the title bar shows: inside its heading (HeadingWords), the shown text
            const heading = (w) => {
                const find = (it) => {
                    for (const k of it.children) {
                        if (k.text === w.heading && k.font !== undefined && k.visible) return k
                        const inner = k.text === w.heading ? find(k) : null
                        if (inner) return inner
                    }
                    return null
                }
                return find(w.titleBarItem)
            }
            const at = (it) => it.mapToItem(null, 0, 0)
            const ph = heading(picker)
            for (const [name, title] of [["fillSelect", "Fill"], ["fillSettings", "raster"], ["swatchShelf", "Swatches"], ["", "Edit metadata"]]) {
                const fs = name ? findChild(picker, name) : mdEditor
                if (name) fs.openBeside(); else fs.visible = true
                wait(40)
                compare(fs.heading, title)
                for (const k of ["frL", "frT", "frR", "frB", "titleGap", "chromeHeight"]) compare(fs[k], picker[k], name + " " + k)
                compare(at(fs.titleBarItem), at(picker.titleBarItem))
                compare(fs.titleBarItem.height, picker.titleBarItem.height)
                compare(fs.width - fs.titleBarItem.width, picker.width - picker.titleBarItem.width)
                const fh = heading(fs)
                verify(fh && ph, name + ": both windows show their heading")
                compare(at(fh).x, at(ph).x)
                compare(fh.font.pixelSize, ph.font.pixelSize)
                verify(!fh.truncated && at(fh).x >= fs.frL, name + ": the heading clears the border")
                compare(at(fs.body), at(picker.body))
                if (!name) compare(fs.titleBarItem.themeScope, "tags.titleBar")
                fs.visible = false
            }
        }
        function test_palette_and_controls_still_edit() {
            open(400, 380, 1, "lucent", stops)
            picker.editColour(5)
            picker.loadOnWheel(Qt.color("#804080ff"))
            picker.livePreview()
            part("pickerLever_stSpeed").apply(-0.5)
            part("pickerLever_stScale").apply(2)
            part("pickerLever_stAngle").apply(90)
            picker.blendMode = "screen"
            mouseClick(part("pickerAccept"))
            compare(committed.source, "lucent")
            compare(committed.params.colours[5], "#804080ff")
            compare(committed.params.speed, -0.5)
            compare(committed.params.scale, 2)
            compare(committed.params.angle, 90)
            compare(committed.blend, "screen")
        }
        // One instance serves every call site, so an open carries nothing
        // from the last one: a code field that kept the previous entry's code
        // while focused would show the next role a colour it does not have,
        // and committing would write that colour over it.
        function test_a_second_open_carries_nothing_from_the_first() {
            picker.open({ colour: "#112233", source: "opal", params: { speed: 0, colours: [] } },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            const code = part("pickerCode")
            code.forceActiveFocus()
            code.text = "#ff0000"
            wait(10)
            verify(code.activeFocus, "the field is being typed in, as it is when a code is pasted")
            picker.open("#00ff00", ({ commit: v => committed = v }))
            wait(30)
            compare(code.text, "#00ff00")
            compare(picker.sourceMode, "colour")
            compare(picker.baseKept, "#00ff00")
            compare(picker.original.toString(), "#00ff00")
            verify(!part("pickerFill").visible, "and nothing the previous call site allowed")
        }

        // text that reaches the code box without textEdited (an input method's commit, Wayland's
        // text-input) applies as typed text does, and Enter takes it
        function test_code_applies_without_text_edited() {
            picker.open("#112233", ({ commit: v => committed = v }))
            wait(30)
            const code = part("pickerCode")
            code.forceActiveFocus()
            code.text = "#d2752f"
            compare(picker.current.toString(), "#d2752f")
            code.text = "#00ff80"
            keyClick(Qt.Key_Return)
            compare(committed, "#00ff80")
        }

        // ---- a stack of filters alone (the media filter) ----
        function test_a_filter_stack_offers_filters_alone() {
            picker.open({ layers: [{ source: "tint", params: { dark: "accent", light: "page" } }] },
                        ({ filters: true, commit: v => committed = v }))
            wait(30)
            compare(picker.sourceModes, Theme.filterNames)
            compare(picker.sourceMode, "tint")
            picker.addLayer()
            compare(picker.layerCount, 2)
            compare(picker.sourceMode, "grey", "a new layer is a filter")
            picker.sourceMode = "posterize"
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(Theme.sourceOf(committed.layers[0]), "tint")
            compare(committed.layers[0].params.dark, "accent", "tint's ends ride through")
            compare(Theme.sourceOf(committed.layers[1]), "posterize")
            // an empty stack starts on one filter
            picker.open({ layers: [] }, ({ filters: true, commit: v => committed = v }))
            wait(30)
            compare(picker.sourceMode, "grey")
            picker.open("#00ff00", ({ commit: v => committed = v }))
            wait(30)
            verify(picker.sourceModes.indexOf("colour") >= 0, "the next open offers everything again")
        }

        // a tint's ends are its options, in the window's own column; selecting one puts the
        // window's own colour controls on it, with no window of its own
        function test_a_tints_ends_are_edited_in_the_window() {
            const seen = []
            picker.open({ layers: [{ source: "tint", params: { dark: "accent" } }] },
                        ({ filters: true, preview: v => seen.push(v), commit: v => committed = v }))
            wait(30)
            compare(picker.title, "melo filter")
            compare(picker.heading, "Filter")
            verify(!part("pickerFillSettings").visible, "a filter's options are in the window, not a cog")
            verify(!part("saturationValue").visible, "no colour on the wheel until one is chosen")
            const body = part("pickerFilterOptions"), dark = findChild(body, "tintEnd_dark"), light = findChild(body, "tintEnd_light")
            verify(dark && light)
            compare(dark.color, Theme.roleColour("accent"))
            compare(light.color, Theme.roleColour("window"), "an unset end is its default role")
            reveal(light)
            mouseClick(light)
            compare(picker.endEdit.name, "light")
            verify(part("saturationValue").visible, "the wheel is on the end")
            compare(picker.layerRole, "window", "it starts on the end's role")
            verify(part("fromRole").visible, "the role control is the window's own")
            verify(part("pickerSource").visible, "and so is the row it sits in")
            picker.followRole("text")
            tryVerify(() => { const v = seen.length ? seen[seen.length - 1] : null
                              return v !== null && v.params && v.params.light === "text" }, 1000,
                      "the stack previews the end as it moves")
            compare(light.color, Theme.roleColour("text"))
            picker.loadOnWheel(Qt.color("#336699")); picker.fromLever()
            compare(picker.tintEnd("light"), "#336699", "a colour of its own once the wheel moves off the role")
            mouseClick(part("pickerAccept"))
            compare(committed.params.light, "#336699")
            compare(committed.params.dark, "accent")
            verify(committed.colour === undefined || Theme.isFilter(Theme.sourceOf(committed)), "still a filter")
            compare(committed.kind, undefined, "the end's role is not the layer's")
        }
        // the Filter window is two columns: the stack and its picture on the left, the selected
        // filter's options on the right; a colour being edited takes the picture's place, and the
        // window keeps its size through every filter
        function test_the_filter_window_is_two_columns() {
            picker.open({ layers: [{ source: "tint" }] }, ({ filters: true, commit: v => committed = v }))
            wait(30)
            const left = part("pickerLayers"), opts = part("pickerFilterOptions"), shown = part("pickerFilterPreview")
            const within = (item, box) => { for (let p = item; p; p = p.parent) if (p === box) return true; return false }
            verify(shown && within(shown, left), "the picture sits under the stack")
            const lx = left.mapToItem(null, 0, 0).x, ox = opts.mapToItem(null, 0, 0).x
            verify(ox >= lx + left.width, "the options are to its right")
            verify(shown.height > Theme.sp(120), "a picture worth looking at: " + shown.height)
            const w = picker.width, h = picker.height
            mouseClick(findChild(opts, "tintEnd_dark"))
            tryVerify(() => part("saturationValue") !== null && within(part("saturationValue"), left))
            verify(!shown.visible, "the wheel takes the picture's place")
            for (const k of ["palette", "posterize", "dither", "grey", "tint"]) {
                picker.sourceMode = k
                wait(20)
                compare(picker.width, w, k + " keeps the width")
                compare(picker.height, h, k + " keeps the height")
            }
            picker.reject()
        }
        // Every filter's content fits the window it opens: each kind with every option it can show,
        // at the type and control scales a theme allows, at one height for them all
        function test_every_filter_fits_the_window_data() {
            return [{ tag: "plain" }, { tag: "large-font", fontScale: 1.3 }, { tag: "large-controls", controlScale: 1.4 },
                    { tag: "large-ui", scale: 1.25 }]
        }
        function test_every_filter_fits_the_window(data) {
            // the size it opens at, not one an earlier test dragged it to
            if (typeof Settings !== "undefined") Settings.uiSet("colourPickerSize", null)
            Theme.ts.uiScale = data.scale || 1; Theme.ts.fontScale = data.fontScale || 1; Theme.ts.controlScale = data.controlScale || 1
            Theme.tsChanged()
            const states = []
            for (const k of Theme.filterNames) states.push({ source: k })
            states.push({ source: "dither", params: { set: 1, pattern: 4, auto: 0, levels: 8 } })
            states.push({ source: "dither", params: { set: 1, pattern: 3, auto: 0, levels: 8 } })
            states.push({ source: "posterize", params: { style: 3, count: 16 } })
            states.push({ source: "palette", params: { count: 16, dither: 1 } })
            let height = -1
            for (const st of states) {
                picker.open({ layers: [st] }, ({ filters: true, commit: v => committed = v }))
                wait(40)
                const tag = st.source + " " + JSON.stringify(st.params || {})
                if (height < 0) height = picker.height
                // the body follows the window a resize event later; the offscreen platform keeps the
                // last geometry of a hidden window it is shown again at the same size, so nudge it
                if (Math.abs(host().height - (picker.height - picker.chromeHeight)) >= 2) { picker.height += 1; wait(20); picker.height -= 1 }
                tryVerify(() => Math.abs(host().height - (picker.height - picker.chromeHeight)) < 2, 2000,
                          tag + ": the body takes the window's height")
                compare(picker.height, height, tag + ": one height for every filter")
                // a screen too short for it caps the window, and then the options scroll
                if (picker.height + 0.5 < picker.filterWindowNeeds) {
                    verify(Screen.desktopAvailableHeight > 0 && picker.height >= Screen.desktopAvailableHeight - Theme.gap(24) - 1,
                           tag + ": shorter than it needs only on a short screen")
                    continue
                }
                const pane = part("pickerPaneScroll")
                verify(pane.contentHeight <= pane.height + 0.5, tag + ": " + pane.contentHeight + " in " + pane.height)
                verify(!pane.interactive, tag + " does not scroll")
            }
            // and a colour on the wheel, in the left column
            picker.open({ layers: [{ source: "tint" }] }, ({ filters: true, commit: v => committed = v }))
            wait(40)
            picker.editEnd({ name: "dark", fallback: "text" })
            wait(40)
            const colourCol = part("pickerFilterColour")
            verify(colourCol && colourCol.visible)
            verify(colourCol.contentHeight <= colourCol.height + 0.5, "the colour controls: " + colourCol.contentHeight + " in " + colourCol.height)
            compare(picker.height, height, "the wheel changes nothing about the window")
        }
        // a palette's colours: the same, one swatch at a time
        // Natural: a palette fill's own colours. A set colour, then Natural: the layer stores no
        // colours and the marker, and draws as the fill does with none
        function test_natural_clears_the_palette() {
            picker.open({ colour: "#808080", source: "prism", params: { speed: 0, colours: ["#ff0000"] } },
                        ({ blend: true, adaptive: true, commit: v => committed = v }))
            wait(30)
            verify(!picker.natural)
            const nat = findChild(picker.contentItem, "chipNatural")
            verify(nat && nat.visible, "Natural is offered for a palette fill")
            reveal(nat)
            mouseClick(nat)
            verify(picker.natural)
            const v = picker.currentValue()
            compare(v.natural, true)
            compare(v.params.colours, undefined)
            compare(JSON.stringify(Theme.styledOf(v).colours), "[]", "draws as prism with no palette")
            picker.accept()
            compare(committed.natural, true)
            // reopened: still Natural
            picker.open(committed, ({ blend: true, adaptive: true, commit: v => committed = v }))
            wait(30)
            verify(picker.natural)
            compare(picker.currentValue().params.colours, undefined)
        }
        function test_a_palettes_colours_are_edited_in_the_window() {
            picker.open({ layers: [{ source: "palette", params: { count: 3 } }] },
                        ({ filters: true, commit: v => committed = v }))
            wait(30)
            verify(Theme.filterNames.indexOf("palette") >= 0)
            verify(!part("pickerFillSettings").visible)
            const body = part("pickerFilterOptions")
            verify(body.visible)
            verify(findChild(body, "fillOption_count"))
            verify(findChild(body, "fillOption_dither"))
            const ramp = Theme.paletteColours({ count: 3 })
            compare(ramp.length, 3)
            compare(ramp[0], Theme.roleColour("text"), "the ramp starts on Ink")
            compare(ramp[2], Theme.roleColour("window"), "and ends on Paper")
            const mid = findChild(body, "palColour_1")
            verify(mid && !findChild(body, "palColour_3"))
            compare(mid.color, ramp[1])
            waitForRendering(mid)
            reveal(mid)
            mouseClick(mid)
            compare(picker.endEdit.name, "pal"); compare(picker.endEdit.index, 1)
            verify(mid.editing, "the swatch being edited is marked")
            picker.followRole("accent")
            tryCompare(mid, "color", Theme.roleColour("accent"))
            mouseClick(part("pickerAccept"))
            // the first edit stores the ramp it showed as real picks, so none follows another
            const shown = Theme.paletteColours({ count: 3 }, true)
            compare(committed.params.palv, 2)
            compare(committed.params.pal.length, 3)
            compare(committed.params.pal[0], shown[0].toString(), "the first keeps its colour, now a pick")
            compare(committed.params.pal[1], "accent")
            compare(committed.params.pal[2], shown[2].toString())
            // the code carries them
            const back = Theme.codeToEntry(Theme.entryToCode(committed))
            compare(back.params.pal[1], "accent")
            compare(back.params.count, 3)
        }
        // picked colours are the set: three picks far apart in six slots give those three and no
        // colours between them; the swatch row keeps the three unpicked slots, empty, to pick
        function test_picked_colours_are_the_whole_set() {
            const p = ({ set: 1, levels: 6, match: 1, pal: ["#d62828", "#2a9d8f", "#1d3557"] })
            compare(Theme.filterColours("dither", p).map(c => c.toString()), ["#d62828", "#2a9d8f", "#1d3557"])
            const slots = Theme.filterColours("dither", p, true, true)
            compare(slots.length, 6)
            verify(slots[3] === null && slots[5] === null, "unpicked slots are empty")
            compare(Theme.filterColours("palette", ({ count: 5, pal: ["#d62828", null, "#1d3557"] })).length, 2, "a gap is no colour")
            compare(Theme.filterColours("posterize", ({ style: 3, count: 4, pal: ["#d62828", "#2a9d8f"] })).length, 2)
            // one pick or none: the even ramp still fills the set
            compare(Theme.filterColours("dither", ({ set: 1, levels: 4, pal: ["#d62828"] })).length, 4)
            compare(Theme.filterColours("dither", ({ set: 1, levels: 4 })).length, 4)
            // and the pictures' code carries the picks alone
            Theme.ts.mediaFilter = ({ layers: [({ source: "dither", params: p })], on: ["art"] }); Theme.tsChanged()
            verify(Theme.mediaArtCode.endsWith("@d62828,2a9d8f,1d3557"), Theme.mediaArtCode)
            delete Theme.ts.mediaFilter; Theme.tsChanged()
        }
        // every slot is its own pick: editing the first leaves the rest, the set is the stored
        // picks, an emptied slot adds nothing, and new slots arrive as picks
        function test_each_chosen_colour_is_its_own_pick() {
            picker.open({ layers: [{ source: "dither", params: { set: 1, levels: 5, match: 1, pal: ["#4b85b7"] } }] },
                        ({ filters: true, commit: v => committed = v }))
            wait(30)
            const before = Theme.filterColours("dither", picker.stOwn, true, true).map(c => c.toString())
            compare(before.length, 5, "an older save draws as it did")
            picker.editEnd({ name: "pal", index: 0 })
            picker.followRole("accent")
            compare(picker.stOwn.palv, 2)
            compare(picker.stOwn.pal.slice(1), before.slice(1), "picks 2 to 5 are unchanged")
            picker.editEnd({ name: "pal", index: 0 })
            picker.followRole("text")
            compare(picker.stOwn.pal.slice(1), before.slice(1), "and stay so on the next edit")
            const set = Theme.filterColours("dither", picker.stOwn, true).map(c => c.toString())
            compare(set, [Theme.tintEndColour("text", "text", true).toString()].concat(before.slice(1)), "the set is the picks")
            // an emptied slot is empty and adds nothing
            picker.setPaletteAt(2, undefined)
            compare(Theme.filterColours("dither", picker.stOwn, true).length, 4)
            verify(Theme.filterColours("dither", picker.stOwn, true, true)[2] === null)
            tryVerify(() => { const sw = findChild(part("pickerFilterOptions"), "palColour_2"); return sw && sw.empty })
            // a copied filter keeps its picks as picks
            const copied = Theme.codeToEntry(Theme.entryToCode({ source: "dither", params: picker.stOwn }))
            compare(copied.params.palv, 2)
            compare(Theme.filterColours("dither", copied.params, true, true).map(c => c ? c.toString() : null),
                    Theme.filterColours("dither", picker.stOwn, true, true).map(c => c ? c.toString() : null))
            // one pick is one colour
            compare(Theme.filterColours("dither", ({ set: 1, levels: 5, palv: 2, pal: ["#4b85b7"] })).length, 1)
            // more slots arrive as picks, the earlier ones untouched
            const kept = picker.stOwn.pal.slice()
            picker.setOption("levels", 7)
            compare(picker.stOwn.pal.slice(0, 5), kept.concat([null, null, null, null, null]).slice(0, 5))
            verify(typeof picker.stOwn.pal[5] === "string" && typeof picker.stOwn.pal[6] === "string", JSON.stringify(picker.stOwn.pal))
            // switching chosen on stores what it shows
            picker.open({ layers: [{ source: "dither", params: { levels: 3 } }] }, ({ filters: true, commit: v => committed = v }))
            wait(30)
            picker.setOption("set", 1)
            compare(picker.stOwn.palv, 2)
            compare(picker.stOwn.pal, Theme.paletteColours({ count: 3 }, true).map(c => c.toString()))
            picker.reject()
        }
        // a copied code reads back as written: a colour with alpha whose eighth character is a
        // tag letter, and an option byte between a slider's steps
        function test_codes_read_back_as_written() {
            for (const code of ["#a6ccccs168020000k81000335e39786600w1+#a6ccccm210",
                                "#a6ccccs168020000k81000335e39776600w1", "#336699b3", "#33669912"])
                compare(Theme.entryToCode(Theme.codeToEntry(code)), code)
            compare(Theme.codeToEntry("#a6ccccs168020000k81000335e39776600w1").params.sharpness, 46, "a step stays a step")
            // a toggle between its choices is written as the nearest, and reads back as written
            const tog = Theme.entryToCode({ source: "dither", params: { set: 1, match: 0.11 } })
            compare(Theme.entryToCode(Theme.codeToEntry(tog)), tog)
            compare(Theme.codeToEntry(tog).params.match, 0)
            compare(Theme.codeToEntry("#336699b3").blend !== undefined, true, "a colour and a blend, as before")
            // a colour with alpha copies and pastes whole, alone and in a stack
            for (const e of ["#ec8502e1", ({ layers: [({ colour: "#ec8502e1" }), ({ colour: "#e9ebed", source: "grey" })] }), ({ colour: "#ec8502e1", blend: "multiply" })]) {
                const code = Theme.entryToCode(e), back = Theme.codeToEntry(code)
                compare(Theme.entryToCode(back), code)
                compare(String(typeof back === "string" ? back : back.colour || back.layers[0].colour), "#ec8502e1", code)
            }
        }
        // posterize to chosen colours and dither to them share the palette's swatches
        function test_posterize_and_dither_take_chosen_colours() {
            picker.open({ layers: [{ source: "posterize", params: { style: 3, count: 3 } }] }, ({ filters: true, commit: v => committed = v }))
            wait(30)
            let body = part("pickerFilterOptions")
            verify(findChild(body, "palColour_2") && !findChild(body, "palColour_3"))
            verify(!findChild(body, "fillOption_levels").visible, "levels are for the bands")
            picker.setOption("style", 0)
            tryVerify(() => !findChild(part("pickerFilterOptions"), "palColour_0"))
            picker.open({ layers: [{ source: "dither", params: { set: 1, levels: 4 } }] }, ({ filters: true, commit: v => committed = v }))
            wait(30)
            body = part("pickerFilterOptions")
            verify(findChild(body, "palColour_3"), "four chosen colours")
            compare(Theme.filterColours("dither", { set: 1, levels: 4 }).length, 4)
            compare(Theme.filterColours("dither", { set: 0 }).length, 0)
        }

        // ---- the layer stack ----
        function test_a_stack_is_built_and_committed() {
            open(520, 620, 1, "opal", [])
            compare(picker.layerCount, 1)
            picker.addLayer()
            compare(picker.layerCount, 2)
            compare(picker.layerAt, 1, "the new layer is the one being edited")
            // a layer arrives still, which is the whole mitigation for no cap
            compare(picker.stSpeed, 0)
            picker.sourceMode = "rainbow"
            picker.loadOnWheel(Qt.color("#8040c0"))
            findChild(part("pickerEditor"), "pickerLever_layerOpacity").apply(0.5)
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(Theme.sourceOf(committed.layers[0]), "opal")
            compare(Theme.sourceOf(committed.layers[1]), "rainbow")
            compare(Theme.colorOf(committed.layers[1], "#000000").toString(), "#8040c0")
            fuzzyCompare(committed.layers[1].opacity, 0.5, 0.01)
            verify(committed.layers[0].opacity === undefined, "a full layer is not written")
        }

        function test_a_layer_keeps_what_the_controls_never_touched() {
            // a stack whose second layer carries an option this build has no
            // control for: selecting away from it and back must not drop it
            picker.open({ layers: [ { colour: "#112233", source: "opal", params: { speed: 0 } },
                                    { colour: "#445566", source: "doodle",
                                      params: { speed: 0, grain: 0.7 } } ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(picker.layerCount, 2)
            picker.selectLayer(1)
            compare(picker.sourceMode, "doodle")
            picker.selectLayer(0)
            picker.selectLayer(1)
            mouseClick(part("pickerAccept"))
            compare(committed.layers[1].params.grain, 0.7)
        }

        // an edge's width is the entry's, not a layer's: a colour edit keeps it
        function test_an_edge_keeps_its_width() {
            picker.open({ colour: "#112233", width: 3 }, ({ commit: v => committed = v, tints: false }))
            wait(30)
            picker.loadOnWheel(Qt.color("#c04080"))
            mouseClick(part("pickerAccept"))
            compare(committed.width, 3)
            compare(Theme.colorOf(committed, "#000000").toString(), "#c04080")
            picker.open({ width: 2, layers: [ "#112233", { colour: "#445566", source: "opal", params: { speed: 0 } } ] },
                        ({ commit: v => committed = v, blend: true }))
            wait(30)
            picker.loadOnWheel(Qt.color("#c04080"))
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(committed.width, 2)
        }
        // a layer naming a role stays that role, in Simple and Advanced
        function test_a_role_layer_is_kept() {
            const recipe = { layers: [ { kind: "Surface.Control.Button" }, { kind: "Ink.Text.OnButton", opacity: 0.08 } ] }
            picker.setAdvanced(false)
            picker.open(recipe, ({ commit: v => committed = v, blend: true, tints: false }))
            wait(30)
            mouseClick(part("pickerAccept"))
            compare(JSON.stringify(committed), JSON.stringify(recipe))
            picker.setAdvanced(true)
            picker.open(recipe, ({ commit: v => committed = v, blend: true, tints: false }))
            wait(30)
            picker.selectLayer(1)
            picker.selectLayer(0)
            mouseClick(part("pickerAccept"))
            compare(JSON.stringify(committed), JSON.stringify(recipe))
        }
        // Colour from › a role: the layer is { kind, opacity }, at the layer's opacity
        function test_a_layer_takes_a_role() {
            picker.open({ layers: [ "#112233", "#445566" ] }, ({ commit: v => committed = v, blend: true, tints: false }))
            wait(30)
            picker.selectLayer(1)
            picker.followRole("text")
            compare(picker.layerRole, "text")
            findChild(part("pickerEditor"), "pickerLever_layerOpacity").apply(0.08)
            mouseClick(part("pickerAccept"))
            compare(committed.layers[0], "#112233")
            compare(committed.layers[1].kind, "text")
            fuzzyCompare(committed.layers[1].opacity, 0.08, 0.001)
            verify(committed.layers[1].colour === undefined, "no colour beside the role")
            // Own puts the role's colour back as the layer's own
            picker.open(committed, ({ commit: v => committed = v, blend: true, tints: false }))
            wait(30)
            picker.selectLayer(1)
            compare(picker.layerRole, "text")
            picker.followRole("")
            mouseClick(part("pickerAccept"))
            verify(committed.layers[1].kind === undefined)
        }

        function test_reorder_remove_and_mute() {
            picker.open({ layers: [ { colour: "#112233", source: "opal", params: { speed: 0 } },
                                    { colour: "#445566", source: "gloss", params: { speed: 0 } } ] },
                        ({ commit: v => committed = v, preview: v => preview = v, blend: true, adaptive: true }))
            wait(30)
            picker.selectLayer(1)
            picker.moveLayer(-1)
            compare(picker.layerAt, 0)
            compare(Theme.sourceOf(picker.layerEntries()[0]), "gloss")
            compare(Theme.sourceOf(picker.layerEntries()[1]), "opal")
            // muting is a way of seeing what a layer does, not an edit
            picker.toggleMute(0)
            verify(!picker.layerShown(0))
            compare(picker.previewValue().layers, undefined, "one layer left is written flat")
            compare(Theme.sourceOf(picker.previewValue()), "opal")
            compare(picker.currentValue().layers.length, 2, "and the muted layer is still committed")
            picker.toggleMute(0)
            picker.removeLayer()
            compare(picker.layerCount, 1)
            mouseClick(part("pickerAccept"))
            compare(Theme.sourceOf(committed), "opal", "a stack of one goes back out flat")
            verify(committed.layers === undefined)
        }
        property var preview: null

        // The box holds a colour. The whole entry is what Copy moves (a stack
        // of fills with their own options is not something to read in a text
        // box), and typing a colour dyes rather than stripping the fill off.
        function test_the_box_is_a_hex_field() {
            open(520, 620, 1, "opal", [])
            const code = part("pickerCode")
            compare(code.text, "#315080")
            picker.addLayer()
            compare(code.text, picker.hexOf(picker.current))
            verify(picker.copyEntry !== undefined)
            verify(Theme.entryToCode(picker.currentValue()).indexOf("+") > 0,
                   "and Copy moves the stack, separator and all")
            // the alpha first, as the code writes it, and only when there is one
            picker.alpha = 0.5; picker.syncHex(true)
            compare(code.text.length, 9)
            compare(code.text.substr(1, 2), "80")
            picker.alpha = 1; picker.syncHex(true)
            compare(code.text.length, 7)
            // a bare hex dyes the layer being edited
            picker.sourceMode = "rainbow"
            verify(picker.applyText("#204080"))
            compare(picker.sourceMode, "rainbow", "the fill survives a colour typed over it")
            compare(picker.current.toString(), "#204080")
            verify(picker.applyText("#80204080"), "and takes an alpha as the code writes one")
            compare(picker.current.toString(), "#80204080")
            verify(!picker.applyText("#nope"), "what cannot be a colour is refused")
            compare(picker.current.toString(), "#80204080", "and changes nothing")
            // a whole code replaces
            verify(picker.applyText("#112233s0f8080400+#445566"))
            compare(picker.layerCount, 2)
            compare(Theme.sourceOf(picker.layers[0]), "opal")
        }

        // The box is the selected layer's colour, never the entry's code, so
        // typing over it changes that colour and nothing else.
        function test_the_box_reads_the_selected_layers_colour() {
            picker.open({ layers: [ ({ colour: "#112233", source: "opal", params: { speed: 0.4 } }),
                                    ({ colour: "#445566", source: "gloss", params: { speed: 0 } }) ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            const code = part("pickerCode")
            compare(code.text, "#112233")
            picker.selectLayer(1)
            compare(code.text, "#445566")
            picker.selectLayer(0)
            compare(code.text, "#112233")
            // typing sets that colour and nothing else
            verify(picker.applyText("#ff0000"))
            picker.livePreview()
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(committed.layers[0].colour, "#ff0000")
            compare(Theme.sourceOf(committed.layers[0]), "opal")
            fuzzyCompare(committed.layers[0].params.speed, 0.4, 0.001)
            compare(committed.layers[1].colour, "#445566")
            compare(Theme.sourceOf(committed.layers[1]), "gloss")
        }

        function test_typing_a_hex_edits_the_selected_stop() {
            open(520, 620, 1, "lucent", stops)
            picker.editColour(2)
            compare(part("pickerCode").text, stops[2])
            verify(picker.applyText("#00ff00"))
            picker.livePreview()
            mouseClick(part("pickerAccept"))
            compare(committed.params.colours[2], "#00ff00")
            compare(committed.params.colours[1], stops[1])
            compare(committed.params.colours[3], stops[3])
        }

        // A gradient is its order: the stops move, the colours do not.
        function test_the_stops_reorder() {
            open(520, 620, 1, "lucent", stops)
            verify(!part("stopLeft").visible, "nothing selected, nothing to move")
            picker.editColour(0)
            wait(30)   // the arrows appear: the row is not laid out until then
            verify(!part("stopLeft").enabled, "the first stop has no left")
            verify(part("stopRight").enabled)
            mouseClick(part("stopRight"))
            compare(picker.editing, 1, "the stop stays selected where it landed")
            compare(picker.liveStops[0], stops[1])
            compare(picker.liveStops[1], stops[0])
            picker.editColour(5)
            wait(30)
            verify(!part("stopRight").enabled, "the last stop has no right")
            mouseClick(part("stopLeft"))
            compare(picker.editing, 4)
            mouseClick(part("pickerAccept"))
            compare(committed.params.colours[0], stops[1])
            compare(committed.params.colours[1], stops[0])
            compare(committed.params.colours[4], stops[5])
            compare(committed.params.colours[5], stops[4])
        }

        // Simple is a dye: no fill selection at all, and it never changes what
        // an entry is. A stack visited in Simple comes back a stack.
        function test_simple_dyes_and_changes_nothing_else() {
            picker.setAdvanced(false)
            picker.open({ layers: [ { colour: "#112233", source: "opal", params: { speed: 0 } },
                                    { colour: "#445566", source: "gloss", params: { speed: 0 } } ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            verify(!part("pickerFill").visible, "no fill selection")
            verify(!part("pickerLayers").visible, "and no stack to take apart")
            verify(!part("paletteStops").visible)
            compare(picker.levers.length, 0)
            inside(part("saturationValue")); inside(part("hueStrip")); inside(part("alphaStrip"))
            inside(part("pickerAccept"))
            picker.loadOnWheel(Qt.color("#c04080"))
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2, "still a stack of two")
            compare(Theme.sourceOf(committed.layers[0]), "opal", "still an opal")
            compare(Theme.sourceOf(committed.layers[1]), "gloss")
            // every layer with a base colour takes the dye, not just the one
            // the wheel was holding
            compare(Theme.colorOf(committed.layers[0], "#000000").toString(), "#c04080")
            compare(Theme.colorOf(committed.layers[1], "#000000").toString(), "#c04080")
        }

        // a layer following a tint keeps its own shade: opening, or dyeing another layer, leaves it
        function test_simple_leaves_a_tinted_layer_alone() {
            picker.setAdvanced(false)
            const stack = { layers: [ { colour: "#c8cccc", source: "colour" },
                                      { colour: "#e9e9e9", mask: "core", maskDist: 2, tint: { id: "silver", l: 0.092, dc: -0.004, hue: 89.9 } } ] }
            picker.open(stack, ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(Theme.colorOf(picker.currentValue().layers[1], "#000000").toString(), "#e9e9e9", "as opened")
            picker.loadOnWheel(Qt.color("#c04080"))
            mouseClick(part("pickerAccept"))
            compare(Theme.colorOf(committed.layers[1], "#000000").toString(), "#e9e9e9")
            compare(committed.layers[1].tint.l, 0.092)
        }

        function test_simple_and_advanced_lose_nothing_either_way() {
            picker.setAdvanced(true)
            picker.open({ layers: [ { colour: "#112233", source: "opal",
                                      params: { speed: 0.4, scale: 3, angle: 90 } },
                                    { colour: "#445566", source: "gloss", params: { speed: 0 },
                                      opacity: 0.5 } ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            picker.setAdvanced(false)
            wait(20)
            picker.setAdvanced(true)
            wait(20)
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(committed.layers[0].params.speed, 0.4)
            compare(committed.layers[0].params.scale, 3)
            compare(committed.layers[0].params.angle, 90)
            fuzzyCompare(committed.layers[1].opacity, 0.5, 0.01)
        }

        // An entry Simple could not edit does not get the Simple view, and
        // does not get a toggle offering one either.
        function test_an_entry_with_no_base_colour_is_advanced() {
            picker.setAdvanced(false)
            picker.open({ source: "adaptive", amounts: { hue: 0, lum: -1, sat: 0, opacity: 1 } },
                        ({ commit: v => committed = v, adaptive: true }))
            wait(30)
            verify(!picker.canDye)
            verify(picker.advanced, "an entry with nothing to dye opens advanced")
            verify(!findChild(picker, "pickerMode").visible)
        }

        // ---- the fill selector, in its own window ----
        function test_the_fill_selector_picks_for_the_selected_layer() {
            open(460, 460, 1, "opal", [])
            picker.addLayer()
            compare(picker.layerAt, 1)
            openSel()
            verify(sel().visible)
            mouseClick(selPart("fillTile_lava"))
            wait(30)
            compare(picker.sourceMode, "lava", "applied at once, without dismissing")
            verify(sel().visible, "and the gallery stays open to compare against")
            mouseClick(selPart("fillTile_rim"))
            wait(30)
            compare(picker.sourceMode, "rim")
            // the layer below is untouched
            compare(Theme.sourceOf(picker.layerEntries()[0]), "opal")
            sel().visible = false
        }

        function test_the_filters_narrow_the_gallery() {
            open(460, 460, 1, "opal", [])
            openSel()
            const all = sel().kinds.length
            verify(all > 20, "every kind and every plugin's")
            mouseClick(selPart("fillFilter_shape"))
            wait(20)
            verify(sel().kinds.length < all)
            for (const k of sel().kinds) verify(Theme.fillShape(k), k + " is shape-aware")
            mouseClick(selPart("fillFilter_palette"))
            wait(20)
            for (const k of sel().kinds) verify(Theme.fillShape(k) && Theme.fillPalette(k), k)
            mouseClick(selPart("fillFilter_shape"))
            mouseClick(selPart("fillFilter_palette"))
            wait(20)
            compare(sel().kinds.length, all)
            sel().visible = false
        }

        function test_the_gallery_goes_when_the_picker_does() {
            open(460, 460, 1, "opal", [])
            openSel()
            verify(sel().visible)
            picker.reject()
            wait(20)
            verify(!sel().visible, "an orphan gallery has nothing to select for")
        }

        // ---- a kind's own options ----
        function settings() { return findChild(picker, "fillSettings") }
        function optRow(name) { return findChild(findChild(settings(), "fillSettingsBody"), "fillOption_" + name) }

        // the shipped themes' slow speeds, fine bevels and hairline edges sit on a lever step
        function test_fine_values_sit_on_a_step() {
            open(400, 380, 1, "bevel", [])
            const on = (v, s) => Math.abs(v / s - Math.round(v / s)) < 1e-6
            const sp = picker.levers.find(l => l.key === "stSpeed")
            for (const v of [-0.035, 0.055, 0.12]) verify(on(v, sp.step), "speed " + v)
            const t = Theme.fillOptionTables.bevel
            verify(on(0.45, t.find(o => o.name === "shine").step))
            verify(on(0.35, t.find(o => o.name === "ambient").step))
            verify(on(1.2, t.find(o => o.name === "edge").step))
            part("pickerLever_stSpeed").apply(0.055)
            mouseClick(part("pickerAccept"))
            compare(committed.params.speed, 0.055)
        }
        function test_a_kinds_own_options_are_set_and_committed() {
            open(460, 460, 1, "raster", [])
            verify(part("pickerFillSettings").visible, "raster names options of its own")
            settings().openBeside(); wait(40)
            compare(settings().options.length, 2)
            // the table's default is what an entry that names no value has
            compare(optRow("pixels").amount, 48)
            compare(optRow("trail").amount, 18)
            optRow("pixels").apply(96)
            optRow("trail").apply(30)
            wait(30)
            mouseClick(part("pickerAccept"))
            compare(committed.params.pixels, 96)
            compare(committed.params.trail, 30)
            compare(committed.source, "raster")
            settings().visible = false
        }

        function test_expanded_material_settings_fit_and_commit_data() {
            const rows = []
            for (const kind of ["toon", "bevel", "cloud"])
                for (const scale of [1, 1.5]) rows.push({ tag: kind + "-" + scale, kind: kind, scale: scale })
            return rows
        }
        function test_expanded_material_settings_fit_and_commit(data) {
            open(400, 380, data.scale, data.kind, [], 1.3)
            settings().openBeside()
            wait(60)
            const area = settings().contentItem
            const body = findChild(settings(), "fillSettingsBody")
            noScroll(body)
            compare(settings().options.length, 8)
            for (const option of settings().options) {
                const row = findChild(body, "fillOption_" + option.name)
                if (row.shown) insideOf(area, row)
                if (!option.toggle) {
                    const value = option.to === option.value ? option.from : option.to
                    row.apply(value)
                    fuzzyCompare(picker.optionOf(option.name), value, 0.001)
                }
            }
            if (data.kind === "bevel") {
                verify(findChild(body, "fillToggle_inset_raised").active)
                mouseClick(findChild(body, "fillToggle_inset_inset"))
                compare(picker.optionOf("inset"), 1)
            }
            picker.accept()
            verify(committed !== null)
            const saved = Theme.styledOf(committed).own
            for (const option of settings().options)
                if (!option.toggle) fuzzyCompare(saved[option.name], option.to === option.value ? option.from : option.to, 0.001, option.name)
        }

        // A kind with only the three levers every kind understands has no
        // button: one that opens an empty window is worse than none.
        function test_a_kind_with_no_options_has_no_button() {
            open(460, 460, 1, "rainbow", [])
            compare(Theme.fillOptions("rainbow").length, 0)
            verify(!part("pickerFillSettings").visible)
        }

        // An option a theme names but this build has never heard of rides
        // back out untouched, so opening a role here does not flatten what a
        // later melo wrote.
        function test_an_unknown_option_survives_a_visit() {
            picker.open({ colour: "#ff0000", source: "raster",
                          params: { speed: 0, scale: 1, angle: 0, pixels: 64, wormhole: 3 } },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(picker.optionOf("pixels"), 64, "a value the table knows")
            mouseClick(part("pickerAccept"))
            compare(committed.params.pixels, 64)
            compare(committed.params.wormhole, 3, "and one it does not")
        }

        function test_the_settings_go_when_the_kind_stops_having_any() {
            open(460, 460, 1, "raster", [])
            settings().openBeside(); wait(40)
            verify(settings().visible)
            openSel()
            mouseClick(selPart("fillTile_rainbow"))
            wait(40)
            verify(!settings().visible, "rainbow has none, so there is nothing to show")
            sel().visible = false
        }

        // ---- phase, and A/B ----
        function test_a_phase_offset_is_per_layer() {
            open(460, 460, 1, "opal", [])
            picker.addLayer()
            compare(picker.layerCount, 2)
            const lever = findChild(part("pickerEditor"), "pickerLever_layerPhase")
            verify(lever, "a second layer is where a phase offset means anything")
            lever.apply(0.4)
            mouseClick(part("pickerAccept"))
            fuzzyCompare(committed.layers[1].phase, 0.4, 0.01)
            verify(committed.layers[0].phase === undefined, "0 is not written")
            // and it survives a code
            const back = Theme.codeToEntry(Theme.entryToCode(committed))
            fuzzyCompare(Theme.layersOf(back)[1].phase, 0.4, 0.01)
        }

        function test_comparing_shows_the_entry_as_it_was_opened() {
            let preview = null
            picker.open({ colour: "#112233", source: "opal", params: { speed: 0 } },
                        ({ commit: v => committed = v, preview: v => preview = v,
                           blend: true, adaptive: true }))
            wait(30)
            picker.loadOnWheel(Qt.color("#ff0000"))
            picker.livePreview()
            wait(60)
            compare(Theme.colorOf(preview, "#000000").toString(), "#ff0000")
            picker.comparing = true
            compare(Theme.colorOf(preview, "#000000").toString(), "#112233", "what was there")
            compare(Theme.sourceOf(preview), "opal")
            picker.comparing = false
            compare(Theme.colorOf(preview, "#000000").toString(), "#ff0000", "and back")
            // comparing is a glance, not an edit
            mouseClick(part("pickerAccept"))
            compare(Theme.colorOf(committed, "#000000").toString(), "#ff0000")
        }

        // ---- swatches ----
        function shelf() { return findChild(picker, "swatchShelf") }
        function openShelf() { shelf().openBeside(); wait(40); return shelf() }

        // A personal swatch is quick access: applied by value, never stamped,
        // so changing it later changes nothing already placed.
        function test_a_personal_swatch_is_applied_by_value() {
            open(460, 460, 1, "opal", [])
            picker.addLayer()
            picker.sourceMode = "gloss"
            picker.loadOnWheel(Qt.color("#8040c0"))
            openShelf()
            shelf().swatches = []
            shelf().add("glass rim")
            compare(shelf().swatches.length, 1)
            const id = shelf().swatches[0].id
            compare(shelf().swatches[0].entry.layers.length, 2, "the whole stack, not the top of it")

            picker.open("#112233", ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(picker.layerCount, 1)
            picker.applySwatch(id, shelf().swatches[0].entry, false)
            wait(30)
            compare(picker.layerCount, 2, "a copy of the stack, written in")
            compare(picker.entryFrom, "", "and no stamp: it is this role's own now")
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            verify(committed.from === undefined)
            compare(Theme.sourceOf(committed), "opal")
            shelf().visible = false
        }

        // A theme swatch is used: a role that takes one is stamped with it,
        // an edit by hand lets go of the stamp, and changing the swatch
        // reaches every role still using it (which needs the backend; what
        // is asserted here is the stamp and the entry it writes).
        function test_a_theme_swatch_is_used_until_edited_by_hand() {
            open(460, 460, 1, "opal", [])
            const sw = ({ id: "t9", name: "brand", entry: ({ colour: "#123456", source: "opal", params: { speed: 0 } }) })
            picker.applySwatch(sw.id, sw.entry, true)
            wait(30)
            compare(picker.entryFrom, "t9")
            compare(picker.currentValue().from, "t9", "the role carries the swatch it uses")
            picker.loadOnWheel(Qt.color("#ff0000")); picker.livePreview()   // what a drag on the wheel does
            wait(30)
            compare(picker.entryFrom, "", "edited by hand: its own now")
            picker.applySwatch(sw.id, sw.entry, true); wait(30)
            picker.applyText("#00ff00")
            compare(picker.entryFrom, "", "typed: its own now")
            picker.applySwatch(sw.id, sw.entry, true); wait(30)
            picker.applyText("#00ff00s0f804000")
            compare(picker.entryFrom, "", "pasted: its own now")
            picker.applySwatch(sw.id, sw.entry, true); wait(30)
            const st = shelf().stamped(picker.currentValue(), "t9")
            compare(st.from, "t9")
            compare(Theme.colorOf(st, "#000000").toString(), "#123456")
            compare(shelf().stamped("#abcdef", "t9").colour, "#abcdef")
            mouseClick(part("pickerAccept"))
            compare(committed.from, "t9")
        }

        // A Desktop swatch writes the desktop's sentinel, not its colour today,
        // and keeps it until the colour is moved off it by hand.
        function test_a_desktop_swatch_writes_the_sentinel() {
            open(460, 460, 1, "opal", [])
            picker.setAdvanced(false)
            picker.open("#112233", ({ commit: v => committed = v, adaptive: true }))
            openShelf()
            const bodyItem = findChild(shelf(), "swatchShelfBody")
            const accent = Theme.desktop.highlight.toString().slice(0, 7)
            const sw = findChild(bodyItem, "desktopSwatch_Accent")
            verify(sw !== null && sw.visible)
            mouseClick(sw, sw.width / 2, Theme.ctl(20))
            wait(30)
            compare(picker.currentValue(), "systemaccent:" + accent)
            compare(picker.current.toString(), accent, "the wheel shows the desktop's colour")
            mouseClick(part("pickerAccept"))
            compare(committed, "systemaccent:" + accent)

            picker.open("system:window", ({ commit: v => committed = v, adaptive: true }))
            wait(30)
            compare(picker.current.toString(), Theme.desktop.window.toString())
            mouseClick(part("pickerAccept"))
            compare(committed, "system:window", "opened and kept: still the desktop's")

            picker.open("system:text", ({ commit: v => committed = v, adaptive: true }))
            wait(30)
            picker.loadOnWheel(Qt.color("#ff0000")); picker.livePreview()
            mouseClick(part("pickerAccept"))
            compare(committed, "#ff0000", "moved by hand: its own colour now")
            compare(Theme.entryLabel("system:window"), "desktop window")
            compare(Theme.entryLabel("system:borderStrong"), "desktop strong border")
            compare(Theme.colorOf("systemaccent:#000000", "#ffffff").toString(), accent)
            shelf().visible = false
        }

        // Colour from › Desktop: the colour is the desktop colour itself, no tint; Own is its colour now
        function test_colour_from_desktop_holds_the_desktop_colour() {
            open(460, 460, 1, "opal", [])
            picker.open("#112233", ({ commit: v => committed = v }))
            wait(30)
            compare(picker.desktopNow, "")
            picker.followDesktop("system:window")
            compare(picker.desktopNow, "system:window")
            compare(picker.editRef, null)
            compare(picker.currentValue(), "system:window")
            compare(picker.current.toString(), Theme.desktop.window.toString())
            picker.followDesktop("system:base")
            compare(picker.currentValue(), "system:base")
            mouseClick(part("pickerAccept"))
            compare(committed, "system:base")
            picker.open("system:base", ({ commit: v => committed = v }))
            wait(30)
            compare(picker.desktopNow, "system:base")
            picker.loadOnWheel(Qt.color("#ff0000")); picker.livePreview()
            compare(picker.desktopNow, "")
            compare(picker.currentValue(), "#ff0000")
            picker.reject()
        }

        // the shelf's Desktop section offers every desktop role melo reads
        function test_desktop_swatches_are_every_role() {
            open(460, 460, 1, "opal", [])
            picker.open("#112233", ({ commit: v => committed = v }))
            openShelf()
            const bodyItem = findChild(shelf(), "swatchShelfBody")
            const names = ["Accent", "Accent hover", "Window", "Base", "Elevated", "Overlay", "Hover", "Selected",
                           "Border", "Strong border", "Text", "Soft text", "Dim text", "Faint text"]
            compare(shelf().desktopSwatches.map(s => s.name), names)
            for (const n of names) verify(findChild(bodyItem, "desktopSwatch_" + n) !== null, n)
            const sw = findChild(bodyItem, "desktopSwatch_Strong border")
            mouseClick(sw, sw.width / 2, Theme.ctl(20))
            wait(30)
            compare(picker.currentValue(), "system:borderStrong")
            mouseClick(part("pickerAccept"))
            compare(committed, "system:borderStrong")
            shelf().visible = false
        }

        // A theme travels with the swatches its own roles were stamped with,
        // so on another machine the shelf they came from is not needed. They
        // land here read-only beside the profile's, and promoting one COPIES
        // it — the theme keeps its own and stays complete on its own.
        function test_a_themes_swatches_are_promoted_by_copying() {
            open(460, 460, 1, "opal", [])
            openShelf()
            shelf().swatches = []
            const fromTheme = ({ id: "t1", name: "shipped",
                                 entry: ({ colour: "#123456", source: "opal" }) })
            shelf().promote(fromTheme)
            compare(shelf().swatches.length, 1)
            compare(shelf().swatches[0].name, "shipped")
            verify(shelf().swatches[0].id !== "t1",
                   "an id of its own: editing the copy must not read as editing the theme's")
            compare(Theme.sourceOf(shelf().swatches[0].entry), "opal")
            verify(shelf().hasByName("shipped"))
            shelf().visible = false
        }

        // A swatch can be added to the theme directly. With no ThemeBackend
        // here, the controls must be reachable and the two writes no-ops; the
        // list arithmetic is checked directly.
        function test_the_theme_section_offers_add_and_remove() {
            open(460, 460, 1, "opal", [])
            openShelf()
            const bodyItem = findChild(shelf(), "swatchShelfBody")
            verify(shelf().themeSection, "open, so the theme's section is there to add into")
            verify(findChild(bodyItem, "themeSwatchAdd") !== null)
            verify(findChild(bodyItem, "themeSwatchName") !== null)
            // no backend: naming one changes nothing and raises nothing
            shelf().addToTheme("brand")
            compare(shelf().themeSwatches.length, 0)
            shelf().dropFromTheme("whatever")
            compare(shelf().themeSwatches.length, 0)
            // an empty name is refused before the backend is asked
            shelf().addToTheme("   ")
            compare(shelf().themeSwatches.length, 0)
            shelf().visible = false
        }

        // the arithmetic both removes run on
        function test_a_list_loses_only_the_id_named() {
            const list = [({ id: "a" }), ({ id: "b" }), ({ id: "c" })]
            compare(shelf().withoutId(list, "b").length, 2)
            compare(shelf().withoutId(list, "b")[1].id, "c")
            compare(shelf().withoutId(list, "gone").length, 3)
            compare(list.length, 3, "the list it was given is not the one it changed")
        }

        function test_a_swatch_is_dropped() {
            open(460, 460, 1, "opal", [])
            openShelf()
            shelf().swatches = []
            shelf().add("one"); shelf().add("two")
            compare(shelf().swatches.length, 2)
            shelf().drop(shelf().swatches[0].id)
            compare(shelf().swatches.length, 1)
            compare(shelf().swatches[0].name, "two")
            shelf().visible = false
        }

        // An entry whose stamp names a swatch nobody has still renders: the
        // entry carries its own value, and the stamp is only a label.
        function test_a_stamp_naming_nothing_is_harmless() {
            picker.open({ colour: "#112233", source: "opal", params: { speed: 0 },
                          from: "gone-forever" },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(picker.entryFrom, "gone-forever")
            compare(Theme.sourceOf(picker.currentValue()), "opal")
            compare(Theme.rolesFrom("gone-forever").length, 0)
            mouseClick(part("pickerAccept"))
            compare(committed.from, "gone-forever", "and it rides back out untouched")
        }

        // ---- per-layer blend ----
        function test_blend_is_per_layer() {
            open(460, 460, 1, "opal", [])
            picker.blendMode = "multiply"
            picker.addLayer()
            compare(picker.blendMode, "normal", "a new layer does not inherit the one below")
            picker.blendMode = "screen"
            mouseClick(part("pickerAccept"))
            compare(committed.layers[0].blend, "multiply")
            compare(committed.layers[1].blend, "screen")
            // the bottom layer's is the entry's: it is what the whole stack
            // meets the surface behind it with, and BlendSurface reads it
            compare(Theme.blendOf(committed), "multiply")
            // and a code carries both
            const back = Theme.codeToEntry(Theme.entryToCode(committed))
            compare(Theme.layersOf(back)[0].blend, "multiply")
            compare(Theme.layersOf(back)[1].blend, "screen")
        }

        // The bottom layer's blend is the entry's (how the whole stack meets
        // the window behind it), and nothing captures that, so it can only be
        // one of the GPU's blend factors. A layer above it meets the layers
        // under it, which ARE ours, so every mode is available there.
        function test_the_bottom_layer_is_limited_to_what_the_gpu_can_do() {
            open(460, 460, 1, "opal", [])
            compare(picker.blendChoices.length, picker.blendModes.length)
            for (const m of picker.blendChoices)
                verify(Theme.blendIsHardware(m === "normal" ? "" : m), m + " is a blend factor")
            picker.addLayer()
            compare(picker.layerAt, 1)
            verify(picker.blendChoices.length > picker.blendModes.length)
            for (const m of ["overlay", "soft light", "difference", "hue", "luminosity", "darken"])
                verify(picker.blendChoices.indexOf(m) > 0, m + " is offered above the bottom")
            picker.blendMode = "overlay"
            mouseClick(part("pickerAccept"))
            compare(committed.layers[1].blend, "overlay")
            // and it survives a code, past what a one-nibble tag can hold
            compare(Theme.layersOf(Theme.codeToEntry(Theme.entryToCode(committed)))[1].blend, "overlay")
        }

        function test_a_mode_past_the_nibble_still_round_trips() {
            const e = ({ layers: ["#112233", ({ colour: "#445566", blend: "luminosity" })] })
            const code = Theme.entryToCode(e)
            verify(code.indexOf("n10") > 0, "a two-digit tag past fifteen: " + code)
            compare(Theme.layersOf(Theme.codeToEntry(code))[1].blend, "luminosity")
            // ...and the ones inside it keep the tag every saved code uses
            const old = Theme.entryToCode({ layers: ["#112233", ({ colour: "#445566", blend: "screen" })] })
            verify(old.indexOf("b2") > 0, old)
        }

        // ---- mask mode, and solo ----
        function test_a_layer_is_confined_to_the_edge_or_the_interior() {
            open(460, 520, 1, "opal", [])
            picker.addLayer()
            compare(picker.layerMask, "all")
            verify(!findChild(part("pickerEditor"), "pickerLever_layerMaskDist"),
                   "no band to set while the layer covers everything")
            mouseClick(findChild(part("pickerEditor"), "pickerMask_edge"))
            wait(20)
            compare(picker.layerMask, "edge")
            const band = findChild(part("pickerEditor"), "pickerLever_layerMaskDist")
            verify(band, "a band appears once there is one")
            band.apply(6)
            mouseClick(part("pickerAccept"))
            compare(committed.layers[1].mask, "edge")
            compare(committed.layers[1].maskDist, 6)
            verify(committed.layers[0].mask === undefined, "the whole shape is not written")
            // and it survives a code
            const back = Theme.layersOf(Theme.codeToEntry(Theme.entryToCode(committed)))
            compare(back[1].mask, "edge")
            fuzzyCompare(back[1].maskDist, 6, 0.2)
        }

        function test_solo_shows_one_layer_and_commits_all_of_them() {
            picker.open({ layers: [ { colour: "#112233", source: "opal", params: { speed: 0 } },
                                    { colour: "#445566", source: "gloss", params: { speed: 0 } },
                                    { colour: "#778899" } ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            compare(picker.layerCount, 3)
            picker.selectLayer(1)
            picker.toggleSolo()
            compare(picker.soloAt, 1)
            verify(!picker.layerShown(0) && picker.layerShown(1) && !picker.layerShown(2))
            compare(Theme.sourceOf(picker.previewValue()), "gloss", "only the soloed layer is shown")
            compare(picker.currentValue().layers.length, 3, "and all three are committed")
            // muting is the same question the other way round, and clears solo
            picker.toggleMute(0)
            compare(picker.soloAt, -1)
            verify(!picker.layerShown(0) && picker.layerShown(1) && picker.layerShown(2))
            picker.toggleSolo()
            picker.toggleSolo()
            compare(picker.soloAt, -1, "and it toggles off")
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 3)
        }

        // ---- the layout ----
        // The stack spans the whole entry. The colour column holds the colour
        // and its palette stops; the layer column holds the selected layer's
        // fill, levers, mask and blend.
        function under(ancestor, item) {
            let p = item
            while (p) { if (p === ancestor) return true; p = p.parent }
            return false
        }
        // The stack is a list, down the left; everything the selected layer IS
        // goes down the right, its colour with it, since a colour is one of a
        // layer's properties.
        function test_the_rail_is_the_stack_and_the_pane_is_the_layer() {
            open(560, 620, 1, "lucent", stops)
            const rail = part("pickerLayers")
            const pane = part("pickerFill").parent
            verify(rail !== pane)
            verify(under(rail, part("pickerLayer_0")), "the stack is in the rail")
            verify(under(part("pickerFooter"), part("pickerLayerTools")), "the layer keys sit in the footer's row")
            verify(under(part("pickerFooter"), part("pickerCost")), "the stack's cost sits on the footer's line")
            for (const n of ["saturationValue", "hueStrip", "alphaStrip", "paletteStops",
                             "pickerFill", "pickerBlends", "pickerMask", "pickerSpace"])
                verify(under(pane, part(n)), n + " is the layer's")
            verify(under(pane, findChild(part("pickerEditor"), "pickerLever_stSpeed")))
        }

        // What acts on the stack sits under it, in the window's one footer row: the layer keys
        // under the rail's column, the entry's keys on the right, one baseline, one key height
        function test_the_layer_keys_share_the_footer_row() {
            open(560, 620, 1, "lucent", stops)
            const dlg = part("colourPickerDialog")
            const rail = part("pickerLayers"), keys = part("pickerLayerTools")
            const add = part("pickerLayerAdd"), ok = part("pickerAccept")
            const at = (it) => it.mapToItem(dlg, 0, 0)
            verify(Math.abs(at(keys).x - at(rail).x) < 1, "under the rail's column: " + at(keys).x + " / " + at(rail).x)
            verify(Math.abs((at(add).y + add.height) - (at(ok).y + ok.height)) < 1, "one baseline with OK")
            compare(add.height, ok.height, "one key height")
            const y = at(add).y
            picker.addLayer(); wait(30)
            compare(at(add).y, y, "a layer added leaves the keys where they are")
        }

        // The footer is at the bottom of the window, not at the bottom of a
        // block of content that stops short of it. The window follows its
        // content, so at its own size there is nothing spare, but it can be
        // dragged taller.
        function test_the_footer_and_the_rail_reach_the_real_bottom() {
            open(560, 620, 1, "lucent", stops)
            const area = part("pickerFooter").parent
            const footer = part("pickerFooter")
            picker.height = picker.height + 220   // as a drag on the frame would
            wait(40)
            verify(Math.abs((footer.y + footer.height) - area.height) < 1,
                   "the footer is at the foot: " + (footer.y + footer.height) + " of " + area.height)
            const rail = part("pickerLayers")
            verify(Math.abs((rail.y + rail.height) - (footer.y - Theme.gap(6))) < 2,
                   "and the rail reaches down to it")
        }

        // Top layer first, because the row above draws over the row below.
        function test_the_rail_reads_top_layer_first() {
            picker.open({ layers: [ { colour: "#112233", source: "opal", params: { speed: 0 } },
                                    { colour: "#445566", source: "gloss", params: { speed: 0 } } ] },
                        ({ commit: v => committed = v, blend: true, adaptive: true }))
            wait(30)
            const rows = []
            for (const c of findChild(part("pickerLayers"), "pickerLayer_0").parent.children)
                if (String(c.objectName).indexOf("pickerLayer_") === 0) rows.push(c)
            compare(rows.length, 2)
            verify(rows[0].y < rows[1].y)
            compare(rows[0].at, 1, "the top of the list is the top of the stack")
            compare(rows[1].at, 0)
            // and the arrows mean what they point at
            picker.selectLayer(0)
            picker.moveLayer(1)
            compare(Theme.sourceOf(picker.layerEntries()[1]), "opal", "up the list is up the stack")
        }

        // Seventeen chips is six rows of them in a column that also holds four
        // sliders. A list that long is a list.
        function test_blend_is_a_select_not_a_wall_of_chips() {
            open(520, 560, 1, "lucent", stops)
            picker.addLayer()
            wait(20)
            verify(picker.blendChoices.length > 15)
            const sel = findChild(part("pickerBlends"), "pickerBlendSelect")
            verify(sel && sel.visible, "one control, whatever the list is worth")
            compare(part("pickerBlends").height, Theme.ctl(24), "one row high")
        }

        // Three looks, not three fixes for the same thing.
        function test_the_anchor_is_set_and_committed() {
            open(520, 560, 1, "opal", [])
            compare(picker.layerSpace, "window", "what a fill always did")
            verify(part("pickerSpace").visible, "a pattern has somewhere to be anchored")
            mouseClick(findChild(part("pickerEditor"), "pickerSpace_item"))
            wait(20)
            compare(picker.layerSpace, "item")
            mouseClick(part("pickerAccept"))
            compare(committed.space, "item")
            compare(Theme.layersOf(committed)[0].space, "item")
            compare(Theme.codeToEntry(Theme.entryToCode(committed)).space, "item")
        }

        // A flat colour and a contrast look the same wherever they are
        // measured from, so there is nothing to anchor and no control for it.
        function test_a_kind_with_no_pattern_has_no_anchor() {
            open(520, 560, 1, "colour", [])
            verify(!part("pickerSpace").visible)
        }

        // What was made lately: an accept remembers the entry, newest first,
        // one of each, five at most — the swatch's right-click in settings.
        function test_the_last_five_entries_are_remembered() {
            picker.recents = []
            const codes = ["#101010", "#202020", "#303030", "#404040", "#505050", "#606060"]
            for (const c of codes) {
                open(460, 460, 1, "colour", [])
                picker.applyText(c)
                mouseClick(part("pickerAccept"))
            }
            compare(picker.recents.length, 5, "five at most")
            compare(Theme.entryToCode(picker.recents[0]), "#606060", "newest first")
            compare(Theme.entryToCode(picker.recents[4]), "#202020", "the oldest fell off")
            open(460, 460, 1, "colour", [])
            picker.applyText("#404040")
            mouseClick(part("pickerAccept"))
            compare(picker.recents.length, 5, "one of each")
            compare(Theme.entryToCode(picker.recents[0]), "#404040", "made again is first again")
            compare(Theme.entryLabel(picker.recents[0]), "#404040")
            compare(Theme.entryLabel({ layers: ["#3060ff", ({ source: "opal" }), ({ source: "pixelate" })] }),
                    "#3060ff + opal + pixelate")
            picker.recents = []
        }

        // Auto or literal is a toggle, and the row under it is the one the
        // toggle names: a percentage in auto, pixels in literal
        function test_an_edge_is_auto_by_percent_or_literal_in_pixels() {
            open(560, 620, 1, "bevel", stops)
            const fo = findChild(picker, "fillSettings")
            fo.openBeside(); wait(40)
            const body = findChild(fo, "fillSettingsBody")
            verify(findChild(body, "fillOption_edgeAuto").visible, "the toggle")
            verify(findChild(body, "fillOption_edgeScale").visible, "auto: the percentage")
            verify(!findChild(body, "fillOption_edge").visible, "not the pixels")
            mouseClick(findChild(body, "fillToggle_edgeAuto_px")); wait(20)
            compare(picker.optionOf("edgeAuto"), 0)
            verify(findChild(body, "fillOption_edge").visible, "literal: the pixels")
            verify(!findChild(body, "fillOption_edgeScale").visible, "not the percentage")
            picker.setOption("edge", 12)
            mouseClick(part("pickerAccept"))
            compare(Number(Theme.styledOf(committed).own.edge), 12)
            compare(Number(Theme.styledOf(committed).own.edgeAuto), 0)
            fo.visible = false
        }

        // ---- filters: a layer that changes the layers under it ----
        // Nothing of its own (no colour, no levers, no anchor, no blend), only
        // its options; and nothing to offer where nothing is under it.
        function test_a_filter_is_only_offered_above_the_bottom() {
            open(560, 620, 1, "opal", [])
            openSel()
            verify(!sel().filtersApply, "the bottom layer has nothing under it")
            verify(sel().kinds.indexOf("pixelate") < 0, "so no filter is offered")
            verify(!selPart("fillFilter_filter").visible, "and no chip to ask for one")
            sel().visible = false
            picker.addLayer(); wait(20)
            openSel()
            verify(sel().filtersApply)
            verify(sel().kinds.indexOf("pixelate") >= 0, "a layer with something under it may filter it")
            verify(selPart("fillFilter_filter").visible)
            mouseClick(selPart("fillFilter_filter")); wait(20)
            for (const k of sel().kinds) verify(Theme.isFilter(k), k + " is a filter")
            verify(sel().under !== null, "and each tile shows the filter over the layer below")
            compare(Theme.sourceOf(sel().under), "opal")
            picker.layerAt = 0; wait(20)
            verify(!sel().onlyFilter, "the chip lets go with the layer that could use it")
            verify(sel().kinds.indexOf("opal") >= 0, "and the gallery is whole again")
            sel().visible = false
        }

        function test_a_filter_layer_has_only_its_options() {
            open(560, 620, 1, "opal", [])
            picker.addLayer(); wait(20)
            picker.sourceMode = "posterize"
            verify(picker.isFilterKind)
            verify(!picker.styled && !picker.needsColour, "no colour to pick")
            verify(!part("saturationValue").visible)
            for (const l of picker.levers) verify(l.key.indexOf("st") !== 0, "no fill lever: " + l.key)
            verify(!part("pickerSpace").visible, "nothing to anchor: it has no pattern")
            verify(!part("pickerBlends").visible, "no blend: it replaces what is under it")
            verify(part("pickerMask").visible, "but it can be confined to the edge or the interior")
            verify(!part("pickerFillSettings").visible, "no cog: its options are in the window")
            verify(part("pickerFilterOptions").visible, "and its options are what it is")
            compare(part("pickerFillName").text, "posterize")
            findChild(part("pickerFilterOptions"), "fillOption_levels").apply(2); wait(20)
            mouseClick(part("pickerAccept"))
            compare(committed.layers.length, 2)
            compare(committed.layers[1].source, "posterize")
            compare(committed.layers[1].params.levels, 2)
            compare(Theme.stackPasses(committed), 3,
                    "a filter rung has no fill to render first, and the bottom layer no rung: 1 + 1 + 1")
            // and a code carries the kind and its options
            const back = Theme.layersOf(Theme.codeToEntry(Theme.entryToCode(committed)))
            compare(back[1].source, "posterize")
            compare(back[1].params.own.levels, 2)
        }

        function test_a_filters_thumbnail_shows_it_over_the_layer_below() {
            open(560, 620, 1, "opal", [])
            picker.addLayer(); wait(20)
            picker.sourceMode = "invert"; wait(20)
            const chip = findChild(part("pickerLayer_1"), "") // the row's chip is its first EntryChip
            const face = part("pickerLayer_1").children.filter(c => c.under !== undefined)[0]
            verify(face, "the rail row draws the layer through an EntryChip")
            verify(face.under !== null, "with the layer below as what it filters")
            compare(Theme.sourceOf(face.under), "opal")
            verify(face.filterAlone)
        }

        function test_plain_picker_and_cancel() {
            let preview = null
            picker.open("#315080", ({ commit: v => committed = v, preview: v => preview = v }))
            picker.width = 400; picker.height = 380
            wait(30)
            verify(!part("pickerFill").visible)
            inside(part("pickerAccept"))
            picker.loadOnWheel(Qt.color("#ff0000"))
            picker.livePreview()
            wait(50)
            compare(preview, "#ff0000")
            picker.reject()
            compare(preview, "#315080")
            compare(committed, null)
        }
    
        function test_opening_another_swatch_drops_the_open_ones_edit() {
            let a = null, b = null, aDone = null
            picker.open("#315080", ({ commit: v => aDone = v, preview: v => a = v }))
            wait(30)
            picker.loadOnWheel(Qt.color("#ff0000"))
            picker.livePreview()
            wait(50)
            compare(a, "#ff0000")
            picker.open("#00ff00", ({ commit: v => committed = v, preview: v => b = v }))
            compare(a, "#315080")
            compare(aDone, null)
            picker.reject()
            compare(a, "#315080")
            compare(b, null)   // nothing previewed yet: Cancel has nothing to put back
        }

        // a colour that follows a tint comes back out with its tint: the base
        // of a layer, and each stop of a gradient by its place
        function test_tints_ride_through() {
            const brass = { id: "t1", l: 0.05, c: 1, h: 0 }
            const entry = { layers: [{ colour: "#202830", tint: brass },
                                     { colour: "#c08040", source: "gradient",
                                       params: { speed: 0, scale: 1, angle: 90, colours: ["#c08040", "#806030"],
                                                 tints: [brass, null] } }] }
            picker.open(entry, { commit: (v) => committed = v })
            picker.selectLayer(1)
            picker.editColour(1)
            picker.accept()
            verify(committed !== null)
            compare(committed.layers[0].tint.id, "t1")
            compare(committed.layers[1].params.tints[0].id, "t1")
            compare(committed.layers[1].params.tints[1], null)
            compare(committed.layers[1].params.colours.length, 2)
        }

        // A tint's layer has an Opacity row, written into the layer; its Colour view never
        // writes one into the tint's colour (e1099b7d7)
        function test_a_tint_layer_has_opacity() {
            tintPicker.open("#6dff9c", { commit: (v) => committed = v, tint: { id: "t1", name: "T" } })
            const row = findChild(tintPicker, "pickerLayerOpacity")
            verify(row !== null && !row.visible)
            tintPicker.tintLayers = true
            verify(row.visible)
            verify(tintPicker.levers.every(l => l.key !== "layerOpacity"))
            findChild(tintPicker, "pickerLayerOpacitySlider").committed(0.4)
            compare(tintPicker.layerOpacity, 0.4)
            compare(tintPicker.layerValue().opacity, 0.4)
            tintPicker.tintLayers = false
            compare(typeof tintPicker.layerValue(), "string")
            tintPicker.reject()
        }

        // the compact tint popup is a melo window too: it asks for the glass behind it
        function test_tint_popup_gets_glass() {
            tintPicker.glassed = 0
            tintPicker.open("#6dff9c", { commit: (v) => committed = v })
            verify(tintPicker.glassed > 0)
            tintPicker.reject()
        }

        // ---- a palette entry by name ----
        function keyCtx(got, keys) {
            return { keys: ["accent", "vfd"], key: "", commit: c => got.push(c), commitKey: k => keys.push(k) }
        }
        // the Palette chip's menu: the keys; Own is its own chip. Not opened:
        // openAt reaches for WindowCtl, which lives in melo's binary.
        function choose(label) {
            const acts = picker.keyChoices()
            compare(acts.map(a => a.label), ["accent", "vfd"])
            acts.find(a => a.label === label).act()
            return findChild(picker, "paletteKey")
        }
        function test_a_palette_entry_commits_its_key() {
            const got = [], keys = []
            Theme.p.vfd = "#20e0c0"; Theme.pChanged()
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            const row = findChild(picker, "paletteKey")
            verify(row.visible)
            verify(!row.active)
            verify(findChild(picker, "fromOwn").active)
            choose("vfd")
            compare(keys, [], "nothing is committed before OK")
            verify(row.active)
            verify(row.label.indexOf("vfd") === 0)
            verify(!findChild(picker, "fromOwn").active)
            picker.accept()
            compare(keys, ["vfd"])
            compare(got, [])
        }
        function test_cancel_after_a_key_commits_nothing() {
            const got = [], keys = [], shown = []
            Theme.p.vfd = "#20e0c0"; Theme.pChanged()
            const c = keyCtx(got, keys); c.preview = v => shown.push(v)
            picker.open("#112233", c)
            wait(30)
            choose("vfd")
            tryVerify(() => shown.length > 0, 500, "the key's entry is previewed")
            compare(Theme.colorOf(shown[shown.length - 1], "#000000").toString(), "#20e0c0")
            picker.reject()
            compare(keys, [])
            compare(got, [])
            compare(shown[shown.length - 1], "#112233")
        }
        function test_ok_on_the_key_it_opened_on_commits_nothing() {
            const got = [], keys = []
            Theme.p.vfd = "#20e0c0"; Theme.pChanged()
            const c = keyCtx(got, keys); c.key = "vfd"
            picker.open("#20e0c0", c)
            wait(30)
            picker.accept()
            compare(keys, [])
            compare(got, [])
        }
        function test_a_chosen_key_shows_its_entry() {
            const got = [], keys = []
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            Theme.p.accent = "#4a9eff"; Theme.pChanged()
            choose("accent")
            compare(picker.current.toString(), "#4a9eff")
        }
        function test_an_edit_after_a_key_is_own() {
            const got = [], keys = []
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            Theme.p.accent = "#4a9eff"; Theme.pChanged()
            const row = choose("accent")
            verify(row.active)
            picker.loadOnWheel(Qt.color("#804020"))
            picker.livePreview()
            verify(!row.active)
            verify(findChild(picker, "fromOwn").active)
            picker.accept()
            compare(got.length, 1)
            compare(Theme.colorOf(got[0], "#000000").toString(), "#804020")
            compare(keys, [], "an edited key is Own: no key is committed")
        }
        function test_the_current_key_is_shown() {
            const got = [], keys = []
            const c = keyCtx(got, keys); c.key = "vfd"
            picker.open("#112233", c)
            wait(30)
            verify(findChild(picker, "paletteKey").label.indexOf("vfd") === 0)
            verify(!findChild(picker, "fromOwn").active)
        }
        // Own leaves the key for the colour it shows, and OK commits that colour
        function test_own_after_a_key_commits_the_colour() {
            const got = [], keys = []
            Theme.p.vfd = "#20e0c0"; Theme.pChanged()
            const c = keyCtx(got, keys); c.key = "vfd"
            picker.open("#20e0c0", c)
            wait(30)
            const own = findChild(picker, "fromOwn")
            verify(own.visible)
            mouseClick(own)
            compare(picker.paletteKey, "")
            verify(own.active)
            picker.accept()
            compare(keys, [])
            compare(got.length, 1)
            compare(Theme.colorOf(got[0], "#000000").toString(), "#20e0c0")
        }
        // one row says where the colour comes from: Own first, the Palette chip after
        function test_palette_chip_sits_on_the_colour_from_row() {
            const got = [], keys = []
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            const row = findChild(picker, "pickerSource")
            verify(row.visible)
            const own = findChild(row, "fromOwn"), pk = findChild(row, "paletteKey")
            verify(own !== null && pk !== null)
            verify(own.x < pk.x || own.y < pk.y)
        }
        // Colour from's swatch: on a followed key it opens that key's own picker, and setting it there
        // sets the key, which this slot (and every other user) keeps following
        function test_the_swatch_edits_the_key_it_follows() {
            const got = [], keys = [], writes = [], was = Theme.p.accent
            Theme.p.accent = "#4a9eff"; Theme.pChanged()
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            choose("accent")
            const sw = findChild(picker, "sourceSwatch")
            verify(sw.visible)
            verify(sw.editable)
            compare(sw.color.toString(), "#4a9eff")
            picker.sourceWrite = (k, c) => { writes.push([k, String(c)]); Theme.p[k] = String(c); Theme.pChanged() }
            picker.sourcePreview = (k, c) => {}
            // the test's own single picker: one made at run time builds rows that need melo's backend
            picker.sourcePicker = keyPicker
            mouseClick(sw)
            const sp = picker.sourcePicker
            verify(sp && sp.visible, "the key's own picker")
            sp.loadOnWheel(Qt.color("#ff2200")); sp.livePreview()
            sp.accept()
            compare(writes.length, 1)
            compare(writes[0][0], "accent")
            compare(Theme.colorOf(writes[0][1], "#000000").toString(), "#ff2200")
            compare(picker.paletteKey, "accent", "the slot still follows the key")
            compare(picker.current.toString(), "#ff2200")
            compare(sw.color.toString(), "#ff2200")
            picker.accept()
            compare(keys, ["accent"])
            compare(got, [])
            picker.sourceWrite = (k, c) => AppearanceDraft.setRole(k, c)
            picker.sourcePreview = (k, c) => ThemeBackend.previewPaletteColor(k, c)
            picker.sourcePicker = null
            Theme.p.accent = was; Theme.pChanged()
        }
        // on Own the swatch is the slot's own colour, set by the picker itself: plain
        function test_the_swatch_on_own_is_plain() {
            const got = [], keys = []
            picker.open("#112233", keyCtx(got, keys))
            wait(30)
            verify(findChild(picker, "fromOwn").active)
            const sw = findChild(picker, "sourceSwatch")
            verify(sw.visible)
            verify(!sw.editable)
            compare(sw.color.toString(), "#112233")
            const before = picker.sourcePicker
            mouseClick(sw)
            verify(picker.sourcePicker === before && (!before || !before.visible), "no picker opens on Own")
            picker.loadOnWheel(Qt.color("#22aa44")); picker.livePreview()
            compare(sw.color.toString(), "#22aa44")
            picker.accept()
            compare(Theme.colorOf(got[0], "#000000").toString(), "#22aa44")
        }
        function test_without_keys_there_is_no_palette_row() {
            picker.open("#112233", ({ commit: v => committed = v }))
            wait(30)
            verify(!findChild(picker, "paletteKey").visible)
        }
        // a tint's popup shows every desktop colour: one click follows one, the followed one current
        // a tint's popup has no swatch shelf key: the shelf holds whole surfaces, not one colour, and
        // opening a window of its own would close the popup; the Colour window keeps its key, with tips
        function test_the_swatch_shelf_key_is_the_colour_windows() {
            tintPicker.open("#cc3333", ({ tint: { id: "desktop", name: "Accent" }, commit: v => committed = v }))
            wait(30)
            verify(!findChild(tintPicker, "pickerSwatches").visible, "no shelf in a tint's popup")
            verify(findChild(tintPicker, "pickerCopy").visible, "copy and paste stay")
            tintPicker.reject()
            picker.open("#315080", ({ commit: v => committed = v }))
            wait(30)
            const key = part("pickerSwatches")
            verify(key.visible)
            compare(key.tip, "Swatches")
            compare(part("pickerCopy").tip, "Copy colour")
            compare(part("pickerPaste").tip, "Paste colour")
            mouseClick(key)
            const shelf = findChild(picker, "swatchShelf")
            tryVerify(() => shelf.visible, 1000, "the shelf opens")
            wait(400)
            verify(shelf.visible, "and stays open")
            mouseClick(key)
            tryVerify(() => !shelf.visible, 1000, "the key closes it again")
            // a popup: picking a swatch applies it and closes the shelf
            mouseClick(key)
            tryVerify(() => shelf.visible, 1000)
            compare(shelf.flags & Qt.Popup, Qt.Popup, "a popup, placed beside its key")
            const first = Theme.desktopRoles[0]
            const sw = findChild(shelf.contentItem, "desktopSwatch_" + first.name)
            verify(sw, "desktopSwatch_" + first.name)
            mouseClick(sw)
            tryVerify(() => !shelf.visible, 1000, "a pick closes it")
            verify(String(picker.currentValue()).indexOf("system") === 0, "and the pick is applied: " + picker.currentValue())
        }
        function test_tint_popup_offers_desktop_colours() {
            tintPicker.open("#cc3333", ({ tint: { id: "desktop", name: "Accent" }, commit: v => committed = v }))
            wait(30)
            const box = findChild(tintPicker, "pickerDesktopColours")
            verify(box && box.visible)
            const names = ["Accent", "Accent hover", "Window", "Base", "Elevated", "Overlay", "Hover", "Selected",
                           "Border", "Strong border", "Text", "Soft text", "Dim text", "Faint text"]
            for (const n of names) verify(findChild(box, "pickerDesktop_" + n) !== null, n)
            compare(box.following, "")
            const accent = Theme.desktop.highlight.toString().slice(0, 7)
            mouseClick(findChild(box, "pickerDesktop_Accent"))
            compare(tintPicker.currentValue(), "systemaccent:" + accent)
            verify(findChild(box, "pickerDesktop_Accent").current)
            mouseClick(findChild(box, "pickerDesktop_Window"))
            compare(tintPicker.currentValue(), "system:window")
            verify(!findChild(box, "pickerDesktop_Accent").current)
            verify(findChild(box, "pickerDesktop_Window").current)
            // moved by hand: its own colour again
            tintPicker.val = tintPicker.val > 0.5 ? 0.2 : 0.8
            tintPicker.livePreview()
            verify(!Theme.isSystem(String(tintPicker.currentValue())))
            compare(box.following, "")
            mouseClick(findChild(box, "pickerDesktop_Accent"))
            tintPicker.accept()
            compare(committed, "systemaccent:" + accent)
            // opened on a tint following the desktop accent: that swatch is current
            tintPicker.open("system:accent", ({ tint: { id: "desktop", name: "Accent" }, commit: v => committed = v }))
            wait(30)
            verify(findChild(box, "pickerDesktop_Accent").current)
            tintPicker.reject()
            // a colour list's popup has none
            tintPicker.open("#cc3333", ({ commit: v => committed = v }))
            verify(!box.visible)
            tintPicker.reject()
        }
        function test_open_clears_stale_tint_info_before_opened_text() {
            // Open as a tint, cancel, then open as a non-tint with skipUnchanged: stale tintInfo
            // must not corrupt openedText (layerValue() branches on tintInfo !== null).
            tintPicker.open("#cc3333", ({ tint: { id: "t1", name: "Accent" }, commit: v => committed = v }))
            tintPicker.reject()
            committed = null
            const entry = ({ colour: "#224466", opacity: 0.5 })
            tintPicker.open(entry, ({ blend: true, skipUnchanged: true, commit: v => committed = v }))
            compare(tintPicker.tintInfo, null)
            tintPicker.accept()
            compare(committed, null, "unchanged non-tint entry after a tint open must not commit")
        }
        function test_accept_captures_value_before_close() {
            committed = null
            picker.open("#334455", ({ blend: true, commit: v => committed = v }))
            picker.applySwatch("sw1", "#aa2244", true)
            const code = findChild(picker, "pickerCode")
            verify(code)
            code.forceActiveFocus()
            picker.accept()
            verify(committed !== null && typeof committed === "object" && committed.from === "sw1",
                   "swatch stamp must survive focus loss on accept(): " + JSON.stringify(committed))
        }
        function test_peer_picker_rejects_sibling_preview() {
            let previewA = null, previewB = null
            picker.peer = tintPicker
            tintPicker.peer = picker
            picker.open("#112233", ({ preview: v => previewA = v, commit: v => committed = v }))
            picker.loadOnWheel(Qt.color("#ff0000"))
            picker.sendPreview(picker.previewValue())
            compare(previewA, "#ff0000")
            tintPicker.open("#445566", ({ preview: v => previewB = v, commit: v => committed = v }))
            compare(previewA, "#112233", "opening peer picker puts back sibling's uncommitted preview")
            verify(!picker.visible, "opening peer picker closes sibling")
            tintPicker.reject()
            picker.peer = null
            tintPicker.peer = null
        }
}
}
