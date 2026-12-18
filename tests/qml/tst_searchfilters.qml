import QtQuick
import QtTest
import "../../src/qml/components/searchfilters.js" as F
import "../../src/qml/components/searchmerge.js" as Merge

TestCase {
    name: "SearchFilters"

    readonly property var youtube: F.sourceOf({ id: "youtube", name: "YouTube" }, false)
    readonly property var ytmusic: F.sourceOf({ id: "youtube", name: "YouTube" }, true)
    readonly property var jellyfin: F.sourceOf({ id: "jellyfin", name: "Jellyfin" }, false)
    readonly property var plex: F.sourceOf({ id: "plex", name: "Plex" }, false)
    readonly property var soundcloud: F.sourceOf({ id: "soundcloud", name: "SoundCloud", search: {
        common: { uploadDate: ["today", "week", "month", "year"] },
        custom: [{ key: "license", label: "License", options: [{ value: "share", label: "To share" }] }] } }, false)

    function row(rows, key) { return rows.find((r) => r.key === key) }
    function values(rows, key) { const r = row(rows, key); return r ? r.options.map((o) => o.value) : [] }

    function test_youtube_alone_is_its_panel() {
        const rows = F.rows([youtube])
        compare(rows.map((r) => r.key), ["sort", "type", "uploadDate", "duration"])
        compare(values(rows, "type"), ["any", "video", "playlist", "channel", "movie"])
        compare(values(rows, "sort"), ["relevance", "views"])
    }

    function test_youtube_music_has_its_kinds_and_length() {
        const rows = F.rows([ytmusic])
        compare(rows.map((r) => r.key), ["type", "duration"])
        compare(values(rows, "type"), ["any", "song", "video", "album", "playlist"])
    }

    function test_server_alone_gets_what_melo_applies() {
        const rows = F.rows([jellyfin])
        compare(rows.map((r) => r.key), ["type", "duration"])
        compare(values(rows, "type"), ["any", "song", "video"])
    }

    function test_custom_filter_follows_its_source() {
        verify(row(F.rows([youtube, soundcloud]), "license") !== undefined)
        compare(values(F.rows([youtube, soundcloud]), "license"), ["", "share"])
        verify(row(F.rows([youtube, jellyfin]), "license") === undefined)
    }

    function test_chosen_drops_defaults_and_what_no_source_takes() {
        const rows = F.rows([jellyfin])
        compare(F.chosen({ sort: "views", type: "song", duration: "any" }, rows), { type: "song" })
        compare(F.chosen({ license: "share" }, rows), {})
    }

    function test_plan_sends_declared_keeps_the_rest_skips_the_impossible() {
        const rows = F.rows([youtube, jellyfin, soundcloud])
        const f = { uploadDate: "week", duration: "short" }
        compare(F.plan(youtube, f, rows), { send: f, keep: {}, skip: "" })
        compare(F.plan(soundcloud, f, rows), { send: { uploadDate: "week" }, keep: { duration: "short" }, skip: "" })
        compare(F.plan(jellyfin, f, rows), { send: {}, keep: f, skip: "" })
        compare(F.plan(jellyfin, { type: "album" }, rows).skip, "Can't filter by Type.")
        compare(F.plan(jellyfin, { sort: "views" }, rows).skip, "Can't sort by View count.")
        compare(F.plan(youtube, { license: "share" }, rows).skip, "Can't filter by License.")
        compare(F.plan(soundcloud, { license: "share" }, rows).send, { license: "share" })
    }

    function test_keep_filters_rows() {
        const now = Date.parse("2026-06-01T00:00:00Z")
        const rows = [{ id: "a", duration: 100, uploaded: "2026-05-30T00:00:00Z" },
                      { id: "b", duration: 400, uploaded: "2025-01-01T00:00:00Z" },
                      { id: "c", duration: 100, video: true },
                      { id: "p", isPlaylist: true }]
        compare(F.keep(rows, { duration: "short" }, now).rows.map((r) => r.id), ["a", "c"])
        compare(F.keep(rows, { duration: "medium" }, now).rows.map((r) => r.id), ["b"])
        compare(F.keep(rows, { type: "song" }, now).rows.map((r) => r.id), ["a", "b"])
        compare(F.keep(rows, { type: "video" }, now).rows.map((r) => r.id), ["c"])
        const k = F.keep(rows, { uploadDate: "week" }, now)
        compare(k.rows.map((r) => r.id), ["a"])
        verify(!k.undated)
        verify(F.keep([{ id: "x", duration: 100 }], { uploadDate: "week" }, now).undated)
        verify(!F.keep([], { uploadDate: "week" }, now).undated)
    }

    function test_undated_kinds() {
        verify(F.undated({ type: "playlist" }))
        verify(F.undated({ type: "album" }))
        verify(!F.undated({ type: "song" }))
    }

    function test_skip_line_names_the_sources() {
        compare(F.skipLine([{ name: "Jellyfin", text: "Can't filter by Type." }, { name: "Plex", text: "Can't filter by Type." }]),
                "Jellyfin and Plex can't filter by Type.")
        compare(F.skipLine([{ name: "A", text: "Can't filter by Type." }, { name: "B", text: "Can't filter by Type." },
                            { name: "C", text: "Can't sort by View count." }]),
                "A and B can't filter by Type. C can't sort by View count.")
        compare(F.skipLine([]), "")
    }

    function test_filtered_empty_page_goes_on() {
        const st = Merge.create("q", ["a"], "all", { filtered: true })
        for (let i = 1; i <= 3; i++) {
            st.src.a.fetching = true
            verify(Merge.accept(st, "a", [], "next" + i))
            compare(st.src.a.cont, i < 3 ? "next" + i : "")
        }
        const plain = Merge.create("q", ["a"], "all", {})
        verify(Merge.accept(plain, "a", [], "next"))
        compare(plain.src.a.cont, "")
    }

    function test_scopes() {
        compare(F.scopeOf("uploadDate"), "search.date")
        compare(F.scopeOf("license"), "search.filter")
    }
}
