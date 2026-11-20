import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

// An open YouTube playlist of the account's: a row's X takes it out on YouTube
// at once and puts it back where it was if YouTube refuses; a track added
// elsewhere shows at the end.
Item {
    id: rootItem
    width: 500; height: 700

    property var calls: []
    function rpc(method, params, cb) { calls.push({ method: method, params: params, cb: cb }) }

    PlaylistView { id: pv; anchors.fill: parent; layout: "list"; rpc: rootItem.rpc }

    function track(id, set) { return { id: id, title: "T " + id, channel: "C", duration: 60, thumbnail: "", setVideoId: set || "" } }
    function ids() { const out = []; for (let i = 0; i < pv.allTracks().length; i++) out.push(pv.allTracks()[i].id); return out }

    TestCase {
        name: "AccountPlaylistEdit"
        when: windowShown

        function init() {
            rootItem.calls = []
            AccountPlaylists.rpc = rootItem.rpc
            AccountPlaylists.activeKey = "browser:firefox"
            AccountPlaylists.signedIn = true
            AccountPlaylists.reply = { signedIn: true, identity: "browser:firefox", at: 1, playlists: [
                { playlistId: "PLown", title: "Road Trip", count: 3, subtitle: "" },
                { playlistId: "LL", title: "Liked videos", count: 2, subtitle: "" },
                { playlistId: "PLsaved", title: "Saved", count: 2, subtitle: "", saved: true },
                { playlistId: "FEhistory", title: "History", count: -1, subtitle: "", editable: false }] }
            rootItem.calls = []
        }

        function test_x_on_an_own_playlist_goes_to_youtube_with_the_rows_own_id() {
            pv.open("PLown", "Road Trip", [track("aaaaaaaaaaa", "S1"), track("bbbbbbbbbbb", "S2"), track("ccccccccccc", "S3")])
            compare(pv.removalMode, "youtube")
            pv.removeOnYouTube(1)
            compare(ids(), ["aaaaaaaaaaa", "ccccccccccc"])
            compare(rootItem.calls.length, 1)
            compare(rootItem.calls[0].method, "account/edit")
            compare(rootItem.calls[0].params, { action: "remove", playlistId: "PLown", videoId: "bbbbbbbbbbb", setVideoId: "S2" })
            rootItem.calls[0].cb({ ok: true, result: { ok: true } })
            compare(ids(), ["aaaaaaaaaaa", "ccccccccccc"])
            compare(AccountPlaylists.playlists[0].count, 2)
        }

        function test_a_refused_removal_puts_the_row_back_where_it_was() {
            pv.open("PLown", "Road Trip", [track("aaaaaaaaaaa", "S1"), track("bbbbbbbbbbb", "S2"), track("ccccccccccc", "S3")])
            pv.removeOnYouTube(1)
            rootItem.calls[0].cb({ ok: false, error: "remove 500" })
            compare(ids(), ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"])
            compare(AccountPlaylists.playlists[0].count, 3)
        }

        function test_liked_videos_is_an_unlike_and_others_send_nothing() {
            pv.open("LL", "Liked videos", [track("aaaaaaaaaaa")])
            compare(pv.removalMode, "unlike")
            pv.open("PLsaved", "Saved", [track("aaaaaaaaaaa")])
            compare(pv.removalMode, "hide")
            pv.open("FEhistory", "History", [track("aaaaaaaaaaa")])
            compare(pv.removalMode, "hide")
            AccountPlaylists.signedIn = false
            pv.open("PLown", "Road Trip", [track("aaaaaaaaaaa")])
            compare(pv.removalMode, "hide")
        }

        function test_a_track_added_elsewhere_shows_at_the_end() {
            pv.open("PLown", "Road Trip", [track("aaaaaaaaaaa", "S1")])
            AccountPlaylists.edit({ action: "add", playlistId: "PLown", videoId: "ddddddddddd", track: track("ddddddddddd") })
            compare(ids(), ["aaaaaaaaaaa"])
            rootItem.calls[0].cb({ ok: true, result: { ok: true } })
            compare(ids(), ["aaaaaaaaaaa", "ddddddddddd"])
            // another list's add shows nowhere here
            AccountPlaylists.edit({ action: "add", playlistId: "WL", videoId: "eeeeeeeeeee", track: track("eeeeeeeeeee") })
            rootItem.calls[1].cb({ ok: true, result: { ok: true } })
            compare(ids().length, 2)
        }
        function find(item, scope) {
            if (item.themeScope === scope) return item
            for (const c of item.children) { const f = find(c, scope); if (f) return f }
            return null
        }

        function test_an_account_playlist_copies_into_melo_whole() {
            pv.open("PLown", "Road Trip", [track("aaaaaaaaaaa", "S1")])
            const save = find(pv, "playlist.save"), saveDl = find(pv, "playlist.saveDownload")
            compare([save.visible, save.label, saveDl.label], [true, "Copy to melo", "Copy to melo & Download"])
            pv.copyToMelo(false)
            compare(rootItem.calls[0].method, "yt/getPlaylistTracks")
            rootItem.calls[0].cb({ ok: true, result: { ok: true, tracks: [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")], cursor: "" } })
            compare(rootItem.calls[1].method, "library/copyPlaylist")
            compare(rootItem.calls[1].params.title, "Road Trip")
            compare(rootItem.calls[1].params.tracks.map((t) => t.id), ["aaaaaaaaaaa", "bbbbbbbbbbb"])
            // the YouTube playlist is still the one shown, with nothing of melo's tied to it
            compare(pv.removalMode, "youtube")
        }

        function test_history_copies_what_is_shown() {
            pv.open("FEhistory", "History", [track("aaaaaaaaaaa"), track("bbbbbbbbbbb")])
            compare(find(pv, "playlist.save").visible, true)
            pv.copyToMelo(false)
            compare(rootItem.calls.length, 1)
            compare(rootItem.calls[0].method, "library/copyPlaylist")
            compare(rootItem.calls[0].params.tracks.map((t) => t.id), ["aaaaaaaaaaa", "bbbbbbbbbbb"])
        }

        function test_a_playlist_not_the_accounts_still_saves() {
            pv.open("PLpublic", "Someone's", [track("aaaaaaaaaaa")])
            compare(find(pv, "playlist.save").label, "Save")
            compare(find(pv, "playlist.saveDownload").label, "Save + Download")
        }
    }
}
