import QtQuick
import QtTest
import "../../src/qml/components/creatormenu.js" as CM

// The creator entries every menu shares: what shows per item kind and per
// subscription state, and what each entry does.
Item {
    readonly property string a: "UCaaaaaaaaaaaaaaaaaaaaaa"
    readonly property string b: "UCbbbbbbbbbbbbbbbbbbbbbb"

    QtObject {
        id: store
        property var subscribed: ({})
        property var calls: []
        function stateOf(id, other) { return subscribed[id] ? { subscribed: true, origin: "melo" } : { subscribed: false } }
        function subscribe(c) { calls = calls.concat(["sub " + c.id]) }
        function unsubscribe(c) { calls = calls.concat(["unsub " + c.id]) }
        property var learnt: []
        function learn(ids) { learnt = learnt.concat(ids) }
    }
    QtObject {
        id: nav
        property var opened: []
        function openCreator(ref) { opened = opened.concat([(ref.id || "video:" + ref.videoId) + " " + ref.name]) }
    }

    TestCase {
        name: "CreatorMenu"
        function init() { store.subscribed = ({}); store.calls = []; store.learnt = []; nav.opened = [] }
        function labels(acts) { return acts.map((x) => x.label) }

        function test_no_channel_id_no_entries() {
            compare(CM.creatorActs({ id: "v", channel: "Someone" }, store, nav), [])
            compare(CM.creatorActs({ id: "v", channelId: "not-an-id" }, store, nav), [])
            compare(CM.creatorActs(null, store, nav), [])
        }

        function test_a_video_its_channel() {
            const acts = CM.creatorActs({ id: "v", channel: "Uploader", channelId: a }, store, nav)
            compare(labels(acts), ["Go to channel", "Subscribe"])
            verify(acts[0].rule === true)
            acts[0].act(); acts[1].act()
            compare(nav.opened, [a + " Uploader"])
            compare(store.calls, ["sub " + a])
        }

        // a song's creator no row names is handed to the store to look up; a subscribed one is not
        function test_unknown_creator_is_learnt() {
            CM.creatorActs({ id: "v", artists: ["X"], artistIds: [b], channelId: a }, store, nav)
            compare(store.learnt, [b])
            store.learnt = []
            store.subscribed = { [b]: true }
            CM.creatorActs({ id: "v", artists: ["X"], artistIds: [b] }, store, nav)
            compare(store.learnt, [])
        }

        function test_subscribed_shows_unsubscribe() {
            store.subscribed = { [a]: true }
            const acts = CM.creatorActs({ id: "v", channel: "Uploader", channelId: a }, store, nav)
            compare(labels(acts), ["Go to channel", "Unsubscribe"])
            acts[1].act()
            compare(store.calls, ["unsub " + a])
        }

        function test_several_artists_one_go_to_channel_panel() {
            // a search row holds them one a line; a queue row as lists
            for (const t of [{ id: "v", channelId: a, artists: "A\nB", artistIds: a + "\n" + b },
                             { id: "v", channelId: a, artists: ["A", "B"], artistIds: [a, b] }]) {
                let opened = null
                const acts = CM.creatorActs(t, store, nav, (gx, gy, cs) => opened = { gx: gx, gy: gy, cs: cs })
                compare(labels(acts), ["Go to channel"])
                verify(acts[0].sub === true)
                verify(acts[0].rule === true)
                acts[0].act(40, 50)
                compare(opened, { gx: 40, gy: 50, cs: [{ id: a, name: "A" }, { id: b, name: "B" }] })
            }
            compare(nav.opened, [])
            compare(store.calls, [])
        }

        function test_several_artists_no_panel_no_entry() {
            compare(CM.creatorActs({ id: "v", channelId: a, artists: ["A", "B"], artistIds: [a, b] }, store, nav), [])
        }

        function test_an_artist_card_is_its_own_channel() {
            compare(labels(CM.creatorActs({ channelId: a, channel: "Artist", artists: [], artistIds: [] }, store, nav)),
                    ["Go to channel", "Subscribe"])
        }

        // a YouTube video whose result carried no channel id: Go to channel alone, which finds it
        function test_video_without_channel_id_finds_it() {
            for (const t of [{ id: "dQw4w9WgXcQ", title: "Song" },
                             { id: "dQw4w9WgXcQ", channel: "Uploader" },
                             { id: "dQw4w9WgXcQ", source: "youtube", channelId: "", channel: "Uploader" }]) {
                nav.opened = []
                const acts = CM.creatorActs(t, store, nav)
                compare(labels(acts), ["Go to channel"])
                verify(acts[0].rule === true)
                acts[0].act()
                compare(nav.opened, ["video:dQw4w9WgXcQ " + (t.channel || "")])
            }
            compare(store.calls, [])
        }

        function test_no_youtube_video_no_go_to() {
            compare(CM.creatorActs({ id: "local-1", source: "local", channel: "X" }, store, nav), [])
            compare(CM.creatorActs({ id: "dQw4w9WgXcQ", source: "soundcloud" }, store, nav), [])
        }

        function test_library_row_uses_the_channel_name() {
            const cs = CM.creatorsOf({ trackId: "v", channel: "Tag Artist", channelName: "Real Channel", channelId: a })
            compare(cs, [{ id: a, name: "Real Channel" }])
        }
    }
}
