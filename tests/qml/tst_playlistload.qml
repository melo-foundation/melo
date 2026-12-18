import QtQuick
import QtTest
import "../../src/qml/views"

Item {
    id: rootItem
    width: 500; height: 700

    property var calls: []
    property var morePage: null
    function rpc(method, params, cb) {
        calls.push({ method: method, params: params, cb: cb })
        if (method === "yt/getPlaylistMore" && morePage) moreTimer.start()
    }
    function answer(i, result) { calls[i].cb({ ok: true, result: result }) }
    Timer { id: moreTimer; interval: 30; onTriggered: rootItem.answer(rootItem.calls.length - 1, rootItem.morePage) }

    PlaylistView { id: pv; anchors.fill: parent; layout: "grid"; rpc: rootItem.rpc }

    function track(id) { return { id: id, title: "T " + id, channel: "C", duration: 60, thumbnail: "" } }

    Timer { interval: 50; running: true; repeat: true; onTriggered: tc.shownTilesNow = tc.shownTiles() }

    TestCase {
        id: tc
        name: "PlaylistLoad"
        when: windowShown

        function init() { rootItem.calls = []; rootItem.morePage = null }

        function gridView() {
            for (let i = 0; i < pv.children.length; i++)
                if (pv.children[i].cellWidth !== undefined) return pv.children[i]
            return null
        }
        function shownTiles() {
            const g = gridView()
            if (!g) return 0
            const kids = g.contentItem.children
            let n = 0
            for (let i = 0; i < kids.length; i++) {
                const k = kids[i]
                if (k.index === undefined || !k.visible || k.opacity < 0.01) continue
                if (k.y + k.height > g.contentY && k.y < g.contentY + g.height) n++
            }
            return n
        }

        function test_a_source_album_loads_from_its_source() {
            pv.open("srcalbum:jellyfin:al1", "One", null, { source: "jellyfin", albumId: "al1", artist: "A", kind: "Album", year: 2020 })
            compare(rootItem.calls.length, 1)
            compare(rootItem.calls[0].method, "artist/album")
            compare(rootItem.calls[0].params.source, "jellyfin")
            compare(rootItem.calls[0].params.id, "al1")
            rootItem.answer(0, { title: "One", tracks: [Object.assign(rootItem.track("jellyfin:t1"), { source: "jellyfin" })], continuation: null })
            wait(30)
            compare(pv.loading, false)
            compare(pv.plError, "")
            compare(pv.playlistSubtitle, "A · Album · 2020")
        }

        function test_album_loads_whole_from_its_page() {
            pv.open("OLAK5uy_a", "Blah Blah Blah", null,
                    { browseId: "MPREb_a", artist: "Bilal Saeed", kind: "Single", year: 2016 })
            compare(rootItem.calls.length, 1)
            compare(rootItem.calls[0].method, "yt/getAlbum")
            compare(rootItem.calls[0].params.browseId, "MPREb_a")
            compare(rootItem.calls[0].params.playlistId, "OLAK5uy_a")
            compare(pv.playlistSubtitle, "Bilal Saeed · Single · 2016")
            verify(pv.loading)
            rootItem.answer(0, { ok: true, title: "Blah Blah Blah", artist: "Bilal Saeed", kind: "Single", year: 2016,
                                 tracks: [track("aaaaaaaaaaa")], cursor: "" })
            compare(pv.loading, false)
            compare(pv.listCursor, "")
            wait(500)
            compare(rootItem.calls.length, 1, "no page asked for after the album")
            compare(pv.fetchingMore, false)
            compare(pv.allTracks().length, 1)
            tryCompare(this, "shownTilesNow", 1, 2000)
        }
        property int shownTilesNow: 0

        function test_a_playlist_still_loads_as_a_playlist() {
            pv.open("PLplain", "Mine", null, null)
            compare(rootItem.calls[0].method, "yt/getPlaylistTracks")
            compare(pv.playlistSubtitle, "")
        }

        function test_an_empty_page_ends_paging() {
            pv.open("PLshort", "Short", null, null)
            rootItem.answer(0, { ok: true, title: "Short", tracks: [track("bbbbbbbbbbb")], cursor: "c1" })
            tryVerify(() => rootItem.calls.length === 2, 2000)
            compare(rootItem.calls[1].method, "yt/getPlaylistMore")
            verify(pv.fetchingMore)
            rootItem.answer(1, { ok: true, tracks: [], cursor: "c1" })
            compare(pv.fetchingMore, false)
            compare(pv.listCursor, "")
            wait(500)
            compare(rootItem.calls.length, 2, "no third request")
            compare(pv.allTracks().length, 1)
            tryCompare(this, "shownTilesNow", 1, 2000)
        }

        function test_a_failed_page_ends_paging() {
            pv.open("PLfail", "Fail", null, null)
            rootItem.answer(0, { ok: true, title: "Fail", tracks: [track("ccccccccccc")], cursor: "c2" })
            tryVerify(() => rootItem.calls.length === 2, 2000)
            rootItem.calls[1].cb({ ok: false, error: "expired" })
            compare(pv.fetchingMore, false)
            compare(pv.listCursor, "")
            wait(500)
            compare(rootItem.calls.length, 2)
            tryCompare(this, "shownTilesNow", 1, 2000)
        }

        function test_trimmed_placeholders_leave_after_a_fast_last_page() {
            rootItem.morePage = { ok: true, tracks: [], cursor: "" }
            pv.open("PLfast", "Fast", null, null)
            rootItem.answer(0, { ok: true, title: "Fast", tracks: [track("ddddddddddd")], cursor: "c3" })
            wait(1500)
            compare(rootItem.calls.length, 2)
            compare(pv.fetchingMore, false)
            compare(shownTilesNow, 1)
        }

        function test_an_album_queues_as_an_album_run_data() {
            return [
                { tag: "ytm album", id: "OLAK5uy_c", album: { browseId: "MPREb_c" }, key: "ytm:OLAK5uy_c" },
                { tag: "saved ytm album", id: "OLAK5uy_c", album: null, key: "ytm:OLAK5uy_c" },
                { tag: "library album", id: "album:Some Album", album: null, key: undefined },
                { tag: "library album run", id: "album:Some Album", album: null, key: "album:Some Album\nA", run: true },
                { tag: "playlist", id: "PLplain2", album: null, key: undefined },
            ]
        }
        function test_an_album_queues_as_an_album_run(data) {
            const played = []
            pv.playQueue = (ts, at) => played.push({ ts: ts, at: at })
            const ts = [track("eeeeeeeeeee"), track("fffffffffff")]
            if (data.run) ts.forEach((t, i) => { t.albumKey = data.key; t.albumIndex = 1001 + i })
            pv.open(data.id, "A", ts, data.album)
            pv.playAt(1)
            compare(played.length, 1)
            compare(played[0].at, 1)
            compare(played[0].ts.length, 2)
            for (const t of played[0].ts) compare(t.albumKey, data.key)
            if (data.run) compare(played[0].ts.map((t) => t.albumIndex).join(","), "1001,1002")
            pv.playQueue = (...args) => Player.playQueue(...args)
        }

        function test_play_at_passes_the_shown_names() {
            const played = []
            pv.playQueue = (ts, at) => played.push({ ts: ts, at: at })
            const ts = [track("ggggggggggg"), track("hhhhhhhhhhh")]
            ts[1].shownTitle = "舞台性ナニカ"; ts[1].shownArtist = "きくお"
            pv.open("PLshown", "A", ts, null)
            pv.playAt(1)
            compare(played.length, 1)
            const t = played[0].ts[1]
            compare(t.shownTitle, "舞台性ナニカ")
            compare(t.shownArtist, "きくお")
            compare(t.title, "T hhhhhhhhhhh")
            compare(t.channel, "C")
            verify(!played[0].ts[0].shownTitle)
            pv.playQueue = (...args) => Player.playQueue(...args)
        }

        function test_rows_take_their_shown_names_in_place() {
            pv.open("PLlate", "Late", [track("aaaaaaaaaaa"), track("bbbbbbbbbbb"), track("ccccccccccc")], null)
            wait(100)
            const g = gridView()
            const tile = g.itemAtIndex(1)
            verify(tile)
            const y = tile.y
            pv.rowPress("bbbbbbbbbbb", true)
            pv.applyShown([{ id: "aaaaaaaaaaa", shownTitle: "Shown a", shownArtist: "SA" },
                           { id: "bbbbbbbbbbb", shownTitle: "Shown b", shownArtist: "SB" }])
            compare(pv.allTracks()[0].shownTitle, "Shown a")
            compare(pv.allTracks()[0].title, "T aaaaaaaaaaa", "the row's own title stays")
            verify(!pv.allTracks()[1].shownTitle, "pressed: the change waits")
            pv.rowPress("bbbbbbbbbbb", false)
            compare(pv.allTracks()[1].shownTitle, "Shown b")
            compare(pv.allTracks()[1].shownArtist, "SB")
            compare(g.itemAtIndex(1), tile, "the same tile")
            compare(tile.y, y, "the tile stays where it is")
            let shown = null
            ;(function walk(it) { if (!shown && it.text === "Shown a") shown = it; for (const c of it.children) walk(c) })(g)
            verify(shown, "the tile shows it")
            pv.applyShown([{ id: "aaaaaaaaaaa", shownTitle: "Again", shownArtist: "" }])
            compare(pv.allTracks()[0].shownTitle, "Shown a", "the first stays")
            verify(!pv.allTracks()[2].shownTitle)
        }

        function test_a_failed_album_shows_the_error_and_stops() {
            pv.open("OLAK5uy_b", "Gone", null, { browseId: "MPREb_b", artist: "X", kind: "Album", year: 0 })
            rootItem.calls[0].cb({ ok: true, result: { ok: false, error: "Album unavailable" } })
            compare(pv.loading, false)
            compare(pv.plError, "Album unavailable")
            compare(pv.allTracks().length, 0)
        }
    }
}
