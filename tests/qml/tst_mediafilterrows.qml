import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// Look › Media filter: a summary, Edit and ▾, then the targets; the picker's value shows on
// every target as it moves, OK keeps it and cancel puts it back
Item {
    width: 600; height: 600
    ColorPicker { id: picker }
    property var written: ({})
    MediaFilterRows {
        id: rows
        picker: picker
        settings: ({ mediaFilter: { layers: [{ source: "grey" }], on: ["art", "video"] } })
        write: (k, v) => { const o = Object.assign({}, rows.settings); o[k] = v; rows.settings = o; written[k] = v }
    }
    TestCase {
        name: "MediaFilterRows"
        when: windowShown
        function init() { failOnWarning(/^(?!This plugin does not support propagateSizeHints)(?!.*module "Melo" is not installed)/) }
        function cleanup() { picker.reject(); Theme.endMediaPreview() }
        function test_a_the_section_is_the_summary_and_the_targets() {
            verify(findChild(rows, "mediaStack:shared"))
            verify(findChild(rows, "mediaStackEdit:shared"))
            verify(findChild(rows, "mediaStackMenu:shared"))
            for (const t of ["art", "channels", "video", "visualizer"]) verify(findChild(rows, "mediaTarget:" + t))
            // no option of any filter is a row here
            const kids = []
            const walk = (it) => { for (const c of it.children) { if (c.objectName.length) kids.push(c.objectName); walk(c) } }
            walk(rows)
            const media = kids.filter(n => n.startsWith("media"))
            verify(media.every(n => /^media(Stack|StackEdit|StackMenu|Target|TargetMode):/.test(n)), media.join(" "))
        }
        function test_b_the_picker_previews_live_and_cancel_puts_it_back() {
            mouseClick(findChild(rows, "mediaStackEdit:shared"))
            tryVerify(() => picker.visible)
            compare(picker.heading, "Filter")
            picker.sourceMode = "sepia"
            picker.livePreview()
            tryVerify(() => Theme.mediaLive !== null && Theme.mediaLive.mediaFilter.layers[0].source === "sepia", 1000)
            verify(Theme.mediaHold, "pictures hold their frame while they re-filter")
            picker.reject()
            compare(Theme.mediaLive, null, "cancel ends the preview")
            compare(written.mediaFilter, undefined, "nothing written")
        }
        // OK with nothing moved writes nothing, on a stack with no filter or with one
        function test_h_ok_with_nothing_moved_writes_nothing() {
            const keep = rows.settings
            for (const st of [({}), ({ mediaFilter: ({ layers: [({ source: "sepia" })], on: ["art"] }) })]) {
                rows.settings = st; written = ({})
                mouseClick(findChild(rows, "mediaStackEdit:shared"))
                tryVerify(() => picker.visible)
                picker.accept()
                compare(Object.keys(written).length, 0, JSON.stringify(written))
                compare(Theme.mediaLive, null, "the preview ends")
            }
            rows.settings = keep; written = ({})
        }
        // decoded pictures re-filter at most once a 150 ms while a value moves, and take the
        // last value after; the end of the preview puts the saved one back at once
        function test_d_pictures_follow_a_drag_at_most_every_150_ms() {
            const grey = ({ layers: [{ source: "grey" }], on: ["art"] })
            const sepia = ({ layers: [{ source: "sepia" }], on: ["art"] })
            const inv = ({ layers: [{ source: "invert" }], on: ["art"] })
            Theme.previewMedia("mediaFilter", grey)
            const first = Theme.mediaArtCodeShown
            compare(first, Theme.mediaArtCode, "the first value at once")
            Theme.previewMedia("mediaFilter", sepia)
            Theme.previewMedia("mediaFilter", inv)
            compare(Theme.mediaArtCodeShown, first, "held while the drag moves")
            tryCompare(Theme, "mediaArtCodeShown", Theme.mediaArtCode, 400)
            verify(Theme.mediaArtCodeShown !== first, "the last value follows")
            Theme.endMediaPreview()
            compare(Theme.mediaArtCodeShown, Theme.mediaArtCode, "the end applies at once")
        }
        // a dither or pixelate on the pictures: decoded at a whole fraction of their size on screen
        function test_e_dotted_pictures_decode_at_a_whole_fraction() {
            compare(GridUi.decodeSize(274, 154, 2, 360), Qt.size(274, 154), "548 px over 360: halves")
            compare(GridUi.decodeSize(150, 150, 2, 360), Qt.size(300, 300), "300 px fits: whole")
            compare(GridUi.decodeSize(400, 225, 2, 360), Qt.size(267, 150), "800 px: thirds")
            compare(GridUi.decodeSize(500, 500, 2, -1), Qt.size(1000, 1000), "no cap")
            compare(GridUi.decodeSize(0, 0, 2, 360), Qt.size(360, 0), "not laid out yet: the usual decode")
        }
        // a dither's seventeen options ride the code: past fifteen the count is a byte ("k0" first)
        function test_f_a_dithers_every_option_rides_the_code() {
            compare(Theme.fillOptions("dither").length, 17)
            const e = ({ source: "dither", params: { match: 0, brightness: 0.1, midtones: 1.4, black: 0.05, white: 0.9,
                                                    auto: 0, spread: 0.5, serpentine: 0, size: 2, edges: 0.35 } })
            const back = Theme.codeToEntry(Theme.entryToCode(e))
            compare(back.params.match, 0); compare(back.params.auto, 0); compare(back.params.serpentine, 0)
            fuzzyCompare(back.params.midtones, 1.4, 0.02); fuzzyCompare(back.params.spread, 0.5, 0.01)
            compare(back.params.size, 2); fuzzyCompare(back.params.edges, 0.35, 0.01)
            // the media code carries them too: twenty-four floats after the kind and opacity
            Theme.ts.mediaFilter = ({ layers: [e], on: ["art"] }); Theme.tsChanged()
            compare(Theme.mediaArtCode.split(":").length, 26)
            compare(Theme.mediaArtCode.split(":")[18], "0.35")
            delete Theme.ts.mediaFilter; Theme.tsChanged()
        }
        // the visualizer is a default target; a saved list equal to the old default reads as the
        // default, one that differs or was written since stays as saved
        function test_g_the_visualizer_is_a_default_target() {
            const dither = [({ source: "dither", colour: "#ffffff", params: ({ strength: 2 }) })]
            compare(Theme.mediaOnOf(({ layers: dither })), ["art", "channels", "video", "visualizer"])
            compare(Theme.mediaOnOf(({ layers: dither, on: ["art", "channels", "video"] })).length, 4)
            compare(Theme.mediaOnOf(({ layers: dither, on: ["video", "art", "channels"] })).length, 4)
            compare(Theme.mediaOnOf(({ layers: dither, on: ["art", "video"] })), ["art", "video"])
            compare(Theme.mediaOnOf(({ layers: dither, on: ["art", "channels", "video"], onv: 2 })).length, 3, "turned off since")
            // the user's own filter, saved under the old default, reaches the visualizer
            Theme.ts.mediaFilter = ({ layers: dither, on: ["art", "channels", "video"] }); Theme.tsChanged()
            verify(Theme.mediaVisualizerCode.startsWith("10:"), Theme.mediaVisualizerCode)
            compare(Theme.mediaVisualizerCode, Theme.mediaVideoCode)
            delete Theme.ts.mediaFilter; Theme.tsChanged()
            // turning the visualizer off in the editor stays off
            const keep = rows.settings
            rows.settings = ({ mediaFilter: ({ layers: dither, on: ["art", "channels", "video"] }) })
            compare(rows.modeOf("visualizer"), "shared")
            rows.setMode("visualizer", "off")
            compare(written.mediaFilter.onv, 2)
            compare(rows.modeOf("visualizer"), "off")
            rows.settings = keep
        }
        function test_c_ok_writes_what_was_previewed() {
            mouseClick(findChild(rows, "mediaStackEdit:shared"))
            tryVerify(() => picker.visible)
            picker.sourceMode = "invert"
            picker.livePreview()
            tryVerify(() => Theme.mediaLive !== null, 1000)
            picker.accept()
            compare(Theme.mediaLive, null)
            compare(written.mediaFilter.layers[0].source, "invert")
            compare(written.mediaFilter.on, ["art", "video"])
        }
    }
}
