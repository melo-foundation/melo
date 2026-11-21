import QtQuick
import QtTest
import "../../src/qml/views"
import "../../src/qml"
import "../../src/qml/components/subsfeed.js" as SF

// The Subscriptions page: its words and menus (subsfeed.js), and the real view
// over a stand-in store: rows, empty states, selection, play, mark seen, and a
// channel dragged into a group with the mouse.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_subsfeed.qml
Item {
    id: rootItem
    width: 1000; height: 600

    readonly property string c1: "UC" + "1".padStart(22, "x")
    readonly property string c2: "UC" + "2".padStart(22, "x")

    ListModel { id: sideModel }
    ListModel { id: itemModel }
    ListModel { id: feedModel }

    QtObject {
        id: reader
        property var sidebar: sideModel
        property var items: itemModel
        property string selection: "all"
        property string filter: "all"
        property string sort: "newest"
        property string selectionLabel: "All"
        property int newTotal: 2
        property int newInSelection: 2
        property var groups: [{ id: "g1", name: "Music", channels: [] }]
        property var calls: []
        function log(s) { calls = calls.concat([s]) }
        function newIn(k) { return k === "all" ? 2 : 0 }
        function select(k) { log("select " + k); selection = k }
        function setFilter(f) { log("filter " + f); filter = f }
        function setSort(s) { log("sort " + s); sort = s }
        function markSelectionSeen() { log("markSelectionSeen") }
        function markSeenIn(k) { log("markSeenIn " + k) }
        function markSeen(v) { log("markSeen " + v) }
        function isNew(v) { return false }
        function addToGroup(g, c) { log("add " + g + " " + c); return true }
        function removeFromGroup(g, c) { log("remove " + g + " " + c) }
        function groupsOf(c) { return c === rootItem.c1 ? ["g1"] : [] }
        function moveGroup(g, i) { log("move " + g + " " + i) }
        function deleteGroup(g) { log("delete " + g) }
        function createGroup(n) { log("create " + n); return "g2" }
        function renameGroup(g, n) { return true }
        function newTracks(k) { return [{ id: "new1" }] }
        function shownTracks(i) { return [{ id: "from" + i }] }
        function playAllTracks(k) { log("playAll " + k); return [{ id: "all:" + k }] }
        function groupAt(g) { return g === "g1" ? 0 : g === "g2" ? 1 : -1 }
        function setGroupOpen(g, on) {
            log((on ? "open " : "close ") + g)
            for (let i = 0; i < sideModel.count; i++) if (sideModel.get(i).groupId === g && sideModel.get(i).kind === "group") sideModel.setProperty(i, "expanded", on)
        }
        function trackOf(r) { return { id: r.videoId } }
    }
    QtObject {
        id: store
        property var reader: reader
        property var feed: feedModel
        property int count: 2
        property bool signedIn: false
        property bool refreshing: false
        property bool outage: false
        property int failedCount: 0
        property int notLoaded: 0
        property double updatedAt: 0
        property var unsubscribed: []
        property var refreshes: []
        function refreshFeed(f) { refreshes = refreshes.concat([f]) }
        function isSubscribed(id) { return false }
        function subscribe(c) {}
        function unsubscribe(c) { unsubscribed = unsubscribed.concat([c.id]) }
    }
    QtObject {
        id: player
        property var played: []
        property var queued: []
        function playQueue(ts, i) { played = ts }
        function addToQueue(ts) { queued = ts }
    }

    QtObject {
        id: menu
        property var acts: []
        function open(x, y, a) { acts = a }
    }

    // the ui settings, as SettingsStore has them
    QtObject {
        id: prefs
        property var ui: ({})
        signal changed()
        function uiGet(k, f) { return ui[k] !== undefined ? ui[k] : f }
        function uiSet(k, v) { const u = Object.assign({}, ui); u[k] = v; ui = u; changed() }
    }

    Component {
        id: svC
        SubscriptionsView { width: 1000; height: 600; subs: store; player: player; nav: null; contextMenu: menu; settings: prefs }
    }

    SubscriptionsView { id: sv; anchors.fill: parent; subs: store; player: player; nav: null; contextMenu: menu; settings: prefs
                        rpc: (m, p, cb) => { if (cb) cb({ ok: true, result: {} }) } }

    function row(key, kind, label, count, extra) {
        return Object.assign({ key: key, kind: kind, label: label, avatar: "", count: count,
                               channelId: "", groupId: "", origin: "", hidden: false, expanded: false }, extra || {})
    }
    function fill() {
        sideModel.clear()
        sideModel.append(row("all", "all", "All", 2))
        sideModel.append(row("head:groups", "head", "Groups", 0))
        sideModel.append(row("g:g1", "group", "Music", 0, { groupId: "g1" }))
        sideModel.append(row("head:channels", "head", "Channels", 2))
        sideModel.append(row("c:" + c1, "channel", "Oasis", 2, { channelId: c1, origin: "melo" }))
        sideModel.append(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "every" }))
        itemModel.clear()
        const base = { channel: "Oasis", channelId: c1, subscriptionId: c1, origin: "melo", thumbnail: "",
                       duration: 290, approximate: false, views: "", short: false, live: false,
                       upcoming: false, membersOnly: false }
        itemModel.append(Object.assign({}, base, { videoId: "aaaaaaaaaa1", title: "One", publishedAt: Date.now() - 3600000, isNew: true }))
        itemModel.append(Object.assign({}, base, { videoId: "aaaaaaaaaa2", title: "Two", publishedAt: Date.now() - 86400000, isNew: false, short: true }))
        feedModel.clear()
        feedModel.append({ videoId: "x" })
    }

    // the live one: a pooled delegate keeps its name while it waits, hidden
    function find(item, name) {
        if (item.objectName === name && (item.visible || name === "subsGhost" || name === "subsEmptyText"
                                         || name === "subsSidebar" || name === "subsPicker" || name === "subsPaneToggle")) return item
        for (let i = 0; i < item.children.length; i++) {
            const f = find(item.children[i], name)
            if (f) return f
        }
        return null
    }

    TestCase {
        name: "SubsFeed"
        when: windowShown

        function init() { fill(); reader.calls = []; store.count = 2; player.played = []; player.queued = []; prefs.ui = ({}); sv.readFold(); wait(50) }

        // switching to the tab shows Videos, whatever was picked last
        function test_opens_on_videos() {
            reader.filter = "all"
            sv.visible = false
            sv.visible = true
            compare(reader.filter, "videos")
            reader.filter = "shorts"
            sv.visible = false
            sv.visible = true
            compare(reader.filter, "videos")
        }

        function test_age_and_duration() {
            const now = 1800000000000
            compare(SF.age(now - 5 * 60000, now), "5m")
            compare(SF.age(now - 3 * 3600000, now), "3h")
            compare(SF.age(now - 2 * 86400000, now), "2d")
            compare(SF.age(now - 15 * 86400000, now), "2w")
            compare(SF.age(now - 70 * 86400000, now), "2mo")
            compare(SF.age(0, now), "")
            compare(SF.duration(290), "4:50")
            compare(SF.duration(3725), "1:02:05")
            compare(SF.marks({ live: true, short: true }), ["Live", "Short"])
            compare(SF.marks({ upcoming: true, live: true }), ["Upcoming"])
        }

        function labels(acts) { return acts.map((a) => a.label) }
        function ctx(signedIn, nav) {
            return { reader: reader, subs: store, nav: nav, signedIn: signedIn, rpc: (m, p) => reader.log(m + " " + JSON.stringify(p)),
                     play: (ts) => player.playQueue(ts, 0), newGroup: () => reader.log("newGroup"), rename: () => {} }
        }

        function test_channel_menu_by_origin() {
            const local = SF.channelActs(row("c:" + c1, "channel", "Oasis", 2, { channelId: c1, origin: "melo" }), ctx(false, null))
            compare(labels(local), ["Play all", "Shuffle all", "Play all new", "Mark all seen", "Music", "New group…", "Move to every account", "Unsubscribe"])
            verify(local[4].check === true)
            local[0].act()
            compare(player.played[0].id, "all:c:" + c1)
            const every = SF.channelActs(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "every" }), ctx(false, { available: true }))
            compare(labels(every), ["Play all", "Shuffle all", "Go to channel", "Music", "New group…", "Move to this account", "Unsubscribe"])
            verify(every[3].check === false)
            const yt = SF.channelActs(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "youtube" }), ctx(true, null))
            compare(labels(yt), ["Play all", "Shuffle all", "Music", "New group…", "Hide", "Unsubscribe"])
            const hidden = SF.channelActs(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "youtube", hidden: true }), ctx(true, null))
            verify(labels(hidden).indexOf("Unhide") >= 0)
            // a group entry toggles membership
            every[3].act()
            compare(reader.calls[reader.calls.length - 1], "add g1 " + c2)
            local[4].act()
            compare(reader.calls[reader.calls.length - 1], "remove g1 " + c1)
            // moving to every account adds there and removes here
            local[6].act()
            verify(reader.calls[reader.calls.length - 2].indexOf("subs/add") === 0)
            verify(reader.calls[reader.calls.length - 2].indexOf("\"scope\":\"every\"") > 0)
            verify(reader.calls[reader.calls.length - 1].indexOf("subs/remove") === 0)
            local[7].act()
            compare(store.unsubscribed[store.unsubscribed.length - 1], c1)
        }

        // Go to channel, from the row's menu and from the header of a selected channel
        function test_go_to_channel() {
            const opened = []
            const nav = { available: true, openCreator: (r) => opened.push(r) }
            const acts = SF.channelActs(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "every" }), ctx(false, nav))
            acts[2].act()
            compare(opened[0].id, c2)
            compare(opened[0].name, "NASA")
            sv.nav = nav
            verify(!find(sv, "goToChannel"))
            reader.selection = "c:" + c1
            reader.selectionLabel = "Oasis"
            wait(20)
            mouseClick(find(sv, "goToChannel"))
            compare(opened[1].id, c1)
            compare(opened[1].name, "Oasis")
            reader.selection = "all"
            reader.selectionLabel = "All"
            sv.nav = null
        }

        // a channel row's menu copies its link and opens it in the browser
        function test_channel_links_in_the_menu() {
            const copied = [], opened = []
            const c = Object.assign(ctx(false, { available: true }), { copy: (t) => copied.push(t), openUrl: (u) => opened.push(u) })
            const acts = SF.channelActs(row("c:" + c2, "channel", "NASA", 0, { channelId: c2, origin: "every" }), c)
            const labels = acts.map((a) => a.label)
            compare(labels.slice(2, 5), ["Go to channel", "Copy link", "Open in browser"])
            acts[3].act(); acts[4].act()
            compare(copied, ["https://www.youtube.com/channel/" + c2])
            compare(opened, ["https://www.youtube.com/channel/" + c2])
        }

        function test_group_menu() {
            reader.groups = [{ id: "g1", name: "Music" }, { id: "g2", name: "Talk" }]
            compare(labels(SF.groupActs(row("g:g1", "group", "Music", 0, { groupId: "g1" }), 0, ctx(false, null))),
                    ["Play all", "Shuffle all", "Show channels", "Rename…", "Move down", "Delete"])
            compare(labels(SF.groupActs(row("g:g2", "group", "Talk", 3, { groupId: "g2", expanded: true }), 1, ctx(false, null))),
                    ["Play all", "Shuffle all", "Play all new", "Mark all seen", "Hide channels", "Rename…", "Move up", "Delete"])
            compare(labels(SF.allActs(row("all", "all", "All", 0), ctx(false, null))), ["Play all", "Shuffle all"])
            compare(labels(SF.allActs(row("all", "all", "All", 2), ctx(false, null))), ["Play all", "Shuffle all", "Play all new", "Mark all seen"])
            reader.groups = [{ id: "g1", name: "Music", channels: [] }]
        }

        function test_rows_and_selection() {
            wait(50)
            const side = find(sv, "subsSidebar")
            verify(side)
            tryCompare(side, "count", 6)
            const oasis = find(sv, "side:c:" + c1)
            verify(oasis)
            mouseClick(oasis)
            compare(reader.selection, "c:" + c1)
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const dots = []
            ;(function walk(it) { if (it.objectName === "newDot" && it.visible) dots.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(items)
            compare(dots.length, 1)
            reader.selection = "all"
        }

        // a click anywhere on a group's row opens or closes it, as well as choosing it
        function test_a_group_row_click_toggles_it() {
            const g = find(sv, "side:g:g1")
            verify(g)
            mouseClick(g, g.width / 2, g.height / 2)
            compare(reader.selection, "g:g1")
            verify(reader.calls.indexOf("open g1") >= 0)
            mouseClick(g, g.width / 2, g.height / 2)
            verify(reader.calls.indexOf("close g1") >= 0)
            reader.selection = "all"
        }

        function actOf(label) {
            for (const a of menu.acts) if (a.label === label) return a
            return null
        }
        // Play All is one button with the Library's menu; New Only while something is new
        function test_play_all_menu() {
            menu.acts = []
            tryVerify(() => find(sv, "playAll") && find(sv, "playAll").visible)
            compare(find(sv, "playAll").label, "Play All")
            verify(!find(sv, "shuffleAll"))
            verify(!find(sv, "playAllNew"))
            mouseClick(find(sv, "playAll"))
            compare(menu.acts.map((a) => a.label), ["In Order", "Shuffle", "New Only"])
            actOf("In Order").act()
            compare(player.played.map((t) => t.id), ["all:all"])
            player.played = []
            actOf("Shuffle").act()
            compare(player.played.map((t) => t.id), ["all:all"])
            player.played = []
            actOf("New Only").act()
            compare(player.played.map((t) => t.id), ["new1"])
        }
        function test_play_all_menu_without_new() {
            reader.selection = "c:" + c2
            tryCompare(sv, "selNew", 0)
            mouseClick(find(sv, "playAll"))
            compare(menu.acts.map((a) => a.label), ["In Order", "Shuffle"])
            reader.selection = "all"
        }

        function test_play_and_mark() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const first = items.itemAtIndex(0)
            mouseClick(first, 40, first.height / 2)
            compare(player.played[0].id, "from0")
            mouseClick(find(sv, "markAllSeen"))
            verify(reader.calls.indexOf("markSelectionSeen") >= 0)
            mouseClick(find(sv, "filter:shorts"))
            compare(reader.filter, "shorts")
            mouseClick(find(sv, "sort:oldest"))
            compare(reader.sort, "oldest")
            reader.filter = "all"; reader.sort = "newest"
        }

        // the queue button queues; it does not play the row under it
        function test_queue_button() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const first = items.itemAtIndex(0)
            mouseMove(first, 60, first.height / 2)
            const q = find(first, "queueRow")
            verify(q)
            mouseClick(q)
            compare(player.queued[0].id, "aaaaaaaaaa1")
            compare(player.played.length, 0)
            verify(reader.calls.indexOf("markSeen aaaaaaaaaa1") >= 0)
        }

        function test_drag_channel_into_group() {
            const from = find(sv, "side:c:" + c2)
            const to = find(sv, "side:g:g1")
            verify(from && to)
            const a = from.mapToItem(rootItem, 60, from.height / 2)
            const b = to.mapToItem(rootItem, 60, to.height / 2)
            mousePress(rootItem, a.x, a.y)
            for (let i = 1; i <= 12; i++) {
                mouseMove(rootItem, a.x, a.y + (b.y - a.y) * i / 12)
                wait(16)
            }
            verify(find(sv, "subsGhost").visible)
            mouseRelease(rootItem, b.x, b.y)
            verify(reader.calls.indexOf("add g1 " + c2) >= 0, reader.calls.join(", "))
            verify(!find(sv, "subsGhost").visible)
        }

        // a feed row rests on the row face, as a Library row does; nothing is built unset
        function test_rows_rest_on_the_row_face() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const first = items.itemAtIndex(0), second = items.itemAtIndex(1)
            compare(first.themeScope, "row")
            const faceOf = (r) => { for (const c of r.children) if (c.objectName === "rowFace") return c; return null }
            compare(faceOf(first), null)
            const before = Object.assign({}, Theme.p)
            Theme.p.row = "#204060"; Theme.p.rowAlt = "#305070"; Theme.pChanged()
            tryVerify(() => faceOf(first) !== null, 1000)
            compare(findChild(faceOf(first), "rowFaceGround").color, Qt.color("#204060"))
            compare(findChild(faceOf(second), "rowFaceGround").color, Qt.color("#305070"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged()
            tryVerify(() => faceOf(first) === null, 1000)
        }

        // a mark is a framed button face until the theme sets a mark or a badge; the new
        // upload's dot is the accent until the theme sets newDot
        function test_marks_and_the_new_dot() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const box = find(items.itemAtIndex(1), "marks"), dot = find(items.itemAtIndex(0), "newDot")
            verify(box && dot)
            compare(box.text, "Short")
            compare(box.role, "button")
            compare(box.borderWidth, 1)
            compare(box.children.find(c => c.ink !== undefined).ink, "textDim")
            compare(dot.color, Theme.accent)
            const before = Object.assign({}, Theme.p)
            Theme.p.badge = "#050404"; Theme.p.badgeInk = "#ffb444"; Theme.p.newDot = "#00ff00"
            Theme.pChanged(); wait(20)
            compare(box.role, "mark")
            compare(box.color, Qt.color("#050404"), "a mark follows the badge")
            compare(box.borderWidth, 0)
            compare(box.children[box.children.length - 1].color, Qt.color("#ffb444"))
            compare(dot.color, Qt.color("#00ff00"))
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged(); wait(20)
            compare(box.role, "button")
        }

        // compact rows are one line; the grid shows the same uploads as cards
        function test_layouts() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            const listH = items.itemAtIndex(0).height
            sv.layout = "compact"
            tryVerify(() => items.itemAtIndex(0).height < listH, 1000)
            sv.layout = "grid"
            verify(!find(sv, "subsItems"))
            const cards = find(sv, "subsCards")
            verify(cards)
            tryCompare(cards, "count", 2)
            const dots = []
            ;(function walk(it) { if (it.objectName === "newDot" && it.visible) dots.push(it); for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(cards)
            compare(dots.length, 1)
            let asked = ""
            const f = (m) => asked = m
            sv.changeLayout.connect(f)
            mouseClick(find(sv, "layout-list"))
            compare(asked, "list")
            sv.changeLayout.disconnect(f)
            sv.layout = "list"
        }

        // a hidden page keeps its layout: a card that moved would decode its picture again on every show
        function test_hidden_page_keeps_its_layout() {
            sv.layout = "grid"
            const cards = find(sv, "subsCards")
            tryCompare(cards, "count", 2)
            const head = find(sv, "pageHeader")
            const was = [cards.width, cards.cellWidth, cards.cellHeight, head.height]
            try {
                sv.visible = false
                compare([cards.width, cards.cellWidth, cards.cellHeight, head.height], was)
                sv.visible = true
                compare([cards.width, cards.cellWidth, cards.cellHeight, head.height], was)
            } finally { sv.visible = true; sv.layout = "list" }
        }

        // compact titles laid out while the page is hidden show without a binding loop, sized to their run
        function test_compact_titles_without_a_binding_loop() {
            failOnWarning(/Binding loop/)
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            sv.visible = false
            sv.layout = "compact"
            itemModel.setProperty(0, "title", "A much longer title than the row had before it was hidden")
            itemModel.setProperty(1, "title", "Two again")
            wait(30)
            sv.visible = true
            wait(50)
            let short = null
            ;(function walk(it) { if (!short && it.text === "Two again" && it.elide !== undefined) short = it; for (let i = 0; i < it.children.length; i++) walk(it.children[i]) })(items)
            verify(short !== null, "the short title")
            verify(Math.abs(short.width - short.implicitWidth) <= 1, short.width + " vs " + short.implicitWidth)
            sv.layout = "list"
        }
        function test_empty_states() {
            const empty = find(sv, "subsEmptyText")
            itemModel.clear()
            tryCompare(empty.parent, "visible", true)
            compare(empty.text, "Nothing here")
            store.count = 0
            compare(empty.text, "No subscriptions")
            store.count = 2
            feedModel.clear()
            store.refreshing = true
            compare(empty.text, "Loading…")
            store.refreshing = false
            compare(empty.text, "No uploads")
        }

        // Home's round ↻: a forced refresh, off while one runs
        function test_refresh_button() {
            const b = find(sv, "refresh")
            verify(b)
            compare(b.label, "↻")
            verify(b.width >= b.height)
            store.refreshes = []
            mouseClick(b)
            compare(store.refreshes, [true])
            store.refreshing = true
            verify(!b.enabled)
            compare(b.label, "↻")
            store.refreshing = false
            verify(b.enabled)
        }

        // Play All in the header plays the selection as shown
        function test_play_all() {
            const items = find(sv, "subsItems")
            tryCompare(items, "count", 2)
            mouseClick(find(sv, "playAll"))
            actOf("In Order").act()
            compare(player.played[0].id, "all:all")
            const b = find(sv, "playAll")
            itemModel.clear()
            tryVerify(() => !b.visible, 1000)
        }

        // a group's chevron shows its channels under it; a member row is a channel
        function test_group_members() {
            const g = find(sv, "side:g:g1")
            verify(g)
            mouseClick(g, Theme.gap(6), g.height / 2)
            verify(reader.calls.indexOf("open g1") >= 0, reader.calls.join(", "))
            compare(reader.selection, "all")
            tryVerify(() => find(g, "groupOpen").rotation > 0, 1000)
            sideModel.insert(3, row("c:" + c1, "member", "Oasis", 2, { channelId: c1, groupId: "g1", origin: "melo" }))
            wait(20)
            const side = find(sv, "subsSidebar")
            const m = side.itemAtIndex(3)
            verify(m)
            mouseClick(m)
            compare(reader.selection, "c:" + c1)
            reader.selection = "all"
            mouseClick(g, Theme.gap(6), g.height / 2)
            verify(reader.calls.indexOf("close g1") >= 0, reader.calls.join(", "))
        }

        function test_narrow_folds_the_pane() {
            sv.anchors.fill = undefined
            sv.width = 500; sv.height = 600
            verify(find(sv, "subsPicker").visible)
            verify(!find(sv, "subsSidebar").parent.visible)
            sv.anchors.fill = rootItem
            verify(!find(sv, "subsPicker").visible)
        }

        // the sidebar button folds the pane into the narrow layout at any width
        function test_fold_by_hand() {
            const head = find(sv, "pageHeader"), h = head.height
            const toggle = find(sv, "subsPaneToggle")
            verify(toggle.visible)
            verify(toggle.height <= h)
            mouseClick(toggle)
            verify(find(sv, "subsPicker").visible)
            verify(find(sv, "addChannelNarrow"))
            verify(!find(sv, "subsSidebar").parent.visible)
            verify(!find(sv, "subsTitle"))
            compare(prefs.ui.subsPaneFolded, true)
            compare(head.height, h)
            mouseClick(toggle)
            verify(!find(sv, "subsPicker").visible)
            verify(find(sv, "subsSidebar").parent.visible)
            verify(find(sv, "subsTitle"))
            compare(prefs.ui.subsPaneFolded, false)
            compare(head.height, h)
        }

        // a new page opens folded when it was left folded
        function test_fold_is_remembered() {
            prefs.uiSet("subsPaneFolded", true)
            verify(find(sv, "subsPicker").visible)
            const other = createTemporaryObject(svC, rootItem)
            verify(other.paneFolded)
            verify(find(other, "subsPicker").visible)
            verify(!find(other, "subsSidebar").parent.visible)
            prefs.uiSet("subsPaneFolded", false)
            verify(find(sv, "subsSidebar").parent.visible)
        }

        // too narrow, the pane stays folded and the button goes; the choice is kept
        function test_narrow_stays_folded() {
            sv.anchors.fill = undefined
            sv.width = 500; sv.height = 600
            verify(!find(sv, "subsPaneToggle").visible)
            verify(find(sv, "subsPicker").visible)
            verify(!find(sv, "subsSidebar").parent.visible)
            compare(prefs.ui.subsPaneFolded, undefined)
            sv.anchors.fill = rootItem
            verify(find(sv, "subsPaneToggle").visible)
            verify(find(sv, "subsSidebar").parent.visible)
        }
    

        // every width from the window's least up: the tool rows hold inside the page, nothing
        // over anything; what does not fit folds into ⋯, whose menu offers it
        function test_tool_rows_fit_every_width() {
            sv.anchors.fill = undefined
            sv.height = 600
            const shown = (it) => it.visible && it.width > 0
            const overlap = (a, b) => {
                const p = a.mapToItem(sv, 0, 0), q = b.mapToItem(sv, 0, 0)
                return p.x < q.x + b.width - 0.5 && q.x < p.x + a.width - 0.5 && p.y < q.y + b.height - 0.5 && q.y < p.y + a.height - 0.5
            }
            for (const w of [384, 450, 520, 600, 700, 820, 1000, 1400, 2400, 3840]) {
                sv.width = w; wait(20)
                const head = find(sv, "pageHeader")
                const kids = []
                const walk = (it) => { for (const c of it.children) { if (!shown(c)) continue; const leaf = !!c.objectName || !!c.themeScope || c.label !== undefined || c.text !== undefined; if (!leaf && c.children.length) walk(c); else if (leaf) kids.push(c) } }
                walk(head)
                for (const k of kids) {
                    const p = k.mapToItem(sv, 0, 0)
                    verify(p.x >= -0.5 && p.x + k.width <= sv.width + 0.5, w + ": " + (k.objectName || k.label) + " at " + p.x + "+" + k.width)
                }
                for (let i = 0; i < kids.length; i++)
                    for (let j = i + 1; j < kids.length; j++)
                        verify(!overlap(kids[i], kids[j]), w + ": " + (kids[i].objectName || kids[i].label) + " over " + (kids[j].objectName || kids[j].label))
                const filters = find(sv, "subsFilters"), sorts = find(sv, "sort:newest").parent
                verify(!overlap(filters, sorts), w + ": sort over the filters")
                const more = find(sv, "subsOverflow")
                if (w >= 1400) verify(!more, w + ": nothing folded")
                if (w === 384) verify(more, "the least width folds something")
                if (more) {
                    mouseClick(more)
                    verify(menu.acts.some((a) => a.label === "Mark all seen"), w + ": folded actions in the menu")
                }
            }
            sv.anchors.fill = rootItem
        }
    }
}
