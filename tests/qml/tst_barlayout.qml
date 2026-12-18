// ctest: file reads
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barcells"
import "../../src/qml/components/stack/plate.js" as Plate
import "../../src/qml/components/stackedit.js" as S

Item {
    id: scene
    width: 300; height: 100

    TestCase {
        name: "BarLayout"
        when: windowShown
        function cell(lay, r, i) { const s = lay.itemAt([r]); return s && s.body ? s.body.slotAt(i) : null }
        function box(lay, path) { const s = lay.itemAt(path); return s ? (s.isBox ? s.body : s) : null }
        function settle() { wait(60) }
        function initTestCase() {
            Function("return this")().PlayerState = { loading: false, hasTrack: false, trackThumbnail: "", trackChannel: "", isPlaying: false,
                                                      position: 0, duration: 0, trackTitle: "", currentTrack: null }
        }

        function test_moderns_bars_fit_every_width() {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/modern/theme.json"), false)
            r.send()
            verify(r.responseText.length > 0, "Modern's theme.json unread: the runner needs QML_XHR_ALLOW_FILE_READ=1")
            const bars = JSON.parse(r.responseText).bars
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads, keep = { Library: g.Library, Queue: g.Queue, Settings: g.Settings }
            g.PlayerState = Object.assign({}, was, { hasTrack: true, duration: 240, position: 30,
                trackTitle: "An Exceedingly Long Song Title That Keeps Going Well Past Any Bar", trackChannel: "Artist", currentTrack: { id: "t" } })
            if (!g.Downloads) g.Downloads = { prefix: () => "", mark: () => "" }
            g.Library = libStub; g.Queue = { count: 12, currentIndex: 0 }; g.Settings = { cookieSource: "", uiGet: () => undefined }
            try {
                for (const id of ["modern-row", "modern-np", "modern-centre"]) {
                    const doc = bars[id].doc
                    const lay = flexC.createObject(scene, { width: 1200, height: doc.height, doc: doc })
                    lay.finish(); settle()
                    for (const w of [1920, 1200, 960, 800, 720, 700, 696, 600, 500, 420, 380, 340, 320]) {
                        lay.width = w; lay.finish()
                        tryVerify(() => lay.ready && !lay.itemAt([]).animating, 2000)
                        wait(20)
                        const at = id + " at " + w + ": "
                        const drawn = []
                        const checkBox = (path) => {
                            const parentBox = lay.itemAt(path)
                            if (!parentBox) return
                            const bw = path.length === 0 ? w : parentBox.width
                            const bh = path.length === 0 ? lay.height : parentBox.height
                            const boxDoc = path.length === 0 ? lay.merged(lay.variant) : parentBox.doc
                            const minX = path.length === 0 ? (boxDoc.padLeft || 0) : 0
                            const maxX = path.length === 0 ? bw - (boxDoc.padRight || 0) : bw
                            const kids = []
                            for (let i = 0; lay.itemAt(path.concat([i])); ++i) {
                                const k = lay.itemAt(path.concat([i]))
                                if (k.visible && k.width > 0.5) kids.push(k)
                                if (k.isBox) checkBox(path.concat([i]))
                                else if (k.visible && k.width > 0.5)
                                    drawn.push({ s: k, t: k.doc.type + (k.doc.id ? ":" + k.doc.id : "") })
                            }
                            const across = (boxDoc.dir || "across") !== "down"
                            for (let i = 0; i < kids.length; ++i) {
                                const k = kids[i]
                                verify(k.x >= minX - 0.5 && k.x + k.width <= maxX + 0.5, at + k.doc.type + " x inside box: " + k.x + "+" + k.width + " in " + minX + ".." + maxX)
                                verify(k.y >= -0.5 && k.y + k.height <= bh + 0.5, at + k.doc.type + " y inside box: " + k.y + "+" + k.height + " in " + bh)
                                if (i > 0 && across)
                                    verify(k.x >= kids[i - 1].x + kids[i - 1].width - 0.5, at + k.doc.type + " clear of " + kids[i - 1].doc.type)
                                if (i > 0 && !across)
                                    verify(k.y >= kids[i - 1].y + kids[i - 1].height - 0.5, at + k.doc.type + " clear below " + kids[i - 1].doc.type)
                            }
                        }
                        checkBox([])
                        for (const need of ["prev", "play", "next", "button:queue"])
                            verify(drawn.some(c => c.t === need), at + need + " drawn")
                        if (id === "modern-centre" && w >= 700) {
                            fuzzyCompare(lay.transportCentreX(lay), w / 2, 1.5, at + "play centred in bar")
                            const seek = drawn.find(c => c.t === "scrub")
                            verify(seek && seek.s.width >= 200, at + "centred scrub usable")
                        } else {
                            const prev = drawn.find(c => c.t === "prev")
                            fuzzyCompare(prev.s.x, doc.padLeft, 0.5, at + "transport stays anchored left")
                        }
                    }
                    lay.destroy()
                }
            } finally {
                g.PlayerState = was; if (!dl) delete g.Downloads
                for (const k in keep) { if (keep[k] === undefined) delete g[k]; else g[k] = keep[k] }
            }
        }
        function test_two_line_hug_title_grows_and_shrinks_within_bounds() {
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads
            const state = Qt.createQmlObject(
                'import QtQuick; QtObject { property bool hasTrack: false; property bool loading: false; property bool isPlaying: false; property real position: 0; property real duration: 240; property string trackThumbnail: ""; property string trackTitle: ""; property string trackChannel: ""; property var currentTrack: ({ id: "t" }) }',
                scene)
            g.PlayerState = state
            if (!g.Downloads) g.Downloads = { prefix: () => "", mark: () => "" }
            const savedResize = Theme.ts.barResize
            Theme.ts.barResize = "snap"; Theme.tsChanged()
            const doc = {
                dir: "across", fold: "clip", gap: 10, height: 64, padLeft: 14, padRight: 14,
                items: [
                    { type: "prev", size: 26, glyph: 16 },
                    { type: "title", lines: 2, artist: "below", hug: true, width: "fit", minW: 80, maxW: 220, shrink: true, shrinkOrder: 1, dropOrder: 2 },
                    { type: "scrub", width: "fill", height: 20, track: 4, hover: 6, minW: 100 },
                    { type: "button", id: "volume", dropOrder: 3 }
                ]
            }
            const lay = flexC.createObject(scene, { width: 900, height: 64, doc: doc })
            try {
                lay.finish(); settle()
                const prev = lay.itemAt([0]), title = lay.itemAt([1]), scrub = lay.itemAt([2]), vol = lay.itemAt([3])
                compare(title.width, 120, "placeholder width with no track")
                compare(prev.x, 14)

                state.hasTrack = true; state.trackTitle = "Hi"; state.trackChannel = "A"
                tryVerify(() => title.width > 0 && title.width < 80, 1000, "short title hugs tightly: " + title.width)
                const shortW = title.width
                const shortScrubW = scrub.width
                compare(prev.x, 14, "left-anchored prev never moves")

                state.trackTitle = "Midnight City Lights"; state.trackChannel = "Artist"
                tryVerify(() => title.width > 80 && title.width < 220, 1000, "medium title hugs words: " + title.width)
                const medW = title.width
                verify(scrub.width < shortScrubW, "scrub yields space as title grows")

                state.trackTitle = "Hi"; state.trackChannel = "The Very Wide Band Name Here"
                tryVerify(() => title.width > 80, 1000, "wider artist expands 2-line hug: " + title.width)

                state.trackTitle = "An Exceedingly Long Song Title That Keeps Going Well Past Any Bar"; state.trackChannel = "Artist"
                tryCompare(title, "width", 220, 1000, "long title caps at maxW")
                verify(title.width > medW)
                compare(prev.x, 14, "left-anchored prev still never moved")

                lay.width = 300; settle()
                verify(vol.visible, "volume button stays while title shrinks to floor")
                verify(title.width >= 80 - 0.5 && title.width < 220, "long title trims toward floor: " + title.width)
                lay.width = 240; settle()
                verify(!title.visible && vol.visible, "long title drops before volume button")
                state.trackTitle = "Hi"; state.trackChannel = "A"
                tryVerify(() => title.visible && vol.visible, 1000, "short title and volume both fit at narrow width")

                lay.width = 900; settle()
                Theme.ts.barResize = "ease"; Theme.tsChanged()
                state.trackTitle = "An Exceedingly Long Song Title That Keeps Going Well Past Any Bar"; state.trackChannel = "Artist"
                tryVerify(() => lay.itemAt([]).animating, 500, "smooth resize animates hug width change")
                tryCompare(title, "width", 220, 1500, "settles to maxW")
                state.trackTitle = "Hi"; state.trackChannel = "A"
                tryCompare(title, "width", shortW, 1500, "settles back to hugged short width")
            } finally {
                lay.destroy()
                state.destroy()
                if (savedResize === undefined) delete Theme.ts.barResize; else Theme.ts.barResize = savedResize
                Theme.tsChanged()
                g.PlayerState = was; if (!dl) delete g.Downloads
            }
        }
        function test_moderns_transport_holds_until_nothing_else_can_drop() {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/modern/theme.json"), false)
            r.send()
            const bars = JSON.parse(r.responseText).bars
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads, keep = { Library: g.Library, Queue: g.Queue, Settings: g.Settings }
            g.PlayerState = Object.assign({}, was, { hasTrack: true, duration: 240, position: 30,
                trackTitle: "An Exceedingly Long Song Title That Keeps Going Well Past Any Bar", trackChannel: "Artist", currentTrack: { id: "t" } })
            if (!g.Downloads) g.Downloads = { prefix: () => "", mark: () => "" }
            g.Library = libStub; g.Queue = { count: 12, currentIndex: 0 }; g.Settings = { cookieSource: "", uiGet: () => undefined }
            try {
                for (const id of ["modern-row", "modern-np", "modern-centre"]) {
                    const doc = bars[id].doc
                    const lay = flexC.createObject(scene, { width: 1920, height: doc.height, doc: doc })
                    lay.finish(); settle()
                    let prevSlider = false
                    for (let w = 1920; w >= 320; w -= 16) {
                        lay.width = w; lay.finish()
                        tryVerify(() => lay.ready && !lay.itemAt([]).animating, 2000)
                        wait(10)
                        const activeDoc = lay.merged(lay.variant)
                        const drawn = (i) => i >= 0 && lay.itemAt([i]).visible && lay.itemAt([i]).width > 0.5
                        const slider = activeDoc.items.findIndex(d => d.type === "volume")
                        const key = activeDoc.items.findIndex(d => d.id === "volume")
                        const titleIdx = activeDoc.items.findIndex(d => d.type === "title")
                        if (slider >= 0 && key >= 0) {
                            verify(!(drawn(slider) && drawn(key)), id + " at " + w + ": the slider and its key together")
                            if (prevSlider && !drawn(slider))
                                verify(drawn(key), id + " at " + w + ": the slider dropped without its key")
                        }
                        if ((id !== "modern-centre" || w < 700) && titleIdx >= 0 && key >= 0 && !activeDoc.items[titleIdx].hidden && drawn(titleIdx))
                            verify(drawn(slider) || drawn(key), id + " at " + w + ": volume stays while title is drawn")
                        prevSlider = slider >= 0 && drawn(slider)
                        let end = 0
                        for (let i = 0; i < activeDoc.items.length; ++i) {
                            const s = lay.itemAt([i])
                            if (s && s.visible && s.width > 0.5) end = Math.max(end, s.x + s.width)
                        }
                        compare(Math.round(end), w - activeDoc.padRight, id + " at " + w + ": the end")
                    }
                    lay.destroy()
                }
            } finally {
                g.PlayerState = was; if (!dl) delete g.Downloads
                for (const k in keep) { if (keep[k] === undefined) delete g[k]; else g[k] = keep[k] }
            }
        }
        function test_brutalist_bars_keep_a_usable_seek_bar() {
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads, keep = { Library: g.Library, Queue: g.Queue, Settings: g.Settings }
            g.PlayerState = Object.assign({}, was, { hasTrack: true, duration: 240, position: 30, isPlaying: true,
                trackTitle: "An Exceedingly Long Song Title That Keeps Going Well Past Any Bar", trackChannel: "Artist", currentTrack: { id: "t" } })
            if (!g.Downloads) g.Downloads = { prefix: () => "", mark: () => "" }
            g.Library = libStub; g.Queue = { count: 120, currentIndex: 0 }; g.Settings = { cookieSource: "", uiGet: () => undefined, volume: 0.72 }
            const tsWas = Object.assign({}, Theme.ts)
            const strip = items => items.filter(c => c.mini !== true).map(c => c.items ? Object.assign({}, c, { items: strip(c.items) }) : c)
            for (const theme of ["swiss", "concrete-raw", "signal", "raw", "brutalissimo"]) {
                const r = new XMLHttpRequest()
                r.open("GET", Qt.resolvedUrl("../../src/qml/themes/" + theme + "/theme.json"), false)
                r.send()
                if (!r.responseText && ["raw", "signal", "concrete-raw", "swiss"].indexOf(theme) >= 0) continue
                const t = JSON.parse(r.responseText)
                for (const k in t.settings) Theme.ts[k] = t.settings[k]
                Theme.tsChanged()
                for (const id of [t.settings.barMain, t.settings.barMini]) {
                    const mini = id === t.settings.barMini && id !== t.settings.barMain
                    const doc = JSON.parse(JSON.stringify(t.bars[id].doc))
                    if (!mini) { doc.items = strip(doc.items); for (const v of doc.variants || []) v.items = strip(v.items) }
                    const lay = flexC.createObject(scene, { width: 1920, height: doc.height, doc: doc })
                    lay.finish(); settle()
                    for (let w = 378; w <= 1920; w += 6) {
                        lay.width = w; wait(20)
                        tryVerify(() => lay.itemAt([0]) && lay.itemAt([0]).visible, 2000)
                        const at = theme + " " + id + " at " + w + ": "
                        const drawn = []
                        const go = (path) => {
                            const s = lay.itemAt(path)
                            if (!s || !s.visible || s.width <= 0.5) return
                            if (s.isBox && s.doc.look && !(s.doc.items || []).length) verify(s.width >= 20, at + "empty cell " + s.width)
                            if (!s.isBox) { drawn.push({ s: s, t: s.doc.type + (s.doc.id ? ":" + s.doc.id : "") }); return }
                            const kids = []
                            for (let i = 0; lay.itemAt(path.concat([i])); ++i) {
                                const k = lay.itemAt(path.concat([i]))
                                if (k.visible && k.width > 0.5) kids.push(k)
                                go(path.concat([i]))
                            }
                            for (const k of kids) {
                                verify(k.x >= -0.5 && k.x + k.width <= s.width + 0.5, at + k.doc.type + " inside its box: " + k.x + "+" + k.width + " in " + s.width)
                                for (const o of kids) if (o !== k && Math.abs(o.y - k.y) < 0.5)
                                    verify(o.x >= k.x + k.width - 0.5 || o.x + o.width <= k.x + 0.5, at + k.doc.type + " clear of " + o.doc.type)
                            }
                        }
                        for (let i = 0; lay.itemAt([i]); ++i) go([i])
                        const seek = drawn.find(c => c.t === "scrub")
                        verify(seek && seek.s.width >= 120, at + "seek bar " + (seek ? seek.s.width : "not drawn") + " " + drawn.map(c => c.t + "=" + Math.round(c.s.width)).join(" ") + " bar " + lay.width)
                        for (const need of ["prev", "play", "next", mini ? "button:mini" : "button:queue"])
                            verify(drawn.some(c => c.t === need), at + need + " drawn")
                    }
                    lay.destroy()
                }
                for (const k in Theme.ts) if (!(k in tsWas)) delete Theme.ts[k]
                Object.assign(Theme.ts, tsWas); Theme.tsChanged()
            }
            g.PlayerState = was; if (!dl) delete g.Downloads
            for (const k in keep) { if (keep[k] === undefined) delete g[k]; else g[k] = keep[k] }
        }
        function test_shrink_children_give_up_the_overflow() {
            const lay = flexC.createObject(null, { width: 200, doc:
                { dir: "down", gap: 0, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [
                    { type: "spacer", width: 150, shrink: true }, { type: "spacer", width: 50, shrink: true }, { type: "spacer", width: 30 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 0).width, 112.5)
            compare(cell(lay, 0, 1).width, 37.5)
            compare(cell(lay, 0, 2).width, 30)
            compare(cell(lay, 0, 2).x, 170)
            lay.width = 400; wait(20)
            compare(cell(lay, 0, 0).width, 150)
            lay.destroy()
        }
        function test_flex_shares_the_leftover() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: "fill" }, { type: "spacer", width: 30 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 0).x, 0); compare(cell(lay, 0, 0).width, 50)
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 1).width, 200)
            compare(cell(lay, 0, 2).x, 270); compare(cell(lay, 0, 2).width, 30)
            lay.destroy()
        }
        function test_a_side_can_be_padded_on_its_own() {
            const flexed = (doc) => {
                const lay = flexC.createObject(null, { width: 300, doc: doc })
                lay.finish(); settle(); return lay
            }
            let lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 10, padRight: 10, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: "fill" } ] } ] })
            compare(cell(lay, 0, 0).width, 280, "pad takes off both ends")
            lay.destroy()
            lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 10, padRight: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: "fill" } ] } ] })
            compare(cell(lay, 0, 0).width, 250, "only the right end pulls in")
            lay.destroy()
            lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 10, padRight: 10, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, padLeft: 10, padRight: 60, reach: "sides", items: [ { type: "spacer", width: "fill" } ] } ] })
            compare(cell(lay, 0, 0).width, 230, "the child's right padding wins")
            lay.destroy()
        }

        function test_a_cell_can_hold_the_space_after_it() {
            const flexed = (doc) => {
                const lay = flexC.createObject(null, { width: 300, doc: doc })
                lay.finish(); settle(); return lay
            }
            let lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 0, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", gapAfter: 30, width: "fill" } ] } ] })
            compare(cell(lay, 0, 1).x, 50, "the run still starts where it did")
            compare(cell(lay, 0, 1).width, 220, "the trailing gap is held off the end")
            lay.destroy()
            lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 0, maxH: 20, items: [ { type: "spacer", gapAfter: 12, width: 50 }, { type: "spacer", gapBefore: 8, width: 40 }, { type: "spacer", width: "fill" } ] } ] })
            compare(cell(lay, 0, 1).x, 70, "12 after the first plus 8 before the second")
            compare(cell(lay, 0, 2).x, 110, "and the run carries on from there")
            lay.destroy()
            lay = flexed({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 0, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: 40 } ] } ] })
            compare(cell(lay, 0, 1).x, 50, "no gapAfter, no space")
            lay.destroy()
        }

        function test_a_flex_cell_stops_at_its_maxW() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", maxW: 60, width: "fill" }, { type: "spacer", width: "fill" }, { type: "spacer", width: 10 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 0).width, 60)
            compare(cell(lay, 0, 1).x, 70); compare(cell(lay, 0, 1).width, 210)
            lay.destroy()
        }
        function test_a_centred_cell_and_its_sides() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 40 }, { type: "spacer", centre: true, width: 100 }, { type: "spacer", width: 40 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 1).x, 100)
            compare(cell(lay, 0, 0).x, 50)
            compare(cell(lay, 0, 2).x, 210)
            lay.destroy()
        }
        function test_a_side_with_flex_fills_its_half() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 20 }, { type: "spacer", width: "fill" }, { type: "spacer", centre: true, width: 100 }, { type: "spacer", width: "fill" }, { type: "spacer", width: 20 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 0).x, 0)
            compare(cell(lay, 0, 1).width, 60)
            compare(cell(lay, 0, 4).x, 280)
            lay.destroy()
        }
        function test_a_cell_under_its_hideUnder_steps_aside() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", hideUnder: 500, width: 50 }, { type: "spacer", width: "fill" } ] } ] } })
            lay.finish(); settle()
            verify(!cell(lay, 0, 0).visible)
            compare(cell(lay, 0, 1).x, 0); compare(cell(lay, 0, 1).width, 300)
            lay.width = 600; settle()
            verify(cell(lay, 0, 0).visible)
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 1).width, 540)
            lay.destroy()
        }
        function test_a_variant_replaces_the_rows_under_its_width() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 77, padLeft: 0, padRight: 0, variants: [ { dir: "down", gap: 4, height: 56, maxWidth: 400, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } ], items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] }, { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } })
            lay.finish(); settle()
            compare(lay.merged(lay.variant).items.length, 1); compare(lay.barHeight, Theme.bar(56))
            lay.width = 500; settle()
            compare(lay.merged(lay.variant).items.length, 2); compare(lay.barHeight, Theme.bar(77))
            lay.destroy()
        }
        function test_the_height_waits_for_the_arrangement_drawn() {
            const lay = flexC.createObject(null, { width: 500, doc:
                { dir: "down", gap: 4, height: 77, padLeft: 0, padRight: 0, variants: [ { dir: "down", gap: 4, height: 56, maxWidth: 400, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } ], items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] }, { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } })
            lay.finish(); settle()
            lay.width = 300
            verify(lay.alt); verify(!lay.altLaid); verify(!lay.showsAlt)
            compare(lay.barHeight, Theme.bar(77))
            tryVerify(() => lay.showsAlt)
            compare(lay.barHeight, Theme.bar(56))
            lay.destroy()
        }
        function test_a_gap_on_the_first_cell_insets_it_from_the_edge() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", gapBefore: 20, width: 50 }, { type: "spacer", width: "fill" }, { type: "spacer", centre: true, width: 60 }, { type: "spacer", width: "fill" }, { type: "spacer", gapBefore: 5, width: 30 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 0).x, 20)
            compare(cell(lay, 0, 2).x, 120)
            compare(cell(lay, 0, 3).x, 190)
            compare(cell(lay, 0, 4).x, 270)
            lay.destroy()
        }
        function test_both_arrangements_stay_built_across_the_threshold() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 77, padLeft: 0, padRight: 0, variants: [ { dir: "down", gap: 4, height: 56, maxWidth: 400, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } ], items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 }, { type: "spacer", width: 20 } ] } ] } })
            lay.finish(); settle()
            const built = Theme.cellBuilds
            verify(lay.alt); compare(box(lay, [0]).slotCount(), 1)
            lay.width = 500; settle()
            verify(!lay.alt); compare(box(lay, [0]).slotCount(), 2)
            lay.width = 300; settle()
            verify(lay.alt); compare(box(lay, [0]).slotCount(), 1)
            compare(Theme.cellBuilds, built)
            lay.destroy()
        }
        function test_a_morph_squeezes_cells_in_and_out() {
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: 30 }, { type: "spacer", width: 20 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 2).x, 100)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: 20 }, { type: "spacer", width: 40 } ] } ] }
            wait(20)
            compare(box(lay, [0]).slotCount(), 4)
            verify(cell(lay, 0, 1).leaving)
            compare(cell(lay, 0, 3).x, 90)
            wait(80)
            verify(cell(lay, 0, 1).width > 0 && cell(lay, 0, 1).width < 30)
            verify(cell(lay, 0, 3).width > 0 && cell(lay, 0, 3).width < 40)
            verify(cell(lay, 0, 2).x < 90 && cell(lay, 0, 2).x > 60)
            wait(300)
            compare(box(lay, [0]).slotCount(), 3)
            compare(cell(lay, 0, 1).x, 60); compare(cell(lay, 0, 2).x, 90); compare(cell(lay, 0, 2).width, 40)
            lay.destroy()
        }
        function foldDoc(fold, hidden) {
            const d = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 28, items: [
                { type: "spacer", width: 50 }, { type: "thumb", width: 48, height: 28, hidden: hidden }, { type: "spacer", width: 30 } ] } ] }
            if (fold) d.fold = fold
            return d
        }
        function glide(c, to, each) {
            let n = 0
            for (let i = 0; i < 600 && c.width !== to; ++i) {
                if (c.width > 0 && c.width < Math.max(to, c.restW)) { each(); ++n }
                wait(5)
            }
            compare(c.width, to)
            return n
        }
        function test_fold_clip_keeps_a_hidden_cell_drawn_while_it_closes() {
            Theme.ts.motion = { move: 800 }; Theme.tsChanged()
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc: foldDoc("clip", false) })
            lay.finish(); settle()
            const thumb = cell(lay, 0, 1)
            compare(thumb.width, 48)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = foldDoc("clip", true)
            let last = 48
            let n = glide(thumb, 0, () => {
                verify(thumb.visible, "drawn while it closes")
                verify(thumb.width <= last, "closing on the move: " + thumb.width)
                compare(thumb.body.width, 48)
                verify(thumb.clip)
                last = thumb.width
            })
            verify(n >= 3, "closed over several frames: " + n)
            verify(!thumb.visible)
            compare(box(lay, [0]).slotCount(), 3)
            lay.doc = foldDoc("clip", false)
            last = 0
            n = glide(thumb, 48, () => {
                verify(thumb.visible, "drawn while it opens")
                verify(thumb.width >= last, "opening on the move: " + thumb.width)
                compare(thumb.body.width, 48)
                last = thumb.width
            })
            verify(n >= 3, "opened over several frames: " + n)
            compare(thumb.width, 48)
            lay.destroy()
            delete Theme.ts.motion; Theme.tsChanged()
        }
        function test_fold_clip_closes_at_the_seam() {
            Theme.ts.motion = { move: 800 }; Theme.tsChanged()
            const doc = h => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, fold: "clip", items: [ { type: "panel", dir: "across", gap: 10, maxH: 28, items: [
                { type: "spacer", width: 50 }, { type: "thumb", width: 48, height: 28, hidden: h }, { type: "thumb", width: 48, height: 28, hidden: h },
                { type: "spacer", width: 30 } ] } ] })
            const lay = flexC.createObject(null, { width: 400, bar: { morphing: false, docOverride: null, customising: false }, doc: doc(false) })
            lay.finish(); settle()
            const a = cell(lay, 0, 1), b = cell(lay, 0, 2), after = cell(lay, 0, 3)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            const check = what => {
                verify(b.x >= a.x + a.width - 0.5, what + ": the second at or after the first's edge: " + b.x + " < " + (a.x + a.width))
                verify(after.x >= b.x + b.width - 0.5, what + ": the next at or after the second's edge: " + after.x + " < " + (b.x + b.width))
            }
            lay.doc = doc(true)
            for (const t of [150, 150, 150, 150]) { wait(t); check("closing") }
            wait(500)
            compare(a.width, 0); compare(b.width, 0)
            compare(after.x, 60)
            verify(a.x <= b.x && b.x <= after.x)
            lay.doc = doc(false)
            for (const t of [150, 150, 150, 150]) { wait(t); check("opening") }
            lay.destroy()
            delete Theme.ts.motion; Theme.tsChanged()
        }
        function test_fold_clip_opens_at_the_width_it_ends_at() {
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads
            g.PlayerState = Object.assign({}, was, { hasTrack: true, trackTitle: "An Exceedingly Long Song Title", trackChannel: "Artist",
                                                     currentTrack: { id: "t" } })
            if (!g.Downloads) g.Downloads = { prefix: () => "" }
            Theme.ts.motion = { move: 800 }; Theme.tsChanged()
            const doc = h => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, fold: "clip", items: [ { type: "panel", dir: "across", gap: 10, maxH: 28, items: [
                { type: "spacer", width: 20 }, { type: "title", lines: 2, artist: "below", width: "fill", maxW: 220, hidden: h }, { type: "spacer", width: 30 } ] } ] })
            const lay = flexC.createObject(null, { width: 180, bar: { morphing: false, docOverride: null, customising: false }, doc: doc(true) })
            lay.finish(); settle()
            const title = cell(lay, 0, 1)
            compare(title.width, 0)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = doc(false)
            const n = glide(title, 110, () => compare(title.body.width, 110))
            verify(n >= 3, "opened over several frames: " + n)
            lay.destroy()
            delete Theme.ts.motion; Theme.tsChanged()
            g.PlayerState = was; if (!dl) delete g.Downloads
        }
        function test_fold_clip_never_elides_the_title() {
            const g = Function("return this")()
            const was = g.PlayerState, dl = g.Downloads
            g.PlayerState = Object.assign({}, was, { hasTrack: true, trackTitle: "Morning Static", trackChannel: "Artist",
                                                     currentTrack: { id: "t" } })
            if (!g.Downloads) g.Downloads = { prefix: () => "" }
            Theme.ts.motion = { move: 800 }; Theme.tsChanged()
            const doc = h => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, fold: "clip", items: [ { type: "panel", dir: "across", gap: 10, maxH: 28, items: [
                { type: "spacer", width: 20 }, { type: "title", lines: 2, artist: "below", width: 220, hidden: h }, { type: "spacer", width: 30 } ] } ] })
            const lay = flexC.createObject(null, { width: 400, bar: { morphing: false, docOverride: null, customising: false }, doc: doc(false) })
            lay.finish(); settle()
            const title = cell(lay, 0, 1)
            const texts = []
            const walk = o => { for (const c of o.children) { if (!c.visible) continue; if (c.hasOwnProperty("truncated") && c.text) texts.push(c); walk(c) } }
            walk(title.body)
            verify(texts.length > 0, "the title's words")
            const restW = texts.map(t => t.width)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = doc(true)
            const n = glide(title, 0, () => {
                verify(title.visible, "drawn while it closes: " + title.width)
                texts.forEach((x, i) => { verify(!x.truncated, "not elided: " + x.text); compare(x.width, restW[i]) })
            })
            verify(n >= 3, "closed over several frames: " + n)
            lay.destroy()
            delete Theme.ts.motion; Theme.tsChanged()
            g.PlayerState = was; if (!dl) delete g.Downloads
        }
        function test_without_fold_a_hidden_cell_goes_at_once() {
            Theme.ts.motion = { move: 800 }; Theme.tsChanged()
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc: foldDoc("", false) })
            lay.finish(); settle()
            const thumb = cell(lay, 0, 1)
            lay.bar = { morphing: true, docOverride: null, customising: false }
            lay.doc = foldDoc("", true)
            wait(200)
            verify(!thumb.visible)
            compare(thumb.body.width, thumb.width)
            lay.destroy()
            delete Theme.ts.motion; Theme.tsChanged()
        }
        function test_a_cell_added_by_an_edit_opens_where_it_belongs() {
            const lay = flexC.createObject(null, { width: 300, bar: { morphing: false, docOverride: null, customising: false }, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: 40 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 1).x, 60)
            verify(!cell(lay, 0, 0).gliding)
            lay.doc = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: 30 }, { type: "spacer", width: 40 } ] } ] }
            wait(20)
            compare(box(lay, [0]).slotCount(), 3)
            verify(box(lay, [0]).animating)
            verify(cell(lay, 0, 1).gliding)
            compare(cell(lay, 0, 1).x, 60)
            wait(80)
            verify(cell(lay, 0, 1).width > 0 && cell(lay, 0, 1).width < 30)
            wait(400)
            compare(cell(lay, 0, 1).width, 30); compare(cell(lay, 0, 2).x, 100)
            verify(!box(lay, [0]).animating)
            lay.destroy()
        }
        function test_a_thumb_follows_the_art_scale() {
            Theme.held = true
            Theme.ts.artScale = 1.5; Theme.ts.barScale = 1.25; Theme.tsChanged()
            try {
                const lay = laid({ dir: "across", gap: 10, height: 40, padLeft: 0, padRight: 0, items: [
                    { type: "thumb", width: 48, height: 28 }, { type: "spacer", width: 20 } ] })
                tryCompare(lay.itemAt([0]), "width", Theme.art(48))
                compare(Theme.art(48), 72)
                compare(lay.itemAt([0]).height, Theme.art(28))
                compare(lay.itemAt([1]).width, Theme.bar(20))
                compare(lay.itemAt([1]).x - lay.itemAt([0]).width, Theme.bar(10))
                lay.destroy()
            } finally {
                delete Theme.ts.artScale; delete Theme.ts.barScale; Theme.tsChanged(); Theme.held = false
            }
        }
        function test_controls_follow_the_control_scale_data() {
            return [ { tag: "bar 1.25, control 1", bar: 1.25, ctl: 1 }, { tag: "bar 1, control 1.25", bar: 1, ctl: 1.25 } ]
        }
        function test_controls_follow_the_control_scale(d) {
            Theme.held = true
            Theme.ts.barScale = d.bar; Theme.ts.controlScale = d.ctl; Theme.tsChanged()
            try {
                const lay = laid({ dir: "across", gap: 10, height: 40, padLeft: 0, padRight: 0, items: [
                    { type: "spacer", width: 24 }, { type: "volume", width: 124 }, { type: "next", discW: 40, discH: 26, size: 26, width: 40 } ] })
                tryCompare(lay.itemAt([1]), "width", Theme.ctl(124))
                compare(lay.itemAt([0]).width, Theme.bar(24))
                compare(lay.itemAt([1]).x - lay.itemAt([0]).width, Theme.bar(10))
                compare(lay.itemAt([2]).width, Theme.ctl(40))
                compare(lay.itemAt([2]).x - lay.itemAt([1]).x - lay.itemAt([1]).width, Theme.bar(10))
                lay.destroy()
            } finally {
                delete Theme.ts.barScale; delete Theme.ts.controlScale; Theme.tsChanged(); Theme.held = false
            }
        }
        function test_an_edit_keeps_the_cell_and_glides() {
            const lay = flexC.createObject(null, { width: 400,
                bar: { morphing: false, docOverride: null, customising: false }, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 30, items: [ { type: "thumb", height: 28, width: 48 }, { type: "spacer", width: 20 } ] } ] } })
            lay.finish(); wait(150)
            const thumb = cell(lay, 0, 0)
            const builds = Theme.cellBuilds
            compare(thumb.width, Theme.art(48))
            lay.doc = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 30, items: [ { type: "thumb", height: 37, width: 64 }, { type: "spacer", width: 20 } ] } ] }
            const seen = []
            const note = () => seen.push(thumb.width)
            thumb.widthChanged.connect(note)
            wait(25)
            compare(Theme.cellBuilds, builds)
            compare(cell(lay, 0, 0), thumb)
            compare(box(lay, [0]).slotCount(), 2)
            tryCompare(thumb, "width", Theme.art(64), 2000)
            thumb.widthChanged.disconnect(note)
            verify(seen.some(w => w > Theme.art(48) && w < Theme.art(64)), "glides: " + seen)
            lay.destroy()
        }
        function test_a_width_change_is_laid_out_before_the_frame() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: "fill" }, { type: "spacer", width: 30 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 2).x, 270)
            lay.width = 500
            compare(cell(lay, 0, 2).x, 470)
            compare(cell(lay, 0, 1).width, 400)
            lay.width = 300
            compare(cell(lay, 0, 2).x, 270)
            lay.destroy()
        }
        function test_a_cell_gone_under_its_hideUnder_leaves_no_room_for_a_frame() {
            const lay = flexC.createObject(null, { width: 500, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "spacer", width: 50 }, { type: "spacer", width: "fill" }, { type: "spacer", hideUnder: 400, width: 30 }, { type: "spacer", width: 30 } ] } ] } })
            lay.finish(); settle()
            compare(cell(lay, 0, 3).x, 470)
            lay.width = 380
            verify(!cell(lay, 0, 2).visible)
            compare(cell(lay, 0, 3).x, 350)
            compare(cell(lay, 0, 1).width, 280)
            lay.width = 500
            verify(cell(lay, 0, 2).visible)
            compare(cell(lay, 0, 2).x, 430)
            compare(cell(lay, 0, 3).x, 470)
            compare(cell(lay, 0, 1).width, 360)
            lay.destroy()
        }
        Component { id: ownHC; BarLayout { height: barHeight } }
        function test_an_empty_row_builds_without_a_binding_loop_data() {
            return [ { tag: "sync", mode: Qt.Synchronous }, { tag: "async", mode: Qt.Asynchronous } ]
        }
        function test_an_empty_row_builds_without_a_binding_loop(data) {
            failOnWarning(/Binding loop/)
            const doc = { dir: "down", gap: 4, height: 77, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 24, items: [ { type: "spacer", width: 10 } ] }, { type: "panel", dir: "across", gap: 8, maxH: 20, items: [  ] }, { type: "panel", dir: "across", gap: 8, maxH: 28, items: [ { type: "spacer", width: 10 } ] } ] }
            const inc = ownHC.incubateObject(null, { width: 300, doc: doc }, data.mode)
            tryVerify(() => inc.status === Component.Ready, 2000)
            const lay = inc.object
            lay.finish(); settle()
            compare(lay.itemAt([]).collapsedExtent, Theme.bar(20) + Theme.bar(4))
            compare(lay.height, lay.barHeight)
            lay.destroy()
        }
        function test_rows_stack_and_centre() {
            const lay = flexC.createObject(null, { width: 300, height: 77, doc:
                { dir: "down", gap: 4, height: 77, justify: "centre", offset: 2, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 28, items: [ { type: "spacer", width: 10 } ] }, { type: "panel", dir: "across", gap: 8, maxH: 24, items: [ { type: "spacer", width: 10 } ] } ] } })
            lay.finish(); settle()
            compare(lay.itemAt([0]).y, (77 - 56) / 2 + 2)
            compare(lay.itemAt([1]).y, (77 - 56) / 2 + 2 + 28 + 4)
            Theme.held = true
            Theme.ts.insets = { player: { top: 4, bottom: 6 } }; Theme.tsChanged(); settle()
            try {
                compare(lay.itemAt([0]).y, (77 - 56) / 2 + 2)
                Theme.ts.insets = { player: { top: 14, bottom: 6 } }; Theme.tsChanged(); settle()
                compare(lay.itemAt([0]).y, 14)
            } finally {
                delete Theme.ts.insets; Theme.tsChanged(); Theme.held = false
                lay.destroy()
            }
        }
        function test_the_other_bars_slot_lays_out_by_its_cuts() {
            const doc = { dir: "across", gap: 8, height: 56, padLeft: 0, padRight: 0, items: [ { type: "spacer", width: 10 } ] }
            const own = flexC.createObject(null, { width: 300, height: 56, bar: fakeBar, doc: doc })
            const other = flexC.createObject(null, { width: 300, height: 56, bar: fakeBar, asOther: true, doc: doc })
            own.finish(); other.finish(); settle()
            compare(own.itemAt([0]).y, (56 - 0 - 1 - 24) / 2 + 12)
            compare(other.itemAt([0]).y, 1 + (56 - 1 - 1 - 24) / 2 + 12)
            compare(other.insetName, "miniPlayer")
            compare(own.insetName, "player")
            Theme.held = true
            Theme.ts.insets = { player: { top: 10, bottom: 6 } }; Theme.tsChanged(); settle()
            try {
                compare(own.itemAt([0]).y, (56 - 0 - 1 - 24) / 2 + 12)
            } finally {
                delete Theme.ts.insets; Theme.tsChanged(); Theme.held = false
                own.destroy(); other.destroy()
            }
        }
        function test_the_theme_inset_adds_to_the_side_pad() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 12, padRight: 12, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: "fill" } ] } ] } })
            lay.finish(); settle()
            compare(lay.itemAt([0]).x, 12); compare(lay.itemAt([0]).width, 276)
            Theme.held = true
            Theme.ts.insets = { player: { left: 4, right: 18 } }; Theme.tsChanged(); settle()
            compare(lay.itemAt([0]).x, 16); compare(lay.itemAt([0]).width, 254)
            lay.doc = { dir: "down", gap: 4, height: 40, padLeft: 2, padRight: 2, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: "fill" } ] } ] }
            tryCompare(lay.itemAt([0]), "x", 6); tryCompare(lay.itemAt([0]), "width", 274)
            delete Theme.ts.insets; Theme.tsChanged(); Theme.held = false
            lay.destroy()
        }
        function test_a_plate_without_a_tail_ends_at_its_circle() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "panel", dir: "across", gap: 10, inset: -10, look: "accent", maxH: 20, shape: "circles", items: [ { type: "spacer", width: 20 } ] } ] } ] })
            const plate = findChild(cell(lay, 0, 0), "stackPlate")
            verify(plate !== null)
            verify(plate.outline.indexOf("60.00") < 0, plate.outline)
            lay.destroy()
        }
        function test_a_row_pads_above_and_below_its_cells() {
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 80, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 60, padBottom: 9, padTop: 4, items: [ { type: "thumb", height: 20, width: 10 } ] } ] } })
            lay.finish(); settle()
            const row = lay.itemAt([0]), c = cell(lay, 0, 0)
            compare(row.height, c.fitH + 13)
            compare(c.y, 4)
            lay.doc = { dir: "down", gap: 4, height: 80, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, padBottom: 9, padTop: 4, items: [ { type: "thumb", height: 20, width: 10 } ] } ] }
            tryCompare(lay.itemAt([0]), "height", 30, 1000)
            lay.destroy()
        }
        function test_an_edge_row_follows_the_interface_size() {
            const saved = Theme.ts.uiScale
            const lay = flexC.createObject(null, { width: 300, doc:
                { dir: "down", gap: 4, height: 100, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "down", height: "fill", justify: "end", padBottom: 0, reach: "bottom", items: [ { type: "panel", dir: "across", gap: 8, height: 108, padLeft: 0, padRight: 0, items: [ { type: "spacer", width: "fill" } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            lay.finish(); settle()
            const at = () => lay.height - Theme.bar(108) / 2
            fuzzyCompare(lay.itemRectAt([0, 0, 0], lay).y, at(), 0.01)
            try {
                for (const k of [1.6, 0.8, 1.25, 1]) {
                    Theme.ts.uiScale = k; Theme.tsChanged(); wait(0)
                    compare(lay.height, Theme.bar(100))
                    fuzzyCompare(lay.itemRectAt([0, 0, 0], lay).y, at(), 0.01, "at " + k)
                }
            } finally {
                Theme.ts.uiScale = saved; Theme.tsChanged()
                lay.destroy()
            }
        }
        function test_converted_edge_bands_keep_their_lines() {
            const lay = flexC.createObject(scene, { width: 300, doc:
                { dir: "down", gap: 4, height: 100, id: "edge-test", name: "Edge rows", padLeft: 12, padRight: 12, items: [ { type: "panel", dir: "across", gap: 6, maxH: 24, items: [ { type: "spacer", width: 30 } ] }, { type: "panel", dir: "down", height: "fill", justify: "end", padBottom: 49, reach: "bottom", items: [ { type: "panel", dir: "across", gap: 8, height: 14, padLeft: 20, padRight: 12, items: [ { type: "spacer", width: 40 } ] }, { type: "panel", dir: "across", gap: 8, gapBefore: 3, height: 10, padLeft: 12, padRight: 12, items: [ { type: "spacer", width: 50 } ] }, { type: "panel", dir: "across", gap: 2, gapBefore: 0, height: 10, padLeft: 12, padRight: 12, items: [ { type: "spacer", width: 60 } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            lay.finish(); settle()
            compare(lay.height, Theme.bar(100))
            const centre = (path) => { const r = lay.itemRectAt(path, lay); return r.y + r.height / 2 }
            compare(centre([1, 0, 0]), 21)
            compare(centre([1, 1, 0]), 36)
            compare(centre([1, 2, 0]), 46)
            compare(lay.itemRectAt([1, 0, 0], lay).x, 20)
            compare(lay.itemRectAt([1, 1, 0], lay).x, 12)
            lay.destroy()
        }
        function test_a_transport_glyph_follows_the_interface_size() {
            const saved = Theme.ts.uiScale
            const named = transportC.createObject(scene, { host: { type: "prev", doc: { glyph: 11, size: 26 } } })
            const fallback = transportC.createObject(scene, { host: { type: "next", doc: { size: 26 } } })
            try {
                for (const k of [1, 1.6, 0.8]) {
                    Theme.ts.uiScale = k; Theme.tsChanged()
                    compare(named.glyphSize, Theme.ctl(11), "named at " + k)
                    compare(fallback.glyphSize, Theme.ctl(26 * 0.62), "fallback at " + k)
                }
            } finally {
                Theme.ts.uiScale = saved; Theme.tsChanged()
                named.destroy(); fallback.destroy()
            }
        }
        function named(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = named(c, name); if (f) return f }
            return null
        }
        function cellHost(type, doc) {
            return { type: type, doc: doc, scaled: (px) => px, layout: null, bar: null, inkOr: (d) => d,
                     fmt: (v) => "0:00" }
        }
        function test_a_scrub_knob_is_the_layouts_own() {
            Theme.held = true
            Theme.ts.scrubberKnobSize = 10; Theme.tsChanged()
            const own = scrubC.createObject(scene, { width: 200, host: cellHost("scrub", { knob: 16 }) })
            const theme = scrubC.createObject(scene, { width: 200, host: cellHost("scrub", { knob: -1 }) })
            const unset = scrubC.createObject(scene, { width: 200, host: cellHost("scrub", {}) })
            const none = scrubC.createObject(scene, { width: 200, host: cellHost("scrub", { knob: 0 }) })
            try {
                compare(own.knobSize, 16); compare(theme.knobSize, 10); compare(unset.knobSize, 10)
                verify(named(own, "scrubKnob").visible); verify(!named(none, "scrubKnob").visible)
                compare(named(own, "scrubKnob").height, GridUi.knobOn(Theme.ctl(16), named(own, "scrubTrack").height))
                compare(named(theme, "scrubKnob").height, GridUi.knobOn(Theme.ctl(10), named(theme, "scrubTrack").height))
                Theme.ts.scrubberKnobSize = 0; Theme.tsChanged()
                verify(named(own, "scrubKnob").visible, "a layout's knob draws under a theme with none")
                verify(!named(unset, "scrubKnob").visible)
            } finally {
                own.destroy(); theme.destroy(); unset.destroy(); none.destroy()
                delete Theme.ts.scrubberKnobSize; Theme.tsChanged(); Theme.held = false
            }
        }
        function titleText(t) { return t.children[0].children[0] }
        function test_a_size_takes_a_step_name() {
            compare(Theme.sizeBase("body"), 12); compare(Theme.sizeBase(15), 15); compare(Theme.sizeBase("nope"), 0)
            const title = titleC.createObject(scene, { width: 200, host: cellHost("title", { size: "body" }) })
            const time = timesC.createObject(scene, { host: cellHost("elapsed", { size: "caption" }) })
            const artist = artistC.createObject(scene, { host: cellHost("artist", { size: "bodyLarge" }) })
            const key = transportC.createObject(scene, { host: { type: "next", doc: { size: "display" } } })
            Theme.held = true
            try {
                compare(titleText(title).font.pixelSize, Theme.fs(12))
                compare(time.children[0].font.pixelSize, Theme.fs(10))
                compare(artist.font.pixelSize, Theme.fs(14))
                compare(key.size, Theme.ctl(32))
                Theme.ts.typeRamp = { body: { size: 15 }, display: { size: 36 } }; Theme.tsChanged()
                compare(titleText(title).font.pixelSize, Theme.fs(15, ""))
                compare(Theme.sizePx("body"), 15)
                compare(key.size, Theme.ctl(36))
            } finally {
                delete Theme.ts.typeRamp; Theme.tsChanged(); Theme.held = false
                title.destroy(); time.destroy(); artist.destroy(); key.destroy()
            }
        }
        function test_a_negative_drop_raises_the_plates_bottom() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "panel", dir: "across", drop: -6, gap: 10, inset: -10, look: "accent", maxH: 20, shape: "circles", items: [ { type: "spacer", width: 20 } ] } ] } ] })
            const plate = findChild(cell(lay, 0, 0), "stackPlate")
            const cy = lay.itemAt([0, 0, 0]).y
            verify(plate.outline.indexOf(" L20.00 " + (cy - 6).toFixed(2)) >= 0, plate.outline)
            verify(plate.outline.indexOf(" A10.00 10.00 0 0 1 0.00 " + (cy - 6).toFixed(2)) >= 0, plate.outline)
            lay.destroy()
        }
        function test_a_box_plate_wraps_the_run() {
            for (const shape of ["rect", "round", "stadium"]) {
                const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 20, items: [ { type: "panel", corners: 5, dir: "across", gap: 10, inset: -4, insetBottom: -6, insetRight: -10, look: "accent", maxH: 20, shape: shape, items: [ { type: "thumb", height: 16, width: 20 }, { type: "thumb", height: 12, width: 30 } ] } ] } ] })
                const row = lay.itemAt([0])
                const look = findChild(cell(lay, 0, 0), "stackLook")
                verify(look !== null, shape)
                const at = (c) => c.mapToItem(row, 0, 0)
                const a = lay.itemAt([0, 0, 0]), b = lay.itemAt([0, 0, 1])
                const bx = at(look), ax = at(a), bbx = at(b)
                compare(bx.x, ax.x - 4)
                compare(bx.y, Math.min(ax.y, bbx.y) - 4)
                compare(look.width, bbx.x + b.width - ax.x + 8 + 6)
                compare(look.height, Math.max(ax.y + a.fitH, bbx.y + b.fitH) - Math.min(ax.y, bbx.y) + 8 + 2)
                compare(look.radius, shape === "rect" ? 0 : shape === "round" ? 5 : Math.min(look.width, look.height) / 2)
                compare(look.role, "accent")
                lay.destroy()
            }
        }
        function test_a_row_surface_takes_its_insets() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, items: [ { type: "panel", dir: "across", gap: 8, insetBottom: 5, insetLeft: 7, insetRight: 11, insetTop: 3, look: "accent", maxH: 30, width: "fill", items: [ { type: "spacer", width: 20 } ] } ] } ] })
            const row = lay.itemAt([0]), face = findChild(cell(lay, 0, 0), "stackLook")
            const at = face.mapToItem(row, 0, 0)
            compare(at.y, 3); compare(at.x, 7)
            compare(face.height, row.height - 8); compare(face.width, row.width - 18)
            lay.destroy()
        }
        function test_the_artist_takes_the_rows_ink_and_width() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, text: "highlight", width: "fill", items: [ { type: "artist" }, { type: "artist", width: 150 } ] } ] } ] })
            const a = lay.itemAt([0, 0, 0]), b = lay.itemAt([0, 0, 1])
            tryCompare(b, "fitW", Theme.bar(150))
            compare(a.body.body.ink, "highlight")
            lay.destroy()
        }
        function test_a_hidden_arrangement_is_laid_out_when_it_returns() {
            const lay = flexC.createObject(scene, { width: 500, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, variants: [ { dir: "down", gap: 4, height: 40, maxWidth: 400, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] } ] } ], items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: "fill" }, { type: "spacer", hideUnder: 450, width: 20 } ] } ] } })
            lay.finish(); settle()
            verify(!lay.alt); verify(lay.mainLaid); verify(lay.altLaid)
            compare(lay.fade, 0)
            const main = lay.itemAt([])
            const w0 = main.slotAtPath([0, 0]).width
            lay.width = 300; settle()
            verify(lay.alt)
            tryCompare(lay, "fade", 1)
            verify(!main.visible)
            lay.width = 320; settle()
            verify(main.dirty)
            lay.width = 480; settle()
            verify(!lay.alt)
            tryVerify(() => main.visible)
            compare(main.slotAtPath([0, 1]).shown, true)
            compare(main.slotAtPath([0, 0]).width, w0 - 20)
            verify(!main.dirty)
            lay.destroy()
        }

        function test_a_child_is_scoped_by_its_id_else_its_type() {
            const lay = laid({ dir: "across", height: 40, items: [
                { type: "panel", id: "deck", items: [ { type: "spacer", width: 10 } ] },
                { type: "panel", items: [ { type: "spacer", id: "gap", width: 10 }, { type: "spacer", width: 10 } ] } ] })
            try {
                compare(lay.itemAt([]).themeScope, "")
                compare(lay.itemAt([0]).body.themeScope, "bar.deck")
                compare(lay.itemAt([1]).body.themeScope, "bar.panel")
                compare(lay.itemAt([1, 0]).body.themeScope, "bar.gap")
                compare(lay.itemAt([1, 1]).body.themeScope, "bar.spacer")
                compare(Theme.scopesOf(lay.itemAt([0, 0]).body).slice(0, 2), ["bar.spacer", "bar.deck"])
            } finally { lay.destroy() }
        }
        function laid(doc, bar) {
            const lay = flexC.createObject(scene, bar ? { width: 300, bar: bar, doc: doc } : { width: 300, doc: doc })
            lay.finish(); settle(); return lay
        }
        function arranging(on) { return { morphing: false, docOverride: null, customising: on, dragHold: 0 } }
        function test_a_panel_lays_its_rows_inside_its_padding() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 4, maxH: 32, pad: 6, padLeft: 10, items: [ { type: "spacer", width: 20 }, { type: "spacer", width: 20 } ] } ] } ] })
            compare(cell(lay, 0, 0).fitW, 60)
            compare(lay.itemAt([0, 0, 0]).x, 10); compare(lay.itemAt([0, 0, 0]).y, 6 + 10)
            compare(lay.itemAt([0, 0, 1]).x, 34)
            compare(lay.itemAt([0, 0]), cell(lay, 0, 0))
            compare(lay.itemRectAt([0, 0, 1], lay).x, 34)
            compare(lay.itemRectAt([0, 0, 0], lay).y, cell(lay, 0, 0).mapToItem(lay, 0, 0).y + 16)
            verify(lay.itemAt([0, 1, 0]) === null)
            lay.destroy()
        }
        function test_a_panels_row_keeps_its_side_padding() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 4, maxH: 32, pad: 6, padLeft: 13, items: [ { type: "spacer", width: 20 }, { type: "spacer", width: 20 } ] } ] } ] })
            compare(cell(lay, 0, 0).fitW, 63)
            compare(lay.itemAt([0, 0, 0]).x, 13)
            compare(lay.itemRectAt([0, 0, 1], lay).x, 37)
            compare(lay.itemAt([0, 0, 1]).x + 20, 63 - 6)
            lay.destroy()
        }
        function test_swapped_containers_keep_their_leaves() {
            const a = { type: "panel", dir: "across", items: [ { type: "thumb", height: 28, width: 48 } ] }
            const b = { type: "panel", dir: "across", items: [ { type: "spacer", width: 20 } ] }
            const lay = laid({ dir: "across", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ a, b ] })
            const thumb = lay.itemAt([0, 0]), spacer = lay.itemAt([1, 0])
            verify(thumb !== null && spacer !== null)
            const builds = Theme.cellBuilds
            lay.doc = { dir: "across", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ b, a ] }
            wait(25)
            compare(Theme.cellBuilds, builds)
            compare(lay.itemAt([1, 0]), thumb)
            compare(lay.itemAt([0, 0]), spacer)
            lay.destroy()
        }
        function test_an_edit_of_one_of_two_alike_stacks_moves_neither() {
            const root = (first) => ({ dir: "across", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [
                { type: "panel", dir: "across", look: "accent", items: first }, { type: "panel", dir: "across", items: [] } ] })
            const lay = laid(root([]))
            const a = lay.itemAt([0]), b = lay.itemAt([1])
            verify(a !== null && b !== null)
            lay.doc = root([ { type: "spacer", width: 20 } ])
            wait(25)
            verify(lay.itemAt([0]) === a, "the first keeps its slot")
            verify(lay.itemAt([1]) === b, "the second keeps its slot")
            compare(a.doc.look, "accent"); verify(b.doc.look === undefined)
            lay.destroy()
        }
        function test_a_stack_nested_into_its_sibling_keeps_the_siblings_leaves() {
            const a = { type: "panel", dir: "across", items: [ { type: "thumb", height: 28, width: 48 } ] }
            const lay = laid({ dir: "across", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [
                a, { type: "panel", dir: "across", items: [ { type: "spacer", width: 20 } ] } ] })
            const outer = lay.itemAt([1]), spacer = lay.itemAt([1, 0])
            lay.doc = { dir: "across", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [
                { type: "panel", dir: "across", items: [ a, { type: "spacer", width: 20 } ] } ] }
            wait(25)
            verify(lay.itemAt([0]) === outer, "the sibling keeps its slot")
            verify(lay.itemAt([0, 1]) === spacer, "and its leaf")
            lay.destroy()
        }
        function test_a_panel_row_count_change_keeps_its_rows() {
            const doc = (more) => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [
                { type: "panel", dir: "down", gap: 4, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 20 } ] } ].concat(more) } ] } ] })
            const lay = laid(doc([]))
            const row = lay.itemAt([0, 0, 0]), inner = lay.itemAt([0, 0, 0, 0])
            verify(row !== null && inner !== null)
            const builds = Theme.cellBuilds
            lay.doc = doc([ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [] } ])
            wait(25)
            compare(Theme.cellBuilds, builds)
            compare(lay.itemAt([0, 0, 0]), row)
            compare(lay.itemAt([0, 0, 0, 0]), inner)
            verify(lay.itemAt([0, 0, 1]) !== null)
            lay.doc = doc([])
            wait(400)
            compare(Theme.cellBuilds, builds)
            compare(lay.itemAt([0, 0, 0, 0]), inner)
            verify(lay.itemAt([0, 0, 1]) === null)
            lay.destroy()
        }
        function test_a_panel_without_a_look_builds_none() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 20 } ] } ] } ] })
            verify(findChild(cell(lay, 0, 0), "stackLook") === null)
            verify(findChild(cell(lay, 0, 0), "stackPlate") === null)
            lay.destroy()
        }
        function test_a_box_look_takes_its_insets_and_corners() {
            for (const shape of ["rect", "round", "stadium"]) {
                const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", corners: 5, dir: "across", gap: 8, insetRight: -3, insetTop: 2, look: "accent", maxH: 20, shape: shape, items: [ { type: "thumb", height: 20, width: 10 } ] } ] } ] })
                const panel = cell(lay, 0, 0), look = findChild(panel, "stackLook")
                verify(look !== null, shape)
                compare(look.x, 0); compare(look.y, 2)
                compare(look.width, panel.width + 3); compare(look.height, panel.height - 2)
                compare(look.radius, shape === "rect" ? 0 : shape === "round" ? 5 : Math.min(look.width, look.height) / 2)
                compare(look.role, "accent")
                lay.destroy()
            }
        }
        function test_a_circles_look_draws_the_plate_path() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", drop: 5, gap: 8, inset: -10, look: "accent", maxH: 20, shape: "circles", tail: 40, items: [ { type: "spacer", width: 20 } ] } ] } ] })
            const plate = findChild(cell(lay, 0, 0), "stackPlate")
            verify(plate !== null)
            verify(findChild(cell(lay, 0, 0), "stackLook") === null)
            const cy = lay.itemAt([0, 0, 0]).y
            verify(plate.outline.indexOf(" L 60.00 " + (cy - 7).toFixed(2)) >= 0, plate.outline)
            verify(plate.outline.indexOf(" A44.00 22.00 0 0 1 16.00 " + (cy + 15).toFixed(2)) >= 0, plate.outline)
            lay.destroy()
        }
        function test_panels_nest() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, padLeft: 5, items: [ { type: "spacer", width: 10 }, { type: "panel", dir: "across", gap: 8, maxH: 20, padLeft: 7, items: [ { type: "spacer", width: 20 } ] } ] } ] } ] })
            const inner = lay.itemAt([0, 0, 1, 0])
            verify(inner !== null)
            compare(inner.fitW, 20)
            compare(lay.itemRectAt([0, 0, 1, 0], lay).x, 5 + 10 + 8 + 7)
            compare(cell(lay, 0, 0).fitW, 5 + 10 + 8 + 7 + 20)
            lay.destroy()
        }
        function test_a_fill_panel_is_its_rows_height() {
            let lay = flexC.createObject(scene, { width: 300, doc:
                { dir: "down", gap: 4, height: 100, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "down", height: "fill", justify: "end", padBottom: 0, reach: "bottom", items: [ { type: "panel", dir: "across", gap: 8, height: 100, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, height: "fill", items: [ { type: "thumb", height: 20, width: 10 } ] } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            lay.finish(); settle()
            const panel = lay.itemAt([0, 0, 0])
            compare(panel.mapToItem(lay, 0, 0).y, 0); compare(panel.height, lay.height)
            lay.destroy()
            lay = laid({ dir: "down", gap: 4, height: 80, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 60, items: [ { type: "thumb", height: 20, width: 10 }, { type: "panel", dir: "across", gap: 8, height: "fill", items: [ { type: "thumb", height: 40, width: 10 } ] } ] } ] })
            compare(cell(lay, 0, 1).y, 0); compare(cell(lay, 0, 1).height, lay.itemAt([0]).height)
            lay.destroy()
        }
        function test_an_edge_row_inside_a_panel_sits_on_its_bottom() {
            const lay = flexC.createObject(scene, { width: 300, doc:
                { dir: "down", gap: 4, height: 100, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "down", height: "fill", justify: "end", padBottom: 0, reach: "bottom", items: [ { type: "panel", dir: "across", gap: 8, height: 108, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "down", insetBottom: 0, insetTop: 8, width: "fill", items: [ { type: "panel", dir: "across", gap: 8, height: 108, padLeft: 0, padRight: 0, items: [ { type: "thumb", height: 20, width: 10 } ] } ] } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            lay.finish(); settle()
            const r = lay.itemRectAt([0, 0, 0, 0, 0], lay)
            compare(r.y + r.height / 2, lay.height - Theme.bar(54))
            verify(!lay.itemAt([0, 0, 0, 0]).layer.enabled)
            lay.destroy()
        }
        function test_a_panels_text_reaches_its_cells_unless_their_scope_sets_it() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, text: "highlight", items: [ { type: "artist" } ] } ] } ] })
            const label = lay.itemAt([0, 0, 0]).body.body
            compare(label.ink, "highlight")
            try {
                Theme.p["textDim@bar.artist"] = "#808080"; Theme.invalidateRoles()
                compare(label.ink, "textDim")
            } finally {
                delete Theme.p["textDim@bar.artist"]; Theme.invalidateRoles()
                lay.destroy()
            }
        }
        function test_an_inner_panel_inherits_the_text() {
            const nested = (text) => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, text: "highlight", items: [
                text ? { type: "panel", dir: "across", gap: 8, maxH: 20, text: text, items: [ { type: "artist" } ] }
                     : { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "artist" } ] } ] } ] } ] })
            const lay = laid(nested(""))
            const path = [0, 0, 0, 0]
            compare(lay.itemAt(path).body.body.ink, "highlight")
            lay.doc = nested("link"); settle()
            compare(lay.itemAt(path).body.body.ink, "link")
            lay.destroy()
        }
        function test_a_panel_whose_cells_all_hide_takes_no_room() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 10, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, look: "accent", maxH: 20, items: [ { type: "spacer", hideUnder: 500, width: 50 }, { type: "spacer", hideUnder: 500, width: 50 } ] }, { type: "spacer", width: "fill" } ] } ] })
            const panel = cell(lay, 0, 0)
            compare(panel.fitW, 0)
            verify(!panel.visible)
            compare(cell(lay, 0, 1).x, 0); compare(cell(lay, 0, 1).width, 300)
            const look = findChild(panel, "stackLook")
            verify(look === null || !look.visible)
            lay.destroy()
        }
        function test_an_empty_panel_is_room_to_drop_into_while_arranging() {
            const doc = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 24, items: [  ] } ] } ] }
            const lay = laid(doc, arranging(true))
            const panel = cell(lay, 0, 0)
            compare(panel.fitW, Theme.bar(48))
            compare(panel.height, Theme.bar(24))
            lay.bar = arranging(false); settle()
            compare(panel.fitW, 0)
            lay.destroy()
        }
        function test_an_empty_panel_opens_while_a_drag_is_in_flight() {
            const doc = { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", items: [  ] } ] } ] }
            const bar = arranging(true)
            const lay = laid(doc, bar)
            const panel = cell(lay, 0, 0)
            compare(panel.fitW, Theme.bar(48)); compare(panel.fitH, Theme.bar(24))
            lay.bar = Object.assign({}, bar, { dragHold: 60 }); lay.finish()
            compare(panel.fitW, Theme.bar(64)); compare(panel.fitH, Theme.bar(28))
            compare(panel.height, Theme.bar(28), "laid at once")
            lay.bar = bar; settle()
            compare(panel.fitH, Theme.bar(24))
            const full = laid({ dir: "down", height: 40, items: [ { type: "panel", dir: "across", items: [ { type: "spacer", width: 10 } ] } ] }, Object.assign({}, bar, { dragHold: 60 }))
            compare(full.itemAt([0]).fitW, 10)
            full.destroy()
            lay.destroy()
        }
        function test_an_empty_panel_with_a_look_draws_it() {
            const lay = flexC.createObject(scene, { width: 300, doc:
                { dir: "down", gap: 4, height: 100, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "down", height: "fill", justify: "end", padBottom: 0, reach: "bottom", items: [ { type: "panel", dir: "across", gap: 8, height: 100, padLeft: 13, padRight: 136, items: [ { type: "panel", height: "fill", look: "accent", width: "fill", items: [  ] } ] } ] } ] } })
            lay.height = Qt.binding(() => lay.barHeight)
            lay.finish(); settle()
            const panel = lay.itemAt([0, 0, 0]), look = findChild(panel, "stackLook")
            verify(panel.visible)
            verify(look !== null && look.visible)
            compare(look.width, 300 - 13 - 136); compare(look.height, lay.height)
            lay.destroy()
        }
        function test_a_panel_finished_while_loading_builds() {
            const lay = flexC.createObject(scene, { width: 300, doc:
                { dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, look: "accent", maxH: 20, items: [ { type: "spacer", width: 20 } ] }, { type: "panel", height: "fill", look: "accent", items: [  ] } ] } ] } })
            wait(0)
            lay.finish()
            settle()
            for (const panel of [cell(lay, 0, 0), cell(lay, 0, 1)]) {
                verify(panel.body !== null)
                verify(panel.ready); verify(panel.shown)
            }
            lay.destroy()
        }
        function test_a_drawn_box_stays_drawn_while_a_new_child_builds() {
            const doc = (more) => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [
                { type: "panel", dir: "across", gap: 8, maxH: 40, look: "accent", items: [
                    { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 20 } ].concat(more) } ] } ] })
            const lay = laid(doc([]), Object.assign(arranging(true), { dragHold: 60 }))
            const outer = lay.itemAt([0]), inner = lay.itemAt([0, 0])
            verify(outer.shown && inner.shown)
            verify(lay.mainLaid); compare(lay.fade, 0)
            let hidden = 0, dimmed = 0
            const watch = () => { if (!outer.shown || !inner.shown) ++hidden; if (lay.fade !== 0) ++dimmed }
            outer.shownChanged.connect(watch); inner.shownChanged.connect(watch); lay.fadeChanged.connect(watch)
            lay.onScreen = false
            lay.doc = doc([ { type: "spacer", width: 30 } ])
            verify(!lay.itemAt([0, 0, 1]).ready, "the new child builds off the frame")
            settle()
            verify(lay.itemAt([0, 0, 1]).shown)
            compare(hidden, 0, "a box round the new child was hidden while it built")
            compare(dimmed, 0, "the arrangement faded while a child built")
            lay.destroy()
        }
        function test_an_empty_box_stays_drawn_while_its_first_child_builds() {
            const doc = (kids) => ({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [
                { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "spacer", width: 10 }, { type: "panel", dir: "across", items: kids } ] } ] })
            const lay = laid(doc([]), Object.assign(arranging(true), { dragHold: 60 }))
            const box = lay.itemAt([0, 1])
            verify(box.shown); compare(box.fitH, Theme.bar(28))
            let hidden = 0
            box.shownChanged.connect(() => { if (!box.shown) ++hidden })
            lay.doc = doc([ { type: "spacer", width: 30 } ])
            verify(!lay.itemAt([0, 1, 0]).ready, "the child builds off the frame")
            verify(box.shown); compare(box.fitH, Theme.bar(28), "its empty size meanwhile")
            settle()
            verify(lay.itemAt([0, 1, 0]).shown)
            compare(box.fitW, Theme.bar(30), "then its child's")
            compare(hidden, 0)
            lay.destroy()
        }
        function test_a_panel_crosses_the_narrow_threshold_without_building() {
            const lay = laid({ dir: "down", gap: 4, height: 77, padLeft: 0, padRight: 0, variants: [ { dir: "down", gap: 4, height: 56, maxWidth: 400, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 30 } ] } ] } ] } ], items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "panel", dir: "across", gap: 8, maxH: 20, items: [ { type: "spacer", width: 10 } ] }, { type: "spacer", width: 20 } ] } ] })
            const built = Theme.cellBuilds
            verify(lay.alt); compare(cell(lay, 0, 0).fitW, 30)
            lay.width = 500; settle()
            verify(!lay.alt); compare(cell(lay, 0, 0).fitW, 10)
            lay.width = 300; settle()
            verify(lay.alt)
            compare(Theme.cellBuilds, built)
            lay.destroy()
        }
        function test_a_held_bar_keeps_its_height() {
            const row = { type: "panel", dir: "across", maxH: 20, items: [ { type: "spacer", width: 10 } ] }
            const doc = { dir: "down", gap: 4, height: 30, padLeft: 0, padRight: 0, items: [ row ] }
            const lay = ownHC.createObject(scene, { width: 300, doc: doc })
            lay.finish(); settle()
            const h0 = lay.barHeight
            lay.holdH = h0
            lay.doc = Object.assign({}, doc, { items: [ row, row, row ] }); settle()
            compare(lay.barHeight, h0, "held")
            compare(lay.height, h0)
            lay.holdH = 0; settle()
            compare(lay.barHeight, h0 + Theme.bar(48), "two rows of 20 more and their gaps of 4")
            lay.destroy()
        }
        function test_a_held_bar_makes_room_for_a_preview_row() {
            const row = { type: "panel", dir: "across", maxH: 20, items: [ { type: "spacer", width: 10 } ] }
            const doc = { dir: "down", gap: 4, height: 30, padLeft: 0, padRight: 0, items: [ row, row ] }
            const lay = ownHC.createObject(scene, { width: 300, doc: doc })
            lay.finish(); settle()
            const h0 = lay.barHeight
            lay.holdH = h0
            lay.doc = Object.assign({}, doc, { items: [ row, row, row ] }); settle()
            const out = lay.itemRectAt([2], lay)
            verify(!out || out.y + out.height > lay.height + 0.5, "held without a floor: the row is past the bar's foot")
            lay.holdFloor = true; lay.finish(); settle()
            compare(lay.barHeight, h0 + Theme.bar(24), "a row of 20 and its gap of 4 more")
            compare(lay.height, lay.barHeight)
            tryVerify(() => { const r = lay.itemRectAt([2], lay); return !!r && r.width > 0 && Math.abs(r.height - Theme.bar(20)) < 0.5 }, 2000, "the row is laid")
            const r = lay.itemRectAt([2], lay)
            verify(r.y >= 0 && r.y + r.height <= lay.height + 0.5, "inside the bar: " + JSON.stringify(r))
            lay.holdFloor = false
            lay.doc = doc; settle()
            compare(lay.barHeight, h0)
            lay.holdFloor = true; settle()
            compare(lay.barHeight, h0)
            lay.destroy()
        }
        function test_the_transport_is_found_inside_a_panel() {
            const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, maxH: 30, padLeft: 30, items: [ { type: "play" } ] } ] } ] })
            const rc = lay.transportRect(scene)
            verify(rc !== null)
            compare(rc.x, lay.itemRectAt([0, 0, 0], scene).x)
            verify(lay.transportCentreX(scene) > 30)
            lay.destroy()
        }
        function bar(props) {
            return Object.assign({ mini: false, backing: "surface", morphing: false, docOverride: null, customising: false,
                                   cutLeft: 0, cutRight: 0, cutTop: 0, cutBottom: 0,
                                   otherCutLeft: 0, otherCutRight: 0, otherCutTop: 0, otherCutBottom: 0 }, props || {})
        }
        function sp(w, more) { return Object.assign({ type: "spacer", width: w }, more || {}) }
        function test_a_stacked_bar_pads_by_the_runtime_and_its_own() {
            Theme.held = true
            Theme.ts.insets = { player: { left: 6, right: 0 } }; Theme.tsChanged()
            const lay = laid({ height: 40, padLeft: 12, items: [ sp(10) ] })
            try {
                compare(lay.itemRectAt([0], lay).x, 18)
            } finally {
                delete Theme.ts.insets; Theme.tsChanged(); Theme.held = false
            }
            settle()
            compare(lay.itemRectAt([0], lay).x, 12)
            lay.destroy()
        }
        function test_the_other_bars_slot_lays_out_by_its_cuts_stacked() {
            const doc = { height: 56, items: [ { type: "panel", height: 24, items: [ sp(10) ] } ] }
            const own = flexC.createObject(scene, { width: 300, height: 56, bar: fakeBar, doc: doc })
            const other = flexC.createObject(scene, { width: 300, height: 56, bar: fakeBar, asOther: true, doc: doc })
            own.finish(); other.finish(); settle()
            compare(own.itemAt([0]).y, (56 - 0 - 1 - 24) / 2)
            compare(other.itemAt([0]).y, 1 + (56 - 1 - 1 - 24) / 2)
            own.destroy(); other.destroy()
        }
        function test_a_bottom_child_ignores_the_padding_and_sits_on_the_bottom() {
            const lay = flexC.createObject(scene, { width: 300, height: 80, bar: bar({ backing: "floating", inset: 8, cardTop: 6, cardBottom: 6 }),
                doc: { height: 80, padLeft: 12, items: [ sp(10),
                    { type: "panel", reach: "bottom", height: 20, padLeft: 5, items: [ sp(30, { height: "fill" }) ] } ] } })
            lay.finish(); settle()
            compare(lay.itemRectAt([0], lay).x, 20)
            compare(lay.itemRectAt([1, 0], lay).x, 5)
            const edge = lay.itemRectAt([1], lay)
            compare(edge.x, 0); compare(edge.width, 300)
            compare(edge.y + edge.height, lay.height)
            compare(lay.edgeProbe(lay), 80)
            lay.destroy()
        }
        function test_an_edges_row_over_the_whole_bar_shuts_the_root_to_drops() {
            const doc = { height: 100, padLeft: 1, padRight: 1, items: [
                { type: "panel", dir: "across", reach: "bottom", height: 100, padLeft: 13, items: [
                    { type: "panel", dir: "down", width: "fill", height: "fill", items: [
                        { type: "panel", height: 54, items: [ sp(20) ] }, { type: "panel", height: "fill", items: [ sp(30) ] } ] } ] } ] }
            const lay = laid(doc)
            const boxes = S.boxesOf(S.flatItems(doc), p => lay.itemRectAt(p, lay), p => lay.padAt(p) || {})
            compare(boxes.map(b => JSON.stringify(b.path)), ["[]", "[0]", "[0,0]", "[0,0,0]", "[0,0,1]"])
            compare(boxes[0].edges, [true])
            verify(S.shut(boxes[0]), "the root's inner rect lies under the row")
            compare(S.dropPlaces(boxes).filter(p => p.path.length === 0).length, 0, "no place in the root")
            const low = boxes[4].rect
            const t = S.dropTarget(boxes, low.x + low.width - 2, low.y + low.height / 2, null, 8)
            compare(JSON.stringify(t.path) + "/" + t.i, "[0]/1", "beside the column, in the row")
            compare(S.dropTarget(boxes, 350, 20, null, 8), null, "off the bar's side: nowhere")
            verify(S.dropTarget(boxes, 150, -200, null, 8).row, "above the bar: a new row")
            lay.destroy()
        }
        function test_a_sides_child_spans_the_bar() {
            const lay = laid({ height: 60, dir: "down", padLeft: 12, items: [
                { type: "panel", reach: "sides", padLeft: 10, items: [ sp(20, { height: 10 }) ] },
                { type: "panel", padLeft: 10, items: [ sp(20, { height: 10 }) ] } ] })
            compare(lay.itemRectAt([0, 0], lay).x, 10)
            compare(lay.itemRectAt([1, 0], lay).x, 22)
            lay.destroy()
        }
        function test_the_bar_height_leaves_out_bottom_children() {
            const lay = laid({ height: 56, items: [ sp(10),
                { type: "panel", reach: "bottom", height: 100, items: [ sp(20) ] } ] })
            compare(lay.barHeight, Theme.bar(56))
            lay.destroy()
        }
        function test_an_empty_child_shrinks_the_bar_by_its_cap_and_gap() {
            const doc = { height: 77, dir: "down", gap: 4, items: [
                { type: "panel", maxH: 28, items: [ sp(10) ] }, { type: "panel", maxH: 24 } ] }
            const lay = laid(doc, bar())
            compare(lay.barHeight, Theme.bar(77) - Theme.bar(24) - Theme.bar(4))
            lay.bar = bar({ customising: true }); settle()
            compare(lay.barHeight, Theme.bar(77))
            lay.destroy()
        }
        function test_a_variant_replaces_the_root_keys_and_items() {
            const lay = laid({ height: 77, items: [ sp(10), sp(20) ],
                variants: [ { maxWidth: 400, dir: "down", items: [ sp(30, { height: 10 }), sp(40, { height: 10 }) ] } ] })
            compare(lay.merged(lay.variant).dir, "down")
            compare(lay.itemAt([0]).doc.width, 30)
            verify(lay.itemAt([0]).visible); verify(lay.itemAt([1]).visible)
            compare(lay.itemAt([1]).y, lay.itemAt([0]).y + 10)
            lay.width = 500; settle()
            compare(lay.merged(lay.variant).dir, undefined)
            compare(lay.itemAt([1]).doc.width, 20)
            compare(lay.itemAt([1]).x, lay.itemAt([0]).x + 10)
            lay.destroy()
        }
        function test_both_stacked_arrangements_stay_built_across_the_threshold() {
            const lay = laid({ height: 77, items: [ sp(10), sp(20) ],
                variants: [ { maxWidth: 400, height: 56, items: [ sp(10) ] } ] })
            const built = Theme.cellBuilds
            verify(lay.alt); compare(lay.itemAt([]).slotCount(), 1)
            lay.width = 500; settle()
            verify(!lay.alt); compare(lay.itemAt([]).slotCount(), 2)
            lay.width = 300; settle()
            verify(lay.alt); compare(lay.itemAt([]).slotCount(), 1)
            compare(Theme.cellBuilds, built)
            lay.destroy()
        }
        function test_a_nested_leaf_is_found_by_path() {
            const lay = laid({ height: 77, items: [ { type: "panel", gap: 6, padLeft: 4, items: [ sp(10),
                { type: "panel", padTop: 3, items: [ { type: "thumb" } ] } ] } ] })
            const leaf = lay.itemAt([0, 1, 0])
            verify(leaf !== null)
            compare(leaf.doc.type, "thumb")
            compare(lay.itemRectAt([0, 1, 0], scene), leaf.mapToItem(scene, 0, 0, leaf.width, leaf.height))
            compare(lay.itemRectAt([0, 1, 0], lay).x, 4 + 10 + 6)
            compare(lay.itemAt([]), lay.itemAt([0]).parent)
            verify(lay.itemAt([0, 5]) === null)
            lay.destroy()
        }
        function test_the_transport_is_found_at_any_depth() {
            const lay = laid({ height: 40, items: [ { type: "panel", padLeft: 30, items: [
                { type: "panel", items: [ { type: "play" } ] } ] } ] })
            const rc = lay.transportRect(scene)
            verify(rc !== null)
            compare(rc.x, lay.itemRectAt([0, 0, 0], scene).x)
            verify(lay.transportCentreX(scene) > 30)
            lay.destroy()
        }
        function test_a_cell_shows_its_word_only_when_asked() {
            const count = (it, name) => { let n = it.objectName === name ? 1 : 0; for (const c of it.children) n += count(c, name); return n }
            const lay = laid({ height: 40, items: [ { type: "panel", dir: "across", items: [
                { type: "prev" }, { type: "next", show: "word" }, { type: "play", show: "glyph" } ] } ] })
            compare(count(lay, "transportButton"), 2)
            compare(count(lay, "textKey"), 1)
            verify(lay.itemRectAt([0, 1], lay).width > 10, "the word gives the cell its width")
            lay.destroy()
        }
        function test_mini_items_are_stripped_at_any_depth() {
            const doc = () => ({ items: [ { type: "panel", items: [ { type: "panel", items: [
                { type: "button", id: "vis", mini: true }, sp(4) ] } ] }, { type: "button", id: "vis", mini: true } ],
                variants: [ { items: [ { type: "panel", items: [ { type: "button", id: "vis", mini: true } ] } ] } ] })
            const deep = (d) => d.items[0].items[0].items
            const gone = Theme.stripMini(doc(), false)
            compare(gone.items.length, 1)
            compare(deep(gone).length, 1); compare(deep(gone)[0].type, "spacer")
            compare(gone.variants[0].items[0].items.length, 0)
            const kept = Theme.stripMini(doc(), true)
            compare(deep(kept).length, 2); compare(kept.items.length, 2)
        }
        function test_a_bottom_child_is_masked_to_the_window_corners() {
            if (scene.GraphicsInfo.api === GraphicsInfo.Software) skip("the mask needs an RHI shader backend")
            const lay = flexC.createObject(scene, { width: 300, height: 60, bar: bar({ edgeRadius: 20 }),
                doc: { height: 60, items: [ { type: "panel", reach: "bottom", height: 30, look: "accent" } ] } })
            lay.finish(); settle(); wait(60)
            const im = grabImage(lay)
            const bg = im.pixel(150, 10)
            verify(Qt.colorEqual(im.pixel(1, 59), bg))
            verify(!Qt.colorEqual(im.pixel(150, 59), bg))
            lay.destroy()
        }
        function withInlineKey(fn) {
            const savedOf = Theme.inlineKeyOf
            Theme.inlineKeyOf = (v) => "~t"
            Theme.p["~t"] = "#336699"; Theme.invalidateRoles()
            try { fn() } finally {
                Theme.inlineKeyOf = savedOf
                delete Theme.p["~t"]; Theme.invalidateRoles()
            }
        }
        function test_an_inline_look_draws_through_its_key() {
            withInlineKey(() => {
                const lay = laid({ dir: "down", gap: 4, height: 40, padLeft: 0, padRight: 0, items: [ { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "panel", dir: "across", gap: 8, look: { colour: "#336699" }, maxH: 20, items: [ { type: "spacer", width: 20 } ] } ] } ] })
                try { compare(findChild(cell(lay, 0, 0), "stackLook").role, "~t") } finally { lay.destroy() }
            })
        }
        function test_a_key_face_hovers_and_presses_as_set() {
            withInlineKey(() => {
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "trKey", faceHover: "accent" } } })
                try {
                    compare(k.role, "trKey"); compare(k.hoverRole, "accent"); compare(k.pressRole, "trKey")
                } finally { k.destroy() }
                const p = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "trKey", facePress: "#204060", glyphInk: "#ffffff" } } })
                try {
                    compare(p.hoverRole, "trKey"); compare(p.pressRole, "~t"); compare(p.glyphInk, "~t")
                } finally { p.destroy() }
            })
        }
        function test_an_inline_face_hovers_on_its_derived_key() {
            withInlineKey(() => {
                Theme.p["~tHover"] = "#4477aa"; Theme.invalidateRoles()
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "#336699" } } })
                try {
                    compare(k.role, "~t"); compare(k.hoverRole, "~tHover"); compare(k.pressRole, "~tHover")
                } finally { k.destroy(); delete Theme.p["~tHover"]; Theme.invalidateRoles() }
                const h = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "#336699", faceHover: "accent" } } })
                try { compare(h.hoverRole, "accent"); compare(h.pressRole, "accent") } finally { h.destroy() }
            })
        }
        function test_a_palette_face_without_a_hover_is_not_black() {
            const saved = Theme.p["panel"], savedH = Theme.p["panelHover"]
            Theme.p["panel"] = "#2a4a6a"; delete Theme.p["panelHover"]; Theme.invalidateRoles()
            try {
                const k = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "panel" } } })
                try {
                    compare(k.hoverRole, "panel"); compare(k.pressRole, "panel")
                    compare(String(Theme.roleColour(k.hoverRole)), "#2a4a6a")
                } finally { k.destroy() }
                Theme.p["~panelHover"] = "#3b5b7b"; Theme.invalidateRoles()
                const d = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "panel" } } })
                try {
                    compare(d.hoverRole, "~panelHover"); compare(d.pressRole, "~panelHover")
                    compare(String(Theme.roleColour(d.hoverRole)), "#3b5b7b")
                } finally { d.destroy() }
            } finally {
                delete Theme.p["~panelHover"]
                if (saved === undefined) delete Theme.p["panel"]; else Theme.p["panel"] = saved
                if (savedH !== undefined) Theme.p["panelHover"] = savedH
                Theme.invalidateRoles()
            }
        }
        function test_a_face_with_a_hover_keeps_it() {
            const saved = Theme.p["accentHover"]
            Theme.p["accentHover"] = "#dd4444"; Theme.p["~accentHover"] = "#000001"; Theme.invalidateRoles()
            try {
                const a = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "accent" } } })
                try { compare(a.hoverRole, "accentHover"); compare(a.pressRole, "accentPress") } finally { a.destroy() }
                const b = transportC.createObject(scene, { host: { type: "play", doc: { disc: true, face: "button" } } })
                try { compare(b.hoverRole, "buttonHover") } finally { b.destroy() }
            } finally {
                delete Theme.p["~accentHover"]
                if (saved === undefined) delete Theme.p["accentHover"]; else Theme.p["accentHover"] = saved
                Theme.invalidateRoles()
            }
        }
        function test_scrub_hit_box_and_inactive_pass_through() {
            const savedDur = PlayerState.duration
            const host = Qt.createQmlObject('import QtQuick; Item { width: 240; height: 60; property int barPresses: 0; MouseArea { anchors.fill: parent; onPressed: parent.barPresses++ } }', scene)
            const scrub = scrubC.createObject(host, {
                x: 20, y: 36, width: 200, height: 16,
                host: { doc: { track: 14, hover: 14, bubble: false }, scaled: (v) => v, layout: host, bar: null }
            })
            try {
                wait(20)
                const area = named(scrub, "scrubArea")
                verify(area !== null)
                const topInHost = area.mapToItem(host, 0, 0).y
                const botInHost = area.mapToItem(host, 0, area.height).y
                verify(topInHost >= scrub.y - 0.5, "scrubArea spilled above cell: " + topInHost + " < " + scrub.y)
                verify(botInHost <= scrub.y + scrub.height + 0.5, "scrubArea spilled below cell: " + botInHost)

                PlayerState.duration = 0
                mousePress(host, 100, 44, Qt.LeftButton)
                mouseRelease(host, 100, 44, Qt.LeftButton)
                compare(host.barPresses, 1)

                PlayerState.duration = 180
                mousePress(host, 100, 32, Qt.LeftButton)
                mouseRelease(host, 100, 32, Qt.LeftButton)
                compare(host.barPresses, 2)

                mousePress(host, 100, 44, Qt.LeftButton)
                mouseRelease(host, 100, 44, Qt.LeftButton)
                compare(host.barPresses, 2)
            } finally {
                PlayerState.duration = savedDur
                scrub.destroy()
                host.destroy()
            }
        }
    }
    Component { id: flexC; BarLayout { height: 40 } }
    QtObject { id: libStub; signal countsChanged(); function isInLibrary(id) { return false } function isDownloaded(id) { return false } }
    Component { id: transportC; TransportCell {} }
    Component { id: scrubC; ScrubCell {} }
    Component { id: titleC; TitleCell {} }
    Component { id: timesC; TimesCell {} }
    Component { id: artistC; ArtistCell {} }
    QtObject {
        id: fakeBar
        property bool mini: false
        property string backing: "surface"
        property real cutLeft: 0; property real cutRight: 0
        property real cutTop: 0; property real cutBottom: 1
        property real otherCutLeft: 0; property real otherCutRight: 0
        property real otherCutTop: 1; property real otherCutBottom: 1
    }
}
