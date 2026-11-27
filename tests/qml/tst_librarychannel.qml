import QtQuick
import QtTest
import "../../src/qml/views"
import "../../src/qml/components/creatormenu.js" as CM

// A library entry's menu: Go to channel and Subscribe name the uploader, not
// the tag artist the row shows; with no channel id, Go to channel finds it.
Item {
    width: 500; height: 300
    readonly property string a: "UCKotlEYb1J_68hjk6bWCoTQ"

    PlaylistView { id: pv; anchors.fill: parent; layout: "list" }
    QtObject {
        id: store
        property var calls: []
        function stateOf(id, other) { return { subscribed: false } }
        function subscribe(c) { calls = calls.concat([c.id + " " + c.name]) }
        function unsubscribe(c) {}
    }
    QtObject {
        id: nav
        property var opened: []
        function openCreator(ref) { opened = opened.concat([(ref.id || "video:" + ref.videoId) + " " + ref.name]) }
    }

    TestCase {
        name: "LibraryChannel"
        when: windowShown

        function test_a_library_playlist_row_names_the_uploader() {
            // what Library.playlistTracks hands the playlist view
            pv.open("lib-1", "Mine", [{ id: "xJzFUi4PGZs", title: "Paper Life", channel: "Namitape (tag)",
                                         channelName: "namitape", channelId: a, duration: 222, thumbnail: "" }])
            const t = pv.allTracks()[0]
            const acts = CM.creatorActs(t, store, nav)
            compare(acts.map((x) => x.label), ["Go to channel", "Subscribe"])
            acts[0].act(); acts[1].act()
            compare(nav.opened, [a + " namitape"])
            compare(store.calls, [a + " namitape"])
        }

        // no channel id yet: Go to channel alone, which finds it from the video
        function test_b_a_row_without_a_channel_id_finds_it() {
            pv.open("lib-2", "Mine", [{ id: "aaaaaaaaaaa", title: "T", channel: "C", duration: 1, thumbnail: "" }])
            const acts = CM.creatorActs(pv.allTracks()[0], store, nav)
            compare(acts.map((x) => x.label), ["Go to channel"])
            nav.opened = []
            acts[0].act()
            compare(nav.opened, ["video:aaaaaaaaaaa C"])
        }
    }
}
