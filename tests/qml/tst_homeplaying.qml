import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

// Home marks the playing track as Library and playlists do: a feed row or card,
// a song row and a podcast episode row for the playing id are selected, others
// are not, and the mark moves with the track. Collections are never marked.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_homeplaying.qml
Item {
    id: root
    width: 900; height: 600

    function rpc(method, params, cb) {}
    HomeView { id: hv; anchors.fill: parent; layout: "list"; rpc: root.rpc }

    TestCase {
        name: "HomePlaying"
        when: windowShown
        function cleanup() { hv.playingId = ""; hv.layout = "list" }

        function all(test) {
            const out = []
            ;(function walk(it) { if (test(it)) out.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            return out
        }
        function feed() {
            hv.flow = null
            hv.handleBatch([1, 2, 3].map((i) => ({ id: "vid000000" + i + "x", title: "T" + i, channel: "C",
                                                   duration: 60, thumbnail: "" })), "")
            wait(50)
        }
        function feedRow(vid) {
            return all((it) => it.themeElement === "listRow" && it.model && it.model.vid === vid)[0]
        }
        function feedTile(vid) {
            const cell = all((it) => it.undoFeedback !== undefined && it.noticeCard === true
                                     && it.model && it.model.vid === vid)[0]
            return cell ? all((it) => it.parent === cell && it.selected !== undefined)[0] : null
        }

        function test_a_feed_row_marks_the_playing_track() {
            feed()
            for (const l of ["list", "compact"]) {
                hv.layout = l; wait(20)
                hv.playingId = "vid0000002x"
                compare(feedRow("vid0000002x").role, "selected", l)
                compare(feedRow("vid0000001x").role, "", l)
                hv.playingId = "vid0000003x"
                compare(feedRow("vid0000002x").role, "", l + ": the mark moves")
                compare(feedRow("vid0000003x").role, "selected", l)
            }
        }

        function test_a_feed_card_marks_the_playing_track() {
            feed()
            hv.layout = "grid"; wait(50)
            hv.playingId = "vid0000001x"
            verify(feedTile("vid0000001x").selected)
            verify(!feedTile("vid0000002x").selected)
            hv.playingId = "vid0000002x"
            verify(!feedTile("vid0000001x").selected, "the mark moves")
            verify(feedTile("vid0000002x").selected)
            hv.playingId = ""
            verify(!feedTile("vid0000002x").selected, "nothing playing")
        }

        function test_a_reused_delegate_takes_its_new_tracks_mark() {
            hv.flow = null
            const ids = []
            for (let i = 10; i < 70; i++) ids.push("vid00000" + i + "x")
            hv.handleBatch(ids.map((v) => ({ id: v, title: v, channel: "C", duration: 60, thumbnail: "" })), "")
            for (const l of ["grid", "list"]) {
                hv.layout = l; wait(50)
                hv.playingId = "vid0000012x"
                const flick = all((it) => it.visible && it.reuseItems === true && it.cacheBuffer === 400)[0]
                verify(flick, l)
                flick.contentY = flick.contentHeight - flick.height; wait(100)
                flick.contentY = 0; wait(100)
                const marked = all((it) => it.visible && it.model && it.model.vid
                                           && ((it.themeElement === "listRow" && it.role === "selected")
                                               || (it.noticeCard === true && all((t) => t.parent === it && t.selected === true).length > 0)))
                compare(marked.map((it) => it.model.vid), ["vid0000012x"], l)
            }
        }

        function test_shelf_rows_mark_the_playing_song_and_episode() {
            hv.layout = "grid"
            hv.sections = [
                { title: "Quick picks", items: [1, 2].map((i) => ({ kind: "song", title: "S" + i, channel: "A",
                                                                     thumbnail: "", videoId: "song00000" + i + "x" })) },
                { title: "Episodes", items: [1, 2].map((i) => ({ kind: "episode", title: "E" + i, channel: "P",
                                                                  thumbnail: "", videoId: "epis00000" + i + "x" })) },
                { title: "Albums", items: [{ kind: "album", title: "Al", channel: "A", thumbnail: "",
                                             browseId: "b1", videoId: "song000001x" }] }]
            wait(50)
            const row = (v) => all((it) => it.themeElement === "listRow" && it.modelData && it.modelData.videoId === v
                                           && it.modelData.kind !== "album")[0]
            const card = () => all((it) => it.themeElement === "card" && it.modelData && it.modelData.kind === "album")[0]
            hv.playingId = "song000001x"
            compare(row("song000001x").role, "selected")
            compare(row("song000002x").role, "")
            compare(card().role, "card", "a collection is not marked")
            hv.playingId = "epis000002x"
            compare(row("song000001x").role, "", "the mark moves")
            compare(row("epis000002x").role, "selected")
            hv.sections = []
        }
    }
}
