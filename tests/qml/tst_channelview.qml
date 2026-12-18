import QtQuick
import QtTest
import "../../src/qml/views"
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/discography.js" as Disco

Item {
    id: rootItem
    width: 1400; height: 900

    readonly property string oac: "UCUDVBtnOQi4c7E8jebpjc9Q"
    readonly property string topic: "UCmMUZbaYdNH0bEd1PAlAqsA"
    readonly property string veri: "UCHnyfMqiRRG1u-2MsSQLbXA"

    property var calls: []
    function rpc(method, params, cb) { calls.push({ method: method, params: params, cb: cb }) }
    function answer(method, result) {
        for (let i = 0; i < calls.length; i++)
            if (calls[i].method === method && !calls[i].done) { calls[i].done = true; calls[i].cb({ ok: true, result: result }); return true }
        return false
    }
    function asked(method) { return calls.filter((c) => c.method === method) }

    function track(id, extra) {
        return { type: "track", track: Object.assign({ id: id, title: "T " + id, channel: "Oasis", duration: 0, thumbnail: "",
                                                       artists: ["Oasis"], artistIds: [topic], views: "1M plays" }, extra || {}) }
    }
    function rel(id, kind, year) {
        return { type: "release", release: { browseId: "MPRE" + id, playlistId: "OLAK" + id, title: "R " + id, kind: kind, year: year, thumbnail: "" } }
    }
    function oasisReply() {
        return { creator: { id: oac, kind: "artist", name: "Oasis", handle: "@oasis", subscribers: "4.67M subscribers",
                            audience: "", description: "A band", views: "", videos: "", verified: true, oac: true,
                            ids: { channel: oac, oac: oac, topic: topic }, sections: ["topSongs", "albums", "singles"], tabs: ["videos"] },
                 sections: [
                     { key: "topSongs", title: "Top songs", items: [track("a"), track("b"), track("c")], more: { browseId: "VLOLAK5uy_top", params: "" } },
                     { key: "albums", title: "Albums", items: [rel("1", "Album", 1995)], more: { browseId: "MPAD" + topic, params: "pa" } },
                     { key: "singles", title: "Singles & EPs", items: [rel("2", "Single", 1994)], more: { browseId: "MPAD" + topic, params: "ps" } }] }
    }

    function page(o) {
        return Object.assign({ token: cv.gen, owner: "", group: "", owners: [], name: "", youtube: "", library: [], slots: [] }, o || {})
    }
    readonly property string jf: "artist:jellyfin:a1"
    readonly property var jfSlot: ({ owner: "artist:jellyfin:a1", source: "jellyfin", sourceName: "Jellyfin" })
    function libTrack(id) { return { id: id, title: "L " + id, channel: "Kikuo", duration: 200, thumbnail: "", source: "file" } }
    function jfAnswer() {
        return { token: cv.gen, owner: jf, source: "jellyfin", ok: true, name: "Kikuo", picture: "",
                 sections: [{ title: "Songs", kind: "songs", items: [{ id: "jellyfin:s1", title: "Love me", channel: "Kikuo", source: "jellyfin",
                                                                       artists: ["Kikuo"], artistIds: [jf], duration: 180, thumbnail: "" }] },
                            { title: "Albums", kind: "albums", items: [{ id: "al1", title: "Kikuo Miku 3", year: 2012 }] }] }
    }
    function keys() { return cv.sections.map((x) => x.key) }

    ChannelView { id: cv; anchors.fill: parent; rpc: rootItem.rpc }
    Component { id: rowComp; ChannelTrackRow {} }

    function find(item, name) {
        if (item.objectName === name && item.visible) return item
        for (let i = 0; i < item.children.length; i++) {
            const f = find(item.children[i], name)
            if (f) return f
        }
        return null
    }
    function within(item, ancestor) {
        for (let p = item; p; p = p.parent) if (p === ancestor) return true
        return false
    }

    TestCase {
        name: "ChannelView"
        when: windowShown

        function init() { rootItem.calls = []; cv.setPageMode("page"); cv.history = [] }

        function openOasis() {
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            rootItem.answer("artist/page", rootItem.page({ youtube: rootItem.oac, name: "Oasis" }))
            rootItem.answer("creator/sections", rootItem.oasisReply())
            rootItem.answer("creator/about", { about: { description: "", country: "United Kingdom", views: "9 views",
                                                        videos: "", joined: "Joined 1994", links: [{ title: "Website", url: "oasisinet.com" }] } })
            wait(30)
        }

        function test_page_then_discography_share_the_header() {
            openOasis()
            const page = find(cv, "channelPage")
            const head = find(cv, "channelName")
            verify(page && head)
            verify(within(head, page), "the header sits on the page")
            compare(find(cv, "channelStats").text, "9 views · Joined 1994 · United Kingdom")
            verify(find(cv, "channelLinks"))
            mouseClick(find(cv, "chMode-discography"))
            compare(cv.pageMode, "discography")
            const disco = find(cv, "channelDiscography")
            verify(disco)
            verify(!find(cv, "channelPage"), "the shelves are gone")
            tryVerify(() => find(cv, "channelName") && within(find(cv, "channelName"), disco), 1000, "the same header heads the list")
            compare(rootItem.asked("creator/discography").length, 2, "both lists asked for")
            compare(rootItem.asked("creator/sections").length, 1, "the page is not asked for again")
            mouseClick(find(cv, "chMode-page"))
            compare(cv.pageMode, "page")
            tryVerify(() => find(cv, "channelName") && within(find(cv, "channelName"), find(cv, "channelPage")), 1000)
        }

        function test_discography_mode_holds_for_the_next_creator() {
            cv.setPageMode("discography")
            rootItem.calls = []
            openOasis()
            verify(find(cv, "channelDiscography"))
            compare(rootItem.asked("creator/discography").length, 2)
            cv.open({ id: rootItem.veri, name: "Veritasium" }, true)
            rootItem.answer("creator/sections", { creator: { id: rootItem.veri, kind: "channel", name: "Veritasium", ids: { channel: rootItem.veri },
                                                             sections: [], tabs: ["videos"] }, sections: [] })
            verify(find(cv, "channelDiscography"))
            verify(rootItem.asked("creator/tab").some((c) => c.params.tab === "videos"))
        }

        function test_layout_shapes_the_shelves_and_the_discography() {
            cv.layout = "grid"
            openOasis()
            verify(find(cv, "row-topSongs-0"))
            verify(find(cv, "card-albums-0"))
            verify(!find(cv, "row-albums-0"))
            cv.layout = "list"
            tryVerify(() => find(cv, "row-albums-0") !== null, 1000)
            verify(!find(cv, "card-albums-0"))
            const listH = find(cv, "row-topSongs-0").height
            cv.layout = "compact"
            tryVerify(() => find(cv, "row-topSongs-0") && find(cv, "row-topSongs-0").height < listH, 1000)
            verify(find(cv, "row-albums-0").compact)
            let asked = ""
            const f = (m) => asked = m
            cv.changeLayout.connect(f)
            mouseClick(find(cv, "layout-grid"))
            compare(asked, "grid")
            cv.changeLayout.disconnect(f)
            cv.setPageMode("discography")
            rootItem.answer("creator/discography", { releases: [rootItem.rel("1", "Album", 1995).release] })
            rootItem.answer("creator/discography", { releases: [rootItem.rel("2", "Single", 1994).release] })
            tryVerify(() => find(cv, "creatorList") !== null, 1000)
            verify(!find(cv, "creatorCards"))
            cv.layout = "grid"
            tryVerify(() => find(cv, "creatorCards") !== null, 1000)
            verify(!find(cv, "creatorList"))
            tryVerify(() => find(cv, "discoCard-0") !== null, 1000)
            tryVerify(() => find(cv, "channelName") && within(find(cv, "channelName"), find(cv, "creatorCards")), 1000,
                      "the header heads the cards too")
            cv.layout = "list"
        }

        function test_similar_hover_rings_the_circle() {
            cv.layout = "grid"
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            const rep = rootItem.oasisReply()
            rep.sections = [{ key: "similar", title: "Fans might also like",
                                items: [{ type: "creator", creator: { channelId: "UCqIQRxCUGi7hyJisyzv9zYQ", name: "U2", thumbnail: "", subtitle: "" } }] }]
            rootItem.answer("creator/sections", rep)
            const card = find(cv, "card-similar-0")
            verify(card)
            const ringOf = (it) => { for (let i = 0; i < it.children.length; i++) if (it.children[i].objectName === "avatarRing") return it.children[i]; return null }
            const ring = ringOf(card)
            verify(ring && !ring.visible)
            for (let i = 0; i < card.children.length; i++) verify(card.children[i].role === undefined, "no face behind the card")
            wait(50)
            mouseMove(card, card.width / 2, card.height / 3)
            tryVerify(() => ring.visible, 1000)
            mouseMove(rootItem, 1, 1)
            tryVerify(() => !ring.visible, 1000)
            card.forceActiveFocus()
            verify(ring.visible)
            compare(ring.border.color, Theme.accent)
        }

        function test_song_columns_follow_the_card_grid() {
            cv.layout = "grid"
            cv.anchors.fill = undefined
            cv.height = 900
            openOasis()
            for (const w of [700, 900, 1100, 1300, 1600, 2000]) {
                cv.width = w
                wait(20)
                const rows = find(cv, "rows-topSongs")
                compare(rows.columns, cv.cols >= cv.songColsFrom ? 2 : 1, "at " + w)
            }
            cv.anchors.fill = rootItem
        }

        function test_plays_leave_narrow_rows() {
            const row = rowComp.createObject(rootItem, { width: Theme.sp(500), plays: "2.2B plays", duration: 393, title: "Careless Whisper" })
            verify(!row.roomForPlays)
            row.width = Theme.sp(700)
            verify(row.roomForPlays)
            row.destroy()
        }

        function test_square_album_art() {
            const song = rowComp.createObject(rootItem, { width: 800, thumbnail: "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj" })
            const video = rowComp.createObject(rootItem, { width: 800, thumbnail: "https://i.ytimg.com/vi/abc/hqdefault.jpg" })
            verify(song.squareArt)
            verify(!video.squareArt)
            const cover = (r) => { let f = null; (function walk(it) { if (it.objectName === "rowCover") f = it; for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(r); return f }
            compare(cover(song).width, cover(song).height)
            verify(cover(video).width > cover(video).height * 1.5)
            compare(cover(song).parent.width, cover(video).parent.width, "the titles line up")
            song.destroy(); video.destroy()
        }

        function test_top_ten_slots_hold() {
            cv.layout = "list"
            cv.anchors.fill = undefined
            cv.width = 2000; cv.height = 900
            const slots = () => {
                const out = []
                for (let i = 0; i < 10; i++) {
                    const r = find(cv, "row-~0-" + i) || find(cv, "row-topSongs-" + i)
                    out.push(r ? Math.round(r.mapToItem(cv, 0, 0).x) + "," + Math.round(r.mapToItem(cv, 0, 0).y) : "none")
                }
                return out.join(" ")
            }
            rootItem.calls = []
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            wait(30)
            const skeleton = slots()
            verify(skeleton.indexOf("none") < 0, "ten skeleton slots: " + skeleton)
            const rep = rootItem.oasisReply()
            rep.sections[0].items = ["a", "b", "c", "d", "e"].map((id) => rootItem.track(id))
            rootItem.answer("creator/sections", rep)
            wait(30)
            compare(slots(), skeleton, "the page's five fill their slots, 6–10 stay skeletons")
            verify(find(cv, "row-topSongs-5").placeholder)
            verify(!find(cv, "row-topSongs-4").placeholder)
            rootItem.answer("creator/topSongs", { items: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((id) => rootItem.track(id)) })
            wait(30)
            compare(slots(), skeleton, "the ten land in place")
            verify(!find(cv, "row-topSongs-9").placeholder)
            cv.anchors.fill = rootItem
        }

        function test_rows_take_their_shown_names_in_place() {
            cv.layout = "list"
            openOasis()
            const row0 = find(cv, "row-topSongs-0"), row1 = find(cv, "row-topSongs-1")
            const y = row1.mapToItem(cv, 0, 0).y
            cv.rowPress("b", true)
            cv.applyShown([{ id: "a", shownTitle: "Shown a", shownArtist: "Oasis" }, { id: "b", shownTitle: "Shown b", shownArtist: "" }])
            wait(20)
            compare(row0.title, "Shown a")
            compare(row0.byline, "Oasis")
            compare(row1.title, "T b", "a pressed row waits")
            compare(find(cv, "row-topSongs-0"), row0, "the same delegate")
            cv.rowPress("b", false)
            compare(row1.title, "Shown b")
            compare(row1.byline, "Oasis", "an empty artist falls back to the track's artists")
            compare(row1.mapToItem(cv, 0, 0).y, y, "the row stays where it is")
            compare(cv.sections[0].items[0].title, "Shown a")
            compare(cv.sections[0].items[0].track.title, "T a")
            cv.applyShown([{ id: "a", shownTitle: "Again", shownArtist: "" }])
            compare(row0.title, "Shown a", "the first stays")
            cv.open({ id: rootItem.veri, name: "Veritasium" }, false)
            rootItem.answer("creator/sections", { creator: { id: rootItem.veri, kind: "channel", name: "Veritasium",
                                                             ids: { channel: rootItem.veri }, sections: [], tabs: ["releases"] }, sections: [] })
            rootItem.answer("creator/about", { about: null })
            const videos = { items: [rootItem.track("v1"), rootItem.track("v2")], continuation: "" }
            rootItem.answer("creator/tab", videos)
            wait(30)
            const latest = find(cv, "row-releases-0")
            verify(latest)
            cv.applyShown([{ id: "v1", shownTitle: "Shown v1", shownArtist: "Veritasium" }])
            compare(latest.title, "Shown v1")
            cv.openMore("releases")
            rootItem.answer("creator/tab", videos)
            wait(30)
            compare(cv.mode, "list")
            const list0 = find(cv, "listrow-0")
            compare(list0.title, "T v1", "the list's own rows start with the video's names")
            cv.applyShown([{ id: "v1", shownTitle: "Shown v1", shownArtist: "Veritasium" }])
            compare(list0.title, "Shown v1")
            compare(find(cv, "listrow-0"), list0, "the same delegate")
            compare(cv.listItems[0].track.title, "T v1")
            cv.applyShown([{ id: "v2", shownTitle: "Shown v2", shownArtist: "" }])
            compare(find(cv, "listrow-1").title, "Shown v2")
            cv.goBack()
            compare(latest.title, "Shown v1", "the shelf keeps its change")
        }

        function test_discography_rows_take_their_shown_names_in_place() {
            cv.setPageMode("discography")
            cv.layout = "list"
            const textsOf = (r) => {
                const out = []
                ;(function walk(it) { if (typeof it.text === "string" && /^(T |Shown )/.test(it.text)) out.push(it.text); for (const c of it.children) walk(c) })(r)
                return out.filter((t, i, a) => a.indexOf(t) === i)
            }
            cv.open({ id: rootItem.veri, name: "Veritasium" }, false)
            rootItem.answer("creator/sections", { creator: { id: rootItem.veri, kind: "channel", name: "Veritasium",
                                                             ids: { channel: rootItem.veri }, sections: [], tabs: ["videos"] }, sections: [] })
            rootItem.answer("creator/about", { about: null })
            rootItem.answer("creator/tab", { items: [rootItem.track("v1"), rootItem.track("v2")], continuation: "" })
            tryVerify(() => find(cv, "discoRow-1") !== null, 1000)
            const row = find(cv, "discoRow-0")
            compare(textsOf(row), ["T v1"])
            cv.applyShown([{ id: "v1", shownTitle: "Shown v1", shownArtist: "Veritasium" }])
            compare(textsOf(row), ["Shown v1"])
            compare(find(cv, "discoRow-0"), row, "the same row")
            compare(Disco.trackOf(row.model).title, "T v1", "the track keeps its own names")
            compare(Disco.trackOf(row.model).shownTitle, "Shown v1")
            cv.applyShown([{ id: "v1", shownTitle: "Shown again", shownArtist: "" }])
            compare(textsOf(row), ["Shown v1"], "the first stays")
            compare(textsOf(find(cv, "discoRow-1")), ["T v2"])
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            rootItem.answer("creator/sections", rootItem.oasisReply())
            rootItem.answer("creator/about", { about: null })
            rootItem.answer("creator/discography", { releases: [rootItem.rel("1", "Album", 1995).release] })
            rootItem.answer("creator/discography", { releases: [] })
            tryVerify(() => find(cv, "discoRow-1") !== null && !find(cv, "discoRow-1").ph, 1000)
            const relRow = find(cv, "discoRow-1")
            verify(relRow.rel)
            mouseClick(relRow, relRow.width / 2, relRow.height / 2)
            tryVerify(() => rootItem.calls.some((c) => c.method === "yt/getAlbum"), 1000)
            rootItem.answer("yt/getAlbum", { ok: true, title: "R 1", tracks: [Object.assign({}, rootItem.track("t1").track)], cursor: "" })
            tryVerify(() => find(cv, "discoRow-2") !== null && !find(cv, "discoRow-2").ph, 1000)
            const tr = find(cv, "discoRow-2")
            compare(textsOf(tr), ["T t1"])
            cv.applyShown([{ id: "t1", shownTitle: "Shown t1", shownArtist: "Oasis" }])
            compare(textsOf(tr), ["Shown t1"])
            compare(find(cv, "discoRow-2"), tr, "the same row")
        }

        function test_header_link_menu() {
            openOasis()
            let asked = null
            const f = (c, x, y) => asked = c
            cv.linkMenu.connect(f)
            mouseClick(find(cv, "channelMore"))
            compare(asked.id, rootItem.oac)
            cv.linkMenu.disconnect(f)
        }

        function test_links_and_marks() {
            openOasis()
            const links = find(cv, "channelLinks")
            verify(links)
            let link = null
            ;(function walk(it) { if (!link && it.text === "Website") link = it; for (const c of it.children) walk(c) })(links)
            verify(link)
            compare(link.ink, "link")
            compare(link.color, Theme.highlight)
            const r = createTemporaryObject(rowComp, rootItem, { title: "E song", explicit_: true, width: 400 })
            const e = findChild(r, "explicitBadge")
            compare(e.role, "button")
            compare(e.borderWidth, 0)
            const before = Object.assign({}, Theme.p)
            Theme.p.highlight = "#00ff00"; Theme.p.link = "#123456"; Theme.p.mark = "#202020"; Theme.p.markInk = "#ffaa00"
            Theme.pChanged(); wait(20)
            compare(link.color, Qt.color("#123456"))
            compare(e.role, "mark")
            compare(e.color, Qt.color("#202020"))
            compare(e.children[e.children.length - 1].color, Qt.color("#ffaa00"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged(); wait(20)
        }

        function test_back_walks_opened_creators_first() {
            let backs = 0
            const f = () => backs++
            cv.back.connect(f)
            openOasis()
            cv.open({ id: rootItem.veri }, true)
            cv.goBack()
            compare(cv.hdr.name, "Oasis")
            compare(backs, 0)
            cv.goBack()
            compare(backs, 1)
            cv.back.disconnect(f)
        }

        function test_video_opens_its_channel() {
            cv.open({ id: "", videoId: "dQw4w9WgXcQ", name: "Oasis" }, false)
            compare(cv.hdr.name, "Oasis")
            verify(cv.loading)
            compare(rootItem.asked("creator/resolve").length, 1)
            compare(rootItem.asked("creator/resolve")[0].params.videoId, "dQw4w9WgXcQ")
            compare(rootItem.asked("creator/sections").length, 0)
            verify(rootItem.answer("creator/resolve", { id: rootItem.oac, name: "Oasis" }))
            compare(cv.ref.id, rootItem.oac)
            compare(rootItem.asked("creator/sections")[0].params.id, rootItem.oac)
            rootItem.answer("creator/sections", rootItem.oasisReply())
            wait(30)
            compare(cv.creator.id, rootItem.oac)
        }

        function test_video_with_no_channel_says_so() {
            cv.open({ id: "", videoId: "dQw4w9WgXcQ" }, false)
            rootItem.calls[0].cb({ ok: false, error: "no channel for that" })
            compare(cv.error, "no channel for that")
            verify(!cv.loading)
        }

        function test_failed_page_says_so() {
            cv.open({ id: rootItem.oac }, false)
            rootItem.answer("artist/page", rootItem.page({ youtube: rootItem.oac }))
            rootItem.asked("creator/sections")[0].cb({ ok: false, error: "no page for that" })
            compare(cv.error, "no page for that")
            verify(!find(cv, "channelPage"))
        }
    

        function test_a_youtube_artist_keeps_todays_sections() {
            openOasis()
            compare(rootItem.keys(), ["topSongs", "albums", "singles"])
            compare(rootItem.asked("artist/page")[0].params.id, rootItem.oac)
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            rootItem.answer("creator/sections", rootItem.oasisReply())
            rootItem.answer("artist/page", rootItem.page({ youtube: rootItem.oac, name: "Oasis" }))
            compare(rootItem.keys(), ["topSongs", "albums", "singles"])
            verify(find(cv, "row-topSongs-0"))
            verify(!find(cv, "sourceHead-topSongs"))
        }

        function test_library_first_then_youtube_then_sources() {
            cv.open({ id: rootItem.oac, name: "Oasis" }, false)
            rootItem.answer("artist/page", rootItem.page({ youtube: rootItem.oac, name: "Oasis",
                                                           library: [rootItem.libTrack("local-1")], slots: [rootItem.jfSlot] }))
            compare(rootItem.keys(), ["library", "~0", "~1", "~2", "src~" + rootItem.jf + "~0", "src~" + rootItem.jf + "~1"])
            rootItem.answer("creator/sections", rootItem.oasisReply())
            compare(rootItem.keys(), ["library", "topSongs", "albums", "singles", "src~" + rootItem.jf + "~0", "src~" + rootItem.jf + "~1"])
            wait(30)
            const top = find(cv, "section-topSongs"), lib = find(cv, "section-library")
            verify(top && lib)
            cv.artistSection(rootItem.jfAnswer())
            wait(30)
            verify(find(cv, "section-topSongs") === top, "YouTube's shelf was not rebuilt")
            verify(find(cv, "section-library") === lib)
            verify(find(cv, "sourceHead-src~" + rootItem.jf + "~0"))
            verify(!find(cv, "sourceHead-src~" + rootItem.jf + "~1"), "one heading a source")
        }

        function test_a_plugin_only_artist_opens() {
            cv.setPageMode("discography")
            cv.open({ artist: true, id: "", owner: rootItem.jf, name: "Kikuo" }, false)
            compare(rootItem.asked("artist/page")[0].params.owner, rootItem.jf)
            rootItem.answer("artist/page", rootItem.page({ owner: rootItem.jf, group: rootItem.jf, name: "Kikuo", slots: [rootItem.jfSlot] }))
            compare(rootItem.asked("creator/sections").length, 0)
            compare(rootItem.keys(), ["src~" + rootItem.jf + "~0", "src~" + rootItem.jf + "~1"])
            verify(!find(cv, "channelModes"), "no Discography without YouTube")
            verify(find(cv, "channelPage"))
            cv.artistSection(rootItem.jfAnswer())
            wait(30)
            compare(cv.hdr.name, "Kikuo")
            compare(cv.error, "")
            verify(find(cv, "row-src~" + rootItem.jf + "~0-0"))
            const card = find(cv, "card-src~" + rootItem.jf + "~1-0")
            verify(card)
            mouseClick(card)
            tryVerify(() => rootItem.asked("artist/album").length === 1, 1000)
            compare(rootItem.asked("artist/album")[0].params, { source: "jellyfin", id: "al1" })
            cv.goBack()
            compare(cv.mode, "page")
            cv.setPageMode("page")
        }

        function test_a_file_only_artist_shows_in_your_library() {
            cv.open({ artist: true, id: "", owner: "", name: "Kikuo" }, false)
            compare(rootItem.asked("artist/page")[0].params.name, "Kikuo")
            rootItem.answer("artist/page", rootItem.page({ owner: "artist:n:kikuo", group: "artist:n:kikuo", name: "Kikuo",
                                                           library: [rootItem.libTrack("local-1"), rootItem.libTrack("local-2")] }))
            compare(rootItem.keys(), ["library"])
            compare(cv.sections[0].title, "In your library")
            compare(cv.sections[0].items.length, 2)
            wait(30)
            verify(find(cv, "row-library-0"))
            verify(find(cv, "row-library-1"))
            compare(cv.playTracks.length, 2)
            compare(rootItem.asked("creator/sections").length, 0)
        }

        function test_in_your_library_shows_its_albums() {
            cv.open({ artist: true, id: "", owner: "", name: "Kikuo" }, false)
            rootItem.answer("artist/page", rootItem.page({ owner: "artist:n:kikuo", group: "artist:n:kikuo", name: "Kikuo",
                library: [rootItem.libTrack("local-1"), rootItem.libTrack("local-2")],
                libraryAlbums: [{ album: "Sayonara", count: 2, thumbnail: "" }] }))
            compare(rootItem.keys(), ["library", "libraryAlbums"])
            const albums = cv.sections[1]
            compare(albums.layout, "cards")
            compare(albums.items.map((x) => [x.type, x.title, x.cardSub]), [["lalbum", "Sayonara", "2 songs"]])
            const opened = []
            const on = (id, title, tracks) => opened.push([id, title])
            cv.openTracks.connect(on)
            cv.activate(albums.items[0], albums.items)
            cv.openTracks.disconnect(on)
            compare(opened, [["album:Sayonara", "Sayonara"]])
        }

        function test_a_failed_source_shows_its_error_and_retry() {
            cv.open({ artist: true, id: "", owner: rootItem.jf, name: "Kikuo" }, false)
            rootItem.answer("artist/page", rootItem.page({ name: "Kikuo", slots: [rootItem.jfSlot] }))
            cv.artistSection({ token: cv.gen, owner: rootItem.jf, source: "jellyfin", ok: false, error: "No answer from Jellyfin." })
            wait(30)
            const key = "src~" + rootItem.jf + "~0"
            verify(find(cv, "sourceError-" + key))
            const retry = find(cv, "retry-" + key)
            verify(retry)
            mouseClick(retry)
            compare(rootItem.asked("artist/source").length, 1)
            compare(cv.sections[0].loading, true)
            rootItem.answer("artist/source", rootItem.jfAnswer())
            compare(rootItem.keys(), ["src~" + rootItem.jf + "~0", "src~" + rootItem.jf + "~1"])
            compare(cv.sections[0].loading, false)
        }

        function test_an_early_source_answer_is_kept() {
            cv.open({ artist: true, id: "", owner: rootItem.jf, name: "Kikuo" }, false)
            cv.artistSection(rootItem.jfAnswer())
            rootItem.answer("artist/page", rootItem.page({ name: "Kikuo", slots: [rootItem.jfSlot] }))
            compare(cv.sections[0].loading, false)
            compare(cv.sections[0].title, "Songs")
        }

        function test_same_artist_offer() {
            const px = "artist:plex:9"
            const offerPage = () => rootItem.page({ owner: "artist:n:kikuo", group: "artist:n:kikuo", name: "Kikuo",
                                                    library: [rootItem.libTrack("local-1")],
                                                    offers: [{ owner: px, name: "Kikuo", sourceName: "Plex" }] })
            cv.open({ artist: true, id: "", owner: "", name: "Kikuo" }, false)
            rootItem.answer("artist/page", offerPage())
            compare(rootItem.keys(), ["library", "offer~" + px])
            wait(30)
            verify(find(cv, "offer-" + px))
            mouseClick(find(cv, "offerLink-" + px))
            compare(rootItem.asked("artist/link")[0].params, { owner: "artist:n:kikuo", with: px })
            rootItem.answer("artist/link", { ok: true })
            compare(rootItem.asked("artist/page").length, 2, "the page opens again, joined")
            rootItem.answer("artist/page", offerPage())
            wait(30)
            mouseClick(find(cv, "offerApart-" + px))
            compare(rootItem.asked("artist/apart")[0].params, { owner: "artist:n:kikuo", with: px })
            rootItem.answer("artist/apart", { ok: true })
            compare(rootItem.keys(), ["library"])
        }

        function test_retry_takes_focus_by_tab() {
            cv.open({ artist: true, id: "", owner: rootItem.jf, name: "Kikuo" }, false)
            rootItem.answer("artist/page", rootItem.page({ name: "Kikuo", slots: [rootItem.jfSlot] }))
            cv.artistSection({ token: cv.gen, owner: rootItem.jf, source: "jellyfin", ok: false, error: "No answer from Jellyfin." })
            wait(30)
            const retry = find(cv, "retry-src~" + rootItem.jf + "~0")
            verify(retry.activeFocusOnTab)
        }

        function test_top_bar_fits_every_width() {
            openOasis()
            const back = find(cv, "channelBack"), modes = find(cv, "channelModes")
            const over = (a, b) => {
                const p = a.mapToItem(cv, 0, 0), q = b.mapToItem(cv, 0, 0)
                return p.x < q.x + b.width && q.x < p.x + a.width && p.y < q.y + b.height && q.y < p.y + a.height
            }
            for (const w of [384, 450, 600, 900, 1400]) {
                rootItem.width = w; wait(20)
                verify(!over(back, modes), w + ": the strip over Back")
                const m = modes.mapToItem(cv, 0, 0)
                verify(m.x >= 0 && m.x + modes.width <= cv.width, w + ": the strip off the page")
            }
            rootItem.width = 1400
        }
    }
}
