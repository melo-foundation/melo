import QtQuick
import QtTest
import "../../src/qml/components"
import "../../src/qml/components/discography.js" as D

Item {
    id: rootItem
    width: 700; height: 800

    readonly property string oac: "UCUDVBtnOQi4c7E8jebpjc9Q"
    readonly property string topic: "UCmMUZbaYdNH0bEd1PAlAqsA"
    readonly property string veri: "UCHnyfMqiRRG1u-2MsSQLbXA"

    function rel(id, title, kind, year) {
        return { browseId: "MPRE" + id, playlistId: "OLAK" + id, title: title, kind: kind, year: year, thumbnail: "" }
    }
    readonly property var albums: [rel("a3", "Live '25", "Album", 2025), rel("a2", "Be Here Now", "Album", 1997),
                                   rel("a1", "Definitely Maybe", "Album", 1994)]
    readonly property var singles: [rel("s3", "Wonderwall", "Single", 1995), rel("s2", "Whatever", "EP", 1994),
                                    rel("s1", "Supersonic", "Single", 1994), rel("s0", "Untitled", "Single", 0)]

    property var calls: []
    function rpc(method, params, cb) { calls.push({ method: method, params: params, cb: cb }) }
    function answer(method, result) {
        for (let i = 0; i < calls.length; i++)
            if (calls[i].method === method && !calls[i].done) { calls[i].done = true; calls[i].cb({ ok: true, result: result }); return true }
        return false
    }
    function asked(method) { return calls.filter((c) => c.method === method) }

    ChannelDiscography { id: cv; anchors.fill: parent; rpc: rootItem.rpc }

    TestCase {
        name: "Discography"
        when: windowShown

        function init() { rootItem.calls = [] }

        function test_modes_per_kind() {
            const keys = (ms) => ms.map((m) => m.key).join(",")
            compare(keys(D.modesFor("artist", ["topSongs", "albums", "singles", "videos"], ["videos", "shorts", "live", "releases"])),
                    "releases,videos,live")
            compare(keys(D.modesFor("topic", ["albums", "singles"], [])), "releases")
            compare(keys(D.modesFor("topic", ["albums", "videos"], [])), "releases,videos")
            compare(keys(D.modesFor("ytmArtist", ["albums"], [])), "releases")
            compare(keys(D.modesFor("channel", ["videos"], ["videos", "shorts", "live", "playlists", "podcasts"])),
                    "videos,live,playlists,podcasts")
            compare(keys(D.modesFor("channel", [], [])), "videos")
            compare(keys(D.modesFor("podcast", ["episodes", "podcasts"], [])), "episodes,podcasts")
            compare(D.kindLabel("artist"), "Artist")
            compare(D.kindLabel("topic"), "Artist")
            compare(D.kindLabel("ytmArtist"), "Artist")
            compare(D.kindLabel("channel"), "Channel")
            compare(D.kindLabel("podcast"), "Podcast")
        }

        function test_release_types() {
            compare(D.releaseType("Album"), "Album")
            compare(D.releaseType("Single"), "Single")
            compare(D.releaseType("EP"), "EP")
            compare(D.releaseType("Live"), "Album")
            const rs = D.releaseRows(rootItem.albums, rootItem.singles.concat([rootItem.albums[0]]))
            compare(rs.length, 7, "a release in both lists shows once")
            compare(rs[0].rk, "release")
            compare(rs[0].key, "MPREa3")
        }
        function titles(list) { return list.filter((r) => r.rk === "release").map((r) => r.title).join("|") }
        function heads(list) { return list.filter((r) => r.rk === "head").map((r) => r.label).join("|") }
        function test_newest_first_by_year_with_headings() {
            const l = D.releaseList(D.releaseRows(rootItem.albums, rootItem.singles), "newest", "all")
            compare(titles(l), "Live '25|Be Here Now|Wonderwall|Definitely Maybe|Whatever|Supersonic|Untitled")
            compare(heads(l), "2025|1997|1995|1994|—")
            compare(l[0].rk, "head")
        }
        function test_oldest_first() {
            const l = D.releaseList(D.releaseRows(rootItem.albums, rootItem.singles), "oldest", "all")
            compare(titles(l), "Supersonic|Whatever|Definitely Maybe|Wonderwall|Be Here Now|Live '25|Untitled")
            compare(heads(l), "1994|1995|1997|2025|—")
        }
        function test_by_type() {
            const l = D.releaseList(D.releaseRows(rootItem.albums, rootItem.singles), "type", "all")
            compare(heads(l), "Albums|EPs|Singles")
            compare(titles(l), "Live '25|Be Here Now|Definitely Maybe|Whatever|Wonderwall|Supersonic|Untitled")
        }
        function test_filters() {
            const rs = D.releaseRows(rootItem.albums, rootItem.singles)
            compare(titles(D.releaseList(rs, "newest", "albums")), "Live '25|Be Here Now|Definitely Maybe")
            compare(titles(D.releaseList(rs, "newest", "singles")), "Wonderwall|Whatever|Supersonic|Untitled")
        }

        function test_uploads_by_month() {
            const now = new Date(2026, 9, 21, 12).getTime()
            compare(D.monthOf("3 days ago", now), "October 2026")
            compare(D.monthOf("3 weeks ago", now), "September 2026")
            compare(D.monthOf("Streamed 2 months ago", now), "August 2026")
            compare(D.monthOf("11 months ago", now), "November 2025")
            compare(D.monthOf("2 years ago", now), "2024")
            compare(D.monthOf("", now), "")
            const v = (id, age, extra) => ({ type: "track", track: Object.assign({ id: id, title: id, channel: "V", duration: 600, thumbnail: "", age: age }, extra || {}) })
            const rs = D.itemRows([v("a", "2 days ago"), v("b", "5 days ago"), v("s", "1 day ago", { short: true }),
                                   v("c", "1 month ago"), v("u", "", { upcoming: true }), v("m", "1 month ago", { membersOnly: true })])
            compare(rs.map((r) => r.vid).join(""), "abcum", "Shorts are left out")
            compare(rs[3].playable, false, "an upcoming video does not play")
            compare(rs[4].playable, false, "members only does not play")
            compare(D.videoMeta(rs[4]), "Members only · 1 month ago")
            const l = D.withMonths(rs, now, "")
            compare(l.map((r) => r.rk === "head" ? "[" + r.label + "]" : r.vid).join(""),
                    "[October 2026]ab[September 2026]cum")
            compare(D.withMonths([rs[2]], now, "September 2026")[0].rk, "video")
        }
        function test_playlists_and_releases_tabs() {
            const rs = D.itemRows([{ type: "playlist", playlist: { playlistId: "PLx", title: "Mixes", videoCount: 12, thumbnail: "" } },
                                   { type: "release", release: { browseId: "", playlistId: "OLAKr", title: "Rel", kind: "", thumbnail: "" } }])
            compare(rs[0].rk, "release")
            compare(rs[0].type, "Playlist")
            compare(D.releaseMeta(rs[0]), "12 videos")
            compare(rs[1].key, "OLAKr")
            compare(D.releaseMeta(D.itemRows([{ type: "playlist", playlist: { playlistId: "PL1", title: "One", videoCount: 1, thumbnail: "" } }])[0]),
                    "1 video")
        }
        function test_open_release_lists_its_tracks() {
            const rs = D.releaseRows(rootItem.albums, [])
            const open = {}; open["MPREa2"] = true
            let l = D.withTracks(rs, open, {})
            compare(l.length, 3 + 10, "an album opens to ten skeletons")
            compare(l[1].expanded, true)
            compare(l[2].placeholder, true)
            const tracks = {}; tracks["MPREa2"] = [{ id: "t1", title: "D'You Know What I Mean?", duration: 463 }, { id: "t2", title: "My Big Mouth", duration: 302 }]
            l = D.withTracks(rs, open, tracks)
            compare(l.length, 5)
            compare(l[2].title, "D'You Know What I Mean?")
            compare(l[3].num, 2)
            compare(D.fmtDur(463), "7:43")
            compare(D.fmtDur(3725), "1:02:05")
        }

        function rowsOf() {
            const out = []
            for (let i = 0; i < cv.children.length; i++) {
                const l = cv.children[i]
                if (l.objectName === "creatorList") for (let j = 0; j < l.count; j++) out.push(l.model.get(j))
            }
            return out
        }
        function sectionsReply(kind, extra) {
            const c = Object.assign({ id: rootItem.oac, kind: kind, name: "Oasis", subscribers: "4.67M subscribers",
                                      ids: { channel: rootItem.oac, oac: rootItem.oac, topic: rootItem.topic },
                                      sections: ["topSongs", "albums", "singles"], tabs: ["videos", "live"] }, extra || {})
            return { creator: c, sections: [
                { key: "albums", title: "Albums", items: rootItem.albums.slice(0, 1).map((r) => ({ type: "release", release: r })),
                  more: { browseId: "MPAD" + rootItem.topic, params: "pa" } },
                { key: "singles", title: "Singles & EPs", items: rootItem.singles.slice(0, 1).map((r) => ({ type: "release", release: r })),
                  more: { browseId: "MPAD" + rootItem.topic, params: "ps" } }] }
        }
        function test_artist_lists_whole_discography_once_both_lists_land() {
            cv.clear()
            verify(rowsOf().length > 0 && rowsOf().every((r) => r.placeholder), "skeletons until the creator is known")
            const rep = sectionsReply("artist")
            cv.show(rep.creator, rep.sections)
            compare(cv.modes.map((m) => m.key).join(","), "releases,videos,live")
            compare(rootItem.asked("creator/discography").length, 2)
            rootItem.answer("creator/discography", { releases: rootItem.albums })
            verify(rowsOf().every((r) => r.placeholder), "nothing shows until both lists are whole")
            rootItem.answer("creator/discography", { releases: rootItem.singles })
            const rs = rowsOf()
            compare(rs.filter((r) => r.rk === "release").length, 7)
            compare(rs[0].label, "2025")
            cv.filter = "albums"
            compare(rowsOf().filter((r) => r.rk === "release").length, 3)
            cv.sort = "oldest"
            compare(rowsOf()[1].title, "Definitely Maybe")
            cv.filter = "all"; cv.sort = "newest"
        }
        function test_expand_morphs_skeletons_then_trims() {
            cv.clear()
            const rep = sectionsReply("artist")
            cv.show(rep.creator, rep.sections)
            rootItem.answer("creator/discography", { releases: rootItem.albums })
            rootItem.answer("creator/discography", { releases: rootItem.singles })
            const at = rowsOf().findIndex((r) => r.key === "MPREa2")
            cv.toggle(at)
            compare(rowsOf().filter((r) => r.owner === "MPREa2" && r.placeholder).length, 10)
            compare(rootItem.asked("yt/getAlbum")[0].params.browseId, "MPREa2")
            rootItem.answer("yt/getAlbum", { ok: true, tracks: [{ id: "t1", title: "One", duration: 60 }, { id: "t2", title: "Two", duration: 60 }] })
            const rs = rowsOf()
            compare(rs.filter((r) => r.owner === "MPREa2").length, 2)
            compare(rs[at + 1].title, "One")
            cv.sort = "type"
            compare(rowsOf().filter((r) => r.owner === "MPREa2").length, 2)
            cv.sort = "newest"
            cv.toggle(rowsOf().findIndex((r) => r.key === "MPREa2"))
            compare(rowsOf().filter((r) => r.owner === "MPREa2").length, 0)
            cv.toggle(rowsOf().findIndex((r) => r.key === "MPREa2"))
            compare(rowsOf().filter((r) => r.owner === "MPREa2").length, 2, "reopened from the cache")
            compare(rootItem.asked("yt/getAlbum").length, 1)
        }
        function test_an_album_plays_as_an_album_run() {
            cv.clear()
            const rep = sectionsReply("artist")
            cv.show(rep.creator, rep.sections)
            rootItem.answer("creator/discography", { releases: rootItem.albums })
            rootItem.answer("creator/discography", { releases: rootItem.singles })
            const played = []
            cv.playQueue = (ts, at) => played.push({ ts: ts, at: at })
            const at = rowsOf().findIndex((r) => r.key === "MPREa2")
            cv.playRelease(rowsOf()[at], false)
            rootItem.answer("yt/getAlbum", { ok: true, tracks: [{ id: "t1", title: "One", duration: 60 }, { id: "t2", title: "Two", duration: 60 }] })
            compare(played.length, 1)
            compare(played[0].ts.map((t) => t.albumKey).join(","), "ytm:MPREa2,ytm:MPREa2")
            cv.playRelease(rowsOf()[at], true)
            compare(played.length, 2)
            verify(played[1].ts.every((t) => t.albumKey === undefined), "shuffled: no run")
            cv.toggle(at)
            const two = rowsOf().find((r) => r.owner === "MPREa2" && r.title === "Two")
            cv.playTrack(two)
            compare(played.length, 3)
            compare(played[2].at, 1)
            compare(played[2].ts.map((t) => t.albumKey).join(","), "ytm:MPREa2,ytm:MPREa2")
            cv.playQueue = (...args) => Player.playQueue(...args)
        }
        function test_a_track_plays_with_its_shown_names() {
            cv.clear()
            const rep = sectionsReply("artist")
            cv.show(rep.creator, rep.sections)
            rootItem.answer("creator/discography", { releases: rootItem.albums })
            rootItem.answer("creator/discography", { releases: rootItem.singles })
            const played = []
            cv.playQueue = (ts, at) => played.push({ ts: ts, at: at })
            cv.toggle(rowsOf().findIndex((r) => r.key === "MPREa1"))
            rootItem.answer("yt/getAlbum", { ok: true, tracks: [{ id: "t5", title: "Histrionic", channel: "Kikuo", duration: 60,
                                                               shownTitle: "舞台性ナニカ", shownArtist: "きくお" }] })
            const row = rowsOf().find((r) => r.owner === "MPREa1" && r.vid === "t5")
            compare(row.shownTitle, "舞台性ナニカ")
            cv.playTrack(row)
            compare(played.length, 1)
            compare(played[0].ts[0].title, "Histrionic")
            compare(played[0].ts[0].channel, "Kikuo")
            compare(played[0].ts[0].shownTitle, "舞台性ナニカ")
            compare(played[0].ts[0].shownArtist, "きくお")
            cv.playQueue = (...args) => Player.playQueue(...args)
        }
        function test_topic_without_more_uses_the_shelves() {
            const rep = sectionsReply("topic", { id: rootItem.topic, tabs: [], ids: { channel: rootItem.topic, topic: rootItem.topic } })
            rep.sections.forEach((s) => delete s.more)
            cv.show(rep.creator, rep.sections)
            compare(rootItem.asked("creator/discography").length, 0)
            compare(rowsOf().filter((r) => r.rk === "release").length, 2)
            compare(cv.modes.length, 1)
        }
        function test_channel_lists_uploads_by_month_and_pages() {
            cv.show({ id: rootItem.veri, kind: "channel", name: "Veritasium", ids: { channel: rootItem.veri },
                      sections: ["videos"], tabs: ["videos", "shorts", "live", "playlists"] }, [])
            compare(cv.mode, "videos")
            compare(rootItem.asked("creator/tab")[0].params.tab, "videos")
            const v = (id, age) => ({ type: "track", track: { id: id, title: id, channel: "Veritasium", duration: 900, thumbnail: "", age: age } })
            rootItem.answer("creator/tab", { items: [v("a", "2 days ago"), v("b", "2 months ago")], continuation: "tok", sorts: [] })
            const rs = rowsOf()
            compare(rs.filter((r) => r.rk === "head").length, 2)
            compare(rs.filter((r) => r.rk === "video").length, 2)
            tryVerify(() => rootItem.asked("creator/tabMore").length === 1, 1000)
            rootItem.answer("creator/tabMore", { items: [v("c", "2 months ago")], continuation: "", sorts: [] })
            compare(rowsOf().filter((r) => r.rk === "video").length, 3)
            compare(rowsOf().filter((r) => r.rk === "head").length, 2, "the next page continues the month")
            cv.setMode("playlists")
            compare(rootItem.asked("creator/tab")[1].params.tab, "playlists")
        }
        function test_podcast_lists_episodes() {
            cv.show({ id: "MPSPPLshow", kind: "podcast", name: "Show", ids: {}, sections: ["episodes"], tabs: [] },
                    [{ key: "episodes", title: "Episodes", items: [{ type: "track", track: { id: "e1", title: "Ep 1", duration: 0, thumbnail: "" } }] }])
            compare(cv.mode, "episodes")
            compare(rowsOf().filter((r) => r.rk === "video").length, 1)
            compare(rootItem.asked("creator/tab").length, 0)
        }
    }
}
