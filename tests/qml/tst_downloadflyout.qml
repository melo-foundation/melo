import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 300

    readonly property var track: ({ id: "abc", title: "Song" })

    QtObject {
        id: sidecar
        property bool hold: false
        property var held: null
        property var fail: null
        property var calls: []
        property var more: []
        function result() {
            return { ok: true, result: { best: "youtube:abc", offered: [], copies: more.concat([
                { key: "downloaded:abc", kind: "file", source: "downloaded", name: "Downloaded", quality: { codec: "flac", sampleRate: 44100 } },
                { key: "youtube:abc", kind: "stream", source: "youtube", name: "YouTube",
                  quality: { codec: "opus", bitrate: 130, estimated: true }, download: true },
                { key: "soundcloud:sc:1", kind: "stream", source: "soundcloud", name: "SoundCloud",
                  quality: { codec: "mp3", bitrate: 128 }, download: true },
                { key: "bandcamp:bc:2", kind: "stream", source: "bandcamp", name: "Bandcamp" } ]) } }
        }
        property bool asking: false
        property var waits: []
        function call(method, params, cb) {
            calls = calls.concat([[method, params.track.id, params.ask === true, params.wait === true]])
            if (params.wait) { waits = waits.concat([() => cb(result())]); return }
            if (hold) { held = cb; return }
            const r = fail || result()
            if (params.ask && r.ok) r.result.asking = asking
            cb(r)
        }
        function answer() { const cb = held; held = null; cb(result()) }
        function releaseWait() { const run = waits[0]; waits = waits.slice(1); run() }
    }
    QtObject {
        id: library
        property var downloads: []
        function download(id, copy) { downloads = downloads.concat([[id, copy || ""]]) }
    }
    DownloadFlyout { id: fly; rpc: sidecar.call; library: library }

    function find(it, name, out) {
        if (it.objectName === name) out.push(it)
        for (let i = 0; i < it.children.length; i++) find(it.children[i], name, out)
        return out
    }

    TestCase {
        name: "DownloadFlyout"
        when: windowShown
        function init() {
            sidecar.hold = false; sidecar.held = null; sidecar.fail = null; sidecar.calls = []; sidecar.more = []; library.downloads = []
            sidecar.asking = false; sidecar.waits = []
        }
        function cleanup() { fly.close() }
        function open() {
            fly.openAt(root.Window.window, 20, 20, root.track, 2)
            tryCompare(fly, "visible", true)
            waitForRendering(fly.contentItem)
        }
        function rows() {
            const rs = root.find(fly.contentItem, "downloadRow", []).filter((r) => r.visible)
            if (rs.length > 1) tryVerify(() => new Set(rs.map((r) => r.y)).size === rs.length)
            rs.sort((a, b) => a.y - b.y)
            return rs
        }
        function text(row, name) { return root.find(row, name, [])[0].text }
        function value(row) { return ["downloadTitle", "downloadQuality"].map((n) => text(row, n)).join("") }

        function test_each_copy_a_download_can_store_from() {
            open()
            const rs = rows()
            compare(rs.map((r) => text(r, "downloadLabel")), ["YouTube", "SoundCloud"])
            compare(rs.map((r) => value(r)), ["Opus ~130 kbps", "MP3 128 kbps"])
            compare(sidecar.calls, [["song/copies", "abc", true, false]])
        }

        function test_a_row_downloads_its_copy() {
            open()
            mouseClick(rows()[1])
            compare(library.downloads, [["abc", "soundcloud:sc:1"]])
            verify(!fly.visible)
        }

        function test_the_face_keeps_the_rows_room_while_the_copies_load() {
            sidecar.hold = true
            open()
            compare(rows().length, 0)
            compare(root.find(fly.contentItem, "downloadStatus", [])[0].text, "loading…")
            const h = fly.height
            sidecar.answer()
            tryCompare(rows(), "length", 2)
            compare(fly.height, h)
        }

        function seeking() { return root.find(fly.contentItem, "downloadSeeking", [])[0] }

        function test_asks_on_open_then_new_rows_below() {
            sidecar.asking = true
            open()
            const before = rows()
            compare(before.map((r) => text(r, "downloadLabel")), ["YouTube", "SoundCloud"])
            const ys = before.map((r) => r.y)
            compare(sidecar.calls, [["song/copies", "abc", true, false], ["song/copies", "abc", false, true]])
            tryVerify(() => seeking().visible)
            verify(root.find(seeking(), "skeletonGround", []).length > 0, "the theme's skeleton")
            verify(!root.find(fly.contentItem, "downloadStatus", [])[0].visible, "no words")
            tryVerify(() => seeking().y > before[1].y)
            sidecar.more = [{ key: "bandcamp:bc:9", kind: "stream", source: "bandcamp", name: "Bandcamp", download: true,
                              quality: { codec: "flac", sampleRate: 44100 } }]
            sidecar.releaseWait()
            tryVerify(() => rows().length === 3)
            compare(rows().map((r) => text(r, "downloadLabel")), ["YouTube", "SoundCloud", "Bandcamp"])
            compare(rows().slice(0, 2).map((r) => r.y), ys)
            tryCompare(seeking(), "visible", false)
        }


        function test_skeleton_row_is_a_download_rows_shape() {
            sidecar.asking = true
            open()
            const real = rows()[1]
            tryVerify(() => seeking().visible)
            waitForRendering(fly.contentItem)
            const at = (it) => it.mapToItem(fly.contentItem, 0, 0)
            for (const [r, k] of [["downloadLabel", "downloadSeekLabel"], ["downloadQuality", "downloadSeekQuality"]]) {
                const a = root.find(real, r, [])[0], b = root.find(fly.contentItem, k, [])[0]
                verify(b !== undefined, k)
                verify(b.visible && b.width > 0, k + " shows")
                fuzzyCompare(at(b).x, at(a).x, 0.5, k + " x")
                fuzzyCompare(b.width, a.width, 0.5, k + " width")
                fuzzyCompare(b.mapToItem(seeking(), 0, b.height / 2).y, a.mapToItem(real, 0, a.height / 2).y, 1, k + " middle")
            }
            sidecar.releaseWait()
        }

        function verifyMenuSkeleton(row) {
            const before = Object.assign({}, Theme.p), style = Theme.ts.skeletonStyle
            try {
                Object.assign(Theme.p, { skeleton: "#404040", menuSkeleton: "#c08040" })
                Theme.pChanged(); Theme.paletteGen++
                compare(Theme.menuSkeleton.toString(), "#c08040")
                const ground = root.find(row, "skeletonGround", [])[0]
                tryVerify(() => ground.gradient === SkeletonClock.menuGradient)
                compare(SkeletonClock.menuBase.toString(), "#c08040")
                Theme.ts.skeletonStyle = "still"; Theme.tsChanged()
                tryCompare(ground, "color", Theme.menuSkeleton)
            } finally {
                for (const k in Theme.p) delete Theme.p[k]
                Object.assign(Theme.p, before)
                Theme.pChanged(); Theme.paletteGen++
                if (style === undefined) delete Theme.ts.skeletonStyle; else Theme.ts.skeletonStyle = style
                Theme.tsChanged()
            }
        }

        function test_skeleton_row_wears_the_menu_skeleton() {
            sidecar.asking = true
            open()
            rows()
            tryVerify(() => seeking().visible)
            verifyMenuSkeleton(seeking())
            sidecar.releaseWait()
        }

        function test_no_ask_no_skeleton() {
            open()
            rows()
            verify(!seeking().visible)
            compare(sidecar.calls.length, 1)
        }

        function test_ask_finding_nothing_leaves_the_rows() {
            sidecar.asking = true
            open()
            const ys = rows().map((r) => r.y)
            tryVerify(() => seeking().visible)
            sidecar.releaseWait()
            tryCompare(seeking(), "visible", false)
            compare(rows().map((r) => r.y), ys)
        }

        function test_closed_while_asking() {
            sidecar.asking = true
            open()
            rows()
            tryVerify(() => seeking().visible)
            fly.close()
            verify(!seeking().visible)
            sidecar.releaseWait()
            verify(!seeking().visible)
        }

        function test_a_long_title_elides_and_the_quality_stays() {
            const opus = { codec: "opus", bitrate: 130, estimated: true }
            sidecar.more = [{ key: "youtube:long", kind: "stream", source: "youtube", name: "YouTube", download: true, quality: opus,
                              title: "Song (Extended Club Mix featuring Everyone Who Ever Sang It, Remastered 2024 Deluxe Edition)" }]
            open()
            const rs = rows()
            compare(rs.length, 3)
            const r = rs[0], t = root.find(r, "downloadTitle", [])[0], q = root.find(r, "downloadQuality", [])[0]
            tryVerify(() => t.truncated)
            verify(t.width > 0)
            verify(!q.truncated)
            compare(q.text, " · Opus ~130 kbps")
            verify(q.implicitWidth <= q.width + 0.5)
            verify(q.mapToItem(r, q.width, 0).x <= r.width + 0.5)
            verify(t.mapToItem(r, t.width, 0).x <= q.mapToItem(r, 0, 0).x + 0.5)
        }

        function test_rows_fit_a_label_ramp_data() {
            return [{ tag: "rows", grid: false }, { tag: "grid", grid: true }]
        }
        function test_rows_fit_a_label_ramp(data) {
            const keep = { textCase: Theme.ts.textCase, typeRamp: Theme.ts.typeRamp, headerGrid: Theme.ts.headerGrid }
            Theme.ts.textCase = { labels: "upper", content: "upper" }
            Theme.ts.typeRamp = { label: { tracking: 0.8, weight: 700 } }
            Theme.ts.headerGrid = data.grid
            Theme.tsChanged()
            try {
                sidecar.more = [{ key: "youtube:x", kind: "stream", source: "youtube", name: "YouTube", title: "Song (Live)", download: true,
                                  quality: { codec: "opus", bitrate: 130, estimated: true } }]
                open()
                const rs = rows()
                compare(rs.length, 3)
                wait(50)
                for (const r of rs)
                    for (const n of ["downloadLabel", "downloadTitle", "downloadQuality"]) {
                        const t = root.find(r, n, [])[0]
                        verify(!t.truncated, n + " " + t.text + " is cut")
                        verify(t.implicitWidth <= t.width + 0.5, n + " " + t.text + " overflows")
                    }
            } finally {
                Theme.ts.textCase = keep.textCase; Theme.ts.typeRamp = keep.typeRamp; Theme.ts.headerGrid = keep.headerGrid
                Theme.tsChanged()
            }
        }

        function test_keys_move_and_pick() {
            open()
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(library.downloads, [["abc", "soundcloud:sc:1"]])
        }

        function test_a_failed_read_says_so() {
            sidecar.fail = { ok: false, error: "timeout" }
            open()
            compare(rows().length, 0)
            verify(root.find(fly.contentItem, "downloadStatus", [])[0].text.length > 0)
        }
    }
}
