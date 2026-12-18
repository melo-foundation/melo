import QtQuick
import QtTest
import "../../src/qml/components/creatormenu.js" as CM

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
        function openCreator(ref) {
            opened = opened.concat([ref.artist ? "artist " + ref.owner + " " + ref.name : (ref.id || "video:" + ref.videoId) + " " + ref.name])
        }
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
            compare(CM.creatorActs({ id: "dQw4w9WgXcQ", source: "soundcloud" }, store, nav), [])
            compare(CM.creatorActs({ id: "local-1", channel: "" }, store, nav), [])
        }

        function test_a_soundcloud_row_goes_to_its_artist() {
            const acts = CM.creatorActs({ id: "sc:1", source: "soundcloud", channel: "Uploader", artists: ["Kikuo"] }, store, nav)
            compare(labels(acts), ["Go to artist"])
            verify(acts[0].rule === true)
            acts[0].act()
            compare(nav.opened, ["artist  Kikuo"])
            compare(store.calls, [])
        }

        function test_a_file_row_goes_to_its_tag_artist() {
            const acts = CM.creatorActs({ id: "local-17", channel: "Kikuo", title: "Love me" }, store, nav)
            compare(labels(acts), ["Go to artist"])
            acts[0].act()
            compare(nav.opened, ["artist  Kikuo"])
        }

        function test_a_plugin_row_goes_to_its_artist_by_owner() {
            const acts = CM.creatorActs({ id: "jellyfin:1", source: "jellyfin", channel: "A",
                                          artists: ["A"], artistIds: ["artist:jellyfin:a1"] }, store, nav)
            compare(labels(acts), ["Go to artist"])
            acts[0].act()
            compare(nav.opened, ["artist artist:jellyfin:a1 A"])
        }

        function test_several_credited_artists_one_panel() {
            let opened = null
            const t = { id: "jellyfin:2", source: "jellyfin", artists: "A\nB", artistIds: "artist:jellyfin:a1\n" }
            const acts = CM.creatorActs(t, store, nav, (gx, gy, cs) => opened = cs)
            compare(labels(acts), ["Go to artist"])
            verify(acts[0].sub === true)
            acts[0].act(1, 2)
            compare(opened, [{ artist: true, id: "", owner: "artist:jellyfin:a1", name: "A" }, { artist: true, id: "", owner: "", name: "B" }])
            compare(store.calls, [])
        }

        function test_a_youtube_row_is_unchanged() {
            compare(labels(CM.creatorActs({ id: "dQw4w9WgXcQ", source: "youtube", channel: "Uploader", channelId: a }, store, nav)),
                    ["Go to channel", "Subscribe"])
            compare(labels(CM.creatorActs({ id: "dQw4w9WgXcQ", channel: "Uploader" }, store, nav)), ["Go to channel"])
            compare(CM.artistsOf({ id: "dQw4w9WgXcQ", channel: "Uploader" }), [])
        }

        function test_library_row_uses_the_channel_name() {
            const cs = CM.creatorsOf({ trackId: "v", channel: "Tag Artist", channelName: "Real Channel", channelId: a })
            compare(cs, [{ id: a, name: "Real Channel" }])
        }
    }
}
