// ctest: file reads
// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"
import "../../src/qml/components/barkeys.js" as Keys

Item {
    id: scene
    width: 400; height: 60

    QtObject {
        id: stubState
        property bool hasTrack: false
        property string playingFrom: ""
        property string playingQuality: ""
        property bool loading: false
        property var signalPath: []
        readonly property bool hasSignalPath: signalPath.length > 0
    }
    Component { id: sourceC; SourceCell {} }
    Component { id: barC; PlayerBar { width: 400; height: 60; instantMoves: true; docOverride: ({ dir: "across", items: [] }) } }
    QtObject { id: windowCtl; property int moves: 0
               function startSystemMove(w, f) { moves++ } function moveGeneration() { return 0 } }
    QtObject { id: frameClock; signal swapped(string title); function exposed(t) { return true } }
    QtObject { id: commandMap; property var gestures: []
               function commandForGesture(g) { return "" } function invokeGesture(g) { gestures = gestures.concat([g]) }
               function invoke(c) { gestures = gestures.concat([c]) } }

    TestCase {
        name: "BarSource"
        when: windowShown

        function host(doc) {
            return { type: "source", doc: doc || {}, scaled: (px) => px, layout: null, bar: null, inkOr: (d) => d }
        }
        function read(path, unshipped) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl(path), false)
            r.send()
            if (unshipped && r.status === 0) return ""
            verify(r.responseText.length > 0, path + " unread: the runner needs QML_XHR_ALLOW_FILE_READ=1")
            return r.responseText
        }

        function test_the_shelf_lists_it() {
            const e = Keys.SHELF.filter(c => c.type === "source")
            compare(e.length, 1)
            compare(Keys.cellLabel({ type: "source" }, null), "Source + quality")
            compare(Keys.elementKey({ type: "source" }), "source")
        }

        function test_no_built_in_layout_holds_it() {
            const themes = ["brutalissimo", "concrete-raw", "gel", "hifi", "modern", "raw", "signal", "swiss"]
            const files = themes.map(t => "../../src/qml/themes/" + t + "/theme.json")
                .concat(["../../src/core/ThemeFormat.cpp", "../../src/dev/genmodern.cpp"])
            const unshipped = (f) => /\/(raw|signal|concrete-raw|swiss)\/|\/src\/dev\//.test(f)
            for (const f of files) {
                const text = read(f, unshipped(f))
                verify(!/"type"\s*[:,]\s*"source"/.test(text), f + " places the source item")
            }
        }

        function test_it_shows_the_playing_copy() {
            const g = Function("return this")()
            const was = g.PlayerState
            g.PlayerState = stubState
            const cell = sourceC.createObject(scene, { host: host() })
            try {
                compare(cell.text, "")
                verify(cell.loading)
                compare(cell.implicitWidth, cell.placeholderWidth)
                verify(cell.placeholderWidth > 0)
                stubState.hasTrack = true
                stubState.playingFrom = "YouTube"; stubState.playingQuality = "Opus ~130 kbps"
                compare(cell.text, "YouTube \u00b7 Opus ~130 kbps")
                verify(!cell.loading)
                verify(cell.implicitWidth > 0)
                stubState.playingFrom = "SoundCloud"; stubState.playingQuality = ""
                compare(cell.text, "SoundCloud")
                stubState.playingFrom = "Downloaded"; stubState.playingQuality = "FLAC 44.1 kHz"
                compare(cell.text, "Downloaded \u00b7 FLAC 44.1 kHz")
                stubState.playingFrom = ""; stubState.playingQuality = ""; stubState.loading = true
                compare(cell.text, "")
                verify(cell.loading)
                verify(cell.shimmer)
                compare(cell.implicitWidth, cell.placeholderWidth)
                stubState.loading = false
                stubState.playingFrom = "YouTube"; stubState.hasTrack = false
                compare(cell.text, "")
                compare(cell.implicitWidth, cell.placeholderWidth)
            } finally {
                cell.destroy(); g.PlayerState = was
                stubState.hasTrack = false; stubState.playingFrom = ""; stubState.playingQuality = ""; stubState.loading = false
            }
        }

        function test_a_state_without_them_shows_nothing() {
            const g = Function("return this")()
            const was = g.PlayerState
            g.PlayerState = { hasTrack: true }
            const cell = sourceC.createObject(scene, { host: host() })
            try { compare(cell.text, ""); verify(cell.loading) } finally { cell.destroy(); g.PlayerState = was }
        }

        function onBar(fn, rows) {
            const g = Function("return this")()
            const was = [g.PlayerState, g.WindowCtl, g.CommandMap, g.FrameClock]
            g.PlayerState = stubState; g.WindowCtl = windowCtl; g.CommandMap = commandMap; g.FrameClock = frameClock
            windowCtl.moves = 0; commandMap.gestures = []
            stubState.hasTrack = true
            stubState.playingFrom = "YouTube"; stubState.playingQuality = "Opus ~130 kbps"
            stubState.signalPath = rows !== undefined ? rows : [{ label: "Path", value: "Bit-perfect" }]
            const bar = barC.createObject(scene)
            const h = host()
            h.bar = bar
            const cell = sourceC.createObject(scene, { host: h, x: 100, y: 20 })
            const opened = []
            bar.signalPathOpen.connect((k) => opened.push(k))
            try { fn(bar, cell, opened) } finally {
                stubState.hasTrack = false; stubState.playingFrom = ""; stubState.playingQuality = ""; stubState.signalPath = []
                cell.destroy(); bar.destroy()
                g.PlayerState = was[0]; g.WindowCtl = was[1]; g.CommandMap = was[2]; g.FrameClock = was[3]
            }
        }
        function settle() { wait(Application.styleHints.mouseDoubleClickInterval + 100) }
        function hand(cell) { return Array.from(cell.data).filter((c) => c && c.objectName === "sourceHand")[0] }

        function test_a_click_opens_the_signal_path() {
            onBar((bar, cell, opened) => {
                verify(hand(cell).enabled)
                compare(hand(cell).cursorShape, Qt.ArrowCursor)
                mouseClick(cell)
                compare(opened.length, 1)
                verify(opened[0] === cell)
                compare(windowCtl.moves, 0)
                compare(commandMap.gestures, [])
            })
            onBar((bar, cell, opened) => {
                verify(!hand(cell).enabled)
                mouseClick(cell)
                settle()
                compare(opened.length, 0)
            }, [])
        }

        function test_a_drag_on_the_cell_moves_the_window() {
            onBar((bar, cell, opened) => {
                mousePress(cell, 20, 5)
                compare(windowCtl.moves, 0)
                mouseMove(cell, 24, 5)
                mouseMove(cell, 32, 6)
                compare(windowCtl.moves, 1)
                mouseRelease(cell, 32, 6)
                settle()
                compare(opened.length, 0)
            })
        }

        function test_a_double_click_on_the_cell_is_the_bars() {
            onBar((bar, cell, opened) => {
                mouseDoubleClickSequence(cell, 20, 5)
                compare(commandMap.gestures, ["playerBar.doubleClick"])
                settle()
                compare(opened.length, 1)
                compare(windowCtl.moves, 0)
            })
        }

        function test_the_bar_beside_it_moves_at_once() {
            onBar((bar, cell, opened) => {
                mousePress(bar, 350, 30)
                compare(windowCtl.moves, 1)
                mouseRelease(bar, 350, 30)
            })
        }

        function test_editing_opens_nothing() {
            onBar((bar, cell, opened) => {
                bar.customising = true
                verify(!hand(cell).enabled)
                mouseClick(cell)
                settle()
                compare(opened.length, 0)
                bar.customising = false
                Theme.arranging = true
                try {
                    verify(!hand(cell).enabled)
                    mouseClick(cell)
                    settle()
                    compare(opened.length, 0)
                } finally { Theme.arranging = false }
            })
        }

        function test_keys_open_it() {
            onBar((bar, cell, opened) => {
                verify(cell.activeFocusOnTab)
                compare(cell.Accessible.role, Accessible.Button)
                cell.forceActiveFocus()
                keyClick(Qt.Key_Return)
                compare(opened.length, 1)
                keyClick(Qt.Key_Space)
                compare(opened.length, 2)
            })
            onBar((bar, cell, opened) => verify(!cell.activeFocusOnTab), [])
        }

        function test_a_size_is_the_layouts_own() {
            const g = Function("return this")()
            const was = g.PlayerState
            g.PlayerState = stubState
            const cell = sourceC.createObject(scene, { host: host({ size: 14 }) })
            try { compare(cell.font.pixelSize, Theme.fs(14)) } finally { cell.destroy(); g.PlayerState = was }
        }
    }
}
