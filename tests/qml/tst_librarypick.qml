import QtQuick
import QtTest
import "../../src/qml/components/librarypick.js" as LP

TestCase {
    name: "LibraryPick"

    readonly property var artists: [{ id: "a", title: "Adele" }, { id: "b", title: "Björk" }, { id: "c", title: "Coldplay" }]
    readonly property var albumsOf: ({ a: [{ id: "a1", title: "21" }, { id: "a2", title: "25" }], b: "loading",
                                       c: [{ id: "c1", title: "Parachutes" }] })
    readonly property var songsOf: ({ a1: [{ id: "s1", title: "Rolling in the Deep" }, { id: "s2", title: "Someone Like You" }],
                                      a2: [{ id: "s3", title: "Hello" }], c1: "loading" })
    readonly property var none: ({ artists: [], albums: [], songs: [] })

    function keys(r) { return r.map((x) => x.kind + ":" + x.id) }
    function states(r) { return r.map((x) => x.state) }
    function ids(c) { const n = LP.norm(c); return JSON.stringify([n.artists.map((x) => x.id), n.albums.map((x) => x.id), n.songs.map((x) => x.id)]) }

    function test_rows_open_to_albums_and_songs() {
        const r = LP.rows(artists, albumsOf, songsOf, { "artist:a": true, "album:a1": true, "artist:b": true }, "", null)
        compare(keys(r), ["artist:a", "album:a1", "song:s1", "song:s2", "album:a2", "artist:b", "artist:c"])
        compare(r.map((x) => x.depth), [0, 1, 2, 2, 1, 0, 0])
        compare(r[0].open, true)
        compare(r[1].open, true)
        compare(r[4].open, false)
        compare(r[5].loading, true)
        compare(r[2].album, "a1")
        compare(r[2].artist, "a")
    }

    function test_a_query_finds_artists_albums_and_songs() {
        compare(LP.rows(artists, albumsOf, songsOf, {}, "bjö", null).map((x) => x.id), ["b"])
        compare(LP.rows(artists, albumsOf, songsOf, {}, "PARA", null).map((x) => x.id), ["c", "c1"])
        const r = LP.rows(artists, albumsOf, songsOf, {}, "hello", null)
        compare(keys(r), ["artist:a", "album:a2", "song:s3"])
        compare(LP.rows(artists, albumsOf, songsOf, {}, "zzz", null), [])
    }

    function test_boxes_are_on_off_or_part() {
        const open = { "artist:a": true, "album:a1": true, "album:a2": true }
        compare(states(LP.rows(artists, albumsOf, songsOf, open, "", null)), ["off", "off", "off", "off", "off", "off", "off", "off"])
        let c = LP.toggle(null, { kind: "song", id: "s1", title: "Rolling in the Deep", album: "a1", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[[],[],["s1"]]')
        compare(states(LP.rows(artists, albumsOf, songsOf, open, "", c)).slice(0, 6), ["part", "part", "on", "off", "off", "off"])
        c = LP.toggle(c, { kind: "song", id: "s2", title: "Someone Like You", album: "a1", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[[],["a1"],[]]')
        compare(states(LP.rows(artists, albumsOf, songsOf, open, "", c)).slice(0, 6), ["part", "on", "on", "on", "off", "off"])
        c = LP.toggle(c, { kind: "album", id: "a2", title: "25", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[["a"],[],[]]')
        compare(states(LP.rows(artists, albumsOf, songsOf, open, "", c)).slice(0, 6), ["on", "on", "on", "on", "on", "on"])
    }

    function test_every_box_ticked_under_add_all() {
        const open = { "artist:a": true, "album:a1": true }
        const r = LP.rows(artists, albumsOf, songsOf, open, "", { artists: [], albums: [], songs: [{ id: "s1", album: "a1", artist: "a" }] }, true)
        compare(states(r), ["on", "on", "on", "on", "on", "on", "on"])
    }

    function test_add_all_switch() {
        compare(LP.allOn("all"), true)
        compare(LP.allOn("chosen"), false)
        compare(LP.allOn("none"), false)
        compare(LP.modeFor(true), "all")
        compare(LP.modeFor(false), "chosen")
    }

    function test_unticking_under_a_whole_one_keeps_the_rest() {
        let c = LP.toggle(null, { kind: "artist", id: "a", title: "Adele" }, albumsOf, songsOf)
        compare(ids(c), '[["a"],[],[]]')
        c = LP.toggle(c, { kind: "song", id: "s2", title: "Someone Like You", album: "a1", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[[],["a2"],["s1"]]')
        c = LP.toggle(c, { kind: "album", id: "a1", title: "21", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[["a"],[],[]]')
        c = LP.toggle(c, { kind: "album", id: "a1", title: "21", artist: "a" }, albumsOf, songsOf)
        compare(ids(c), '[[],["a2"],[]]')
        c = LP.toggle(c, { kind: "artist", id: "a", title: "Adele" }, albumsOf, songsOf)
        compare(ids(c), '[["a"],[],[]]')
        c = LP.toggle(c, { kind: "artist", id: "a", title: "Adele" }, albumsOf, songsOf)
        compare(LP.count(c), 0)
    }

    function test_norm_reads_a_choice_stored_before_songs() {
        compare(ids({ artists: [{ id: "a" }], albums: [{ id: "x" }] }), '[["a"],["x"],[]]')
        compare(LP.count(null), 0)
        compare(LP.count(none), 0)
    }

    function test_mode() {
        compare(LP.modeOf("chosen", null, false, 0), "chosen")
        compare(LP.modeOf("none", { artists: [{ id: "a" }] }, true, 9), "none")
        compare(LP.modeOf(undefined, { artists: [{ id: "a" }], albums: [] }, false, 0), "chosen")
        compare(LP.modeOf(undefined, null, true, 0), "all")
        compare(LP.modeOf(undefined, null, false, 12), "all")
        compare(LP.modeOf(undefined, null, false, 0), "none")
    }

    function test_applied() {
        const c = { artists: [{ id: "a", title: "Adele" }], albums: [], songs: [] }
        let r = LP.applied({ mode: "none", chosen: null, libraries: null }, { libMode: "all" })
        compare([r.mode, r.run], ["all", true])
        r = LP.applied({ mode: "all", chosen: null, libraries: null }, {})
        compare([r.mode, r.run], ["all", false])
        r = LP.applied({ mode: "all", chosen: null, libraries: null }, { libMode: "chosen", chosen: c })
        compare([r.mode, r.run, ids(r.chosen)], ["chosen", true, '[["a"],[],[]]'])
        r = LP.applied({ mode: "all", chosen: null, libraries: null }, { libMode: "chosen" })
        compare([r.mode, r.run], ["none", false])
        r = LP.applied({ mode: "all", chosen: null, libraries: null }, { chosen: c })
        compare([r.mode, r.run, r.changed.chosen], ["all", false, true])
        r = LP.applied({ mode: "chosen", chosen: c, libraries: null }, { chosen: { artists: [], albums: [], songs: [] } })
        compare([r.mode, r.run, r.chosen], ["none", false, null])
        r = LP.applied({ mode: "chosen", chosen: c, libraries: null }, { libMode: "none" })
        compare([r.mode, r.run, ids(r.chosen)], ["none", false, '[["a"],[],[]]'])
        r = LP.applied({ mode: "all", chosen: null, libraries: null }, { libraries: [{ id: "1", title: "Music" }] })
        compare([r.run, r.changed.libraries], [true, true])
    }

    ListModel { id: lm }
    function test_sync_in_place() {
        LP.sync(lm, LP.rows(artists, albumsOf, songsOf, {}, "", null))
        compare(lm.count, 3)
        LP.sync(lm, LP.rows(artists, albumsOf, songsOf, { "artist:a": true }, "", null))
        compare(lm.count, 5)
        compare([0, 1, 2, 3, 4].map((i) => lm.get(i).rid), ["a", "a1", "a2", "b", "c"])
        compare(lm.get(0).open, true)
        LP.sync(lm, LP.rows(artists, albumsOf, songsOf, { "artist:a": true, "album:a2": true }, "", { artists: [], albums: [], songs: [{ id: "s3", album: "a2", artist: "a" }] }))
        compare([0, 1, 2, 3].map((i) => lm.get(i).state), ["part", "off", "part", "on"])
        LP.sync(lm, LP.rows(artists, albumsOf, songsOf, {}, "cold", null))
        compare(lm.count, 1)
        compare(lm.get(0).rid, "c")
        LP.sync(lm, LP.rows(artists, albumsOf, songsOf, {}, "", null))
        compare([0, 1, 2].map((i) => lm.get(i).rid), ["a", "b", "c"])
    }

    function test_libraries() {
        const all = [{ id: "1", title: "Music" }, { id: "5", title: "Live" }, { id: "7", title: "Kids" }]
        compare(LP.libraryRows(all, null).map((r) => r.checked), [true, true, true])
        let p = LP.toggleLibrary(all, null, "5")
        compare(JSON.stringify(p), JSON.stringify([{ id: "1", title: "Music" }, { id: "7", title: "Kids" }]))
        compare(LP.libraryIds(p), ["1", "7"])
        p = LP.toggleLibrary(all, p, "7")
        compare(LP.libraryRows(all, p).map((r) => [r.checked, r.last]), [[true, true], [false, false], [false, false]])
        compare(JSON.stringify(LP.toggleLibrary(all, p, "1")), JSON.stringify(p))
        p = LP.toggleLibrary(all, LP.toggleLibrary(all, p, "5"), "7")
        compare(p, null)
        compare(LP.libraryIds(null), null)
    }
}
