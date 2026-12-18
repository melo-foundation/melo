import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 300

    readonly property var three: [
        { label: "Path", value: "Bit-perfect" },
        { label: "Copy", value: "Downloaded · FLAC 44.1 kHz · Stereo" },
        { label: "Output", value: "Speakers · 44.1 kHz · 32-bit float" }
    ]
    QtObject {
        id: stubState
        property var signalPath: root.three
        readonly property bool hasSignalPath: signalPath.length > 0
        property bool hasTrack: true
    }
    QtObject { id: player; property int reads: 0; function readSignalPath() { reads++ } }
    QtObject { id: stubPresses; signal windowPressed(var window, point at) }
    SignalPathFlyout { id: fly; source: stubState; reader: player; presses: stubPresses }

    Rectangle { id: key; x: 40; y: 250; width: 80; height: 20 }

    function find(it, name, out) {
        if (it.objectName === name) out.push(it)
        for (let i = 0; i < it.children.length; i++) find(it.children[i], name, out)
        return out
    }
    function shown(it, out) {
        if (!it.visible) return out
        if (typeof it.text === "string" && it.text.length && it.opacity > 0) out[it.text] = true
        for (let i = 0; i < it.children.length; i++) shown(it.children[i], out)
        return out
    }

    TestCase {
        name: "SignalPathFlyout"
        when: windowShown
        function init() { stubState.signalPath = root.three; stubState.hasTrack = true }
        function cleanup() { fly.close(); tryCompare(fly, "visible", false) }
        function open() {
            fly.openAt(root.Window.window, 20, 20)
            tryCompare(fly, "visible", true)
        }
        function rows() {
            const rs = root.find(fly.contentItem, "pathRow", []).filter((r) => r.visible)
            rs.sort((a, b) => a.index - b.index)
            return rs
        }
        function lines() {
            return rows().map((r) => root.find(r, "pathLabel", [])[0].text + ": " + root.find(r, "pathValue", [])[0].text)
        }

        function test_one_line_a_row_and_nothing_else() {
            open()
            tryVerify(() => rows().length === 3)
            compare(lines(), ["Path: Bit-perfect", "Copy: Downloaded · FLAC 44.1 kHz · Stereo",
                              "Output: Speakers · 44.1 kHz · 32-bit float"])
            const rs = rows()
            tryVerify(() => rs[1].y >= rs[0].y + rs[0].height && rs[2].y >= rs[1].y + rs[1].height)
            compare(Object.keys(root.shown(fly.contentItem, {})).sort(),
                    root.three.map((r) => r.label).concat(root.three.map((r) => r.value)).sort())
            const l = root.find(rs[0], "pathLabel", [])[0], v = root.find(rs[0], "pathValue", [])[0]
            compare(l.ink, "textSoft")
            compare(v.ink, "text")
        }

        function test_rows_follow_the_player_state() {
            open()
            tryVerify(() => rows().length === 3)
            const first = rows()[0], x = fly.x, y = fly.y, h = fly.height
            stubState.signalPath = [
                { label: "Path", value: "Processed" },
                { label: "Copy", value: "YouTube · Opus ~130 kbps · Stereo" },
                { label: "Resample", value: "48 → 44.1 kHz" },
                { label: "Output", value: "Speakers · 44.1 kHz · 32-bit float" }
            ]
            compare(lines(), ["Path: Processed", "Copy: YouTube · Opus ~130 kbps · Stereo",
                              "Resample: 48 → 44.1 kHz", "Output: Speakers · 44.1 kHz · 32-bit float"])
            verify(rows()[0] === first)
            compare(fly.x, x)
            compare(fly.y, y)
            verify(fly.height > h)
            stubState.signalPath = root.three.slice(0, 2)
            compare(lines(), ["Path: Bit-perfect", "Copy: Downloaded · FLAC 44.1 kHz · Stereo"])
            verify(fly.height < h)
            compare(fly.y, y)
        }

        function test_over_the_key_it_grows_up() {
            fly.openFor(key)
            tryCompare(fly, "visible", true)
            const top = key.mapToGlobal(0, 0).y
            verify(fly.y + fly.height <= top + fly.room)
            const bottom = fly.y + fly.height
            stubState.signalPath = root.three.concat([{ label: "Crossfade", value: "On" }])
            verify(fly.y + fly.height === bottom)
            compare(rows().length, 4)
        }

        function test_a_long_value_elides_inside_the_window() {
            const wide = "A very long output device name ".repeat(40).trim()
            stubState.signalPath = [{ label: "Path", value: "Bit-perfect" }, { label: "Output", value: wide }]
            open()
            tryVerify(() => rows().length === 2)
            const v = root.find(rows()[1], "pathValue", [])[0]
            tryVerify(() => v.truncated)
            const right = v.mapToItem(fly.contentItem, v.width, 0).x
            verify(right <= fly.width - fly.room, right + " past " + (fly.width - fly.room))
            verify(fly.width <= fly.screen.width, fly.width + " past the screen's " + fly.screen.width)
        }

        function test_opening_reads_the_path() {
            player.reads = 0
            open()
            compare(player.reads, 1)
            stubState.signalPath = root.three.slice(0, 2)
            compare(player.reads, 1)
        }

        function test_no_rows_no_window() {
            stubState.signalPath = []
            fly.openAt(root.Window.window, 20, 20)
            wait(50)
            verify(!fly.visible)
        }

        function test_it_stays_open_across_a_track_change() {
            open()
            tryVerify(() => rows().length === 3)
            const h = fly.height
            stubState.signalPath = []
            wait(50)
            verify(fly.visible)
            compare(lines().length, 3)
            compare(fly.height, h)
            stubState.signalPath = [{ label: "Path", value: "Processed" }, { label: "Copy", value: "YouTube \u00b7 Opus ~130 kbps \u00b7 Stereo" }]
            compare(lines(), ["Path: Processed", "Copy: YouTube \u00b7 Opus ~130 kbps \u00b7 Stereo"])
            verify(fly.visible)
        }

        function test_no_track_closes() {
            open()
            stubState.hasTrack = false
            tryCompare(fly, "visible", false)
        }

        function test_only_a_press_on_the_cell_swallows_its_click() {
            fly.openFor(key)
            tryCompare(fly, "visible", true)
            stubPresses.windowPressed(root.Window.window, key.mapToGlobal(300, -200))
            tryCompare(fly, "visible", false)
            fly.openFor(key)
            tryCompare(fly, "visible", true)
            stubPresses.windowPressed(root.Window.window, key.mapToGlobal(10, 10))
            tryCompare(fly, "visible", false)
            fly.openFor(key)
            wait(50)
            compare(fly.visible, false)
        }

        function test_esc_closes() {
            open()
            const k = root.find(fly.contentItem, "pathKeys", [])[0]
            tryVerify(() => k.activeFocus)
            keyClick(Qt.Key_Escape)
            tryCompare(fly, "visible", false)
        }

        function test_the_menu_entry_is_the_playing_tracks() {
            const t = { id: "abc" }
            const e = fly.entry(t, { id: "abc" }, root.Window.window)
            verify(e !== null)
            compare(e.label, "Signal path")
            verify(e.sub === true)
            e.act(20, 20)
            tryCompare(fly, "visible", true)
            fly.close()
            compare(fly.entry(t, { id: "other" }, root.Window.window), null)
            compare(fly.entry(t, null, root.Window.window), null)
            stubState.signalPath = []
            compare(fly.entry(t, { id: "abc" }, root.Window.window), null)
        }
    }
}
