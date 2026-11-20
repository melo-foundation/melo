import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"
import "../../src/qml/components/feedfeedback.js" as FeedFeedback
import "../../src/qml/components/skeletonmodel.js" as SkeletonModel

// Not interested and Don't recommend channel on Home: the menu rows come only
// with the item's tokens and only while signed in; YouTube's yes leaves the item in place as its notice,
// with Undo; Undo brings it back.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_feedfeedback.qml
Item {
    id: root
    width: 900; height: 600

    property var calls: []
    function rpc(method, params, cb) { calls.push({ method: method, params: params, cb: cb }) }
    function last() { return calls[calls.length - 1] }

    property var menuExtra: null
    HomeView {
        id: hv; anchors.fill: parent; layout: "list"
        rpc: root.rpc
        trackMenu: (t, sx, sy, extra) => { root.menuExtra = extra }
    }
    SignalSpy { id: failed; target: hv; signalName: "feedbackFailed" }

    readonly property var fb: ({
        notInterested: { token: "NI_a", undo: "U_NI_a", notice: "Video removed" },
        dontRecommend: { token: "DR_a", undo: "U_DR_a", notice: "We won't recommend this channel to you again" },
    })
    function signedIn(id) { return { id: id, title: "T " + id, channel: "C", duration: 60, thumbnail: "", feedback: root.fb } }
    function guest(id) { return { id: id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" } }

    TestCase {
        name: "FeedFeedback"
        when: windowShown

        function init() { root.calls = []; root.menuExtra = null; failed.clear(); hv.signedIn = true }

        function all(from, test) {
            const out = []
            ;(function walk(it) { if (test(it)) out.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(from)
            return out
        }
        function rowOf(vid) {
            return all(hv, (it) => it.model !== undefined && it.model !== null && it.model.vid === vid && it.undoFeedback !== undefined)[0]
        }
        function noticeOn(host) { for (const c of host.children) if (c.objectName === "feedNotice") return c; return null }
        function load(items) {
            hv.flow = null
            hv.handleBatch(items, "")
            wait(50)
        }

        function test_entries_come_only_with_tokens() {
            compare(FeedFeedback.entries("").length, 0)
            compare(FeedFeedback.entries(null).length, 0)
            const es = FeedFeedback.entries(JSON.stringify(root.fb))
            compare(es.map((e) => e.label), ["Not interested", "Don't recommend channel"])
            compare(es[0].token, "NI_a"); compare(es[0].undo, "U_NI_a")
            const acts = FeedFeedback.menuActs(root.fb, () => {})
            compare(acts[0].rule, true, "set apart from the track's own rows")
            compare(acts[1].rule, false)
        }

        function test_a_feed_row_keeps_its_tokens() {
            const r = SkeletonModel.toRow(root.signedIn("aaaaaaaaaaa"))
            compare(FeedFeedback.decode(r.feedback).notInterested.token, "NI_a")
            compare(r.notice, "")
            compare(SkeletonModel.toRow(root.guest("bbbbbbbbbbb")).feedback, "")
        }

        function test_a_guest_item_has_no_feedback_rows() {
            load([root.guest("bbbbbbbbbbb")])
            hv.tileMenu(rowOf("bbbbbbbbbbb").model, 10, 10)
            compare(root.menuExtra.length, 0)
        }

        function test_signed_out_has_no_feedback_rows() {
            load([root.signedIn("aaaaaaaaaaa")])
            const row = rowOf("aaaaaaaaaaa")
            hv.signedIn = false
            hv.tileMenu(row.model, 10, 10)
            compare(root.menuExtra.length, 0, "a guest's tokens make no rows")
            const song = { kind: "song", title: "S", channel: "A", thumbnail: "", videoId: "v2", playlistId: "",
                           feedback: { notInterested: { token: "YNI", undo: "YU" } } }
            hv.homeItemMenu(song, 10, 10)
            compare(root.menuExtra.length, 0)
            hv.signedIn = true
            hv.tileMenu(row.model, 10, 10)
            compare(root.menuExtra.map((a) => a.label), ["Not interested", "Don't recommend channel"])
            hv.homeItemMenu(song, 10, 10)
            compare(root.menuExtra.map((a) => a.label), ["Not interested"])
        }

        function test_not_interested_leaves_the_item_in_place_with_undo() {
            load([root.signedIn("aaaaaaaaaaa"), root.guest("ccccccccccc")])
            const row = rowOf("aaaaaaaaaaa")
            const count = hv.contentCount
            verify(row)
            compare(noticeOn(row), null, "nothing built before")
            hv.tileMenu(row.model, 10, 10)
            compare(root.menuExtra.map((a) => a.label), ["Not interested", "Don't recommend channel"])
            root.menuExtra[0].act()
            compare(root.last().method, "yt/feedback")
            compare(root.last().params.token, "NI_a")
            compare(root.last().params.service, "youtube")
            compare(noticeOn(row), null, "nothing changes until YouTube says yes")
            root.last().cb({ ok: true, result: { ok: true } })
            tryVerify(() => noticeOn(row) !== null, 1000)
            compare(findChild(noticeOn(row), "feedNoticeText").text, "Video removed")
            verify(findChild(noticeOn(row), "feedNoticeUndo").visible)
            compare(hv.contentCount, count, "the item keeps its place")

            findChild(noticeOn(row), "feedNoticeUndo").clicked()
            compare(root.last().params.token, "U_NI_a")
            root.last().cb({ ok: true, result: { ok: true } })
            tryVerify(() => noticeOn(row) === null, 1000)
        }

        function test_a_refusal_changes_nothing_and_is_reported() {
            load([root.signedIn("aaaaaaaaaaa")])
            const row = rowOf("aaaaaaaaaaa")
            hv.tileMenu(row.model, 10, 10)
            root.menuExtra[1].act()
            compare(root.last().params.token, "DR_a")
            root.last().cb({ ok: false, error: "feedback 500" })
            compare(failed.count, 1)
            compare(failed.signalArguments[0][0], "feedback 500")
            wait(30)
            compare(noticeOn(row), null)
        }

        function test_a_grid_tile_shows_the_notice_as_a_card() {
            hv.layout = "grid"
            load([root.signedIn("aaaaaaaaaaa")])
            hv.setNotice("youtube", "aaaaaaaaaaa", "Video removed", "U")
            const cell = all(hv, (it) => it.noticeCard === true && it.model && it.model.vid === "aaaaaaaaaaa")[0]
            verify(cell)
            tryVerify(() => noticeOn(cell) !== null, 1000)
            verify(noticeOn(cell).card)
            hv.setNotice("youtube", "aaaaaaaaaaa", "", "")
            tryVerify(() => noticeOn(cell) === null, 1000)
            hv.layout = "list"
        }

        function test_a_youtube_music_song_goes_to_youtube_music() {
            const song = { kind: "song", title: "S", channel: "A", thumbnail: "", videoId: "v1", playlistId: "",
                           feedback: { notInterested: { token: "YNI", undo: "YU" } } }
            hv.sections = [{ title: "Quick picks", items: [song] }]
            wait(50)
            hv.homeItemMenu(song, 10, 10)
            compare(root.menuExtra.map((a) => a.label), ["Not interested"])
            root.menuExtra[0].act()
            compare(root.last().params.service, "ytmusic")
            root.last().cb({ ok: true, result: { ok: true } })
            const row = all(hv, (it) => it.song === true && it.modelData && it.modelData.videoId === "v1")[0]
            tryVerify(() => noticeOn(row) !== null, 1000)
            compare(findChild(noticeOn(row), "feedNoticeText").text, "Video removed")
            hv.sections = []
        }
    }
}
