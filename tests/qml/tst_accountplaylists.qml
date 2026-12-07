import QtQuick
import QtTest
import "../../src/qml/components/accountplaylists.js" as AP

// Library's playlist cards: the account's appear only while signed in, as the
// identity in use, after melo's own; an edit can tell them apart.
TestCase {
    name: "AccountPlaylists"

    readonly property var reply: ({ signedIn: true, identity: "browser:firefox", at: 5, playlists: [
        { playlistId: "LM", title: "Liked music", thumbnail: "lm.jpg", count: -1, subtitle: "Auto playlist" },
        { playlistId: "PLown", title: "Road Trip", thumbnail: "o.jpg", count: 25, subtitle: "Me • 25 songs" },
        { playlistId: "PLsaved", title: "Saved Mix", thumbnail: "s.jpg", count: 0, subtitle: "Them • 0 songs" },
    ] })
    readonly property var local: [{ playlistId: "local-1", title: "Mine", thumbnail: "m.jpg", trackCount: 3 }]

    function test_signed_out_shows_none() {
        compare(AP.shown(false, reply, "browser:firefox"), [])
        compare(AP.merged(local, AP.shown(false, reply, "browser:firefox"), "").length, 1)
        // No account
        compare(AP.shown(true, reply, ""), [])
        // nothing read yet
        compare(AP.shown(true, null, "browser:firefox"), [])
    }

    function test_the_sidecar_saying_signed_out_shows_none() {
        compare(AP.shown(true, { signedIn: false, identity: "browser:firefox", playlists: reply.playlists }, "browser:firefox"), [])
    }

    function test_another_identitys_list_shows_none() {
        compare(AP.shown(true, reply, "guest:default"), [])
        compare(AP.shown(true, reply, "browser:firefox").length, 3)
    }

    function test_melos_own_first_then_the_accounts_marked() {
        const rows = AP.merged(local, reply.playlists, "")
        compare(rows.map((r) => r.playlistId), ["local-1", "LM", "PLown", "PLsaved"])
        compare(rows.map((r) => r.account), [false, true, true, true])
        compare(rows.map((r) => r.meta), ["3 tracks", "Auto playlist", "25 tracks", "0 tracks"])
        compare(rows[1].thumbnail, "lm.jpg")
    }

    function test_one_track_is_singular() {
        const rows = AP.merged([{ playlistId: "local-1", title: "Mine", trackCount: 1 }],
                               [{ playlistId: "PLone", title: "One", count: 1 }], "")
        compare(rows.map((r) => r.meta), ["1 track", "1 track"])
    }

    function test_a_copy_under_an_account_id_is_two_cards_melos_one_plain() {
        const rows = AP.merged([{ playlistId: "PLown", title: "Road Trip", trackCount: 25 }], reply.playlists, "")
        compare(rows.map((r) => r.playlistId + ":" + r.account), ["PLown:false", "LM:true", "PLown:true", "PLsaved:true"])
        compare(rows[0].kind, "local")
    }

    readonly property var acct: [
        { playlistId: "WL", title: "Watch later", count: 3 },
        { playlistId: "LL", title: "Liked videos", count: 9 },
        { playlistId: "FEhistory", title: "History", count: -1, editable: false },
        { playlistId: "PLown", title: "Road Trip", count: 25 },
        { playlistId: "PLsaved", title: "Saved Mix", count: 4, saved: true },
        { playlistId: "LM", title: "Liked music", count: -1 },
    ]

    function test_each_account_playlist_takes_its_own_edits() {
        compare(acct.map((p) => AP.kindOf(p)), ["watchLater", "liked", "history", "own", "saved", "liked"])
    }

    function test_card_menus() {
        const card = (id) => AP.merged([], acct, "").find((c) => c.playlistId === id)
        const copies = ["copyToMelo", "copyToMeloDownload", "fromPlaylist"]
        compare(AP.cardActions(card("PLown"), true), ["play", "shuffle"].concat(copies, ["rename", "delete", "copy"]))
        compare(AP.cardActions(card("PLsaved"), true), ["play", "shuffle"].concat(copies, ["unsave", "copy"]))
        for (const id of ["FEhistory", "LL", "LM", "WL"])
            compare(AP.cardActions(card(id), true), ["play", "shuffle"].concat(copies, ["copy"]))
        // an empty one has nothing to copy
        compare(AP.cardActions(AP.accountCard({ playlistId: "PLe", title: "E", count: 0 }), true), ["play", "shuffle", "rename", "delete", "copy"])
        const local = AP.localCard({ playlistId: "local-1", title: "Mine", trackCount: 2 })
        compare(AP.cardActions(local, true), ["play", "shuffle", "download", "rename", "deleteLocal", "copyToYouTube", "fromPlaylist"])
        // a profile needs tracks to take
        compare(AP.cardActions(AP.localCard({ playlistId: "local-2", title: "E", trackCount: 0 }), true).indexOf("fromPlaylist"), -1)
        // Copy to YouTube only signed in, and with tracks
        compare(AP.cardActions(local, false).indexOf("copyToYouTube"), -1)
        compare(AP.cardActions(AP.localCard({ playlistId: "local-2", title: "E", trackCount: 0 }), true).indexOf("copyToYouTube"), -1)
    }

    function test_add_to_playlist_lists_watch_later_and_own_ones_only_signed_in() {
        const local = [{ playlistId: "local-1", title: "Mine", trackCount: 2 }]
        const rows = AP.targets(local, acct, true, "")
        compare(rows.map((r) => (r.header ? "#" : "") + r.id + ":" + r.account),
                ["local-1:false", "#:true", "WL:true", "PLown:true"])
        compare(rows[1].title, "YouTube")
        // never History, Liked or a saved one
        for (const id of ["FEhistory", "LL", "LM", "PLsaved"]) compare(rows.some((r) => r.id === id), false)
        // signed out: melo's only, no header
        compare(AP.targets(local, acct, false, "").map((r) => r.id), ["local-1"])
        // the filter reaches both; a section with nothing left has no header
        compare(AP.targets(local, acct, true, "road").map((r) => r.id), ["", "PLown"])
        compare(AP.targets(local, acct, true, "mine").map((r) => r.id), ["local-1"])
        // melo's playlist under an account id is a row of its own
        compare(AP.targets([{ playlistId: "PLown", title: "Road Trip", trackCount: 25 }], acct, true, "").map((r) => r.id + ":" + r.account),
                ["PLown:false", ":true", "WL:true", "PLown:true"])
    }

    function test_a_rows_x_by_list() {
        compare(AP.removal(acct[3], false), "youtube")
        compare(AP.removal(acct[0], true), "youtube")
        compare(AP.removal(acct[1], false), "unlike")
        compare(AP.removal(acct[5], false), "unlike")
        compare(AP.removal(acct[4], false), "hide")
        compare(AP.removal(acct[4], true), "library")
        compare(AP.removal(acct[2], false), "hide")
        compare(AP.removal(null, true), "library")
    }

    function test_video_ids() {
        compare(AP.videoIdOf({ id: "abcdefghijk" }), "abcdefghijk")
        compare(AP.videoIdOf({ id: "local-9", youtubeId: "abcdefghijk" }), "abcdefghijk")
        compare(AP.videoIdOf({ id: "local-9" }), "")
    }

    function test_the_list_an_edit_leaves() {
        const r = { at: 5, identity: "k", signedIn: true, playlists: acct }
        compare(AP.edited(r, { action: "rename", playlistId: "PLown", title: "Night" }).playlists[3].title, "Night")
        compare(AP.edited(r, { action: "delete", playlistId: "PLown" }).playlists.length, 5)
        compare(AP.edited(r, { action: "unsave", playlistId: "PLsaved" }).playlists.some((p) => p.playlistId === "PLsaved"), false)
        compare(AP.edited(r, { action: "add", playlistId: "WL" }).playlists[0].count, 4)
        compare(AP.edited(r, { action: "remove", playlistId: "PLown" }).playlists[3].count, 24)
        compare(AP.edited(r, { action: "remove", playlistId: "LM" }).playlists[5].count, -1)
        compare(AP.edited(r, { action: "create", title: "x" }), null)
        compare(r.playlists[3].title, "Road Trip")
        compare(AP.created(r, { playlistId: "PLnew", title: "New", count: 1 }).playlists.map((p) => p.playlistId),
                ["WL", "LL", "FEhistory", "PLnew", "PLown", "PLsaved", "LM"])
        compare(AP.edited(r, { action: "rename", playlistId: "PLown", title: "Night" }).at, 5)
    }

    function test_the_filter_reaches_account_cards() {
        compare(AP.merged([], reply.playlists, "road").map((r) => r.playlistId), ["PLown"])
        compare(AP.merged([], reply.playlists, "ROAD").length, 1)
        compare(AP.merged([], reply.playlists, "").length, 3)
    }

    function test_history_is_an_account_card_no_edit_goes_to() {
        const rows = AP.merged(local, [{ playlistId: "WL", title: "Watch later", count: 3 },
                                       { playlistId: "FEhistory", title: "History", thumbnail: "h.jpg", count: -1, subtitle: "", editable: false },
                                       { playlistId: "PLown", title: "Road Trip", count: 25 }], "")
        compare(rows.map((r) => r.playlistId + ":" + r.editable), ["local-1:true", "WL:true", "FEhistory:false", "PLown:true"])
        compare(rows[2].account, true)
        compare(rows[2].meta, "")
        compare(rows[2].link, "https://www.youtube.com/feed/history")
        compare(rows[1].link, "https://www.youtube.com/playlist?list=WL")
    }

    ListModel { id: lm }

    function test_sync_changes_rows_in_place() {
        lm.clear()
        AP.sync(lm, AP.merged(local, reply.playlists, ""))
        compare(lm.count, 4)
        compare(lm.get(1).account, true)
        let removed = 0, reset = 0
        const onRemoved = () => removed++
        const onReset = () => reset++
        lm.rowsRemoved.connect(onRemoved)
        lm.modelReset.connect(onReset)
        // signed out: the account's cards go, melo's stay
        AP.sync(lm, AP.merged(local, [], ""))
        compare(lm.count, 1)
        compare(lm.get(0).playlistId, "local-1")
        compare(lm.get(0).account, false)
        compare(removed, 1)
        compare(reset, 0)
        lm.rowsRemoved.disconnect(onRemoved)
        lm.modelReset.disconnect(onReset)
        AP.sync(lm, AP.merged([{ playlistId: "local-1", title: "Renamed", thumbnail: "m.jpg", trackCount: 3 }], [], ""))
        compare(lm.get(0).title, "Renamed")
    }
}
