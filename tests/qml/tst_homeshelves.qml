import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

Item {
    id: root
    width: 900; height: 600

    HomeView { id: hv; anchors.fill: parent; layout: "grid" }
    LibraryView { id: lv; width: 900; height: 600; visible: false }
    SignalSpy { id: opened; target: hv; signalName: "openPlaylist" }

    TestCase {
        name: "HomeShelves"
        when: windowShown
        property var before: ({})
        function initTestCase() {
            const song = (i) => ({ kind: "song", title: "Song " + i, channel: "A", thumbnail: "", videoId: "v" + i })
            const album = (i) => ({ kind: "album", title: "Album " + i, channel: "A", thumbnail: "", browseId: "b" + i })
            hv.sections = [{ title: "Quick picks", items: [song(1), song(2), song(3)] },
                           { title: "Albums", items: [album(1), album(2)] }]
            wait(50)
        }
        function init() { before = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }
        function all(test) {
            const out = []
            ;(function walk(it) { if (test(it)) out.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(hv)
            return out
        }
        function part(it, name) { for (const c of it.children) if (c.objectName === name) return c; return null }
        function rows() { return all((it) => it.song === true) }
        function cards() { return all((it) => it.artIn !== undefined && it.themeScope === "card") }

        function test_chips_and_sort_words_carry_their_scope() {
            hv.applyChips([{ text: "Relax", token: "t1" }, { text: "Focus", token: "t2" }])
            wait(20)
            const chips = all((it) => it.label === "Relax" && it.style !== undefined)
            compare(chips.length, 1)
            Theme.p.button = "#202020"; Theme.p["tabFace@home.chips"] = "#00ff00"; Theme.p["@scoped"] = true
            Theme.pChanged(); Theme.invalidateRoles(); wait(20)
            compare(Theme.scoped("tabFace", chips[0]), "tabFace@home.chips")
            const sorts = []
            ;(function walk(it) { if (it.key === "title" && it.name === "Title") sorts.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(lv)
            compare(sorts.length, 1)
            verify(Theme.scopesOf(sorts[0]).indexOf("library.sort") >= 0, Theme.scopesOf(sorts[0]).join(" "))
            const tracks = all((it) => it.strip !== undefined && it.themeScope !== undefined)
            compare(tracks.map((t) => t.themeScope), ["home.chipTrack"])
        }

        function test_song_rows_rest_on_the_row_face() {
            const rs = rows()
            compare(rs.length, 3)
            compare(rs[0].themeScope, "row")
            compare(part(rs[0], "rowFace"), null, "nothing built unset")
            Theme.p.row = "#204060"; Theme.p.rowAlt = "#305070"; Theme.pChanged()
            tryVerify(() => part(rs[0], "rowFace") !== null, 1000)
            compare(findChild(part(rs[0], "rowFace"), "rowFaceGround").color, Qt.color("#204060"))
            compare(findChild(part(rs[1], "rowFace"), "rowFaceGround").color, Qt.color("#305070"))
        }

        function test_shelf_cards_carry_the_card_scope() {
            const cs = cards()
            compare(cs.length, 2)
            const c = cs[0]
            compare(c.role, "card")
            compare(part(c, "cardEdge"), null, "no edge unset")
            Theme.p.card = "#101010"; Theme.p.hover = "#202020"
            Theme.p["hover@card"] = "#303030"; Theme.p["card::edge"] = "#ff0000"
            Theme.p["@scoped"] = true; Theme.p["@parts"] = true
            Theme.pChanged(); Theme.invalidateRoles(); wait(20)
            tryVerify(() => part(c, "cardEdge") !== null, 1000)
            compare(part(c, "cardEdge").border.color, Qt.color("#ff0000"))
            c.role = "hover"; wait(20)
            compare(c.color, Qt.color("#303030"), "the cards' hover, not the page's")
        }

        function test_strapline_shows_only_when_the_shelf_has_one() {
            const keep = hv.sections
            let page = all((it) => it.objectName === "shelfStrapline")[0]
            while (page.parent !== hv) page = page.parent
            page.visible = true
            try {
            const lines = () => all((it) => it.objectName === "shelfStrapline")
            compare(lines().length, 2)
            verify(lines().every((l) => !l.visible), "no shelf here has a strapline")
            compare(all((it) => it.text === "YouTube Music").length, 0)
            const song = (i) => ({ kind: "song", title: "Song " + i, channel: "A", thumbnail: "", videoId: "v" + i })
            hv.sections = [{ title: "Springtime", strapline: "FEEL THE WARMTH", items: [song(1)] },
                           { title: "Quick picks", items: [song(2)] }]
            wait(50)
            const ls = lines()
            compare(ls.length, 2)
            verify(ls[0].visible)
            compare(ls[0].text, "FEEL THE WARMTH")
            const title = all((it) => it.text === "Springtime")[0]
            verify(ls[0].mapToItem(hv, 0, 0).y < title.mapToItem(hv, 0, 0).y, "over the title")
            verify(!ls[1].visible)
            } finally {
                page.visible = Qt.binding(() => hv.ytMusic)
                hv.sections = keep
                wait(50)
            }
        }

        function test_podcast_shelf_is_episode_rows() {
            const keep = hv.sections
            try {
            const ep = (i, progress) => ({ kind: "episode", videoId: "e" + i, playlistId: "", title: "Episode " + i,
                                           channel: "The Show", description: "1K views • Oct 20 • 1 hr 8 min",
                                           snippet: "What it is about", thumbnail: "", duration: 4080,
                                           progress: progress, showId: "PLshow" })
            hv.sections = [{ title: "History", items: [ep(1, 0), ep(2, 40)] }]
            wait(50)
            const rs = all((it) => it.episode === true)
            compare(rs.length, 2, "rows, not cards, on the grid")
            compare(cards().length, 0)
            compare(rs[0].sub, "The Show")
            const lines = all((it) => it.text === "1K views • Oct 20 • 1 hr 8 min" || it.text === "What it is about")
            compare(lines.length, 4)
            const art = all((it) => it.shimmer !== undefined && it.parent === rs[0])[0]
            fuzzyCompare(art.width / art.height, 16 / 9, 0.02)
            const bar = findChild(rs[1], "episodeProgress")
            fuzzyCompare(bar.width, art.width * 0.4, 1)
            compare(findChild(rs[0], "episodeProgress").width, 0, "unplayed: no bar")

            let menu = null
            hv.trackMenu = (t, sx, sy, tail) => { menu = { t: t, tail: tail } }
            hv.homeItemMenu(rs[0].modelData, 0, 0)
            compare(menu.t.id, "e1")
            compare(menu.t.duration, 4080)
            compare(menu.tail.map((a) => a.label), ["Go to podcast"])
            opened.clear()
            menu.tail[0].act()
            compare(opened.count, 1)
            compare(opened.signalArguments[0][0], "PLshow")
            compare(opened.signalArguments[0][1], "The Show")
            } finally {
                hv.trackMenu = null
                hv.sections = keep
                wait(50)
            }
        }
        function test_a_song_takes_its_shown_names_in_place() {
            const keep = hv.sections
            const song = (i) => ({ kind: "song", title: "Song " + i, channel: "A", thumbnail: "", videoId: "v" + i, album: "Al" + i })
            const titles = () => all((it) => typeof it.text === "string" && /^(Song|Shown|Again) \d$/.test(it.text)).map((it) => it.text).filter((t, i, a) => a.indexOf(t) === i).sort().join(" ")
            try {
                hv.sections = [{ title: "Quick picks", items: [song(1), song(2)] },
                               { title: "Mixed", items: [song(3), { kind: "album", title: "Album 1", channel: "A", thumbnail: "", browseId: "b1" }] }]
                wait(50)
                compare(titles(), "Song 1 Song 2 Song 3")
                const row = rows()[0], card = cards()[0]
                const y = row.mapToItem(hv, 0, 0).y
                hv.rowPress("v2", true)
                hv.applyShown([{ id: "v1", shownTitle: "Shown 1", shownArtist: "B" }, { id: "v2", shownTitle: "Shown 2", shownArtist: "" },
                               { id: "v3", shownTitle: "Shown 3", shownArtist: "" }])
                wait(20)
                compare(titles(), "Shown 1 Shown 3 Song 2", "the pressed row waits")
                compare(rows()[0], row, "the same row")
                compare(cards()[0], card, "the same card")
                compare(row.mapToItem(hv, 0, 0).y, y, "the row stays where it is")
                compare(row.sub, "B · Al1")
                compare(hv.sections[0].items[0].title, "Song 1", "the item's own title stays")
                compare(hv.sections[0].items[0].shownTitle, "Shown 1")
                hv.rowPress("v2", false)
                compare(titles(), "Shown 1 Shown 2 Shown 3")
                hv.applyShown([{ id: "v1", shownTitle: "Again 1", shownArtist: "" }])
                wait(20)
                compare(titles(), "Shown 1 Shown 2 Shown 3", "the first stays")
                hv.handleBatch([{ id: "f1", title: "Feed 1", channel: "C" }], "")
                wait(20)
                const feed = hv.data.filter((it) => typeof it.get === "function" && typeof it.setProperty === "function"
                                             && it.count === 1 && it.get(0).vid === "f1")[0]
                verify(feed, "the feed's model")
                compare(feed.get(0).title, "Feed 1")
                hv.applyShown([{ id: "f1", shownTitle: "Feed shown", shownArtist: "FC" }])
                compare(feed.get(0).shownTitle, "Feed shown")
                compare(feed.get(0).title, "Feed 1")
                hv.applyShown([{ id: "f1", shownTitle: "Again", shownArtist: "" }])
                compare(feed.get(0).shownTitle, "Feed shown")
            } finally {
                hv.sections = keep
                wait(50)
            }
        }

        function test_home_title_and_its_rules() {
            const named = (n) => all(it => it.objectName === n)
            compare(named("homeTitle").length, 0)
            compare(named("pageHeaderRules").length, 0)
            const boxH = all(it => it.objectName === "pageHeader")[0].height
            Theme.ts.pageTitle = true; Theme.ts.pageHeaderRule = 3; Theme.tsChanged(); wait(30)
            const t = named("homeTitle")
            compare(t.length, 1)
            compare(t[0].text, "Home")
            const box = all(it => it.objectName === "pageHeader")[0]
            verify(box.height > boxH + t[0].height - 1, "the tool row moves down under the title")
            const r = named("pageHeaderRules")
            compare(r.length, 1)
            compare(r[0].children[0].border.width, 3)
            compare(r[0].children[1].y, r[0].children[0].height - 3, "one rule between the boxes")
            delete Theme.ts.pageTitle; delete Theme.ts.pageHeaderRule; Theme.tsChanged(); wait(30)
            compare(named("homeTitle").length, 0)
            compare(all(it => it.objectName === "pageHeader")[0].height, boxH)
        }
        function test_header_grid_boxes() {
            const named = (n) => all(it => it.objectName === n)
            Theme.ts.pageTitle = true; Theme.ts.pageHeaderRule = 3; Theme.ts.headerGrid = true; Theme.tsChanged(); wait(30)
            try {
                compare(Theme.gridRule, 3)
                const r = named("pageHeaderRules")
                compare(r.length, 1)
                const title = r[0].children[0], tools = r[0].children[1]
                compare(title.x, -3)
                compare(title.width, r[0].width + 6)
                compare(tools.y, title.height - 3, "the title's bottom rule is the tool row's top")
                const box = named("pageHeader")[0]
                compare(tools.y + tools.height, box.height)
            } finally {
                delete Theme.ts.pageTitle; delete Theme.ts.pageHeaderRule; delete Theme.ts.headerGrid; Theme.tsChanged(); wait(30)
            }
            compare(Theme.gridRule, 0)
            compare(named("pageHeaderRules").length, 0)
        }
    }
}
