import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 300

    readonly property var track: ({ id: "dQw4w9WgXcQ", title: "Song", channel: "Artist" })
    readonly property string own: "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    readonly property var yt: ({ key: "youtube:dQw4w9WgXcQ", source: "youtube", name: "YouTube", url: own, kind: "stream" })
    readonly property var nb: ({ key: "nullbeat:nb:1", source: "nullbeat", name: "NullBeat (Lossless)", url: "https://tidal.com/browse/track/1", kind: "stream" })
    readonly property var sc: ({ key: "soundcloud:sc:1", source: "soundcloud", name: "SoundCloud", url: "https://soundcloud.com/a/song", kind: "stream" })

    QtObject {
        id: sidecar
        property bool hold: false
        property var held: null
        property var next: null
        property var calls: []
        function result() { return next || { ok: true, result: { links: [root.yt] } } }
        function call(method, params, cb) {
            calls = calls.concat([[method, params.track.id]])
            if (hold) { held = cb; return }
            cb(result())
        }
        function release() { const cb = held; held = null; cb(result()) }
    }
    QtObject { id: pressSource; signal windowPressed(var window) }
    property var copied: []
    ContextMenu { id: cm; presses: pressSource }
    LinkFlyout {
        id: fly
        rpc: sidecar.call
        copy: (u) => { root.copied = root.copied.concat([u]) }
        menu: cm
    }

    function find(it, name, out) {
        if (it.objectName === name) out.push(it)
        for (let i = 0; i < it.children.length; i++) find(it.children[i], name, out)
        return out
    }
    function rowAt(label) {
        function find(it) {
            if (it.objectName === "menuRow" && it.modelData.label === label) return it
            for (const c of it.children) { const r = find(c); if (r) return r }
            return null
        }
        return find(cm.menuItem)
    }

    TestCase {
        name: "LinkFlyout"
        when: windowShown
        function init() {
            sidecar.hold = false; sidecar.held = null; sidecar.next = null; sidecar.calls = []
            root.copied = []
        }
        function cleanup() { fly.close(); cm.close() }
        function open() {
            cm.open(20, 20, [{ label: "Play", act: () => {} }, fly.entryFor(root.track), { label: "Add to Playlist", act: () => {} }])
            tryCompare(cm, "visible", true)
            const r = rowAt("Copy link")
            verify(r !== null)
            tryVerify(() => r.y > 0)
            return r
        }
        function pressRow(r) { mouseMove(r.frame, r.frame.width / 2, r.frame.height / 2); fly.close(); mouseClick(r.frame, r.frame.width / 2, r.frame.height / 2); wait(20) }
        function links() { return root.find(fly.contentItem, "linkRow", []).filter((r) => r.visible).sort((a, b) => a.y - b.y) }
        function text(row, name) { return root.find(row, name, [])[0].text }

        function test_one_link_keeps_the_single_entry() {
            const r = open()
            compare(sidecar.calls, [["song/links", "dQw4w9WgXcQ"]])
            compare(r.isSub, false)
            pressRow(r)
            compare(root.copied, [root.own])
            verify(!fly.visible)
            verify(!cm.visible)
        }

        function test_no_answer_yet_is_the_single_entry() {
            sidecar.hold = true
            const r = open()
            compare(r.isSub, false)
            pressRow(r)
            compare(root.copied, [root.own])
            sidecar.next = { ok: true, result: { links: [root.yt, root.nb, root.sc] } }
            sidecar.release()
            verify(!fly.visible)
        }

        function test_more_than_one_link_turns_the_row_into_a_submenu() {
            sidecar.next = { ok: true, result: { links: [root.nb, root.yt, root.sc] } }
            const r = open()
            tryCompare(r, "isSub", true)
            compare(rowAt("Copy link"), r, "the same row")
            compare(cm.menuItemCount(), 3)
            pressRow(r)
            tryCompare(fly, "visible", true)
            const rs = links()
            compare(rs.length, 3)
            compare(rs.map((x) => text(x, "linkLabel")), ["NullBeat (Lossless)", "YouTube", "SoundCloud"])
            verify(cm.visible, "the menu stays")
        }

        function test_a_row_copies_its_url() {
            sidecar.next = { ok: true, result: { links: [root.yt, root.sc] } }
            const r = open()
            tryCompare(r, "isSub", true)
            pressRow(r)
            tryCompare(fly, "visible", true)
            tryVerify(() => links()[1].y > links()[0].y)
            mouseMove(cm.menuItem, cm.menuItem.width + 60, -40)
            tryVerify(() => !rowAt("Copy link").hovered)
            mouseClick(links()[1], 10, links()[1].height / 2)
            compare(root.copied, ["https://soundcloud.com/a/song"])
            verify(!fly.visible)
            tryCompare(cm, "subOpen", false)
            tryCompare(cm, "visible", false)
        }

        function test_keys_move_and_pick() {
            sidecar.next = { ok: true, result: { links: [root.yt, root.nb, root.sc] } }
            const r = open()
            tryCompare(r, "isSub", true)
            pressRow(r)
            tryCompare(fly, "visible", true)
            keyClick(Qt.Key_Down); keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(root.copied, ["https://tidal.com/browse/track/1"])
            verify(!fly.visible)
        }

        function test_escape_closes_the_panel_and_keeps_the_menu() {
            sidecar.next = { ok: true, result: { links: [root.yt, root.sc] } }
            const r = open()
            tryCompare(r, "isSub", true)
            pressRow(r)
            tryCompare(fly, "visible", true)
            keyClick(Qt.Key_Escape)
            verify(!fly.visible)
            compare(root.copied, [])
            tryCompare(cm, "subOpen", false)
            wait(20)
            verify(cm.visible)
        }

        function test_a_failed_answer_keeps_the_single_entry() {
            sidecar.next = { ok: false, error: "timeout" }
            let r = open()
            wait(20)
            compare(r.isSub, false)
            pressRow(r)
            compare(root.copied, [root.own])
            fly.close(); cm.close()
            sidecar.next = { ok: true, result: { links: [] } }
            r = open()
            wait(20)
            compare(r.isSub, false)
            pressRow(r)
            compare(root.copied, [root.own, root.own])
        }

        function test_an_older_answer_is_dropped() {
            sidecar.hold = true
            sidecar.next = { ok: true, result: { links: [root.yt, root.sc] } }
            let r = open()
            const stale = sidecar.held
            cm.close()
            r = open()
            compare(r.isSub, false)
            stale({ ok: true, result: { links: [root.yt, root.sc] } })
            wait(20)
            compare(r.isSub, false, "the answer to the menu that closed")
            sidecar.release()
            tryCompare(r, "isSub", true)
        }

        function test_the_chevron_gets_its_room() {
            const scale = Theme.ts.fontScale
            Theme.ts.fontScale = 2; Theme.tsChanged()
            try {
                sidecar.hold = true
                sidecar.next = { ok: true, result: { links: [root.yt, root.sc] } }
                const e = fly.entryFor(root.track)
                cm.open(20, 20, [e, { label: "Play", act: () => {} }])
                tryCompare(cm, "visible", true)
                const r = rowAt("Copy link")
                waitForRendering(cm.menuItem)
                const w = cm.menuItem.width
                compare(w, cm.fitWidth(cm.actions) + 2 * cm.room)
                sidecar.release()
                tryCompare(r, "isSub", true)
                tryCompare(cm.menuItem, "width", cm.fitWidth(cm.actions) + 2 * cm.room)
                verify(cm.menuItem.width > w)
            } finally { Theme.ts.fontScale = scale; Theme.tsChanged() }
        }
    }
}
