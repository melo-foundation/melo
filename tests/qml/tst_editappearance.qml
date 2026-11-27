import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Edit appearance from the mini player: the editor opens there, and a pick in
// a player bar selects the slot that bar draws. The editor arranges the bar
// while it is open. Each control sits in the header or behind its rail icon.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -import tests/qml/stubs -input tests/qml/tst_editappearance.qml
// ctest: melo stubs
Item {
    id: root
    width: 200; height: 100

    TestCase {
        name: "EditAppearance"
        when: windowShown

        property var main: null
        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
        }
        function cleanupTestCase() { if (main) main.destroy() }
        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (const c of it.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function barNamed(name) {
            for (const o of [main].concat(main.data)) {
                if (!o || o.contentItem === undefined) continue
                const b = find(o.contentItem, name)
                if (b) return { bar: b, win: o }
            }
            return null
        }
        // every control's home, and the pick that builds it
        readonly property var controls: ({
            editorTheme: "header", editorEdited: "header", editorUndo: "header", editorRedo: "header",
            editorMore: "header", editorDone: "header", editorPick: "header", editorKeep: "header",
            editorFind: "header", rowRecording: "header", advancedStop: "header", editorNotice: "header",
            rowOpen: "look", rowWhere: "look", rowReach: "look", editorReach: "look", rowState: "look",
            partFace: "look", swatchFace: "look", partMenuFace: "look", rowOpacity: "look",
            "bgKey:type": "look", "key:windowBorder": "look", shapeRows: "look", bandRows: "look",
            glyphRows: "glyphs", glyphSearch: "glyphs", "glyphCell:play": "glyphs",
            rowReachCount: "look", rowScopedTints: "look",
            rowColourPreset: "theme", editorColourPreset: "theme", editorColourPresetMenu: "theme",
            advancedEntries: "theme", rowTransparencyPreset: "theme", editorTransparencyPreset: "theme",
            editorTransparencyPresetMenu: "theme", rowTints: "theme", editorSuggestTints: "theme",
            editorNewTint: "theme", tintsFooter: "theme", rowAdvanced: "theme", rowAdvancedRecord: "theme", advancedRecord: "theme", "tint:All colours": "theme", allShiftReset: "theme",
            layersPin: "layers", "chip:Volume": "layout", "slot:Main": "layout", layoutPicker: "layout", resetButton: "layout", "num:height": "layout",
            "dir:Across": "layout", pickLabel: "layout", "num:gap": "layout", "justify:Start": "layout",
            wrapButton: "layout", unwrapButton: "layout", lookKnob: "look", "shape:Box": "look",
            "num:size": "layout", faceKnob: "look", "num:hideUnder": "layout", "num:gapBefore": "layout",
            "num:padTop": "layout", "reach:Off": "layout", "num:dy": "layout", "num:insetTop": "layout",
            "num:knob": "layout", "menu:sizeStep": "layout", "chip:Repeat": "layout",
            "key:radii:small": "look", "key:typeRamp": "look", "key:typeRamp:$step.size": "look", "key:motion:fast": "look",
            "key:focusRingWidth": "look", "key:tabularFigures": "look", rowEdgeWidth: "look", shadowRows: "look"
        })
        readonly property var picked: ({ partFace: "window", swatchFace: "window", partMenuFace: "window",
                                         "bgKey:type": "window", "key:windowBorder": "window",
                                         "slot:Main": "arr:root", layoutPicker: "arr:root", resetButton: "arr:edited",
                                         "num:height": "arr:root", "dir:Across": "arr:root", pickLabel: "arr:play",
                                         "num:gap": "arr:stack", "justify:Start": "arr:stack", wrapButton: "arr:stack",
                                         unwrapButton: "arr:stack", lookKnob: "arr:stack", "shape:Box": "arr:stack",
                                         "num:size": "arr:play", faceKnob: "arr:play", "num:hideUnder": "arr:volume",
                                         "num:gapBefore": "arr:volume", "num:padTop": "arr:more", "reach:Off": "arr:more",
                                         "num:dy": "arr:more", "num:insetTop": "arr:looked", "num:knob": "arr:scrub",
                                         "menu:sizeStep": "arr:title" })
        // The arranger as the Layout and Look panels read it, set to a pick: the stubs have no
        // ThemeBackend to lay out a bar
        QtObject {
            id: arr
            property string picked: ""
            property var pickedPath: null
            property var pickedItem: null
            property bool pickedIsBox: false
            property string parentDir: ""
            property var root: ({ dir: "down", items: [] })
            property var doc: ({ name: "Rows" })
            property string layoutName: "Rows"
            property bool narrow: false
            property bool slotDirty: false
            property var layoutList: []
            property string tabCount: ""
            property bool more: false
            function labelOf(c) { return c ? String(c.type) : "" }
            function keyLabel(id) { return "" }
            function docHeight() { return 77 }
            function lookLabel(v) { return v === undefined ? "None" : String(v) }
        }
        function arrange(what) {
            const play = { type: "play" }, vol = { type: "volume" }, scrub = { type: "scrub" }, title = { type: "title", lines: 2 }
            const stack = { type: "panel", dir: "across", items: [play, vol] }
            const looked = { type: "panel", dir: "across", look: "panel", items: [play, vol] }
            const root = { dir: "down", items: [stack] }
            const at = { root: [[], root, true, ""], edited: [[], root, true, ""], stack: [[0], stack, true, "down"],
                         more: [[0], stack, true, "down"], looked: [[0], looked, true, "down"],
                         play: [[0, 0], play, false, "across"], volume: [[0, 1], vol, false, "across"],
                         scrub: [[0, 0], scrub, false, "across"], title: [[0, 0], title, false, "across"],
                         none: [null, null, false, ""] }[what]
            arr.root = root
            arr.pickedPath = at[0]; arr.pickedItem = at[1]; arr.pickedIsBox = at[2]; arr.parentDir = at[3]
            arr.picked = at[0] ? "item:" + JSON.stringify(at[0]) : ""
            arr.slotDirty = what === "edited"
            arr.more = what === "more" || what === "looked"
            find(editor().contentItem, "panel:layout").arranger = arr
            find(editor().contentItem, "arrangerLookRows").arranger = arr
        }
        // a named item shown in a box
        function shownIn(box, name) {
            let hit = null
            const walk = (it) => { if (hit || !it.visible) return; if (it.objectName === name) { hit = it; return } for (const c of it.children) walk(c) }
            walk(box)
            return hit
        }
        function within(it, box) {
            for (let x = it; x; x = x.parent) if (x === box) return true
            return false
        }
        function windowGround() {
            const walk = (it) => {
                if (ThemeEdit.isSurface(it) && it.role === "window") return it
                for (const c of it.children) { const f = walk(c); if (f) return f }
                return null
            }
            return walk(main.contentItem)
        }
        function pickFor(what) {
            if (what === "window") ThemeEdit.pick(windowGround(), main)
            else if (what === "bar") ThemeEdit.pick(barNamed("playerBar").bar, main)
            else if (what.indexOf("arr:") === 0) arrange(what.slice(4))
            else ThemeEdit.clear()
        }
        function editor() {
            for (const o of main.data)
                if (o instanceof Loader && o.item && o.item.objectName === "themeEditor") return o.item
            return null
        }
        function cleanup() {
            const ed = editor()
            if (ed && ed.visible) ed.visible = false
            ThemeEdit.clear()
            ThemeEdit.store = null
            ThemeEdit.pinned = false
            ThemeEdit.panel = "look"
            ThemeEdit.lastPanel = "look"
            Theme.arrangeSlot = "barMain"
            arr.more = false
            // the panels read the editor's arranger again
            if (ed) {
                find(ed.contentItem, "panel:layout").arranger = Qt.binding(() => ed.arranger)
                find(ed.contentItem, "arrangerLookRows").arranger = Qt.binding(() => ed.arranger)
            }
            main.miniPlayer = false
        }

        function test_every_control_has_its_panel() {
            main.editAppearance()
            verify(windowGround() !== null, "no window ground")
            const CONTROLS = controls, PICKED = picked
            for (const name in CONTROLS) {
                pickFor(PICKED[name] || "")
                const it = find(editor().contentItem, name), home = CONTROLS[name]
                verify(it !== null, name + " is gone")
                verify(within(it, find(editor().contentItem, home === "header" ? "editorHeader" : "panel:" + home)), name + " not in " + home)
                // an arranger knob shows in its panel with its pick
                if (String(PICKED[name] || "").indexOf("arr:") === 0) {
                    ThemeEdit.panel = home
                    verify(shownIn(find(editor().contentItem, "panel:" + home), name) !== null, name + " not shown in " + home + " with " + PICKED[name])
                }
            }
            verify(find(editor().contentItem, "editorArrange") === null)
            // the shelf is the Layout panel's; nothing is left over the bar
            verify(within(find(editor().contentItem, "chip:Volume"), find(editor().contentItem, "layoutShelf")), "chip:Volume not in the shelf")
            verify(editor().arranger !== null, "no arranger")
            for (const n of ["barKnobs", "doneButton", "chip:Volume"])
                verify(find(editor().arranger, n) === null, n + " over the bar")
        }
        // no row label is cut short, on any panel at the editor's own width, in each built-in's
        // type (Concrete's in capitals), for the picks that fill the panels
        function test_no_row_label_is_elided() {
            main.editAppearance(undefined, undefined, false)
            const ed = editor()
            verify(ed !== null)
            const cut = []
            const walk = (it, where) => {
                if (!it || it.visible === false) return
                if (it.labelElided === true) cut.push(where + ": " + it.label)
                for (const c of it.children) walk(c, where)
            }
            const types = [{ font: "Selawik" }, { font: "Liberation Sans" }, { font: "Inter" }, { font: "Liberation Mono" },
                           { font: "Inter Display", textCase: { labels: "upper" }, typeRamp: { settingsLabel: { tracking: 0.5 } } }]
            const keep = { font: Theme.ts.font, textCase: Theme.ts.textCase, typeRamp: Theme.ts.typeRamp }
            // a tint's layer rows (the stubs have no tints): under the Tints row, as Layers… shows them
            ThemeEdit.panel = "theme"
            wait(0)
            const tintsRow = find(ed.contentItem, "rowTints")
            verify(tintsRow !== null)
            const lc = Qt.createComponent("../../src/qml/components/appearance/TintLayerRows.qml")
            verify(lc.status === Component.Ready, lc.errorString())
            const layerRows = lc.createObject(tintsRow.parent, { width: tintsRow.width,
                tint: { id: "ground", name: "Paper", layers: [{ source: "comic" }], apply: "forced", position: "over", places: 57 } })
            verify(layerRows !== null)
            for (const ty of types) {
                Theme.ts.font = ty.font; Theme.ts.textCase = ty.textCase; Theme.ts.typeRamp = ty.typeRamp; Theme.tsChanged()
                for (const pick of ["", "window", "bar", "arr:root", "arr:stack", "arr:looked"]) {
                    pickFor(pick)
                    for (const panel of ["look", "theme", "layout", "glyphs", "layers"]) {
                        ThemeEdit.panel = panel
                        wait(0)
                        walk(find(ed.contentItem, "panel:" + panel), ty.font + (ty.textCase ? " caps" : "") + " / " + panel)
                    }
                }
            }
            Theme.ts.font = keep.font; Theme.ts.textCase = keep.textCase; Theme.ts.typeRamp = keep.typeRamp; Theme.tsChanged()
            ThemeEdit.panel = "look"
            layerRows.destroy()
            compare(cut.filter((x, i) => cut.indexOf(x) === i), [], "elided labels at " + Math.round(ed.width) + " px")
        }
        // the editor closed with a drag in flight: nothing placed, nothing left previewed
        function test_closing_mid_drag_places_nothing() {
            main.editAppearance()
            let a = editor().arranger
            // the stubs have no ThemeBackend: the arranger reads a bar of two rows
            const bar = { dir: "down", items: [ { type: "panel", dir: "across", items: [ { type: "play" }, { type: "next" } ] },
                                                { type: "panel", dir: "across", items: [ { type: "scrub" } ] } ] }
            a.slotDocOf = (key, mini) => JSON.parse(JSON.stringify(bar))
            const doc0 = JSON.stringify(a.doc)
            a.dndEnter({ type: "spacer" }, a.width / 2, a.height / 2)
            verify(a.dragItem !== null, "the shelf drag did not begin")
            compare(a.dragDriver, "dnd")
            a.dndMove(a.width / 2 + 4, a.height / 2)
            verify(a.previewDoc !== null, "nothing previewed")
            editor().visible = false
            compare(a.dragItem, null)
            compare(a.previewDoc, null)
            compare(JSON.stringify(a.doc), doc0)
            verify(!Theme.arranging)
            // a tree drag
            main.editAppearance()
            a = editor().arranger
            const first = (a.root.items || []).length ? [0] : null
            verify(first !== null, "the bar has no items")
            a.beginDrag(first, null, null, "tree")
            verify(a.dragItem !== null, "the tree drag did not begin")
            a.previewAt({ path: [], i: (a.root.items || []).length })
            verify(a.previewDoc !== null, "nothing previewed")
            editor().visible = false
            compare(a.dragItem, null)
            compare(a.previewDoc, null)
            compare(JSON.stringify(a.doc), doc0)
            verify(!Theme.arranging)
            a.slotDocOf = (key, mini) => Theme.slotDoc(key, mini)
        }
        // nothing picked: the bar's own rows, as a page's settings with nothing selected
        function test_nothing_picked_shows_the_bars_rows() {
            main.editAppearance()
            arrange("none")
            ThemeEdit.panel = "layout"
            const panel = find(editor().contentItem, "panel:layout")
            for (const n of ["slot:Main", "layoutPicker", "num:height"])
                verify(shownIn(panel, n) !== null, n + " not shown with nothing picked")
            for (const n of ["pickLabel", "dir:Across", "wrapButton", "moreChip"])
                verify(shownIn(panel, n) === null, n + " shown with nothing picked")
        }
        function test_a_stack_root_keeps_its_container_rows() {
            main.editAppearance()
            arrange("root")
            ThemeEdit.panel = "layout"
            const panel = find(editor().contentItem, "panel:layout")
            for (const n of ["dir:Across", "dir:Down", "num:gap", "num:pad", "align:Start", "align:Stretch",
                             "justify:Start", "justify:Centre", "justify:End", "wrapButton"])
                verify(shownIn(panel, n) !== null, n + " not shown with the bar picked")
            verify(!shownIn(panel, "wrapButton").enabled, "Wrap enabled on the bar")
            verify(shownIn(panel, "unwrapButton") === null, "Unwrap shown on the bar")
            verify(shownIn(panel, "num:gapBefore") === null, "Gap before shown on the bar")
        }
        function titleBar() {
            let tb = null
            const walk = (it) => { if (!tb && String(it).split("(")[0].replace(/(_QMLTYPE_\d+|_QML_\d+)+$/, "") === "TitleBar") tb = it
                                   for (const c of it.children) walk(c) }
            walk(main.contentItem)
            return tb
        }
        function test_a_pick_does_not_switch_the_panel() {
            main.editAppearance()
            ThemeEdit.panel = "theme"
            ThemeEdit.pick(barNamed("playerBar").bar, main)
            compare(ThemeEdit.panel, "theme")
            // a tree pick, a title-bar pick and a mini-window bar pick
            const layers = find(editor().contentItem, "panel:layers")
            verify(layers !== null, "no Layers panel")
            layers.pickRow({ root: "barMain", path: [] })
            compare(ThemeEdit.layoutPick, "item:[]")
            compare(ThemeEdit.panel, "theme")
            const tb = titleBar()
            verify(tb !== null, "no title bar")
            ThemeEdit.pick(tb, main)
            compare(ThemeEdit.panel, "theme")
            main.miniPlayer = true
            const mini = barNamed("miniBar")
            verify(mini !== null, "no mini bar")
            ThemeEdit.pick(mini.bar, mini.win)
            compare(Theme.arrangeSlot, "barMini")
            compare(ThemeEdit.panel, "theme")
            main.miniPlayer = false
        }
        // a glyph picked is the Glyphs panel's; the open panel stays
        // a glyph drawn in the main window other than `not` (the stubs lay out no bar: the title bar's do)
        function aGlyph(not) {
            let hit = null
            const walk = (it) => { if (hit || !it.visible) return
                                   if (ThemeEdit.isInk(it) && Theme.glyphNames.indexOf(it.name) >= 0 && it.name !== not) { hit = it; return }
                                   for (const c of it.children) walk(c) }
            walk(main.contentItem)
            return hit
        }
        function test_a_glyph_pick_selects_it_in_glyphs() {
            main.editAppearance()
            ThemeEdit.glyph = "play"
            ThemeEdit.panel = "look"
            const icon = aGlyph("play")
            verify(icon !== null, "no glyph drawn")
            ThemeEdit.pick(icon, main)
            compare(ThemeEdit.glyph, icon.name)
            compare(ThemeEdit.panel, "look")
            const link = find(editor().contentItem, "rowGlyphLink")
            verify(link.visible, "no Glyph row in Look")
            find(link, "glyphLink").clicked()
            compare(ThemeEdit.panel, "glyphs")
            const panel = find(editor().contentItem, "panel:glyphs")
            verify(panel.visible)
            compare(find(panel, "glyphRows").name, icon.name)
            // a pick that is not a glyph leaves the selection
            ThemeEdit.pick(windowGround(), main)
            compare(ThemeEdit.glyph, icon.name)
            verify(!link.visible)
        }
        function test_a_rail_click_opens_its_panel() {
            main.editAppearance()
            ThemeEdit.panel = "look"
            mouseClick(find(editor().contentItem, "rail:layout"))
            compare(ThemeEdit.panel, "layout")
            verify(find(editor().contentItem, "panel:layout").visible)
            verify(!find(editor().contentItem, "panel:look").visible)
            verify(find(editor().contentItem, "rail:layers").enabled)
            mouseClick(find(editor().contentItem, "rail:layers"))
            compare(ThemeEdit.panel, "layers")
            verify(find(editor().contentItem, "panel:layers").visible)
            verify(!find(editor().contentItem, "panel:layout").visible)
            mouseClick(find(editor().contentItem, "rail:glyphs"))
            compare(ThemeEdit.panel, "glyphs")
            verify(find(editor().contentItem, "panel:glyphs").visible)
            verify(!find(editor().contentItem, "panel:layers").visible)
        }

        // the pin: the window grows by the column, the tree stays where it was, the last panel opens beside it
        // the editor's window laid out at its size: Qt 6.12 offscreen sizes it a frame after it shows
        function laidOut() { tryVerify(() => editor() !== null && editor().contentItem.width === editor().width, 2000, "the editor is not laid out") }
        function test_pin_widens_and_keeps_the_panel() {
            main.editAppearance()
            laidOut()
            const ed = editor()
            mouseClick(find(ed.contentItem, "rail:layout"))
            mouseClick(find(ed.contentItem, "rail:layers"))
            const layers = find(ed.contentItem, "panel:layers")
            verify(layers.visible)
            layers.open = ({ "barMain:[]": true })
            const x0 = layers.mapToItem(null, 0, 0).x, w0 = ed.width, open0 = layers.open
            mouseClick(find(ed.contentItem, "layersPin"))
            verify(ThemeEdit.pinned, "not pinned")
            compare(ThemeEdit.panel, "layout")
            compare(ed.width, w0 + Theme.sp(220))
            const col = find(ed.contentItem, "layersColumn")
            verify(col.visible)
            verify(within(layers, col), "the tree is not in the column")
            verify(layers.visible)
            compare(col.mapToItem(null, 0, 0).x, x0)
            compare(layers.mapToItem(null, 0, 0).x, x0)
            // one tree, moved: its open rows kept
            verify(find(ed.contentItem, "panel:layers") === layers)
            verify(layers.open === open0, "the tree was rebuilt")
            const lay = find(ed.contentItem, "panel:layout")
            verify(lay.visible, "Layout not shown beside the tree")
            verify(lay.mapToItem(null, 0, 0).x >= x0 + col.width, "Layout not right of the tree")
            compare(find(ed.contentItem, "rail:layers").borderWidth, 1)
            compare(find(ed.contentItem, "rail:layout").role, "selected")
            mouseClick(find(ed.contentItem, "rail:layers"))
            verify(!ThemeEdit.pinned, "still pinned")
            compare(ThemeEdit.panel, "layers")
            compare(ed.width, w0)
            verify(!col.visible)
            verify(layers.visible && !within(layers, col))
            compare(layers.mapToItem(null, 0, 0).x, x0)
            verify(!lay.visible)
        }
        // the editor opens at its own size, never the main window's height; a size the user leaves it at is kept
        function availH(ed) { return ed.screen ? ed.screen.desktopAvailableHeight : 0 }
        function test_the_editor_opens_at_its_own_size() {
            main.height = 900
            main.editAppearance()
            const ed = editor()
            const want = Math.max(ed.minimumHeight, availH(ed) > ed.minimumHeight ? Math.min(Theme.sp(640), availH(ed)) : Theme.sp(640))
            compare(ed.height, want)
            main.height = 500
            ed.visible = false
            tryVerify(() => editor() === null)
            main.editAppearance()
            compare(editor().height, want, "the main window's height is not the editor's")
            compare(editor().width, Theme.sp(380))
        }
        function test_a_resized_editor_keeps_its_size() {
            const saved = ({})
            ThemeEdit.store = { uiGet: (k, d) => saved[k] !== undefined ? saved[k] : d,
                                uiSet: (k, v) => saved[k] = JSON.parse(JSON.stringify(v)) }
            main.editAppearance()
            let ed = editor()
            ed.width = Theme.sp(420); ed.height = Theme.sp(400)
            tryVerify(() => saved.editorSize !== undefined && saved.editorSize.h === Math.round(Theme.sp(400)), 2000)
            compare(saved.editorSize.w, Math.round(Theme.sp(420)))
            // pinned, the size kept is the window less the Layers column
            ThemeEdit.pin()
            compare(ed.width, Theme.sp(420) + Theme.sp(220))
            wait(600)
            compare(saved.editorSize.w, Math.round(Theme.sp(420)))
            ed.visible = false
            tryVerify(() => editor() === null)
            ThemeEdit.apply({ panel: "look", pinned: false, last: "look" })
            main.editAppearance()
            ed = editor()
            compare(ed.height, Theme.sp(400))
            compare(ed.width, Theme.sp(420))
            // a saved size past the screen opens within it
            if (availH(ed) > 0) {
                ed.visible = false
                tryVerify(() => editor() === null)
                saved.editorSize = { w: 300, h: 100000 }
                main.editAppearance()
                compare(editor().height, availH(editor()))
                compare(editor().width, Theme.sp(320), "never under the minimum")
            }
        }
        function test_panel_and_pin_survive_reopen() {
            const saved = ({})
            // the stubs have no Settings: a stand-in store
            ThemeEdit.store = { uiGet: (k, d) => saved[k] !== undefined ? saved[k] : d,
                                uiSet: (k, v) => saved[k] = JSON.parse(JSON.stringify(v)) }
            main.editAppearance()
            laidOut()
            mouseClick(find(editor().contentItem, "rail:layers"))
            mouseClick(find(editor().contentItem, "layersPin"))
            mouseClick(find(editor().contentItem, "rail:theme"))
            tryVerify(() => saved.editor !== undefined && saved.editor.panel === "theme" && saved.editor.pinned === true)
            compare(saved.editor.last, "theme")
            editor().visible = false
            tryVerify(() => editor() === null)
            main.editAppearance()
            compare(ThemeEdit.panel, "theme")
            verify(ThemeEdit.pinned)
            compare(editor().width, Theme.sp(380) + Theme.sp(220))
            verify(find(editor().contentItem, "layersColumn").visible)
            // a new session reads the store
            editor().visible = false
            tryVerify(() => editor() === null)
            ThemeEdit.restored = false
            ThemeEdit.apply({ panel: "look", pinned: false, last: "look" })
            main.editAppearance()
            compare(ThemeEdit.panel, "theme")
            verify(ThemeEdit.pinned)
            compare(editor().width, Theme.sp(380) + Theme.sp(220))
        }
        // a right-click menu in melo's window ends in Edit appearance, which opens the editor
        function barMenu() {
            for (const o of main.data) if (o && o.extraAct !== undefined && typeof o.menuItemCount === "function") return o
            return null
        }
        function test_menus_end_in_edit_appearance() {
            const cm = barMenu()
            verify(cm !== null, "no context menu")
            const edit = cm.extraAct(main, 40, main.height - 30)
            compare(edit.label, "Edit appearance")
            edit.act()
            verify(editor() !== null && editor().visible, "the editor did not open")
        }
        // a picked glyph: its rows in Look under its colours, the open panel kept
        function test_a_picked_glyph_shows_its_rows_in_look() {
            main.editAppearance()
            ThemeEdit.panel = "look"
            let icon = null
            const walk = (it) => { if (icon) return; if (ThemeEdit.isGlyph(it) && it.visible) { icon = it; return } for (const c of it.children) walk(c) }
            walk(main.contentItem)
            verify(icon !== null, "no glyph in the window")
            ThemeEdit.pick(icon, main)
            verify(ThemeEdit.inGlyph)
            compare(ThemeEdit.panel, "look")
            const rows = find(editor().contentItem, "lookGlyphRows")
            verify(rows.visible)
            compare(rows.name, icon.name)
            ThemeEdit.pick(windowGround(), main)
            verify(!ThemeEdit.inGlyph)
            verify(!rows.visible)
        }
        // a glyph row's menu writes through the Glyphs panel's rows
        function test_glyph_row_menus_write_through_the_glyphs_panel() {
            main.editAppearance()
            verify(editor().glyphRows !== null && editor().glyphRows !== undefined)
            verify(editor().glyphRows === find(editor().contentItem, "glyphRows"))
        }
        function test_edit_layout_opens_layout() {
            ThemeEdit.panel = "theme"
            main.editLayout("barMain")
            compare(ThemeEdit.panel, "layout")
            verify(find(editor().contentItem, "panel:layout").visible)
        }

        // the bar is arranged (its clicks pick) only while Pick is on or Layout is shown; open with
        // Pick off on another panel, melo plays as with the editor closed. Pick under real input:
        // scripts/pick-check/run.sh (no PickBridge here)
        function test_the_bar_is_arranged_only_on_layout_or_pick() {
            main.editAppearance()
            ThemeEdit.panel = "look"
            verify(!Theme.arranging, "arranged with Pick off")
            verify(barNamed("playerBar").bar.enabled, "the bar is inert with Pick off")
            ThemeEdit.panel = "layout"
            verify(Theme.arranging, "not arranged on Layout")
            ThemeEdit.panel = "look"
            verify(!Theme.arranging)
            verify(editor().visible, "leaving arranging closed the editor")
            ThemeEdit.panel = "layout"
            editor().visible = false
            verify(!Theme.arranging)
        }
        function test_edit_layout_opens_the_editor_on_the_slot() {
            main.editLayout("barNp")
            verify(editor().visible)
            compare(Theme.arrangeSlot, "barNp")
        }

        function test_mini_stays_mini_and_picks_the_mini_slot() {
            main.miniPlayer = true
            main.editAppearance()
            verify(main.miniPlayer, "left the mini player")
            let ed = editor()
            verify(ed !== null, "no editor")
            verify(ed.visible, "editor hidden")
            compare(ed.slot, "barMain")

            const mini = barNamed("miniBar")
            verify(mini !== null, "no mini bar")
            ThemeEdit.pick(mini.bar, mini.win)
            compare(ed.slot, "barMini")

            // closed and opened again, as Settings' Edit… does: the pick, and its slot, stay
            ed.visible = false
            tryVerify(() => editor() === null)
            main.editAppearance()
            verify(main.miniPlayer, "left the mini player")
            ed = editor()
            verify(ed !== null && ed.visible, "editor not reopened")
            compare(ed.slot, "barMini")

            main.miniPlayer = false
            const full = barNamed("playerBar")
            verify(full !== null, "no main bar")
            // with Pick off the main bar draws its own slot; the editor keeps the picked one
            compare(full.bar.layout.split(":")[0], "barMain")
            compare(ed.slot, "barMini")
            // on Layout the picked slot is arranged
            ThemeEdit.panel = "layout"
            verify(Theme.arranging)
            compare(Theme.arrangeSlot, "barMini")
            ThemeEdit.panel = "look"
            ThemeEdit.clear()
            ed.visible = false
        }
    }
}
