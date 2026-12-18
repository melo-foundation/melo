import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"

Item {
    id: scene
    width: 400; height: 120

    QtObject {
        id: player
        property var sought: []
        property int lived: 0
        signal seeked()
        function seek(s) { sought.push(s) }
        function goLive() { lived++ }
    }
    Component { id: scrubC; ScrubCell {} }
    Component { id: timesC; TimesCell {} }

    TestCase {
        name: "LiveBar"
        when: windowShown
        property var was
        function fmt(s) { const m = Math.floor(s / 60), x = Math.floor(s % 60); return m + ":" + (x < 10 ? "0" : "") + x }
        function host(type) {
            return { type: type, doc: ({}), scaled: (px) => px, layout: null, bar: null, inkOr: (d) => d, fmt: fmt }
        }
        function named(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = named(c, name); if (f) return f }
            return null
        }
        function state(o) {
            Function("return this")().PlayerState = Object.assign({ loading: false, hasTrack: true, trackThumbnail: "", isPlaying: true,
                position: 0, duration: 0, trackTitle: "Jazz FM", trackChannel: "Artist - Song", currentTrack: { id: "rb:1", live: true },
                live: true, liveWindow: 0, liveBehind: 0, streamTitle: "Artist - Song" }, o)
        }
        function initTestCase() {
            const g = Function("return this")()
            was = { p: g.PlayerState, pl: g.Player }
            g.Player = player
        }
        function cleanupTestCase() {
            const g = Function("return this")()
            g.PlayerState = was.p; g.Player = was.pl
        }

        function test_at_now_the_time_says_live_with_no_key() {
            state({ liveWindow: 300, liveBehind: 1, position: 299 })
            const t = timesC.createObject(scene, { host: host("elapsed") })
            try {
                compare(named(t, "timesLabel").text, "Live")
                compare(named(t, "goLive").visible, false)
            } finally { t.destroy() }
        }

        function test_behind_now_the_time_says_how_far_and_live_goes_back() {
            state({ liveWindow: 600, liveBehind: 135, position: 465 })
            const t = timesC.createObject(scene, { host: host("time") })
            try {
                compare(named(t, "timesLabel").text, "−2:15")
                const key = named(t, "goLive")
                verify(key.visible)
                const before = player.lived
                mouseClick(key)
                compare(player.lived, before + 1)
            } finally { t.destroy() }
        }

        function test_waiting_for_the_station_the_time_says_buffering() {
            state({ liveWindow: 300, liveBehind: 0, position: 300, liveBuffering: true })
            const t = timesC.createObject(scene, { host: host("time") })
            try {
                compare(named(t, "timesLabel").text, "Buffering")
                compare(named(t, "goLive").visible, false)
            } finally { t.destroy() }
            state({ liveWindow: 300, liveBehind: 0, position: 300, liveBuffering: true, isPlaying: false })
            const p = timesC.createObject(scene, { host: host("time") })
            try { compare(named(p, "timesLabel").text, "Live") } finally { p.destroy() }
        }

        function test_a_total_beside_it_stands_empty() {
            state({ liveWindow: 600, liveBehind: 135, position: 465 })
            const t = timesC.createObject(scene, { host: host("total") })
            try {
                compare(named(t, "timesLabel").text, "")
                compare(named(t, "goLive").visible, false)
            } finally { t.destroy() }
        }

        function test_a_song_still_shows_its_times() {
            state({ live: false, duration: 200, position: 65, currentTrack: { id: "x" } })
            const t = timesC.createObject(scene, { host: host("elapsed") })
            try { compare(named(t, "timesLabel").text, "1:05") } finally { t.destroy() }
        }

        function test_the_seek_bar_runs_over_the_recording() {
            state({ liveWindow: 100, liveBehind: 0, position: 100 })
            const s = scrubC.createObject(scene, { x: 0, y: 40, width: 200, height: 24,
                                                   host: { doc: { bubble: false, knob: 0 }, scaled: (v) => v, layout: null, bar: null } })
            try {
                wait(30)
                const area = named(s, "scrubArea"), fill = named(s, "scrubTrack")
                verify(area && fill)
                player.sought = []
                mouseClick(area, area.width / 4, area.height / 2)
                compare(player.sought.length, 1)
                verify(Math.abs(player.sought[0] - 25) < 2, "sought " + player.sought[0])
            } finally { s.destroy() }
        }

        function bar(knob) {
            return scrubC.createObject(scene, { x: 0, y: 40, width: 200, height: 24,
                                                host: { doc: { bubble: false, knob: knob }, scaled: (v) => v, layout: null, bar: null } })
        }
        function placeOf(o) {
            state(o)
            const s = bar(12)
            try {
                wait(30)
                const track = named(s, "scrubTrack"), knob = named(s, "scrubKnob")
                return { x: knob.x, fill: track.children[0].width, track: track.width }
            } finally { s.destroy() }
        }

        function test_at_now_the_bar_sits_full() {
            const a = placeOf({ liveWindow: 100, liveBehind: 2, position: 97.25 })
            const b = placeOf({ liveWindow: 101, liveBehind: 2, position: 98.5 })
            const c = placeOf({ liveWindow: 101, liveBehind: 4, position: 96.75 })
            compare(a.fill, a.track)
            compare(b.fill, a.fill); compare(c.fill, a.fill)
            compare(b.x, a.x); compare(c.x, a.x)
            compare(a.x, a.track - 12)
        }

        function test_behind_now_the_knob_stands_still() {
            const a = placeOf({ liveWindow: 100, liveBehind: 30, position: 70 })
            const b = placeOf({ liveWindow: 100, liveBehind: 30, position: 70.75 })
            const c = placeOf({ liveWindow: 100, liveBehind: 30, position: 72.5 })
            compare(b.x, a.x); compare(c.x, a.x)
            compare(b.fill, a.fill); compare(c.fill, a.fill)
            verify(a.x < a.track - 12)
        }

        function test_the_time_behind_never_moves_with_the_place() {
            for (const p of [70, 70.4, 70.5, 70.6, 71.9]) {
                state({ liveWindow: 100, liveBehind: 50, position: p })
                const t = timesC.createObject(scene, { host: host("time") })
                try { compare(named(t, "timesLabel").text, "−0:50") } finally { t.destroy() }
            }
        }

        function test_a_press_seeks_its_time_behind_now() {
            state({ liveWindow: 100, liveBehind: 30, position: 130 })
            const s = bar(0)
            try {
                wait(30)
                const area = named(s, "scrubArea")
                player.sought = []
                mouseClick(area, area.width / 2, area.height / 2)
                compare(player.sought.length, 1)
                verify(Math.abs(player.sought[0] - 110) < 2, "sought " + player.sought[0])
            } finally { s.destroy() }
        }

        function test_nothing_recorded_the_bar_takes_no_press() {
            state({ liveWindow: 0, liveBehind: 0, position: 12 })
            const s = scrubC.createObject(scene, { x: 0, y: 40, width: 200, height: 24,
                                                   host: { doc: { bubble: false, knob: 0 }, scaled: (v) => v, layout: null, bar: null } })
            try {
                wait(30)
                player.sought = []
                mouseClick(named(s, "scrubArea"), 50, 12)
                compare(player.sought.length, 0)
            } finally { s.destroy() }
        }
    }
}
