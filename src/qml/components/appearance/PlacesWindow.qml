import QtQuick
import QtQuick.Window
import ".."
import "../.."
import "places.js" as Places
import "placenames.js" as Names
import "pick.js" as PickJs
import "reach.js" as Reach
import "elements.js" as E

// A tint's places (its ⋯ › Places…): search and Pick add one, the list holds every
// place it colours under where it shows, a row outlines its place, − hands it back.
MeloWindow {
    id: pw
    objectName: "placesWindow"
    title: "melo places"
    heading: pw.tintName
    themeScope: "settings"
    resizable: true
    flags: Qt.Dialog | Qt.FramelessWindowHint
    minimumWidth: Theme.sp(300)
    minimumHeight: Theme.sp(260)
    property var editor: null
    property string tintId: ""
    property string tintName: ""

    function openFor(t) {
        pw.tintId = String(t.id); pw.tintName = String(t.name)
        pw.chosen = ""
        if (!pw.visible) { width = Theme.sp(360); height = Theme.sp(520) }
        pw.build()
        openWindow()
        contentItem.forceActiveFocus()
    }
    onVisibleChanged: if (!visible) {
        ThemeEdit.placesOutline = []
        if (ThemeEdit.placesPick.length) { ThemeEdit.placesPick = ""; if (typeof PickBridge !== "undefined") PickBridge.active = false }
    }
    // the tint renamed or gone
    Connections {
        target: typeof ThemeBackend !== "undefined" ? ThemeBackend : null
        function onRevisionChanged() {
            if (!pw.visible) return
            const t = ThemeBackend.tints.find(x => String(x.id) === pw.tintId)
            if (!t) { pw.visible = false; return }
            pw.tintName = String(t.name)
            pw.build()
        }
    }

    // ---- the list ----
    // the rows: { head } a section, else { id, name, count, items, wins, sel, part, scope, chain, dim }
    property var rows: []
    function build() {
        const be = ThemeEdit.placesBackend
        if (!be || !pw.tintId.length) { pw.rows = []; return }
        const places = be.tintPlaces(pw.tintId) || []
        const keys = ({})
        for (const p of places) keys[String(p.key)] = true
        const recs = ({}), order = [], seenKeys = ({})
        for (const host of ThemeEdit.hosts) {
            if (host.editorOwned || !host.scene || host.win === pw) continue
            const hits = Places.walk(be, host.scene, keys, [host], 2000, ThemeEdit.placesMemo, (it) => Theme.scopeName(it))
            for (const h of hits) {
                if (!host.onScreen(h.item)) continue
                const el = PickJs.elementItem(h.item), elId = el ? PickJs.ownElement(el) : ""
                const elScope = h.chain.find(s => ThemeEdit.isElementScope(s)) || ""
                const area = Places.areaOf(h.chain)
                for (const p of h.parts) {
                    seenKeys[p.key] = true
                    // one row per name in an area: the play, pause and next buttons' controls together
                    const type = String(Theme.tree.type[p.sel] || "")
                    const name = Names.name(p.sel, ThemeEdit.nodeOf(p.sel), type,
                                            p.part === "edge" ? "edge" : type === "ink" || type === "line" ? "" : "face",
                                            elId.length ? E.labelOf(elId) : "")
                    const id = area + "|" + name
                    let r = recs[id]
                    if (!r) {
                        r = recs[id] = { id: id, key: p.key, name: name, area: area, subs: [], items: [], wins: [], dim: false }
                        order.push(id)
                    }
                    // where Remove hands it back: the element it is in, else its area
                    const sub = { sel: p.sel, part: p.part, scope: elScope || area, chain: h.chain }
                    if (!r.subs.some(x => x.sel === sub.sel && x.part === sub.part && x.scope === sub.scope)) r.subs.push(sub)
                    r.items.push(h.item); r.wins.push(host.win)
                }
            }
        }
        const groups = ({}), heads = []
        for (const id of order) {
            const r = recs[id]
            r.count = r.items.length
            const w = r.area.length ? Names.cap(Reach.scopeWords(r.area, ThemeEdit.labelsOf(r.items[0]))[0]) : "Everywhere"
            if (!groups[w]) { groups[w] = []; heads.push(w) }
            groups[w].push(r)
        }
        const off = []
        for (const p of places) {
            const k = String(p.key)
            if (seenKeys[k] || off.some(r => r.key === k)) continue
            const node = ThemeEdit.nodeOf(String(p.node)), type = String(Theme.tree.type[String(p.node)] || (node.indexOf("Ink") === 0 ? "ink" : node.indexOf("Line") === 0 ? "line" : "surface"))
            const where = p.scope.length ? Names.cap(Reach.scopeWords(String(p.scope), ({}))[0]) : "Everywhere"
            off.push({ id: k, key: k, subs: [{ sel: String(p.node), part: String(p.part), scope: String(p.scope), chain: [] }],
                       items: [], wins: [], dim: true, count: 0,
                       name: Names.name(String(p.node), node, type, p.part === "edge" ? "edge" : type === "ink" || type === "line" ? "" : "face", "") + " · " + where })
        }
        const out = []
        for (const h of heads) { out.push({ head: h }); for (const r of groups[h].sort((a, b) => a.name.localeCompare(b.name))) out.push(r) }
        if (off.length) { out.push({ head: "Not on screen" }); for (const r of off) out.push(r) }
        const sig = (rs) => rs.map(r => r.head !== undefined ? "#" + r.head : r.id + ":" + r.count + ":" + r.name).join("|")
        if (sig(out) !== sig(pw.rows)) pw.rows = out
        else pw.rows.forEach((r, i) => { if (r.items) { r.items = out[i].items; r.wins = out[i].wins } })
        pw.outline()
    }
    Connections { target: ThemeEdit; function onPlacesMemoChanged() { if (pw.visible) pw.build() } }
    Timer { interval: 1000; repeat: true; running: pw.visible; onTriggered: pw.build() }

    // the row hovered, and the one chosen; the hovered one is outlined, else the chosen
    property int hoverIndex: -1
    property string chosen: ""
    function rowById(id) { return pw.rows.find(r => r.id === id) || null }
    function outline() {
        if (!pw.visible) { ThemeEdit.placesOutline = []; return }
        const h = pw.hoverIndex >= 0 ? pw.rows[pw.hoverIndex] : null
        const r = h && h.items ? h : pw.rowById(pw.chosen)
        ThemeEdit.placesOutline = r && r.items ? r.items : []
    }
    onHoverIndexChanged: pw.outline()
    onChosenChanged: pw.outline()
    function choose(r) {
        if (!r || r.head !== undefined) return
        pw.chosen = r.id
        if (r.items.length) Places.reveal(r.items[0])
    }
    // the place back to the colour it had before the tint (ThemeBackend.releaseTintPlace)
    function remove(r) {
        for (const x of r.subs) ThemeEdit.placesBackend.releaseTintPlace(x.sel, x.scope, x.part, pw.tintId, x.chain)
        if (pw.chosen === r.id) pw.chosen = ""
        pw.hoverIndex = -1
        pw.build()
    }
    // the place picked in the editor, its rows beside the panel
    function edit(r) {
        if (!r.items.length) return
        ThemeEdit.pick(r.items[0], r.wins[0], r.subs[0].part === "edge")
        if (pw.editor) { pw.editor.showIn("look", ""); pw.editor.requestActivate() }
    }

    // ---- adding: a search over everything that takes a colour, and Pick ----
    function addOptions() {
        const ed = pw.editor
        if (!ed) return []
        ed.buildFind()
        const out = []
        for (const o of ed.findOptions) {
            const t = String(o.target || ""), go = o.go || ({})
            if (!/^(role|edge):/.test(t) || (go.kind !== "item" && go.kind !== "role")) continue
            if (go.reveal && go.reveal !== "partEdge") continue
            const role = t.slice(t.indexOf(":") + 1), edge = t.indexOf("edge:") === 0
            const g = go.kind === "item" ? ed.found[go.key] : null
            const type = String(Theme.tree.type[role] || "")
            const el = g ? g.element : go.element || ""
            const where = g ? g.scopes.filter(s => s !== "window").slice(0, 2).reverse().map(s => Reach.scopeWords(s, g.labels)[0]).join(" › ") : ""
            out.push({ value: o.value, label: Names.name(role, ThemeEdit.nodeOf(role), type, edge ? "edge" : type === "ink" || type === "line" ? "" : "face",
                                                         el.length ? E.labelOf(el) : "") + (where.length ? " · " + where : ""),
                       sub: o.sub || "", role: role, edge: edge, chain: g ? g.scopes : [] })
        }
        return out
    }
    property var adds: []
    // a kind takes the tint everywhere it is, as Assign by picking does: every slot, or
    // slot by slot where all its colours are grey
    function assign(role, edge, chain, node) {
        const n = node || ThemeEdit.nodeOf(role)
        const sel = Reach.selectorFor(n, ({ everything: false }), "")
        const part = edge ? "edge" : ""
        const be = ThemeEdit.placesBackend
        const slots = be.nodeValue(n, "", part, chain).slots || []
        if (slots.length && slots.every(s => s.grey))
            for (let i = 0; i < slots.length; ++i) be.assignNodeTint(sel, "", part, pw.tintId, i, chain)
        else be.assignNodeTint(sel, "", part, pw.tintId, -1, chain)
        pw.build()
    }
    Connections {
        target: ThemeEdit
        function onPickGenChanged() {
            if (ThemeEdit.placesPick !== pw.tintId || !pw.tintId.length || !ThemeEdit.role.length) return
            if (!(typeof PickBridge !== "undefined" && PickBridge.keep)) {
                ThemeEdit.placesPick = ""
                if (typeof PickBridge !== "undefined") PickBridge.active = false
            }
            pw.assign(ThemeEdit.role, ThemeEdit.part === "edge", ThemeEdit.scopes, pw.editor ? pw.editor.node : "")
        }
    }

    Item {
        parent: pw.body
        anchors.fill: parent
        anchors.margins: Theme.gap(8)
        Item {
            id: head
            width: parent.width; height: Theme.ctl(26)
            SearchSelect {
                id: addSel
                objectName: "placesSearch"
                anchors.left: parent.left; anchors.right: pickBtn.left; anchors.rightMargin: Theme.gap(6)
                anchors.verticalCenter: parent.verticalCenter
                height: Theme.ctl(24)
                placeholder: "Search"
                popupHeight: 300
                options: pw.adds
                onOpening: pw.adds = pw.addOptions()
                onHighlighted: (v) => {
                    const o = pw.adds.find(x => x.value === v)
                    const g = o && pw.editor ? pw.editor.found[o.value] : null
                    ThemeEdit.placesOutline = g && g.items ? g.items : []
                }
                onPicked: (v) => {
                    const o = pw.adds.find(x => x.value === v)
                    if (o) pw.assign(o.role, o.edge, o.chain, "")
                    addSel.value = ""
                }
            }
            PushButton {
                id: pickBtn
                objectName: "placesPick"
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                height: Theme.ctl(24); label: "Pick"; fontSize: 11
                active: ThemeEdit.placesPick === pw.tintId && typeof PickBridge !== "undefined" && PickBridge.active
                onClicked: {
                    if (active) { ThemeEdit.placesPick = ""; PickBridge.active = false; return }
                    ThemeEdit.placesPick = pw.tintId
                    PickBridge.active = true
                }
            }
        }
        Flickable {
            id: flick
            objectName: "placesRows"
            anchors.top: head.bottom; anchors.topMargin: Theme.gap(6)
            width: parent.width; anchors.bottom: parent.bottom
            contentHeight: pw.rows.length * pw.rowH + Theme.gap(8)
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Repeater {
                model: pw.rows
                Item {
                    id: row
                    required property int index
                    required property var modelData
                    readonly property bool isHead: modelData.head !== undefined
                    readonly property bool picked: !isHead && pw.chosen === modelData.id
                    objectName: isHead ? "placesHead:" + modelData.head : "placeRow:" + modelData.name
                    y: row.index * pw.rowH
                    width: flick.width; height: pw.rowH
                    // on the row's buttons too: a handler on the row
                    HoverHandler {
                        enabled: !row.isHead
                        onHoveredChanged: { if (hovered) pw.hoverIndex = row.index; else if (pw.hoverIndex === row.index) pw.hoverIndex = -1 }
                    }
                    // its buttons are their own
                    TapHandler { enabled: !row.isHead; onTapped: (pt) => { if (pt.position.x < tools.x) pw.choose(row.modelData) } }
                    Surface {
                        anchors.fill: parent
                        radius: Theme.radii.small
                        visible: !row.isHead && (row.picked || pw.hoverIndex === row.index)
                        role: row.picked ? "selected" : "hover"
                    }
                    InkText {
                        anchors.left: parent.left; anchors.leftMargin: Theme.gap(row.isHead ? 4 : 10)
                        anchors.right: count.left; anchors.rightMargin: Theme.gap(4)
                        anchors.verticalCenter: parent.verticalCenter
                        text: row.isHead ? row.modelData.head : row.modelData.name
                        ink: row.isHead ? "textFaint" : Theme.selInk(row.modelData.dim ? "textFaint" : "text", row.picked)
                        elide: Text.ElideRight
                        readonly property bool stepped: row.isHead && Theme.stepSet("sectionLabel")
                        // a head's case and tracking set here, not by `step`: a row reused for a place keeps none
                        font { pixelSize: stepped ? Theme.fs(10, "sectionLabel") : Theme.fs(row.isHead ? 10 : 12); family: Theme.fontFamily
                               weight: stepped ? Theme.fw(Theme.weightMedium, "sectionLabel@10") : row.isHead ? Theme.weightMedium : Font.Normal
                               capitalization: stepped ? Theme.step("sectionLabel@10").caps : Theme.labelCaps
                               letterSpacing: stepped ? Theme.stepTracking("sectionLabel@10", Theme.fs(10, "sectionLabel")) : 0 }
                    }
                    InkText {
                        id: count
                        anchors.right: tools.left; anchors.rightMargin: Theme.gap(6)
                        anchors.verticalCenter: parent.verticalCenter
                        text: row.isHead || row.modelData.dim ? "" : String(row.modelData.count)
                        ink: Theme.selInk("textDim", row.picked)
                        font { pixelSize: Theme.fs(10); family: Theme.fontFamily }
                    }
                    Row {
                        id: tools
                        anchors.right: parent.right; anchors.rightMargin: Theme.gap(2)
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.gap(3)
                        visible: !row.isHead
                        PushButton {
                            objectName: "placeRemove"
                            width: Theme.ctl(22); height: Theme.sp(20); pad: 0; label: "−"; fontSize: 12
                            onClicked: pw.remove(row.modelData)
                        }
                        PushButton {
                            id: more
                            objectName: "placeMenu"
                            width: Theme.ctl(22); height: Theme.sp(20); pad: 0; label: Theme.mark("more"); fontSize: 12
                            enabled: !row.modelData.dim
                            onClicked: { const p = more.mapToItem(null, 0, more.height + 2)
                                       placeMenu.openAt(pw, p.x, p.y, [{ label: "Edit", act: () => pw.edit(row.modelData) }], more) }
                        }
                    }
                }
            }
        }
    }
    readonly property real rowH: Theme.ctl(26)
    DropMenu { id: placeMenu }
}
