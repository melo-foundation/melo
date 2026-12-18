import QtQuick
import QtTest
import "../../src/qml/components/sourcemenu.js" as SourceMenu
import "../../src/qml/components/sourcelists.js" as SL

TestCase {
    name: "SourceMenu"

    readonly property var sources: [
        { id: "soundcloud", name: "SoundCloud", download: true, video: false },
        { id: "nodl", name: "Stream Only", download: false, video: false },
        { id: "vidsrc", name: "VidSource", download: true, video: true },
        { id: "rec", name: "Recommends", download: true, video: false,
          roles: ["stream", "catalogue", "recommender"], granted: true },
        { id: "recoff", name: "Ungranted", download: true, video: false,
          roles: ["stream", "catalogue", "recommender"], granted: false },
        { id: "streamonly", name: "Stream", download: true, video: false,
          roles: ["stream", "catalogue"], granted: true },
        { id: "reconly", name: "Recommender", download: true, video: true,
          roles: ["recommender"], granted: true }
    ]

    function test_a_source_opens_its_plugins_page() {
        const ps = [{ id: "jellyfin", pluginId: "jellyfin" }, { id: "jellyfin.b2", pluginId: "jellyfin.b2" },
                    { id: "sc", pluginId: "soundcloud" }]
        compare(SourceMenu.pageOf(ps, "jellyfin.b2"), "jellyfin.b2")
        compare(SourceMenu.pageOf(ps, "sc"), "soundcloud")
        compare(SourceMenu.pageOf(ps, "plex"), "plex")
    }

    function test_youtube_track_has_full_youtube_capabilities() {
        const t = { id: "dQw4w9WgXcQ", title: "Song" }
        const c = SourceMenu.caps(t, sources)
        compare(c.plugin, false)
        compare(c.active, true)
        compare(c.download, true)
        compare(c.video, true)
        compare(c.radio, true)
        compare(c.like, true)
        compare(SourceMenu.linkFor(t), "https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    }

    function test_download_entry_is_a_submenu_from_two_downloadable_streams() {
        let asked = [], opened = []
        const entry = (streams, own) => SourceMenu.downloadEntry(streams, sources, own !== false, (c) => { asked = asked.concat([c]) },
                                                                 (gx, gy, n) => { opened = opened.concat([[gx, gy, n]]) })
        const one = entry(["youtube"])
        compare(one.label, "Download")
        verify(one.sub !== true)
        one.act()
        compare(asked, [""])
        verify(entry(["youtube", "nodl"]).sub !== true)
        verify(entry(["youtube", "offsrc"]).sub !== true)
        const two = entry(["soundcloud", "youtube"])
        compare(two.label, "Download")
        compare(two.sub, true)
        two.act(10, 20)
        compare(opened, [[10, 20, 2]])
        two.click()
        compare(asked, ["", ""])
        compare(entry(["youtube", "youtube"]).sub, true)
    }

    function test_download_entry_offers_the_songs_copies_when_the_own_source_cannot() {
        let asked = []
        const entry = (streams) => SourceMenu.downloadEntry(streams, sources, false, (c) => { asked = asked.concat([c]) }, () => {})
        compare(entry(["nodl"]), null)
        compare(entry([]), null)
        const one = entry(["nodl", "youtube"])
        verify(one.sub !== true)
        one.act()
        compare(asked, ["best"])
        const two = entry(["offsrc", "youtube", "soundcloud"])
        compare(two.sub, true)
        two.click()
        compare(asked, ["best", "best"])
    }

    function test_download_rows_list_each_downloadable_copy() {
        const opus = { codec: "opus", bitrate: 130, estimated: true }
        const mp3 = { codec: "mp3", bitrate: 128, estimated: false }
        const res = { best: "youtube:abc", copies: [
            { key: "downloaded:abc", kind: "file", source: "downloaded", name: "Downloaded", quality: { codec: "flac" } },
            { key: "soundcloud:sc:1", kind: "stream", source: "soundcloud", name: "SoundCloud", quality: mp3, download: true },
            { key: "youtube:abc", kind: "stream", source: "youtube", name: "YouTube", quality: opus, download: true },
            { key: "bandcamp:bc:2", kind: "stream", source: "bandcamp", name: "Bandcamp" } ] }
        const read = (rs) => rs.map((r) => [r.label, r.value, r.copy])
        compare(read(SourceMenu.downloadRows(res)), [
            ["SoundCloud", "MP3 128 kbps", "soundcloud:sc:1"],
            ["YouTube", "Opus ~130 kbps", "youtube:abc"] ])
        compare(SourceMenu.downloadRows(res).map((r) => [r.title, r.quality]), [["", "MP3 128 kbps"], ["", "Opus ~130 kbps"]])
        const seq = { length: res.copies.length }
        res.copies.forEach((c, i) => { seq[i] = c })
        compare(SourceMenu.downloadRows({ best: res.best, copies: seq }).map((r) => r.copy), ["soundcloud:sc:1", "youtube:abc"])
        compare(read(SourceMenu.downloadRows(null)), [])
    }

    function test_download_rows_that_read_the_same_take_their_titles() {
        const opus = { codec: "opus", bitrate: 130, estimated: true }
        const res = { best: "youtube:def", copies: [
            { key: "youtube:abc", source: "youtube", name: "YouTube", title: "Song (Official Video)", quality: opus, download: true },
            { key: "youtube:def", source: "youtube", name: "YouTube", title: "Song (Live)", quality: opus, download: true },
            { key: "youtube:ghi", source: "youtube", name: "YouTube", title: "Song (Remix)", quality: { codec: "aac", bitrate: 128 },
              download: true } ] }
        compare(SourceMenu.downloadRows(res).map((r) => r.value), [
            "Song (Official Video) · Opus ~130 kbps", "Song (Live) · Opus ~130 kbps", "AAC 128 kbps"])
        compare(SourceMenu.downloadRows(res)[0].title, "Song (Official Video)")
    }

    function test_download_rows_with_the_same_title_take_their_lengths() {
        const opus = { codec: "opus", bitrate: 130, estimated: true }
        const res = { best: "youtube:abc", copies: [
            { key: "youtube:abc", source: "youtube", name: "YouTube", title: "Song", duration: 214, quality: opus, download: true },
            { key: "youtube:def", source: "youtube", name: "YouTube", title: "Song", duration: 3725, quality: opus, download: true },
            { key: "youtube:xyz", source: "youtube", name: "YouTube", title: "Other", duration: 200, quality: opus, download: true } ] }
        compare(SourceMenu.downloadRows(res).map((r) => [r.title, r.quality]), [
            ["Song", "Opus ~130 kbps · 3:34"], ["Song", "Opus ~130 kbps · 1:02:05"], ["Other", "Opus ~130 kbps"]])
    }

    function test_local_import_has_no_download_radio_or_link() {
        const plain = { id: "local-123" }
        const c1 = SourceMenu.caps(plain, sources)
        compare(c1.download, false)
        compare(c1.video, false)
        compare(c1.radio, false)
        compare(c1.like, false)
        compare(SourceMenu.linkFor(plain), "")

        const linked = { id: "local-123", youtubeId: "dQw4w9WgXcQ" }
        compare(SourceMenu.caps(linked, sources).like, true)
        compare(SourceMenu.linkFor(linked), "")
    }

    function test_active_plugin_respects_declared_download_and_video_flags() {
        const sc = { id: "sc:1", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b" }
        const cSc = SourceMenu.caps(sc, sources)
        compare(cSc.plugin, true)
        compare(cSc.active, true)
        compare(cSc.download, true)
        compare(cSc.video, false)
        compare(cSc.radio, false)
        compare(cSc.like, false)
        compare(SourceMenu.linkFor(sc), "https://soundcloud.com/a/b")

        const nd = { id: "nd:1", source: "nodl" }
        const cNd = SourceMenu.caps(nd, sources)
        compare(cNd.download, false)
        compare(cNd.video, false)
        compare(SourceMenu.linkFor(nd), "")

        const vs = { id: "vs:1", source: "vidsrc", pageUrl: "javascript:alert(1)" }
        const cVs = SourceMenu.caps(vs, sources)
        compare(cVs.download, true)
        compare(cVs.video, true)
        compare(SourceMenu.linkFor(vs), "")
    }

    function test_link_never_wraps_a_foreign_id_in_youtube() {
        compare(SourceMenu.linkFor({ id: "sc:2457299583" }), "")
        compare(SourceMenu.linkFor({ id: "sc:2457299583", source: "youtube" }), "")
        compare(SourceMenu.linkFor({ id: "nocopy:abc" }), "")
        compare(SourceMenu.linkFor({ id: "sc:2457299583", source: "soundcloud", pageUrl: "https://soundcloud.com/ariiol/media-offline" }),
                "https://soundcloud.com/ariiol/media-offline")
        compare(SourceMenu.linkFor({ id: "LjfzUTVhlX8", source: "youtube" }), "https://www.youtube.com/watch?v=LjfzUTVhlX8")
    }

    function test_watch_url_only_for_a_video_id() {
        compare(SourceMenu.youtubeWatchUrl("LjfzUTVhlX8"), "https://www.youtube.com/watch?v=LjfzUTVhlX8")
        for (const id of ["sc:2457299583", "nb:al-1f2e3d", "myplugin:track/1", "local-7", "", "LjfzUTVhlX", "LjfzUTVhlX8x", undefined, null, 12345678901])
            compare(SourceMenu.youtubeWatchUrl(id), "", String(id))
    }

    function test_disabled_or_missing_plugin_hides_download_and_video() {
        const gone = { id: "sc:9", source: "disabled-src", pageUrl: "https://example.com/9" }
        const c = SourceMenu.caps(gone, sources)
        compare(c.plugin, true)
        compare(c.active, false)
        compare(c.download, false)
        compare(c.video, false)
        compare(c.radio, false)
        compare(c.like, false)
        compare(SourceMenu.linkFor(gone), "https://example.com/9")
    }

    function test_station_only_for_a_running_recommender() {
        compare(SourceMenu.caps({ id: "r:1", source: "rec" }, sources).station, true)
        compare(SourceMenu.caps({ id: "r:1", source: "rec" }, sources).radio, false)
        compare(SourceMenu.caps({ id: "r:2", source: "recoff" }, sources).station, true)
        compare(SourceMenu.caps({ id: "r:3", source: "streamonly" }, sources).station, false)
        compare(SourceMenu.caps({ id: "r:4", source: "nodl" }, sources).station, false)
        compare(SourceMenu.caps({ id: "r:5", source: "disabled-src" }, sources).station, false)
        compare(SourceMenu.caps({ id: "dQw4w9WgXcQ" }, sources).station, false)
        compare(SourceMenu.caps({ id: "local-1" }, sources).station, false)
        compare(SourceMenu.caps(null, sources).station, false)
    }

    function test_in_order_or_unified_every_track_gets_a_station() {
        for (const mode of ["order", "unified"]) {
            compare(SourceMenu.caps({ id: "r:3", source: "streamonly" }, sources, undefined, mode).station, true, mode)
            compare(SourceMenu.caps({ id: "local-1" }, sources, undefined, mode).station, true, mode)
            compare(SourceMenu.caps({ id: "r:5", source: "disabled-src" }, sources, undefined, mode).station, false, mode)
            compare(SourceMenu.caps({ id: "nocopy:1", source: "streamonly" }, sources, undefined, mode).station, false, mode)
        }
        compare(SourceMenu.caps({ id: "r:3", source: "streamonly" }, sources, undefined, "follow").station, false)
        compare(SourceMenu.caps({ id: "local-1" }, sources, undefined, "follow").station, false)
        const played = []
        const e = SourceMenu.radioEntry({ id: "local-1" }, sources, { startStation: (t) => played.push(t.id) }, undefined, "unified")
        compare(e.label, "Start Song Radio")
        e.act()
        compare(played, ["local-1"])
    }

    function test_station_reads_array_like_roles() {
        const like = { length: 2, 0: "stream", 1: "recommender" }
        const src = [{ id: "seq", name: "Seq", roles: like, granted: true }]
        compare(SourceMenu.caps({ id: "s:1", source: "seq" }, src).station, true)
    }

    function test_a_source_without_stream_offers_no_download() {
        const c = SourceMenu.caps({ id: "o:1", source: "reconly" }, sources)
        compare(c.plugin, true)
        compare(c.active, false)
        compare(c.download, false)
        compare(c.video, false)
        compare(c.station, true)
    }

    function test_every_source_list_is_one_youtube_then_its_sources() {
        const listed = sources.concat([{ id: "jf", name: "Jellyfin", roles: ["stream", "library"], home: true },
                                       { id: "sc2", name: "SC Home", roles: ["stream", "recommender"], home: true }])
        compare(SourceMenu.listChoices("suggestions", listed, true, "ytmusic").map((c) => c.id), ["youtube", "rec", "recoff", "reconly", "sc2"])
        compare(SourceMenu.listChoices("stations", listed, true, "youtube").map((c) => c.name)[0], "YouTube")
        compare(SourceMenu.listChoices("home", listed, true, "ytmusic").map((c) => c.id), ["youtube", "jf", "sc2"])
        compare(SourceMenu.listChoices("home", listed, true, "ytmusic").map((c) => c.name), ["YouTube Music", "Jellyfin", "SC Home"])
        compare(SourceMenu.listChoices("search", listed, true, "").map((c) => c.id), SourceMenu.searchChoices(listed, true, "").map((c) => c.id))
        const ch = SourceMenu.listChoices("home", listed, true, "")
        compare(SourceMenu.listOn(undefined, ch), ["youtube", "jf", "sc2"])
        compare(SourceMenu.listChips(["sc2"], ch), ["sc2", "youtube", "jf"])
        compare(SourceMenu.listToggled(["sc2"], ch, "jf"), ["sc2", "jf"])
        compare(SourceMenu.listToggled(["sc2"], ch, "sc2"), null)
        compare(SourceMenu.listMoved(["youtube", "jf"], ch, 1, 0), ["jf", "youtube"])
    }

    function test_order_lists_name_youtube_as_source_does() {
        compare(SL.orderChoices([], "ytmusic").map((c) => c.name), ["Downloaded", "YouTube Music"])
        compare(SL.orderChoices([], "youtube").map((c) => c.name), ["Downloaded", "YouTube"])
        compare(SL.videoChoices([], "ytmusic").map((c) => c.name), ["Downloaded", "YouTube Music"])
        compare(SL.orderChoices([]).map((c) => c.id), ["downloaded", "youtube"])
    }

    function test_home_choices() {
        const listed = sources.concat([{ id: "jf", name: "Jellyfin", roles: ["stream", "library"], home: true }])
        compare(SourceMenu.homeChoices(listed, "ytmusic"),
                [{ value: "youtube", label: "YouTube Music" }, { value: "jf", label: "Jellyfin" }, { value: "unified", label: "Unified" }])
        compare(SourceMenu.homeChoices(undefined, "youtube").map((o) => o.label), ["YouTube", "Unified"])
    }

    function test_only_catalogue_sources_are_searched() {
        compare(SourceMenu.catalogues(sources).map((s) => s.id),
                ["soundcloud", "nodl", "vidsrc", "rec", "recoff", "streamonly"])
        compare(SourceMenu.catalogues([]), [])
        compare(SourceMenu.catalogues(undefined), [])
    }

    function test_search_sources_follow_merge() {
        const all = ["soundcloud", "nodl", "vidsrc", "rec", "recoff", "streamonly"]
        compare(SourceMenu.searchSources(sources, true).map((s) => s.id), all)
        const listed = sources.concat([{ id: "cat", name: "Catalogue", roles: ["catalogue"] }])
        compare(SourceMenu.searchSources(listed, true).map((s) => s.id), all.concat(["cat"]))
        compare(SourceMenu.searchSources(listed, false).map((s) => s.id), all)
        compare(SourceMenu.streamIds(listed), ["soundcloud", "nodl", "vidsrc", "rec", "recoff", "streamonly"])
        compare(SourceMenu.streamIds(undefined), [])
    }

    readonly property var cat: [{ id: "soundcloud", name: "SoundCloud", roles: ["stream", "catalogue"] },
                                { id: "bandcamp", name: "Bandcamp" }]
    function test_search_choices_are_one_youtube_then_catalogues() {
        compare(SourceMenu.searchChoices(cat, true, "ytmusic").map((c) => c.id), ["youtube", "soundcloud", "bandcamp"])
        compare(SourceMenu.searchChoices(cat, true, "ytmusic").map((c) => c.name), ["YouTube Music", "SoundCloud", "Bandcamp"])
        compare(SourceMenu.searchChoices(cat, true, "youtube")[0].name, "YouTube")
        compare(SourceMenu.searchChoices(cat, true, "")[0].name, "YouTube")
        compare(SourceMenu.searchChoices(undefined, true, "youtube").map((c) => c.id), ["youtube"])
    }

    function test_search_unset_is_youtube_then_every_catalogue() {
        const ch = SourceMenu.searchChoices(cat, true, "ytmusic")
        compare(SourceMenu.searchOn(undefined, ch), ["youtube", "soundcloud", "bandcamp"])
        compare(SourceMenu.searchChips(undefined, ch), ["youtube", "soundcloud", "bandcamp"])
        compare(SourceMenu.searchList(cat, true, undefined, "ytmusic").map((s) => s.name),
                ["YouTube Music", "SoundCloud", "Bandcamp"])
    }

    function test_search_stored_order_wins() {
        const ch = SourceMenu.searchChoices(cat, true, "")
        const stored = ["bandcamp", "lastfm", "youtube"]
        compare(SourceMenu.searchOn(stored, ch), ["bandcamp", "youtube"])
        compare(SourceMenu.searchChips(stored, ch), ["bandcamp", "youtube", "soundcloud"])
        compare(SourceMenu.searchList(cat, true, stored, "").map((s) => s.id), ["bandcamp", "youtube"])
        const listed = cat.concat([{ id: "cat", name: "Catalogue", roles: ["catalogue"] }])
        compare(SourceMenu.searchList(listed, false, ["cat", "youtube"], "").map((s) => s.id), ["youtube"])
        compare(SourceMenu.searchList(cat, true, ["lastfm"], "ytmusic").map((s) => s.id), ["youtube"])
        compare(SourceMenu.searchOn(["ytmusic", "soundcloud", "youtube"], ch), ["youtube", "soundcloud"])
    }

    function test_search_skips_a_source_not_set_up() {
        const listed = cat.concat([{ id: "subsonic", name: "Subsonic", roles: ["stream", "catalogue"], unset: true }])
        compare(SourceMenu.searchChoices(listed, true, "").map((c) => c.id), ["youtube", "soundcloud", "bandcamp", "subsonic"])
        compare(SourceMenu.searchList(listed, true, undefined, "").map((s) => s.id), ["youtube", "soundcloud", "bandcamp"])
        compare(SourceMenu.searchList(listed, true, ["subsonic"], "").map((s) => s.id), ["youtube"])
    }

    function test_search_toggle() {
        const ch = SourceMenu.searchChoices(cat, true, "")
        compare(SourceMenu.searchToggled(undefined, ch, "soundcloud"), ["youtube", "bandcamp"])
        compare(SourceMenu.searchToggled(["soundcloud"], ch, "youtube"), ["soundcloud", "youtube"])
        compare(SourceMenu.searchToggled(["youtube", "lastfm"], ch, "youtube"), null)
        compare(SourceMenu.searchToggled(["youtube", "soundcloud"], ch, "youtube"), ["soundcloud"])
    }

    function test_a_source_turned_on_joins_the_stored_lists() {
        const radio = [{ id: "radio-1", name: "Radio", roles: ["catalogue", "stream"] }]
        const fits = SourceMenu.listFits(radio)
        compare([fits.search, fits.suggestions, fits.home], [["radio-1"], [], []])
        const stored = { search: ["youtube", "soundcloud"], stations: ["youtube"] }
        const of = (l) => stored[l]
        const none = SourceMenu.listFits([])
        compare(SourceMenu.joinedLists(of, none, fits), { search: ["youtube", "soundcloud", "radio-1"] })
        compare(SourceMenu.searchList(cat.concat(radio), true, ["youtube", "soundcloud", "radio-1"], "").map((s) => s.id),
                ["youtube", "soundcloud", "radio-1"])
        compare(SourceMenu.joinedLists(of, fits, fits), {})
        const rec = SourceMenu.listFits([{ id: "radio-1", roles: ["catalogue", "stream", "recommender"], home: true }])
        compare(SourceMenu.joinedLists(of, fits, rec), { stations: ["youtube", "radio-1"] })
        compare(SourceMenu.joinedLists((l) => l === "search" ? ["radio-1"] : undefined, none, fits), {})
    }

    function test_search_move() {
        const ch = SourceMenu.searchChoices(cat, true, "")
        compare(SourceMenu.searchMoved(undefined, ch, 2, 0), ["bandcamp", "youtube", "soundcloud"])
        compare(SourceMenu.searchMoved(["lastfm", "youtube", "soundcloud"], ch, 0, 1), ["lastfm", "soundcloud", "youtube"])
        compare(SourceMenu.searchMoved(["youtube"], ch, 2, 0), ["youtube"])
    }

    function test_a_starting_plugin_counts_as_playing() {
        compare(SourceMenu.streamIds(sources.slice(0, 1), ["late", "soundcloud"]), ["soundcloud", "late"])
        compare(SourceMenu.streamIds([], undefined), [])
    }

    function test_an_unplayable_row_has_no_capabilities() {
        verify(SourceMenu.playable({ id: "dQw4w9WgXcQ" }))
        verify(!SourceMenu.playable({ id: "nocopy:00ff" }))
        verify(!SourceMenu.playable({ id: "o:1", source: "soundcloud", playable: false }))
        for (const t of [{ id: "nocopy:00ff", title: "Gone" }, { id: "o:1", source: "soundcloud", playable: false },
                         { id: "v1", playable: false }]) {
            const c = SourceMenu.caps(t, sources)
            compare(c.active, false)
            compare(c.download, false)
            compare(c.video, false)
            compare(c.radio, false)
            compare(c.like, false)
        }
    }

    function test_station_follows_the_stations_list() {
        const t = { id: "r:1", source: "rec" }
        compare(SourceMenu.caps(t, sources, undefined).station, true)
        compare(SourceMenu.caps(t, sources, null).station, true)
        compare(SourceMenu.caps(t, sources, ["youtube", "rec"]).station, true)
        compare(SourceMenu.caps(t, sources, ["youtube"]).station, false)
        compare(SourceMenu.caps(t, sources, []).station, false)
        compare(SourceMenu.radioEntry(t, sources, player(), ["youtube"]), null)
        verify(SourceMenu.radioEntry(t, sources, player(), ["rec"]) !== null)
        compare(SourceMenu.caps({ id: "dQw4w9WgXcQ" }, sources, []).radio, true)
    }

    function player() {
        return { calls: [],
                 startRadio: function (id) { this.calls.push("radio " + id) },
                 startStation: function (t) { this.calls.push("station " + t.id) } }
    }

    function test_radio_entry_by_source() {
        const p = player()
        const yt = SourceMenu.radioEntry({ id: "dQw4w9WgXcQ" }, sources, p)
        compare(yt.label, "Start Song Radio")
        yt.act()
        const rec = SourceMenu.radioEntry({ id: "r:1", source: "rec" }, sources, p)
        compare(rec.label, "Start Song Radio")
        rec.act()
        compare(p.calls, ["radio dQw4w9WgXcQ", "station r:1"])
    }

    function test_no_radio_entry_without_a_station() {
        const p = player()
        compare(SourceMenu.radioEntry({ id: "r:3", source: "streamonly" }, sources, p), null)
        compare(SourceMenu.radioEntry({ id: "r:5", source: "disabled-src" }, sources, p), null)
        compare(SourceMenu.radioEntry({ id: "local-1" }, sources, p), null)
        compare(p.calls, [])
    }

    function streamer(id, name, state, roles) {
        return { id: id, name: name, state: state, sources: state === "running" ? [{ id: id, name: name, roles: roles }] : [] }
    }
    function test_order_default() {
        const ch = SL.orderChoices([streamer("soundcloud", "SoundCloud", "running", ["stream", "catalogue"]),
                                    streamer("cat", "Catalogue", "running", ["catalogue"]),
                                    streamer("jellyfin", "Jellyfin", "stopped", ["stream"])])
        compare(ch.map((c) => c.id), ["downloaded", "youtube", "soundcloud"])
        compare(ch.map((c) => c.name), ["Downloaded", "YouTube", "SoundCloud"])
        compare(SL.playOrder(null, ch), ["downloaded", "youtube", "soundcloud"])
        compare(SL.playOrder(undefined, ch), ["downloaded", "youtube", "soundcloud"])
        compare(SL.orderChoices(undefined).map((c) => c.id), ["downloaded", "youtube"])
        compare(SL.playOrder("x", ch), ["downloaded", "youtube", "soundcloud"])
        compare(SL.playOrder(["youtube", ""], ch), ["downloaded", "youtube", "soundcloud"])
    }
    function test_order_stored_wins_new_joins_end() {
        const ch = SL.orderChoices([streamer("soundcloud", "SoundCloud", "running", ["stream"]),
                                    streamer("jellyfin", "Jellyfin", "running", ["stream"])])
        compare(SL.playOrder(["youtube", "downloaded"], ch), ["youtube", "downloaded", "soundcloud", "jellyfin"])
        compare(SL.orderShown(["youtube", "downloaded"], ch), ["youtube", "downloaded", "soundcloud", "jellyfin"])
    }
    function test_reorder_keeps_off_sources_place() {
        const none = SL.orderChoices([])
        compare(SL.playOrder(["soundcloud", "youtube", "downloaded"], none), ["soundcloud", "youtube", "downloaded"])
        compare(SL.orderShown(["soundcloud", "youtube", "downloaded"], none), ["youtube", "downloaded"])
        const ch = SL.orderChoices([streamer("soundcloud", "SoundCloud", "running", ["stream"])])
        compare(SL.reordered(null, ch, 1, 0), ["youtube", "downloaded", "soundcloud"])
        compare(SL.reordered(null, ch, 0, 2), ["youtube", "soundcloud", "downloaded"])
        compare(SL.reordered(["soundcloud", "youtube", "downloaded"], none, 1, 0), ["soundcloud", "downloaded", "youtube"])
    }
    function test_order_starting_plugin_has_no_chip() {
        const starting = { id: "soundcloud", name: "SoundCloud", state: "starting",
                           sources: [{ id: "soundcloud", name: "SoundCloud", roles: ["stream"] }] }
        const ch = SL.orderChoices([starting])
        compare(ch.map((c) => c.id), ["downloaded", "youtube"])
        const stored = ["youtube", "soundcloud", "downloaded"]
        compare(SL.orderShown(stored, ch), ["youtube", "downloaded"])
        compare(SL.reordered(stored, ch, 1, 0), ["downloaded", "soundcloud", "youtube"])
    }

    function test_copy_count() {
        compare(SourceMenu.copyCount({ id: "dQw4w9WgXcQ" }, true), 2)
        compare(SourceMenu.copyCount({ id: "dQw4w9WgXcQ" }, false), 1)
        compare(SourceMenu.copyCount({ id: "local-1" }, true), 1)
        compare(SourceMenu.copyCount({ id: "local-1", youtubeId: "dQw4w9WgXcQ" }, true), 2)
        compare(SourceMenu.copyCount({ id: "local-1", youtubeId: "dQw4w9WgXcQ" }, false), 1)
        compare(SourceMenu.copyCount({ id: "local-1" }, false), 0)
        compare(SourceMenu.copyCount({ id: "sc:1", source: "soundcloud" }, true), 2)
        compare(SourceMenu.copyCount({ id: "dQw4w9WgXcQ", playable: false }, true), 0)
        compare(SourceMenu.copyCount({ id: "nocopy:x" }, true), 0)
    }

    function test_copy_count_reads_the_song() {
        compare(SourceMenu.copyCount({ id: "sc:1", source: "soundcloud", copyCount: 3 }, false), 3)
        compare(SourceMenu.copyCount({ id: "sc:1", source: "soundcloud", copyCount: 3 }, true), 4)
        compare(SourceMenu.copyCount({ id: "dQw4w9WgXcQ", copyCount: 1 }, true), 2)
        compare(SourceMenu.copyCount({ id: "nocopy:x", copyCount: 2 }, true), 0)
        compare(SourceMenu.copyCount({ id: "sc:1", source: "soundcloud" }, false), 1)
    }

    function test_link_label() {
        compare(SourceMenu.linkLabel("exact"), "Exact")
        compare(SourceMenu.linkLabel("likely"), "Likely")
        compare(SourceMenu.linkLabel("user"), "Linked")
        compare(SourceMenu.linkLabel(undefined), "")
        compare(SourceMenu.linkLabel("key"), "")
        compare(SourceMenu.copyLinkWord({ link: "user", sound: "different" }), "Linked  ·  Different sound")
        compare(SourceMenu.copyLinkWord({ link: "exact" }), "Exact")
        compare(SourceMenu.copyLinkWord({}), "")
    }

    function test_link_query() {
        compare(SourceMenu.linkQuery({ id: "a", title: "Song", artists: ["Band", "Guest"] }), "Band Song")
        compare(SourceMenu.linkQuery({ id: "a", title: "Song", channel: "Band - Topic" }), "Band - Topic Song")
        compare(SourceMenu.linkQuery({ id: "a", title: "Song" }), "Song")
        compare(SourceMenu.linkQuery(null), "")
        compare(SourceMenu.linkQuery({ id: "a", title: "Histrionic", artists: ["Kikuo"], shownTitle: "舞台性ナニカ", shownArtist: "きくお" }),
                "Kikuo Histrionic")
    }

    function test_quality_label() {
        compare(SourceMenu.qualityLabel({ codec: "opus", bitrate: 130, sampleRate: 48000, estimated: false }), "Opus 130 kbps")
        compare(SourceMenu.qualityLabel({ codec: "opus", bitrate: 130, sampleRate: 48000, estimated: true }), "Opus ~130 kbps")
        compare(SourceMenu.qualityLabel({ codec: "flac", sampleRate: 44100, estimated: false }), "FLAC 44.1 kHz")
        compare(SourceMenu.qualityLabel({ codec: "flac", sampleRate: 96000, bitDepth: 24 }), "FLAC 24-bit 96 kHz")
        compare(SourceMenu.qualityLabel({ codec: "opus", bitrate: 130, bitDepth: 16 }), "Opus 130 kbps")
        compare(SourceMenu.qualityLabel({ codec: "flac", sampleRate: 44100, bitDepth: 16, channels: 1 }), "FLAC 16-bit 44.1 kHz mono")
        compare(SourceMenu.qualityLabel({ codec: "flac", sampleRate: 48000, channels: 6 }), "FLAC 48 kHz 6 ch")
        compare(SourceMenu.qualityLabel({ codec: "aac", sampleRate: 44100 }), "AAC 44.1 kHz")
        compare(SourceMenu.qualityLabel({ codec: "pcm", sampleRate: 44100, bitDepth: 16 }), "PCM 16-bit 44.1 kHz")
        compare(SourceMenu.qualityLabel({ codec: "aiff", sampleRate: 44100 }), "PCM 44.1 kHz")
        compare(SourceMenu.qualityLabel({ codec: "wav", sampleRate: 44100 }), "WAV 44.1 kHz")
        compare(SourceMenu.qualityLabel({ codec: "adpcm_ima_wav", sampleRate: 8000 }), "8 kHz")
        compare(SourceMenu.qualityLabel(undefined), "")
        compare(SourceMenu.qualityLabel({ estimated: true }), "")
        compare(SourceMenu.qualityLabel({ codec: "mp4a.40.2", bitrate: 128.4 }), "AAC 128 kbps")
        compare(SourceMenu.qualityLabel({ codec: "mpeg4-generic", bitrate: 128 }), "AAC 128 kbps")
        compare(SourceMenu.qualityLabel({ codec: "vorbis", bitrate: 160 }), "Vorbis 160 kbps")
        compare(SourceMenu.qualityLabel({ codec: "mp3", bitrate: 320 }), "MP3 320 kbps")
        compare(SourceMenu.qualityLabel({ codec: "alac", sampleRate: 48000 }), "ALAC 48 kHz")
        compare(SourceMenu.qualityLabel({ codec: "pcm_s16le", sampleRate: 96000, lossless: true }), "WAV 96 kHz")
        compare(SourceMenu.qualityLabel({ codec: "flac" }), "FLAC")
        compare(SourceMenu.qualityLabel({ codec: "flac", lossless: true, estimated: true }), "~FLAC")
        compare(SourceMenu.qualityLabel({ sampleRate: 96000, lossless: true }), "Lossless 96 kHz")
        compare(SourceMenu.qualityLabel({ lossless: true, estimated: true }), "~Lossless")
        compare(SourceMenu.qualityLabel({ codec: "aac", bitrate: 160, lossless: true, estimated: true }), "~AAC")
        compare(SourceMenu.qualityLabel({ bitrate: 96 }), "96 kbps")
    }
}
