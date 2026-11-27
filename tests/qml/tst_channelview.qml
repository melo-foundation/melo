import QtQuick
import QtTest
import "../../src/qml/views"
import "../../src/qml"
import "../../src/qml/components"

// The channel view over a stand-in sidecar: Page and Discography share one
// header, Back walks opened creators, a failed page says so.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_channelview.qml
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

        // grid: songs as rows, the rest as cards; list and compact: every shelf as rows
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
            // the toggle in the top bar asks for the shared setting
            let asked = ""
            const f = (m) => asked = m
            cv.changeLayout.connect(f)
            mouseClick(find(cv, "layout-grid"))
            compare(asked, "grid")
            cv.changeLayout.disconnect(f)
            // Discography: rows in list and compact, cards in the grid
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

        // a similar artist lights its circle on hover and on focus, with no card behind it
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

        // songs go to two columns at the width the card shelves gain their fifth column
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

        // plays only where the row has room for them; the length always
        function test_plays_leave_narrow_rows() {
            const row = rowComp.createObject(rootItem, { width: Theme.sp(500), plays: "2.2B plays", duration: 393, title: "Careless Whisper" })
            verify(!row.roomForPlays)
            row.width = Theme.sp(700)
            verify(row.roomForPlays)
            row.destroy()
        }

        // album art shows square inside the row's 16:9 slot; a video frame fills it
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

        // wide, the top ten's slots hold from skeleton to page to ten: nothing moves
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

        // the header's ⋯ asks for the channel's link menu
        function test_header_link_menu() {
            openOasis()
            let asked = null
            const f = (c, x, y) => asked = c
            cv.linkMenu.connect(f)
            mouseClick(find(cv, "channelMore"))
            compare(asked.id, rootItem.oac)
            cv.linkMenu.disconnect(f)
        }

        // a channel's links take the link ink, highlight's until set; a song's E is a mark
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

        // a video with no channel id: its channel is found, then its page opens as any other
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
            rootItem.calls[0].cb({ ok: false, error: "no page for that" })
            compare(cv.error, "no page for that")
            verify(!find(cv, "channelPage"))
        }
    

        // from the window's least width up, Back, the Page / Discography strip and the layout never
        // overlap or leave the page: too narrow for one line, the strip goes under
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
