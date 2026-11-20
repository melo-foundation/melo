import QtQuick
import QtTest
import "../../src/qml"

// The account's playlists are asked for only while signed in, and a reply for
// an identity no longer in use, or older than the one shown, is dropped.
TestCase {
    id: rootTest
    name: "AccountPlaylistsStore"

    property var calls: []
    function fakeRpc(method, params, cb) { calls.push({ method: method, params: params, cb: cb }) }
    function list(key, at, ids) {
        return { ok: true, result: { signedIn: true, identity: key, at: at,
                 playlists: ids.map((id) => ({ playlistId: id, title: id, count: -1, subtitle: "" })) } }
    }

    function init() {
        AccountPlaylists.rpc = fakeRpc
        AccountPlaylists.signedIn = false
        AccountPlaylists.activeKey = ""
        AccountPlaylists.reply = null
        AccountPlaylists.library = null
        calls = []
    }

    function test_signed_out_asks_nothing_and_shows_nothing() {
        AccountPlaylists.activeKey = "browser:firefox"
        AccountPlaylists.refresh(true)
        compare(calls.length, 0)
        compare(AccountPlaylists.playlists.length, 0)
    }

    function test_signing_in_shows_the_last_read_then_reads_again() {
        AccountPlaylists.activeKey = "browser:firefox"
        calls = []
        AccountPlaylists.signedIn = true
        compare(calls.map((c) => c.method + ":" + c.params.fresh), ["account/playlists:false", "account/playlists:true"])
        calls[0].cb(list("browser:firefox", 1, ["LM", "PLa"]))
        compare(AccountPlaylists.playlists.map((p) => p.playlistId), ["LM", "PLa"])
        calls[1].cb(list("browser:firefox", 2, ["LM", "PLa", "PLb"]))
        compare(AccountPlaylists.playlists.length, 3)
        // signing out drops them at once
        AccountPlaylists.signedIn = false
        compare(AccountPlaylists.playlists.length, 0)
    }

    function test_a_late_reply_does_not_win() {
        AccountPlaylists.activeKey = "browser:firefox"
        AccountPlaylists.signedIn = true
        const [cached, fresh] = calls
        fresh.cb(list("browser:firefox", 9, ["LM", "PLnew"]))
        cached.cb(list("browser:firefox", 1, ["LM"]))
        compare(AccountPlaylists.playlists.length, 2)
    }

    function test_another_identitys_reply_is_dropped() {
        AccountPlaylists.activeKey = "browser:firefox"
        AccountPlaylists.signedIn = true
        const first = calls[0]
        AccountPlaylists.activeKey = "guest:default"
        first.cb(list("browser:firefox", 1, ["LM"]))
        compare(AccountPlaylists.playlists.length, 0)
    }

    // ---- edits ----

    function signedInWith(ids) {
        AccountPlaylists.activeKey = "browser:firefox"
        AccountPlaylists.signedIn = true
        calls[1].cb(list("browser:firefox", 2, ids))
        calls = []
    }
    SignalSpy { id: failedSpy; target: AccountPlaylists; signalName: "failed" }
    SignalSpy { id: copiedSpy; target: AccountPlaylists; signalName: "copied" }

    function test_an_edit_shows_at_once_and_goes_to_youtube() {
        signedInWith(["WL", "PLown"])
        AccountPlaylists.edit({ action: "rename", playlistId: "PLown", title: "Night", track: { id: "x" } })
        compare(AccountPlaylists.playlists[1].title, "Night")
        compare(calls.length, 1)
        compare(calls[0].method, "account/edit")
        // the track object stays home; only the request's fields go
        compare(calls[0].params, { action: "rename", playlistId: "PLown", title: "Night" })
        calls[0].cb({ ok: true, result: { ok: true } })
        compare(AccountPlaylists.playlists[1].title, "Night")
    }

    function test_a_refused_edit_puts_the_list_back_and_says_so() {
        signedInWith(["WL", "PLown"])
        failedSpy.clear()
        let answered = null
        AccountPlaylists.edit({ action: "delete", playlistId: "PLown" }, (ok, err) => answered = [ok, err])
        compare(AccountPlaylists.playlists.length, 1)
        calls[0].cb({ ok: false, error: "delete 500" })
        compare(AccountPlaylists.playlists.map((p) => p.playlistId), ["WL", "PLown"])
        compare(failedSpy.count, 1)
        compare(failedSpy.signalArguments[0][1], "delete 500")
        compare(answered, [false, "delete 500"])
    }

    function test_signed_out_nothing_is_sent() {
        let answered = null
        AccountPlaylists.edit({ action: "add", playlistId: "WL", videoId: "abcdefghijk" }, (ok) => answered = ok)
        compare(calls.length, 0)
        compare(answered, false)
    }

    function test_a_new_playlist_is_listed_once_youtube_made_it() {
        signedInWith(["WL", "PLown"])
        AccountPlaylists.edit({ action: "create", title: "Fresh", videoIds: ["abcdefghijk"] })
        compare(AccountPlaylists.playlists.length, 2)
        calls[0].cb({ ok: true, result: { ok: true, playlistId: "PLnew", added: 1 } })
        compare(AccountPlaylists.playlists.map((p) => p.playlistId), ["WL", "PLnew", "PLown"])
        compare(AccountPlaylists.playlists[1].count, 1)
    }

    function test_copy_to_youtube_leaves_out_files_with_no_video_and_says_how_many() {
        signedInWith(["WL"])
        copiedSpy.clear()
        const tracks = [{ id: "abcdefghijk" }, { id: "local-1", youtubeId: "bbbbbbbbbbb" }, { id: "local-2" }]
        AccountPlaylists.copyToYouTube("Mix", tracks)
        compare(calls[0].params, { action: "create", title: "Mix", videoIds: ["abcdefghijk", "bbbbbbbbbbb"] })
        calls[0].cb({ ok: true, result: { ok: true, playlistId: "PLnew", added: 2 } })
        compare(copiedSpy.count, 1)
        compare([copiedSpy.signalArguments[0][0], copiedSpy.signalArguments[0][1], copiedSpy.signalArguments[0][2]], ["Mix", "youtube", 1])
        // a card of its own; melo's playlist is left as it was
        compare(calls.length, 1)
        compare(AccountPlaylists.playlists.map((p) => p.playlistId), ["WL", "PLnew"])
    }

    function test_copy_to_youtube_with_nothing_left_out_touches_nothing_of_melos() {
        signedInWith(["WL"])
        AccountPlaylists.copyToYouTube("Mix", [{ id: "abcdefghijk", thumbnail: "t.jpg" }])
        calls[0].cb({ ok: true, result: { ok: true, playlistId: "PLnew", added: 1 } })
        compare(calls.length, 1)
    }

    function test_copy_to_youtube_refused_says_so() {
        signedInWith(["WL"])
        copiedSpy.clear(); failedSpy.clear()
        AccountPlaylists.copyToYouTube("Mix", [{ id: "abcdefghijk" }])
        calls[0].cb({ ok: false, error: "create 400" })
        compare(calls.length, 1)
        compare(copiedSpy.count, 0)
        compare(failedSpy.count, 1)
    }

    // ---- copies into melo ----

    property var downloads: []
    property var held: []
    readonly property var fakeLib: ({
        hasPlaylist: (id) => rootTest.held.indexOf(id) >= 0,
        downloadAll: (ids) => { rootTest.downloads = rootTest.downloads.concat([ids]) },
    })

    function test_copy_to_melo_is_a_new_local_playlist_and_downloads_when_asked() {
        AccountPlaylists.library = fakeLib
        downloads = []
        copiedSpy.clear()
        const ts = [{ id: "aaaaaaaaaaa", thumbnail: "a.jpg" }, { id: "bbbbbbbbbbb" }]
        AccountPlaylists.copyToMelo("Road Trip", ts, true)
        compare(calls[0].method, "library/copyPlaylist")
        compare(calls[0].params, { title: "Road Trip", thumbnail: "a.jpg", tracks: ts })
        compare(downloads.length, 0)
        calls[0].cb({ ok: true, result: { ok: true, playlistId: "local-x" } })
        compare(downloads, [["aaaaaaaaaaa", "bbbbbbbbbbb"]])
        compare([copiedSpy.signalArguments[0][0], copiedSpy.signalArguments[0][1]], ["Road Trip", "melo"])
        // without Download nothing downloads
        AccountPlaylists.copyToMelo("Road Trip", ts, false)
        calls[1].cb({ ok: true, result: { ok: true, playlistId: "local-y" } })
        compare(downloads.length, 1)
        // nothing to copy: nothing sent
        AccountPlaylists.copyToMelo("E", [], false)
        compare(calls.length, 2)
    }

    function test_a_copy_reads_every_page_and_history_its_first() {
        let got = null
        AccountPlaylists.tracksOf("PLown", (ts) => got = ts)
        compare(calls[0].params, { playlistId: "PLown" })
        calls[0].cb({ ok: true, result: { ok: true, tracks: [{ id: "aaaaaaaaaaa" }], cursor: "c1" } })
        compare(calls[1].method, "yt/getPlaylistMore")
        compare(calls[1].params.cursor, "c1")
        calls[1].cb({ ok: true, result: { ok: true, tracks: [{ id: "bbbbbbbbbbb" }], cursor: "c1" } })
        calls[2].cb({ ok: true, result: { ok: true, tracks: [], cursor: "c1" } })
        compare(got.map((t) => t.id + ":" + t.source), ["aaaaaaaaaaa:youtube", "bbbbbbbbbbb:youtube"])
        calls = []
        AccountPlaylists.tracksOf("FEhistory", (ts) => got = ts)
        calls[0].cb({ ok: true, result: { ok: true, tracks: [{ id: "ccccccccccc" }], cursor: "h1" } })
        compare(calls.length, 1)
        compare(got.map((t) => t.id), ["ccccccccccc"])
    }

    function test_melos_playlist_under_an_account_id_takes_a_local_one() {
        held = ["PLown", "local-1"]
        signedInWith(["WL", "PLown"])
        AccountPlaylists.library = fakeLib
        AccountPlaylists.rehome()
        compare(calls.map((c) => c.method + ":" + c.params.playlistId), ["library/rehomePlaylist:PLown"])
        // asked once while it is under way
        AccountPlaylists.rehome()
        compare(calls.length, 1)
        calls[0].cb({ ok: true, result: { ok: true, playlistId: "local-z" } })
        held = ["local-z", "local-1"]
        AccountPlaylists.rehome()
        compare(calls.length, 1)
    }
}
