import QtQuick
import QtTest
import "../../src/qml/components/creatorpage.js" as CP

Item {
    readonly property string oac: "UCUDVBtnOQi4c7E8jebpjc9Q"
    readonly property string topic: "UCmMUZbaYdNH0bEd1PAlAqsA"

    function track(id, extra) {
        return { type: "track", track: Object.assign({ id: id, title: "T " + id, channel: "Oasis", duration: 0,
                                                       thumbnail: "https://x/" + id, channelId: topic }, extra || {}) }
    }
    function release(id, kind, year) {
        return { type: "release", release: { browseId: "MPRE" + id, playlistId: "OLAK" + id, title: "R " + id,
                                             kind: kind, year: year, thumbnail: "https://x/" + id } }
    }
    function playlist(id, kind) {
        return { type: "playlist", playlist: { playlistId: id, title: "P " + id, channel: "Oasis", videoCount: 0,
                                               thumbnail: "https://x/" + id, kind: kind || "Playlist" } }
    }
    function person(id, name) {
        return { type: "creator", creator: { channelId: id, name: name, thumbnail: "https://x/" + id, subtitle: "16.9M monthly audience" } }
    }

    readonly property var oasis: ({
        id: oac, kind: "artist", name: "Oasis", handle: "@oasisinetofficial",
        ids: { channel: oac, oac: oac, topic: topic, artist: topic },
        avatar: "https://a", banner: "https://b", subscribers: "4.67M subscribers", audience: "34.3M monthly audience",
        description: "Oasis were a rock band",
        sections: ["topSongs", "albums", "singles", "videos", "live", "featuredOn", "similar"],
        tabs: ["videos", "shorts", "live", "releases", "podcasts", "playlists"] })
    readonly property var oasisSections: [
        { key: "topSongs", title: "Top songs", items: [track("a", { views: "1.7B plays", artists: ["Oasis"], artistIds: [topic] }), track("b")],
          more: { browseId: "VLOLAK5uy_top", params: "x" } },
        { key: "albums", title: "Albums", items: [release("1", "Album", 2025)], more: { browseId: "MPAD" + topic, params: "p1" } },
        { key: "singles", title: "Singles & EPs", items: [release("2", "Single", 2025)], more: { browseId: "MPAD" + topic, params: "p2" } },
        { key: "videos", title: "Videos", items: [track("v1", { views: "102K views" })], more: { browseId: "VLOLAK5uy_vid", params: "x" } },
        { key: "live", title: "Live performances", items: [track("l1")], more: { browseId: topic, params: "zz" } },
        { key: "featuredOn", title: "Featured on", items: [playlist("RDCLAK5uy_x")] },
        { key: "podcasts", title: "Podcasts", items: [playlist("MPSPPLabc", "Oasis")] },
        { key: "empty", title: "Nothing", items: [] },
        { key: "similar", title: "Fans might also like", items: [person("UCqIQRxCUGi7hyJisyzv9zYQ", "U2")] },
    ]

    TestCase {
        name: "CreatorPage"

        function keys(secs) { return secs.map((s) => s.key) }

        function test_artist_shelves_in_order() {
            const p = CP.pageFor(oasis, oasisSections)
            compare(p.kind, "artist")
            compare(keys(p.sections), ["topSongs", "albums", "singles", "videos", "live", "featuredOn", "podcasts", "similar"])
            compare(p.tabs, [])
            compare(p.sections[0].layout, "rows")
            compare(p.sections[1].layout, "cards")
            compare(p.sections[0].title, "Top songs")
        }

        function test_top_song_row_fields() {
            const p = CP.pageFor(oasis, oasisSections)
            const a = p.sections[0].items[0]
            compare(a.artists, [{ name: "Oasis", id: topic }])
            compare(a.plays, "1.7B plays")
            compare(a.explicit, false)
            compare(a.duration, 0)
            const e = CP.itemOf(track("e", { explicit: true, artists: ["A", "B"], artistIds: ["UCa"] }), "Oasis")
            compare(e.explicit, true)
            compare(e.artists, [{ name: "A", id: "" }, { name: "B", id: "" }])
            const filled = CP.withDetails(p.sections[0].items, [{ id: "a", duration: 258, album: "Morning Glory" }])
            compare(filled[0].duration, 258)
            compare(filled[0].track.duration, 258)
            compare(filled[0].album, "Morning Glory")
            compare(filled[0].sub, "Oasis · Morning Glory")
            compare(filled[1].duration, 0)
        }

        function test_shown_names_change_items_once() {
            const p = CP.pageFor(oasis, oasisSections)
            const sections = p.sections
            sections[0].items[1] = CP.itemOf(track("b", { title: "Wonderwall", shownTitle: "ワンダーウォール" }), "Oasis")
            compare(sections[0].items[1].title, "ワンダーウォール")
            const places = CP.showIn(sections, { id: "b", shownTitle: "Wandawooru", shownArtist: "Oasis" }, "Oasis")
            compare(places.length, 1)
            compare(places[0].section, sections[0])
            compare(places[0].at, 1)
            compare(places[0].item.title, "Wandawooru")
            compare(places[0].item.byline, "Oasis")
            compare(places[0].item.track.title, "Wonderwall", "the track keeps its own names")
            compare(places[0].item.track.shownTitle, "Wandawooru")
            verify(sections[0].items[1] === places[0].item)
            compare(CP.rowOf(places[0].item, 1).title, "Wandawooru")
            sections[3].items.push(track("b"))
            const again = CP.showIn(sections, { id: "b", shownTitle: "Twice", shownArtist: "" }, "Oasis")
            compare(again.map((x) => x.section.key + ":" + x.at), ["videos:1"])
            compare(again[0].item.title, "Twice")
            compare(sections[0].items[1].title, "Wandawooru")
            compare(again[0].item.track.shownTitle, "Twice")
            compare(again[0].item.track.title, "T b")
            compare(again[0].item.byline, "Oasis", "an empty artist falls back to the track's artists")
            compare(CP.showIn(sections, { id: "nope", shownTitle: "N", shownArtist: "" }, "Oasis").length, 0)
            compare(CP.showIn([{ key: "albums", items: [release("1", "Album", 2025)] }], { id: "b", shownTitle: "N", shownArtist: "" }, "Oasis").length, 0)
        }

        function test_header_stats_and_description() {
            const h = CP.header(Object.assign({}, oasis, { views: "1,000 views", videos: "9 videos", verified: true, oac: true }))
            compare(h.verified, true)
            compare(CP.stats(h, null), "1,000 views · 9 videos")
            compare(CP.stats(h, { views: "2,000 views", videos: "", joined: "Joined Dec 27, 2005", country: "United Kingdom" }),
                    "2,000 views · 9 videos · Joined Dec 27, 2005 · United Kingdom")
            compare(CP.description(h, { description: "short" }), "Oasis were a rock band")
            compare(CP.description(h, { description: "Oasis were a rock band from Manchester" }), "Oasis were a rock band from Manchester")
            compare(CP.header(Object.assign({}, oasis, { kind: "topic", handle: "" })).meta,
                    "Artist · Topic · 4.67M subscribers · 34.3M monthly audience")
            compare(CP.linkUrl("georgemichael.com"), "https://georgemichael.com")
            compare(CP.linkUrl("http://x.y"), "http://x.y")
        }

        function test_shown_counts_per_layout() {
            const many = { layout: "cards", items: CP.placeholders(20), more: { kind: "tab" } }
            const songs = { layout: "rows", items: CP.placeholders(20), more: { kind: "playlist" } }
            compare(CP.shownCount(many, 7, "grid"), 7)
            compare(CP.shownCount(many, 7, "list"), 6)
            compare(CP.shownCount(many, 7, "compact"), 8)
            compare(CP.shownCount(songs, 7, "compact"), 5)
            compare(CP.shownCount(songs, 7, "list", true), 10)
            compare(CP.placeholderCount(songs, 7, "list", true), 10)
            const page = [CP.itemOf(track("a"), "Oasis"), CP.itemOf(track("b"), "Oasis")]
            const more = ["a", "b", "c", "d"].map((id) => CP.itemOf(track(id, { duration: 100 }), "Oasis"))
            const ten = CP.withMoreSongs(page, more, 3)
            compare(ten.map((i) => i.track.id), ["a", "b", "c"])
            compare(ten[0].duration, 100)
            compare(CP.shownCount({ layout: "cards", items: CP.placeholders(3), more: null }, 7, "list"), 3)
            compare(CP.placeholderCount(many, 7, "grid"), 7)
            compare(CP.placeholderCount(many, 7, "compact"), 8)
            compare(CP.placeholderCount(songs, 7, "grid"), 5)
        }

        function test_channel_links() {
            compare(CP.channelUrl(oasis), "https://www.youtube.com/@oasisinetofficial")
            compare(CP.channelUrl({ id: "UCHnyfMqiRRG1u-2MsSQLbXA" }), "https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA")
            compare(CP.musicUrl(oasis), "https://music.youtube.com/channel/" + topic)
            compare(CP.musicUrl({ id: "UCx", kind: "channel" }), "")
            const copied = [], opened = []
            const acts = CP.linkActs(oasis, (t) => copied.push(t), (u) => opened.push(u))
            compare(acts.map((a) => a.label), ["Copy link", "Copy YouTube Music link", "Open in browser"])
            acts[0].act(); acts[1].act(); acts[2].act()
            compare(copied, ["https://www.youtube.com/@oasisinetofficial", "https://music.youtube.com/channel/" + topic])
            compare(opened, ["https://www.youtube.com/@oasisinetofficial"])
            compare(CP.linkActs({ id: "UCx", kind: "channel" }, () => {}, () => {}).map((a) => a.label), ["Copy link", "Open in browser"])
            compare(CP.linkActs(null, () => {}, () => {}), [])
        }

        function test_artist_more_targets() {
            const p = CP.pageFor(oasis, oasisSections)
            const more = {}
            for (const s of p.sections) more[s.key] = s.more
            compare(more.topSongs, { kind: "playlist", playlistId: "OLAK5uy_top", title: "Top songs" })
            compare(more.albums, { kind: "discography", browseId: "MPAD" + topic, params: "p1", title: "Albums" })
            compare(more.singles.params, "p2")
            compare(more.videos.kind, "playlist")
            compare(more.live, { kind: "tab", tab: "live", sort: "", title: "Live performances" })
            compare(more.featuredOn, null)
            compare(more.similar, null)
        }

        function test_artist_header_and_subscribe_target() {
            const h = CP.header(oasis)
            compare(h.name, "Oasis")
            compare(h.meta, "Artist · @oasisinetofficial · 4.67M subscribers · 34.3M monthly audience")
            const r = CP.channelRef(oasis)
            compare(r.id, oac)
            compare(r.otherIds, [topic])
        }

        function test_items_per_kind() {
            const p = CP.pageFor(oasis, oasisSections)
            const top = p.sections[0].items[0]
            compare(top.type, "track")
            compare(top.value, "1.7B plays")
            compare(top.sub, "Oasis")
            compare(top.track.artistIds, [topic])
            const alb = p.sections[1].items[0]
            compare(alb.type, "release")
            compare(alb.cardSub, "Album · 2025")
            compare(alb.album, { browseId: "MPRE1", kind: "Album", year: 2025, artist: "Oasis" })
            compare(alb.playlistId, "OLAK1")
            const show = p.sections.find((s) => s.key === "podcasts").items[0]
            compare(show.type, "show")
            compare(show.ref, { id: "MPSPPLabc", name: "P MPSPPLabc" })
            const u2 = p.sections.find((s) => s.key === "similar").items[0]
            compare(u2.type, "creator")
            compare(u2.ref.id, "UCqIQRxCUGi7hyJisyzv9zYQ")
            compare(CP.rowOf(u2, 0).round, true)
        }

        function test_unplayable_items_are_dropped() {
            const items = CP.itemsOf([track("s", { short: true }), track("m", { membersOnly: true }),
                                      track("u", { upcoming: true }), track("ok")], "Oasis")
            compare(items.map((i) => i.track.id), ["ok"])
        }

        function test_play_takes_top_songs() {
            const p = CP.pageFor(oasis, oasisSections)
            compare(CP.playable(p.sections).map((t) => t.id), ["a", "b"])
        }

        function test_topic_only_artist() {
            const satie = { id: "UCUROzjdfvV996Ow-GqUGsUw", kind: "topic", name: "Erik Satie", handle: "",
                            ids: { channel: "UCUROzjdfvV996Ow-GqUGsUw", topic: "UCUROzjdfvV996Ow-GqUGsUw", artist: "UCUROzjdfvV996Ow-GqUGsUw" },
                            subscribers: "88.3K subscribers", audience: "", tabs: [] }
            const p = CP.pageFor(satie, [
                { key: "topSongs", title: "Top songs", items: [track("g1")], more: { browseId: "VLOLAK5uy_s", params: "" } },
                { key: "live", title: "Live performances", items: [track("l")], more: { browseId: "UCUROzjdfvV996Ow-GqUGsUw", params: "q" } },
            ])
            compare(p.kind, "topic")
            compare(keys(p.sections), ["topSongs", "live"])
            compare(p.sections[1].more, null)
            compare(CP.header(satie).meta, "Artist · Topic · 88.3K subscribers")
            compare(CP.channelRef(satie).id, "UCUROzjdfvV996Ow-GqUGsUw")
            compare(CP.channelRef(satie).otherIds, [])
        }

        function test_ytm_artist_reads_as_artist() {
            compare(CP.kindLabel("ytmArtist"), "Artist")
            const p = CP.pageFor({ id: "UCx", kind: "ytmArtist", name: "X", tabs: [] },
                                 [{ key: "albums", title: "Albums", items: [release("9", "Album", 2001)] }])
            compare(keys(p.sections), ["albums"])
        }

        function test_plain_channel_shows_its_tabs() {
            const ver = { id: "UCHnyfMqiRRG1u-2MsSQLbXA", kind: "channel", name: "Veritasium", handle: "@veritasium",
                          subscribers: "21.4M subscribers", audience: "", tabs: ["videos", "shorts", "playlists"] }
            const p = CP.pageFor(ver, [{ key: "videos", title: "Videos", items: [track("x")] }])
            compare(keys(p.sections), ["latest", "popular", "playlists"])
            compare(p.tabs, ["latest", "popular", "playlists"])
            compare(p.sections.map((s) => s.title), ["Latest videos", "Popular", "Playlists"])
            compare(p.sections[1].sort, "popular")
            compare(p.sections[0].more, { kind: "tab", tab: "videos", sort: "", title: "Latest videos" })
            verify(p.sections.every((s) => s.loading && s.layout === "cards"))
            compare(CP.header(ver).meta, "Channel · @veritasium · 21.4M subscribers")
            compare(CP.playable(p.sections), [])
        }

        function test_channel_with_live_tab() {
            const p = CP.pageFor({ id: "UCy", kind: "channel", name: "Y", tabs: ["live", "videos"] }, [])
            compare(keys(p.sections), ["latest", "popular", "live"])
        }

        function test_channel_without_tabs_falls_back_to_shelves() {
            const p = CP.pageFor({ id: "UCz", kind: "channel", name: "Z", tabs: [] },
                                 [{ key: "videos", title: "Videos", items: [track("x")] }])
            compare(keys(p.sections), ["videos"])
            compare(p.tabs, [])
        }

        function test_podcast() {
            const p = CP.pageFor({ id: "MPSPPLabc", kind: "podcast", name: "Show", tabs: [] },
                                 [{ key: "episodes", title: "Episodes", items: [track("e1"), track("e2")] }])
            compare(p.sections[0].layout, "rows")
            compare(CP.header({ kind: "podcast", name: "Show" }).meta, "Podcast")
            compare(CP.playable(p.sections).length, 2)
        }

        function test_popular_sort_token() {
            const page = { sorts: [{ label: "Latest", token: "t0", selected: true }, { label: "Popular", token: "t1", selected: false },
                                   { label: "Oldest", token: "t2", selected: false }] }
            compare(CP.sortToken(page, "popular"), "t1")
            const de = { sorts: [{ label: "Neueste", token: "a", selected: true }, { label: "Beliebt", token: "b", selected: false }] }
            compare(CP.sortToken(de, "popular"), "b")
            compare(CP.sortToken(page, ""), "")
            compare(CP.sortToken({ sorts: [] }, "popular"), "")
        }

        function test_tab_items_map() {
            const items = CP.itemsOf([track("v", { duration: 290, views: "102K views", age: "10 days ago" }),
                                      { type: "release", release: { browseId: "", playlistId: "OLAKr", title: "Live", kind: "", thumbnail: "" } },
                                      playlist("PLx")], "Oasis")
            compare(items[0].cardSub, "102K views · 10 days ago")
            compare(items[0].duration, 290)
            compare(items[1].album, null)
            compare(items[1].playlistId, "OLAKr")
            compare(items[2].type, "playlist")
        }

        function test_skeleton_then_content_in_place() {
            const m = Qt.createQmlObject("import QtQuick; ListModel {}", this)
            CP.applyRows(m, CP.placeholders(4))
            compare(m.count, 4)
            verify(m.get(0).placeholder)
            const items = CP.itemsOf([track("a"), track("b")], "Oasis")
            CP.applyRows(m, items)
            compare(m.count, 2)
            compare(m.get(1).title, "T b")
            verify(!m.get(1).placeholder)
            CP.applyRows(m, CP.itemsOf([track("c")], "Oasis"), 2)
            compare(m.count, 3)
            compare(m.get(2).idx, 2)
            m.destroy()
        }

        function test_shown_count() {
            const cards = { layout: "cards", items: CP.placeholders(10), more: { kind: "tab" } }
            compare(CP.shownCount(cards, 4), 4)
            compare(CP.shownCount({ layout: "cards", items: CP.placeholders(10), more: null }, 4), 10)
            compare(CP.shownCount({ layout: "rows", items: CP.placeholders(8), more: { kind: "playlist" } }, 4), 5)
        }

        function test_skeleton_page_shape() {
            const s = CP.skeletonSections(5)
            compare(s.map((x) => x.layout), ["rows", "cards", "cards"])
            compare(s[1].items.length, 5)
            verify(s.every((x) => x.loading))
        }
    }
}
