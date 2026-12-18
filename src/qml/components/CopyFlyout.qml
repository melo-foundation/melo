import QtQuick
import ".."
import "appearance"
import "screenfit.js" as ScreenFit
import "sourcemenu.js" as SourceMenu
import "errortext.js" as ErrorText

import "discography.js" as Disco

Window {
    id: pop
    PickHost { }
    flags: Qt.Popup | Qt.FramelessWindowHint
    color: "transparent"
    visible: false
    width: 260
    height: Math.max(1, box.implicitHeight) + 2 * room
    readonly property int room: Theme.popupRoom("menu", box)
    signal focusSeparate(int i)
    property bool roomSet: false
    Binding { target: pop.contentItem; property: "objectName"; value: "scope:flyout" }

    property var track: null
    property var rpc: null
    property var player: null
    property var library: null
    property bool downloads: false
    property bool fetching: false
    property var copies: []
    property var offered: []
    property var checking: []
    property var videos: []
    property var pictures: []
    property bool loaded: false
    property int expected: 1
    property string error: ""
    property string failed: ""
    property int current: -1
    property int asked: 0
    property int opened: 0
    property bool busy: false
    property bool asking: false
    property int settling: 0
    property string landing: ""
    property var linkedHere: ({})
    property var at: null
    property bool searching: false
    property var candidates: []
    property bool finding: false
    property bool found: false
    property int sought: 0

    readonly property bool linking: loaded && copies.length > 0
    readonly property var stops: {
        const out = []
        copies.forEach((c, i) => {
            out.push({ kind: "copy", i: i, key: c.key })
            if (c.link) out.push({ kind: "separate", i: i, key: c.key })
        })
        offered.forEach((o, i) => out.push({ kind: "offered", i: i, key: o.key }))
        videos.forEach((v, i) => out.push({ kind: "video", i: i, key: v.key }))
        if (choosing) pictureOptions.forEach((o, i) => out.push({ kind: "picture", i: i, key: o.key }))
        if (linking) out.push({ kind: "more", i: 0, key: "" })
        candidates.forEach((c, i) => out.push({ kind: "candidate", i: i, key: c.source + ":" + c.id }))
        return out
    }
    function on(kind, i) {
        const st = stops[current]
        return !!st && st.kind === kind && st.i === i
    }
    function stopOf(kind, key) {
        for (let i = 0; i < stops.length; i++) if (stops[i].kind === kind && (key === undefined || stops[i].key === key)) return i
        return -1
    }
    readonly property bool seeking: loaded && asking && visible
    property int seekFrom: -1
    readonly property bool seekSlot: seeking && seekFrom >= 0 && copies.length + offered.length <= seekFrom
    readonly property string status: {
        if (copies.length === 0) return error.length ? error : !loaded ? "loading…" : asking ? "" : "No copies"
        if (failed.length) return failed
        if (error.length) return error
        if (finding) return "loading…"
        return searching && found && candidates.length === 0 ? "No results" : ""
    }
    readonly property real linkW: {
        let w = 0
        for (const c of copies) if (c.link) w = Math.max(w, adv(f11, SourceMenu.copyLinkWord(c)))
        for (const o of offered) w = Math.max(w, adv(f11, offerLabel(o)))
        if (videos.length) w = Math.max(w, adv(f11, videoLabel))
        return Math.ceil(w)
    }
    function offerLabel(o) { return o.suggested ? "Suggested" : SourceMenu.linkLabel("likely") }
    readonly property string videoLabel: "Music video"
    readonly property bool choosing: loaded && pictures.length > 1
    readonly property string pictureLabel: "Play video from"
    readonly property var pictureOptions: SourceMenu.pictureOptions(pictures, (key) => {
        const copy = copies.find((c) => c.key === key)
        return copy ? copy.name : ""
    }, videoLabel)
    readonly property real pictureGap: Theme.gap(10)
    readonly property real pictureW: {
        let w = 0
        for (const o of pictureOptions) w += Math.ceil(adv(fBtn, Theme.linkButtons ? "[" + o.label + "]" : o.label)) + (Theme.linkButtons ? 0 : 24)
        return w + pictureGap * (pictureOptions.length - 1)
    }
    readonly property real sepW: copies.some((c) => !!c.link) ? Math.ceil(adv(fBtn, "Separate")) + 16 : 0
    readonly property real keepW: Math.ceil(Math.max(adv(fBtn, "Prefer"), adv(fBtn, Theme.linkButtons ? "[Preferred]" : "Preferred"),
                                                     adv(fBtn, "Link"))) + 24
    readonly property real linkR: (box.grid ? 0 : Theme.gap(6)) + keepW + (sepW ? sepW + (box.grid ? 0 : Theme.gap(6)) + Theme.gap(6) : 0)
    readonly property real factsR: linkR + (linkW ? linkW + Theme.gap(8) : 0)
    function widest(fm, rows, f) {
        let w = 0
        for (const c of rows) w = Math.max(w, adv(fm, f(c)))
        return Math.ceil(w)
    }
    readonly property var listed: copies.concat(offered).concat(videos)
    readonly property real nameW: Math.max(widest(fName, listed, (c) => c.name || ""), seekSlot ? widest(fName, checking, (c) => c.name || "") : 0)
    readonly property real titleW: Math.max(widest(fTitle, listed, (c) => c.title || ""), seekSlot ? Math.ceil(adv(fTitle, checkingText)) : 0)
    readonly property real artistW: widest(fArtist, listed, (c) => c.artist || "")
    readonly property real lenW: widest(f11, listed, (c) => Disco.fmtDur(c.duration))
    readonly property real qualW: widest(f11, listed, (c) => SourceMenu.qualityLabel(c.quality))
    readonly property real tailW: lenW + (lenW && qualW ? Theme.gap(8) : 0) + qualW
    readonly property real maxW: Theme.sp(640)
    readonly property bool downloadShown: downloads && copies.some((c) => c.download === true)
    readonly property real playLead: (Theme.iconBtn + Theme.gap(6)) * (downloadShown ? 2 : 1)
    readonly property var cols: {
        const g = Theme.gap(10)
        const mid = col.width - g - playLead - factsR - nameW - g - g - tailW
        const minBy = Math.min(artistW, Theme.sp(60))
        const by = artistW > 0 && mid >= Math.min(titleW, Theme.sp(120)) + (titleW ? g : 0) + minBy
        const title = Math.max(0, by ? Math.min(titleW, mid - g - minBy) : mid)
        const titleX = nameW + g
        const byX = titleX + (title ? title + g : 0)
        return { name: nameW, titleX: titleX, title: title, by: by, byX: byX, byW: by ? Math.max(0, mid + titleX - byX) : 0,
                 lenW: lenW, qualW: qualW, tail: tailW }
    }
    readonly property real candKindW: candidates.some((c) => c.musicVideo === true) ? Math.ceil(adv(f11, videoLabel)) + Theme.gap(8) : 0
    readonly property real candNameW: {
        let w = 0
        for (const c of candidates) w = Math.max(w, adv(fName, c.name || c.source))
        return Math.ceil(w)
    }

    function adv(fm, text) { return fm.font && text ? fm.advanceWidth(text) + 1 : 0 }
    readonly property string checkingText: "Checking…"
    FontMetrics { id: f12; font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.labelCaps } }
    FontMetrics { id: f11; font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.labelCaps } }
    FontMetrics { id: fTitle; font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.contentCaps } }
    FontMetrics { id: fArtist; font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.contentCaps } }
    FontMetrics {
        id: fName
        readonly property bool stepped: box.grid && Theme.typeOn
        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal
               capitalization: stepped ? Theme.step("label@12").caps : Theme.labelCaps
               letterSpacing: stepped ? Theme.stepTracking("label@12", Theme.fs(12, "label")) : 0 }
    }
    FontMetrics {
        id: fBtn
        font { pixelSize: Theme.fs(11, "label"); family: Theme.fontFamily; weight: Theme.fw(Font.Normal, "label@11")
               capitalization: Theme.typeOn ? Theme.step("label@11").caps : Theme.labelCaps
               letterSpacing: Theme.typeOn ? Theme.stepTracking("label@11", Theme.fs(11, "label")) : 0 }
    }
    function fitWidth() {
        const g = Theme.gap(10)
        const fixed = g + playLead + nameW + g + g + tailW + factsR
        let w = listed.length ? fixed + titleW + (artistW ? g + artistW : 0) : 0
        if (seekSlot) w = Math.max(w, g + playLead + nameW + g + titleW)
        const btn = keepW + Theme.gap(8) + g + Theme.gap(6)
        for (const c of candidates)
            w = Math.max(w, candNameW + g + adv(fTitle, c.title) + Theme.gap(8) + candKindW + adv(f11, Disco.fmtDur(c.duration)) + btn)
        if (linking) w = Math.max(w, adv(fName, "Link another…") + btn)
        if (choosing) w = Math.max(w, g + adv(fName, pictureLabel) + g + pictureW + Theme.gap(6))
        if (status.length) w = Math.max(w, adv(f12, status) + g + Theme.gap(6))
        const cap = Math.max(maxW, listed.length ? fixed + Math.min(titleW, Theme.sp(120)) + 8 : 0)
        return Math.ceil(Math.min(cap, Math.max(Theme.sp(200), w + 8)))
    }

    function openAt(parentWindow, gx, gy, t, count, canDownload) {
        track = t
        downloads = canDownload === true
        fetching = false
        copies = []
        offered = []
        videos = []
        pictures = []
        checking = []
        loaded = false
        expected = Math.max(1, count || 1)
        error = ""
        failed = ""
        current = -1
        opened++
        busy = false
        asking = false
        seekFrom = -1
        settling = 0
        landing = ""
        linkedHere = {}
        searching = false
        candidates = []
        finding = false
        found = false
        transientParent = parentWindow
        at = { x: gx, y: gy }
        place()
        visible = true
        keys.forceActiveFocus()
        read({ ask: true })
    }
    function place() {
        width = fitWidth() + 2 * room
        const p = ScreenFit.fit(typeof WindowCtl !== "undefined" ? WindowCtl : null, transientParent,
                                at.x, at.y, width - 2 * room, faceHeight())
        x = p.x - room
        y = p.y - room
    }
    function read(o) {
        const n = ++asked, g = opened
        if (!rpc || !track) return
        rpc("song/copies", Object.assign({ track: track }, o || {}), (r) => {
            if (o && o.wait && g === opened) {
                asking = false
                checking = []
                if (n !== asked || !(r && r.ok)) { read(); return }
            }
            if (n !== asked) return
            const res = r && r.ok && r.result && r.result.copies ? r.result : null
            if (o && o.ask && res && res.asking === true) {
                asking = true
                checking = res.checking ? Array.from(res.checking) : []
                read({ wait: true })
            }
            error = res ? "" : ErrorText.copies(r && r.error).text
            if (settling && n >= settling) { busy = false; settling = 0 }
            const was = landing ? { kind: "copy", key: landing, i: copies.length } : stops[current]
            landing = ""
            if (res) {
                copies = loaded ? stable(copies, res.copies) : res.copies
                const fresh = res.offered ? Array.from(res.offered) : []
                offered = loaded ? stable(offered, fresh) : fresh
                const vs = res.videos ? Array.from(res.videos) : []
                videos = loaded ? stable(videos, vs) : vs
                if (asking && seekFrom < 0) seekFrom = copies.length + offered.length
            }
            loaded = true
            reselect(was)
            if (visible) place()
            if (res) readPictures()
        })
    }
    function readPictures() {
        const g = opened
        rpc("song/pictures", { track: track }, (r) => {
            if (g !== opened) return
            const ps = r && r.ok && r.result && r.result.pictures ? Array.from(r.result.pictures) : null
            if (!ps) return
            const was = stops[current]
            pictures = ps.filter((p) => !p.state)
            reselect(was)
            if (visible) place()
        })
    }
    function pickPicture(i) {
        const o = pictureOptions[i]
        if (!o || !player || !track) return
        player.pictureFrom(track, o.key, true)
        pictures = pictures.map((p) => Object.assign({}, p, { kept: p.key === o.key }))
    }
    function stable(rows, fresh) {
        const by = {}
        for (const c of fresh) by[c.key] = c
        const out = rows.filter((c) => by[c.key] !== undefined).map((c) => by[c.key])
        for (const c of fresh) if (!rows.some((o) => o.key === c.key)) out.push(c)
        return out
    }
    function reselect(was) {
        if (!was) { current = -1; return }
        let i = stopOf(was.kind, was.key)
        if (i < 0 && was.kind === "candidate" && candidates.length) {
            const next = candidates[Math.min(was.i, candidates.length - 1)]
            i = stopOf("candidate", next.source + ":" + next.id)
        }
        if (i < 0 && (was.kind === "offered" || was.kind === "candidate")) {
            i = stopOf("copy", was.key)
            if (i < 0) { landing = was.key; i = stopOf("more") }
        }
        if (i < 0 && (was.kind === "copy" || was.kind === "separate") && copies.length)
            i = stopOf("copy", copies[Math.min(was.i, copies.length - 1)].key)
        current = i
        focusStop()
    }
    function focusStop() {
        if (!visible) return
        const st = stops[current]
        if (st && st.kind === "more" && searching) { field.forceActiveFocus(); return }
        if (st && st.kind === "separate") {
            if (copyRows.itemAt(st.i)) { focusSeparate(st.i); return }
        }
        keys.forceActiveFocus()
    }
    function move(d) {
        const n = stops.length
        if (!n) return
        current = current < 0 ? (d > 0 ? 0 : n - 1) : (current + d + n) % n
        focusStop()
    }
    function enter() {
        const st = stops[current]
        if (!st) return
        if (st.kind === "copy") play(st.i)
        else if (st.kind === "separate") separate(st.i)
        else if (st.kind === "offered") linkOffered(st.i)
        else if (st.kind === "video") playVideo(st.i)
        else if (st.kind === "picture") pickPicture(st.i)
        else if (st.kind === "more") openSearch()
        else if (st.kind === "candidate") linkCandidate(st.i)
    }
    function close() { visible = false }
    function play(i) {
        const c = copies[i], t = track
        close()
        if (c && player) player.playFrom(t, c.key)
    }
    function playVideo(i) {
        const v = videos[i], t = track
        close()
        if (v && player) player.playFrom(t, v.key)
    }
    function playNow(key) {
        if (key && player && track) player.playFrom(track, key)
    }
    function download(key) {
        if (!key || !library || !track || !downloads || fetching) return
        fetching = true
        library.download(track.id, key)
    }
    function keep(i) {
        const c = copies[i], g = opened
        if (!c || !rpc) return
        rpc("song/keep", { track: track, copy: c.kept ? "" : c.key }, (r) => {
            if (r && r.ok && r.result && r.result.ok && player) player.dropPrefetch()
            if (g === pop.opened && pop.visible) read()
        })
    }
    function change(method, copy, action, done, params) {
        if (!rpc || !track || busy) return
        const g = opened
        busy = true
        failed = ""
        rpc(method, Object.assign({ track: track }, params || { copy: copy }), (r) => {
            const ok = !!(r && r.ok && r.result && r.result.ok)
            if (ok && player) player.dropPrefetch()
            if (g !== pop.opened || !pop.visible) return
            if (ok && done) done()
            failed = ok ? "" : ErrorText.copies(r && r.error, action).text
            settling = asked + 1
            read()
        })
    }
    function separate(i) {
        const c = copies[i]
        if (c && c.link) change("song/separate", c.key, "separate")
    }
    function linkOffered(i) {
        const o = offered[i]
        if (!o) return
        const id = o.key.indexOf(o.source + ":") === 0 ? o.key.slice(o.source.length + 1) : o.key
        change("song/link", { source: o.source, id: id, title: o.title, artists: [],
                              duration: o.duration || 0 }, "link", () => pop.linked(o.key))
    }
    function linkCandidate(i) {
        const c = candidates[i]
        if (!c) return
        const drop = () => {
            pop.linked(c.source + ":" + c.id)
            const was = pop.stops[pop.current]
            pop.candidates = pop.candidates.filter((x) => x !== c)
            pop.reselect(was)
        }
        if (c.musicVideo === true) {
            change("song/videoLink", null, "link", drop, { source: c.source, id: c.id, title: c.title, duration: c.duration || 0 })
            return
        }
        const copy = { source: c.source, id: c.id, title: c.title, artists: c.artists || [], duration: c.duration || 0 }
        if (c.pageUrl) copy.pageUrl = c.pageUrl
        if (c.pageUrl && c.privateLink === true) copy.privateLink = true
        change("song/link", copy, "link", drop)
    }
    function linked(key) {
        const m = Object.assign({}, linkedHere)
        m[key] = true
        linkedHere = m
    }
    function openSearch() {
        if (!linking) return
        searching = true
        field.text = SourceMenu.linkQuery(track)
        current = stopOf("more")
        field.forceActiveFocus()
        place()
    }
    function find() {
        if (!rpc || !track) return
        const n = ++sought
        failed = ""
        finding = true
        if (visible) place()
        rpc("song/candidates", { track: track, query: field.text.trim() }, (r) => {
            if (n !== sought) return
            const rs = r && r.ok && r.result && r.result.rows ? Array.from(r.result.rows) : null
            finding = false
            found = true
            const own = (k) => pop.linkedHere[k] === true || pop.copies.some((c) => c.key === k)
            const was = stops[current]
            if (rs) candidates = rs.filter((c) => !own(c.source + ":" + c.id))
            reselect(was)
            failed = rs ? "" : ErrorText.copies(r && r.error, "search").text
            if (visible) place()
        })
    }

    property QtObject presses: typeof UiActivity !== "undefined" ? UiActivity : null
    function closeIfAway() {
        if (visible && !active && !(transientParent && transientParent.active)) visible = false
    }
    onActiveChanged: Qt.callLater(closeIfAway)
    Connections {
        target: pop.transientParent
        enabled: pop.visible
        function onActiveChanged() { Qt.callLater(pop.closeIfAway) }
        function onWidthChanged() { pop.close() }
        function onHeightChanged() { pop.close() }
        function onXChanged() { pop.close() }
        function onYChanged() { pop.close() }
    }
    Connections {
        target: pop.presses
        enabled: pop.visible
        function onWindowPressed(window) { if (window !== pop) pop.close() }
    }

    function applyGlass() {
        if (!pop.visible || typeof WindowCtl === "undefined") return
        WindowCtl.setBlurRadius((Theme.radii.popover < 0 ? box.height / 2 : Theme.radii.popover))
        if (room > 0 || roomSet) {
            WindowCtl.setShadowRoom(pop, room, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
            roomSet = room > 0
            return
        }
        WindowCtl.setBlurBehind(pop, Theme.menuBlur)
        WindowCtl.setBackgroundContrast(pop, Theme.menuBlur, Theme.glassContrast, Theme.glassSaturation)
    }
    onVisibleChanged: { if (!visible) { asked++; sought++; opened++ } applyGlass() }
    onWidthChanged: applyGlass()
    onHeightChanged: applyGlass()

    readonly property real rowH: Theme.sp(32)
    function faceHeight() {
        const n = !loaded ? expected + 1
                : copies.length + offered.length + videos.length + (choosing ? 1 : 0) + (linking ? 1 : 0) + candidates.length + (seekSlot ? checking.length : 0) + (status.length ? 1 : 0)
        return n * rowH + (box.grid ? (n - 1) * Theme.gridRule : 8)
    }

    component Facts: Item {
        id: facts
        property var copy: ({})
        property var cols: ({})
        property bool lit: false
        property bool grid: false
        property string kind: "copy"
        anchors.verticalCenter: parent.verticalCenter
        height: parent.height
        InkText {
            objectName: facts.kind + "Name"
            anchors.verticalCenter: parent.verticalCenter
            width: facts.cols.name
            text: facts.copy.name || ""
            elide: Text.ElideRight
            ink: facts.lit ? "textOnHover" : "text"
            step: facts.grid && Theme.typeOn ? "label@12" : ""
            font { pixelSize: Theme.fs(12, facts.grid ? "label" : ""); family: Theme.fontFamily
                   weight: facts.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
        }
        InkText {
            objectName: facts.kind + "Title"
            anchors.verticalCenter: parent.verticalCenter
            x: facts.cols.titleX
            width: facts.cols.title
            visible: width > 0
            text: facts.copy.title || ""
            elide: Text.ElideRight
            ink: facts.lit ? "textOnHover" : "text"
            font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.contentCaps }
        }
        InkText {
            objectName: facts.kind + "Artist"
            anchors.verticalCenter: parent.verticalCenter
            x: facts.cols.byX
            width: facts.cols.byW
            visible: facts.cols.by === true
            text: facts.copy.artist || ""
            elide: Text.ElideRight
            ink: facts.grid && facts.lit ? "textOnHover" : "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily; capitalization: Theme.contentCaps }
        }
        InkText {
            objectName: facts.kind + "Length"
            anchors.verticalCenter: parent.verticalCenter
            x: facts.width - facts.cols.tail
            width: facts.cols.lenW
            horizontalAlignment: Text.AlignRight
            text: Disco.fmtDur(facts.copy.duration)
            ink: facts.grid && facts.lit ? "textOnHover" : "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
        InkText {
            objectName: facts.kind + "Quality"
            anchors.verticalCenter: parent.verticalCenter
            x: facts.width - facts.cols.qualW
            width: facts.cols.qualW
            text: SourceMenu.qualityLabel(facts.copy.quality)
            elide: Text.ElideRight
            ink: facts.grid && facts.lit ? "textOnHover" : "textFaint"
            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
        }
    }

    component Line: Surface {
        id: line
        property bool lit: false
        property bool ruled: false
        radius: (Theme.radii.menuItem < 0 ? height / 2 : Theme.radii.menuItem)
        role: lit ? "hover" : ""
        borderWidth: Theme.stateEdges ? 1 : 0
        borderRole: Theme.stateEdges ? Theme.stateEdgeOf(role, line) : ""
        borderKept: Theme.stateEdgeFill && Theme.stateFillOf(line).length > 0
        Rule { role: "menuRule"; visible: line.ruled; z: 1
               anchors.top: parent.top; width: parent.width; height: Theme.gridRule }
    }

    Surface {
        id: box
        anchors.fill: parent
        anchors.margins: pop.room
        readonly property string shadow: pop.room > 0 ? "menu" : ""
        radius: (Theme.radii.popover < 0 ? height / 2 : Theme.radii.popover)
        role: "menu"
        borderWidth: 1
        borderRole: "border"
        readonly property bool grid: Theme.headerGrid
        readonly property string themeScope: grid ? "menu" : ""
        implicitHeight: pop.faceHeight()
        readonly property real ruledH: pop.rowH + (grid ? Theme.gridRule : 0)
        function btnH(rowHeight) { return grid ? rowHeight : Math.min(Theme.btnH, rowHeight - 6) }

        Item {
            id: keys
            focus: true
            Keys.onEscapePressed: pop.close()
            Keys.onUpPressed: pop.move(-1)
            Keys.onDownPressed: pop.move(1)
            Keys.onTabPressed: pop.move(1)
            Keys.onBacktabPressed: pop.move(-1)
            Keys.onReturnPressed: pop.enter()
            Keys.onEnterPressed: pop.enter()
            Keys.onSpacePressed: { const st = pop.stops[pop.current]; if (st && st.kind === "copy") pop.keep(st.i) }
        }

        Column {
            id: col
            x: box.grid ? 0 : 4; y: box.grid ? 0 : 4
            width: parent.width - (box.grid ? 0 : 8)
            Repeater {
                id: copyRows
                model: pop.copies
                Line {
                    id: row
                    objectName: "copyRow"
                    required property var modelData
                    required property int index
                    lit: rowMa.containsMouse || keepBtn.hovered || sepBtn.hovered || playMa.containsMouse || dlMa.containsMouse
                         || pop.on("copy", index) || pop.on("separate", index)
                    ruled: box.grid && index > 0
                    width: col.width; height: ruled ? box.ruledH : pop.rowH
                    MouseArea { id: rowMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: pop.play(row.index) }
                    IconButton {
                        objectName: "copyPlay"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); verticalCenter: parent.verticalCenter }
                        push: true
                        name: "play"
                        ink: row.lit ? "textOnHover" : "text"
                        hovered: playMa.containsMouse
                        pressed: playMa.pressed
                        activeFocusOnTab: true
                        onActivated: pop.playNow(row.modelData.key)
                        MouseArea { id: playMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: parent.activated() }
                    }
                    IconButton {
                        objectName: "copyDownload"
                        visible: pop.downloads && !pop.fetching && row.modelData.download === true
                        anchors { left: parent.left; leftMargin: Theme.gap(10) + Theme.iconBtn + Theme.gap(6)
                                  verticalCenter: parent.verticalCenter }
                        push: true
                        name: "download"
                        ink: row.lit ? "textOnHover" : "text"
                        hovered: dlMa.containsMouse
                        pressed: dlMa.pressed
                        activeFocusOnTab: true
                        onActivated: pop.download(row.modelData.key)
                        MouseArea { id: dlMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: parent.activated() }
                    }
                    Facts {
                        anchors { left: parent.left; leftMargin: Theme.gap(10) + pop.playLead; right: parent.right; rightMargin: pop.factsR }
                        copy: row.modelData
                        cols: pop.cols
                        lit: row.lit
                        grid: box.grid
                    }
                    InkText {
                        id: linkWord
                        objectName: "copyLink"
                        anchors { right: sepBtn.left; rightMargin: pop.sepW ? Theme.gap(6) : 0; verticalCenter: parent.verticalCenter }
                        width: pop.linkW
                        text: SourceMenu.copyLinkWord(row.modelData)
                        ink: box.grid && row.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        readonly property string why: (row.modelData.why || []).join("  ·  ")
                        HoverHandler {
                            enabled: linkWord.why.length > 0
                            onHoveredChanged: hovered ? Tip.later(linkWord, () => Tip.show(linkWord.why, linkWord, linkWord.Window.window))
                                                      : (Tip.cancel(linkWord), Tip.hide(linkWord))
                        }
                    }
                    PushButton {
                        id: sepBtn
                        objectName: "copySeparate"
                        anchors { right: keepBtn.left; rightMargin: pop.sepW && !box.grid ? Theme.gap(6) : 0; verticalCenter: parent.verticalCenter }
                        width: pop.sepW
                        height: box.btnH(row.height)
                        visible: linkWord.text.length > 0
                        label: "Separate"
                        Connections { target: pop; function onFocusSeparate(i) { if (i === row.index) sepBtn.forceActiveFocus() } }
                        Keys.forwardTo: [keys]
                        onClicked: pop.separate(row.index)
                    }
                    PushButton {
                        id: keepBtn
                        objectName: "copyKeep"
                        anchors { right: parent.right; rightMargin: box.grid ? 0 : Theme.gap(6); verticalCenter: parent.verticalCenter }
                        width: pop.keepW
                        height: box.btnH(row.height)
                        label: row.modelData.kept ? "Preferred" : "Prefer"
                        pad: 24
                        active: row.modelData.kept === true
                        onClicked: pop.keep(row.index)
                    }
                }
            }
            Repeater {
                model: pop.seekSlot ? pop.checking : []
                Line {
                    id: checkRow
                    objectName: "copyChecking"
                    required property var modelData
                    required property int index
                    ruled: box.grid && (pop.copies.length > 0 || index > 0)
                    width: col.width; height: ruled ? box.ruledH : pop.rowH
                    InkText {
                        objectName: "checkingName"
                        anchors.verticalCenter: parent.verticalCenter
                        x: Theme.gap(10) + pop.playLead
                        width: pop.nameW
                        text: checkRow.modelData.name || ""
                        elide: Text.ElideRight
                        ink: "text"
                        step: box.grid && Theme.typeOn ? "label@12" : ""
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                    InkText {
                        objectName: "checkingState"
                        readonly property string themeScope: "flyout.copyWait"
                        readonly property string themeLabel: "Checking"
                        anchors.verticalCenter: parent.verticalCenter
                        x: Theme.gap(10) + pop.playLead + pop.nameW + Theme.gap(10)
                        text: pop.checkingText
                        ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                }
            }
            Repeater {
                model: pop.offered
                Line {
                    id: orow
                    objectName: "offeredRow"
                    required property var modelData
                    required property int index
                    lit: orowMa.containsMouse || linkBtn.hovered || oplayMa.containsMouse || pop.on("offered", index)
                    ruled: box.grid
                    width: col.width; height: ruled ? box.ruledH : pop.rowH
                    MouseArea { id: orowMa; anchors.fill: parent; hoverEnabled: true }
                    IconButton {
                        objectName: "offeredPlay"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); verticalCenter: parent.verticalCenter }
                        push: true
                        name: "play"
                        ink: orow.lit ? "textOnHover" : "text"
                        hovered: oplayMa.containsMouse
                        pressed: oplayMa.pressed
                        activeFocusOnTab: true
                        onActivated: pop.playNow(orow.modelData.key)
                        MouseArea { id: oplayMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: parent.activated() }
                    }
                    Facts {
                        anchors { left: parent.left; leftMargin: Theme.gap(10) + pop.playLead; right: parent.right; rightMargin: pop.factsR }
                        kind: "offered"
                        copy: orow.modelData
                        cols: pop.cols
                        lit: orow.lit
                        grid: box.grid
                    }
                    InkText {
                        id: olink
                        objectName: "offeredLink"
                        anchors { right: parent.right; verticalCenter: parent.verticalCenter
                                  rightMargin: pop.linkR }
                        width: pop.linkW
                        text: pop.offerLabel(orow.modelData)
                        ink: box.grid && orow.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    PushButton {
                        id: linkBtn
                        objectName: "offeredLinkButton"
                        anchors { right: parent.right; rightMargin: box.grid ? 0 : Theme.gap(6); verticalCenter: parent.verticalCenter }
                        width: pop.keepW
                        height: box.btnH(orow.height)
                        label: "Link"
                        onClicked: pop.linkOffered(orow.index)
                    }
                }
            }
            Repeater {
                model: pop.videos
                Line {
                    id: vrow
                    objectName: "videoRow"
                    required property var modelData
                    required property int index
                    lit: vrowMa.containsMouse || vplayMa.containsMouse || pop.on("video", index)
                    ruled: box.grid
                    width: col.width; height: ruled ? box.ruledH : pop.rowH
                    MouseArea { id: vrowMa; anchors.fill: parent; hoverEnabled: true
                                onClicked: pop.playVideo(vrow.index) }
                    IconButton {
                        objectName: "videoPlay"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); verticalCenter: parent.verticalCenter }
                        push: true
                        name: "play"
                        ink: vrow.lit ? "textOnHover" : "text"
                        hovered: vplayMa.containsMouse
                        pressed: vplayMa.pressed
                        activeFocusOnTab: true
                        onActivated: pop.playNow(vrow.modelData.key)
                        MouseArea { id: vplayMa; anchors.fill: parent; hoverEnabled: true
                                    onClicked: parent.activated() }
                    }
                    Facts {
                        anchors { left: parent.left; leftMargin: Theme.gap(10) + pop.playLead; right: parent.right; rightMargin: pop.factsR }
                        kind: "video"
                        copy: vrow.modelData
                        cols: pop.cols
                        lit: vrow.lit
                        grid: box.grid
                    }
                    InkText {
                        objectName: "videoKind"
                        anchors { right: parent.right; verticalCenter: parent.verticalCenter; rightMargin: pop.linkR }
                        width: pop.linkW
                        text: pop.videoLabel
                        ink: box.grid && vrow.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                }
            }
            Line {
                id: pictureRow
                objectName: "pictureRow"
                readonly property string themeScope: "flyout.videoFrom"
                readonly property string themeLabel: "Play video from"
                visible: pop.choosing
                lit: pictureMa.containsMouse || (pop.stops[pop.current] || {}).kind === "picture"
                ruled: box.grid
                width: col.width; height: visible ? (ruled ? box.ruledH : pop.rowH) : 0
                MouseArea { id: pictureMa; anchors.fill: parent; hoverEnabled: true }
                InkText {
                    objectName: "pictureLabel"
                    anchors { left: parent.left; leftMargin: Theme.gap(10); right: pictureOpts.left; rightMargin: Theme.gap(10)
                              verticalCenter: parent.verticalCenter }
                    text: pop.pictureLabel
                    elide: Text.ElideRight
                    ink: pictureRow.lit ? "textOnHover" : "text"
                    step: box.grid && Theme.typeOn ? "label@12" : ""
                    font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                           weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                }
                Row {
                    id: pictureOpts
                    anchors { right: parent.right; rightMargin: box.grid ? 0 : Theme.gap(6); verticalCenter: parent.verticalCenter }
                    spacing: pop.pictureGap
                    Repeater {
                        model: pop.choosing ? pop.pictureOptions : []
                        PushButton {
                            objectName: "pictureOption"
                            required property var modelData
                            required property int index
                            height: box.btnH(pictureRow.height)
                            label: modelData.label
                            pad: 24
                            active: modelData.on
                            onClicked: pop.pickPicture(index)
                        }
                    }
                }
            }
            Line {
                id: more
                objectName: "linkAnotherRow"
                readonly property string themeScope: "flyout.linkAnother"
                readonly property string themeLabel: "Link another"
                visible: pop.linking
                lit: !pop.searching && (moreMa.containsMouse || pop.on("more", 0))
                ruled: box.grid
                width: col.width; height: ruled ? box.ruledH : pop.rowH
                MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; enabled: !pop.searching
                            onClicked: pop.openSearch() }
                InkText {
                    objectName: "copyLinkAnother"
                    visible: !pop.searching
                    anchors { left: parent.left; leftMargin: Theme.gap(10); right: parent.right; rightMargin: Theme.gap(10)
                              verticalCenter: parent.verticalCenter }
                    text: "Link another…"
                    elide: Text.ElideRight
                    ink: more.lit ? "textOnHover" : "text"
                    step: box.grid && Theme.typeOn ? "label@12" : ""
                    font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                           weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                }
                InputField {
                    readonly property string themeScope: "flyout.linkSearch"
                    readonly property string themeLabel: "Link another field"
                    visible: pop.searching
                    searchBox: true
                    textInput: field
                    anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter
                              verticalCenterOffset: more.ruled ? Theme.gridRule / 2 : 0
                              leftMargin: box.grid ? 0 : Theme.gap(6); rightMargin: box.grid ? 0 : Theme.gap(6) }
                    height: box.grid ? pop.rowH : Math.min(Theme.sp(26), pop.rowH - 4)
                    radius: Theme.radii.small
                    TextInput {
                        id: field
                        objectName: "copySearchField"
                        anchors.fill: parent
                        anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                        verticalAlignment: TextInput.AlignVCenter
                        color: Theme.text
                        clip: true
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        Keys.onEscapePressed: pop.close()
                        Keys.onDownPressed: pop.move(1)
                        Keys.onTabPressed: pop.move(1)
                        Keys.onUpPressed: pop.move(-1)
                        Keys.onBacktabPressed: pop.move(-1)
                        onActiveFocusChanged: if (activeFocus) pop.current = pop.stopOf("more")
                        onAccepted: pop.find()
                    }
                }
            }
            Repeater {
                model: pop.candidates
                Line {
                    id: crow
                    objectName: "candidateRow"
                    required property var modelData
                    required property int index
                    lit: crowMa.containsMouse || clinkBtn.hovered || pop.on("candidate", index)
                    ruled: box.grid
                    width: col.width; height: ruled ? box.ruledH : pop.rowH
                    MouseArea { id: crowMa; anchors.fill: parent; hoverEnabled: true }
                    InkText {
                        id: cname
                        objectName: "candidateName"
                        anchors { left: parent.left; leftMargin: Theme.gap(10); verticalCenter: parent.verticalCenter }
                        width: pop.candNameW
                        text: crow.modelData.name || crow.modelData.source
                        elide: Text.ElideRight
                        ink: crow.lit ? "textOnHover" : "text"
                        step: box.grid && Theme.typeOn ? "label@12" : ""
                        font { pixelSize: Theme.fs(12, box.grid ? "label" : ""); family: Theme.fontFamily
                               weight: box.grid ? Theme.fw(Font.Normal, "label@12") : Font.Normal }
                    }
                    InkText {
                        objectName: "candidateTitle"
                        anchors { left: cname.right; leftMargin: Theme.gap(10); right: ckind.left; rightMargin: Theme.gap(8)
                                  verticalCenter: parent.verticalCenter }
                        text: crow.modelData.title
                        elide: Text.ElideRight
                        ink: crow.lit ? "textOnHover" : "text"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily; capitalization: Theme.contentCaps }
                    }
                    InkText {
                        id: ckind
                        objectName: "candidateKind"
                        anchors { right: cdur.left; rightMargin: text.length ? Theme.gap(8) : 0; verticalCenter: parent.verticalCenter }
                        text: crow.modelData.musicVideo === true ? pop.videoLabel : ""
                        ink: box.grid && crow.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    InkText {
                        id: cdur
                        objectName: "candidateDuration"
                        anchors { right: clinkBtn.left; rightMargin: Theme.gap(8); verticalCenter: parent.verticalCenter }
                        text: Disco.fmtDur(crow.modelData.duration)
                        ink: box.grid && crow.lit ? "textOnHover" : "textFaint"
                        font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                    }
                    PushButton {
                        id: clinkBtn
                        objectName: "candidateLink"
                        anchors { right: parent.right; rightMargin: box.grid ? 0 : Theme.gap(6); verticalCenter: parent.verticalCenter }
                        width: pop.keepW
                        height: box.btnH(crow.height)
                        label: "Link"
                        onClicked: pop.linkCandidate(crow.index)
                    }
                }
            }
            Item {
                id: waitRow
                readonly property string themeScope: "flyout.copyWait"
                readonly property string themeLabel: "Copies status"
                readonly property bool ruled: box.grid && (pop.copies.length > 0 || pop.seekSlot)
                visible: pop.status.length > 0
                width: col.width; height: ruled ? box.ruledH : pop.rowH
                Rule { role: "menuRule"; visible: waitRow.ruled; anchors.top: parent.top; width: parent.width; height: Theme.gridRule }
                InkText {
                    id: wait
                    objectName: "copyLoading"
                    x: Theme.gap(10)
                    width: parent.width - 2 * x
                    elide: Text.ElideRight
                    anchors.bottom: parent.bottom
                    height: pop.rowH
                    verticalAlignment: Text.AlignVCenter
                    text: pop.status
                    ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
            }
        }
    }
}
