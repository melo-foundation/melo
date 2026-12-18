import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

Item {
    id: top
    width: 700; height: 600

    QtObject {
        id: store
        property ListModel rows: ListModel {}
        property var profiles: ["guest:Default", "browser:firefox", "none"]
        property string profile: ""
        property bool more: false
        property bool loading: false
        property int moreAsked: 0
        property var removed: []
        function trackAt(i) { const r = rows.get(i); return { id: "v" + r.id, title: r.title, channel: r.artist } }
        function loadMore() { moreAsked++ }
        function remove(id) { removed = removed.concat([id]) }
    }
    property var played: []
    property var menus: []

    HistoryView {
        id: hv
        anchors.fill: parent
        store: store
        layout: "list"
        play: (t) => { top.played = top.played.concat([t]) }
        trackMenu: (t, sx, sy, extra) => { top.menus = top.menus.concat([{ t: t, extra: extra || [] }]) }
    }

    TestCase {
        name: "HistoryView"
        when: windowShown

        function row(id, group) {
            return { id: id, title: "Song " + id, artist: "Artist", source: "youtube", thumbnail: "", at: 0,
                     when: "12:00", group: group, profile: "none", songId: "song:" + id }
        }
        function fill(n, groupOf) {
            store.rows.clear()
            for (let i = 0; i < n; i++) store.rows.append(row(1000 - i, groupOf ? groupOf(i) : "Last week"))
        }
        function all(it, test, out) {
            out = out || []
            if (test(it)) out.push(it)
            for (const c of it.children) all(c, test, out)
            return out
        }
        property var firstRows: null
        function initTestCase() { firstRows = store.rows }
        function list() { return all(hv, (it) => it.objectName === "historyList")[0] }
        function settle() { wait(50) }

        function init() {
            if (store.rows !== firstRows) store.rows = firstRows
            hv.layout = "list"
            store.profile = ""
            store.more = false
            store.moreAsked = 0
            store.removed = []
            top.played = []
            top.menus = []
            fill(0)
            list().contentY = list().originY
            settle()
        }

        function test_groups_show_in_order() {
            const g = ["Today", "Today", "Yesterday", "Yesterday", "This week", "Last week", "November 2026", "November 2026"]
            fill(g.length, (i) => g[i])
            settle()
            const heads = all(list().contentItem, (it) => it.objectName === "historySection" && it.visible)
            heads.sort((a, b) => a.y - b.y)
            compare(heads.map((h) => h.label), ["Today", "Yesterday", "This week", "Last week", "November 2026"])
        }

        function test_click_plays_the_entry() {
            fill(5)
            settle()
            const it = list().itemAtIndex(1)
            verify(it !== null)
            mouseClick(it, it.width / 2, it.height / 2)
            compare(top.played.length, 1)
            compare(top.played[0].id, "v999")
        }

        function test_right_click_opens_the_track_menu() {
            fill(5)
            settle()
            const it = list().itemAtIndex(2)
            mouseClick(it, it.width / 2, it.height / 2, Qt.RightButton)
            compare(top.played.length, 0)
            compare(top.menus.length, 1)
            compare(top.menus[0].t.id, "v998")
            const rm = top.menus[0].extra.find((e) => e.label === "Remove from history")
            verify(rm !== undefined)
            rm.act()
            compare(store.removed, [998])
        }

        function test_filter_lists_every_profile() {
            const bar = all(hv, (it) => it.objectName === "historyProfiles")[0]
            verify(bar !== undefined)
            const chips = () => all(bar, (it) => it.label !== undefined && it.active !== undefined && it.visible)
                                .sort((a, b) => a.mapToItem(top, 0, 0).x - b.mapToItem(top, 0, 0).x)
            tryCompare(chips(), "length", 4)
            compare(chips().map((c) => c.label), ["All", "Default", "Firefox", "No account"])
            verify(chips()[0].active)
            mouseClick(chips()[2])
            compare(store.profile, "browser:firefox")
            verify(chips()[2].active)
            mouseClick(chips()[0])
            compare(store.profile, "")
        }

        function test_one_profile_shows_no_filter() {
            const bar = all(hv, (it) => it.objectName === "historyProfiles")[0]
            store.profiles = ["none"]
            verify(!bar.visible)
            store.profiles = ["guest:Default", "browser:firefox", "none"]
            verify(bar.visible)
        }

        function test_a_new_play_while_scrolled_keeps_rows_still_data() {
            return [{ tag: "same group", group: "Last week" }, { tag: "a new group", group: "Today" }]
        }
        function test_a_new_play_while_scrolled_keeps_rows_still(data) {
            fill(300)
            settle()
            const v = list()
            v.positionViewAtIndex(50, ListView.Beginning)
            v.contentY += 7
            settle()
            const probe = v.contentY + 20
            const at = v.indexAt(10, probe)
            verify(at > 40)
            const id = store.rows.get(at).id
            const y = v.itemAtIndex(at).mapToItem(top, 0, 0).y
            store.rows.insert(0, row(5000, data.group))
            settle()
            const it = v.itemAtIndex(at + 1)
            verify(it !== null)
            compare(store.rows.get(at + 1).id, id)
            compare(it.mapToItem(top, 0, 0).y, y)
        }

        function test_a_new_play_at_the_top_shows() {
            fill(30)
            settle()
            store.rows.insert(0, row(5000, "Last week"))
            settle()
            const v = list()
            const it = v.itemAtIndex(0)
            verify(it !== null)
            compare(store.rows.get(0).id, 5000)
            verify(it.y >= v.contentY && it.y + it.height <= v.contentY + v.height, "the new play is in view")
        }

        function test_reused_rows_are_drawn() {
            fill(300)
            settle()
            const v = list()
            for (let y = v.originY; y < v.contentHeight - v.height; y += 180) { v.contentY = y; wait(5) }
            for (let y = v.contentY; y > v.originY; y -= 180) { v.contentY = y; wait(5) }
            v.contentY = v.originY + 1200
            settle()
            let seen = 0
            for (let i = 0; i < v.count; i++) {
                const it = v.itemAtIndex(i)
                if (!it || it.y + it.height < v.contentY || it.y > v.contentY + v.height) continue
                seen++
                verify(it.visible && it.opacity === 1, "row " + i + " drawn")
            }
            verify(seen > 5)
        }

        function test_the_end_asks_for_more() {
            fill(60)
            store.more = true
            settle()
            const v = list()
            v.contentY = v.contentHeight + v.originY - v.height
            tryVerify(() => store.moreAsked > 0)
        }

        function test_a_profile_change_starts_at_the_top_and_asks_nothing_more() {
            fill(60)
            store.more = true
            settle()
            const v = list()
            v.contentY = v.originY + 1500
            settle()
            store.moreAsked = 0
            const bar = all(hv, (it) => it.objectName === "historyProfiles")[0]
            const chip = all(bar, (it) => it.label === "Firefox" && it.active !== undefined)[0]
            mouseClick(chip)
            compare(store.profile, "browser:firefox")
            store.loading = true
            settle()
            const page = Qt.createQmlObject("import QtQuick; ListModel {}", top)
            for (let i = 0; i < 60; i++) page.append(row(2000 - i, "Last week"))
            store.loading = false
            store.rows = page
            wait(200)
            compare(store.moreAsked, 0)
            compare(v.contentY, v.originY)
        }

        function anchored(change) {
            fill(300, (i) => i < 5 ? "Today" : (i < 10 ? "Yesterday" : "Last week"))
            settle()
            const v = list()
            v.positionViewAtIndex(50, ListView.Beginning)
            v.contentY += 7
            settle()
            const at = v.indexAt(10, v.contentY + 20)
            const id = store.rows.get(at).id
            const y = v.itemAtIndex(at).mapToItem(top, 0, 0).y
            const shift = change()
            settle()
            const it = v.itemAtIndex(at + shift)
            verify(it !== null)
            compare(store.rows.get(at + shift).id, id)
            compare(it.mapToItem(top, 0, 0).y, y)
        }
        function test_a_removal_above_keeps_rows_still() { anchored(() => { store.rows.remove(2); return -1 }) }
        function test_a_whole_group_removed_above_keeps_rows_still() {
            anchored(() => { for (let i = 0; i < 5; i++) store.rows.remove(0); return -5 })
        }
        function test_a_removal_and_a_new_play_above_keep_rows_still() {
            anchored(() => { store.rows.remove(3); store.rows.insert(0, row(7000, "Today")); return 0 })
        }
        function test_a_relabel_above_keeps_rows_still() {
            anchored(() => { for (let i = 0; i < 5; i++) store.rows.setProperty(i, "group", "Yesterday"); return 0 })
        }
        function test_two_new_plays_above_keep_rows_still() {
            anchored(() => { store.rows.insert(0, row(5001, "Today")); store.rows.insert(0, row(5002, "Today")); return 2 })
        }

        function test_a_new_group_at_the_top_shows_its_band() {
            fill(30)
            settle()
            const v = list()
            store.rows.insert(0, row(5000, "Today"))
            settle()
            const it = v.itemAtIndex(0)
            verify(it !== null)
            const band = all(v.contentItem, (x) => x.objectName === "historySection" && x.visible && x.label === "Today")[0]
            verify(band !== undefined)
            verify(band.mapToItem(v, 0, 0).y >= -1, "the band is in view")
            verify(it.y >= v.contentY && it.y + it.height <= v.contentY + v.height, "the new play is in view")
        }

        function test_compact_and_grid_layouts_are_lists() {
            fill(5)
            hv.layout = "grid"
            settle()
            verify(list().visible)
            verify(list().itemAtIndex(0) !== null)
            const full = list().itemAtIndex(0).height
            hv.layout = "compact"
            settle()
            verify(list().itemAtIndex(0).height < full)
        }

        function test_empty_shows_no_plays() {
            const note = () => all(hv, (it) => it.objectName === "historyEmpty")[0]
            verify(note() !== undefined)
            verify(note().visible)
            compare(note().text, "No plays")
            fill(3)
            settle()
            verify(!note().visible)
        }
    }
}
