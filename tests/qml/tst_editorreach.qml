import QtQuick
import QtTest
import "../../src/qml/components/appearance/reach.js" as Reach
import "../../src/qml/components/appearance/findindex.js" as FindIdx
import "../../src/qml/components/appearance/editorwin.js" as W
import "../../src/qml/components/appearance/elements.js" as E
import "../../src/qml/components/locales.js" as Locales
import "../../src/qml/style/roles.js" as Roles

// The editor's reaches for a picked thing and the writes each makes, against
// a backend that records the calls. tst_themetree checks what ThemeStore does
// with them.
Item {
    id: scene
    QtObject {
        id: fake
        property var calls: []
        function setNodeColour(sel, scope, part, colour, chain, slot, coverInside) { calls.push(["colour", sel, scope, part, colour, coverInside || false]) }
        function assignNodeTint(sel, scope, part, tint, slot, chain, coverInside) { calls.push(["assign", sel, scope, part, tint, slot, coverInside || false]) }
        function unassignNodeTint(sel, scope, part, slot, chain) { calls.push(["unassign", sel, scope, part, slot]) }
        function setNodeOffsets(sel, scope, part, slot, o, chain, coverInside) { calls.push(["offsets", sel, scope, part, slot, JSON.stringify(o), coverInside || false]) }
        function resetNode(sel, scope, part) { calls.push(["reset", sel, scope, part]) }
        function nodeValue(sel, scope, part, chain) { return { key: sel + (scope ? "@" + scope : ""), from: "", colour: "" } }
        function ownInside(sel, scope, part, chain) { return scope === "" && sel === "Ink.Dim.OnTitle" ? [{scope: "title.account", key: "textOnTitle@title.account", colour: "#f2f2f2"}] : [] }
    }

    TestCase {
        name: "EditorReach"

        readonly property var titleScopes: ["card", "page", "window"]

        function test_a_card_title_offers_its_reaches() {
            compare(Reach.options("Ink.Text", titleScopes).map(r => r.label),
                    ["Titles everywhere", "Titles in Cards", "Titles in Pages", "Everything in Cards", "Everything in Pages"])
            compare(Reach.crumbs("Ink.Text", titleScopes), ["Window", "Page", "Card", "Title"])
        }
        // each trail entry, as shown (kind first), names the container its click picks
        function test_trail_entries_pick_their_own_container() {
            for (const scopes of [titleScopes, ["toast", "window"], ["bar.scrub", "player", "window"]]) {
                const shown = Reach.crumbs("Ink.Text", scopes).reverse()
                for (let i = 1; i < shown.length; ++i)
                    compare(Reach.scopeWords(scopes[Reach.crumbDepth(i, scopes)])[0], shown[i], scopes.join(",") + " entry " + i)
            }
        }
        // one button alone: the minimise button's own reach, written at its own scope
        function test_one_title_button_alone() {
            const scopes = ["title.minimize", "title", "window"], labels = { "title.minimize": "Minimise" }
            const opts = Reach.options("Surface.Control.Button.TitleButton", scopes, labels)
            compare(opts.map(r => r.label).slice(0, 3),
                    ["Title bar buttons everywhere", "Minimise only", "Title bar buttons in Title bar"])
            fake.calls = []
            Reach.setColour(fake, "Surface.Control.Button.TitleButton", opts[1], "face", "#c02040", scopes)
            compare(fake.calls[0], ["colour", "Surface.Control.Button.TitleButton+Surface.Control.Button.Close", "title.minimize", "", "#c02040", false])
            compare(Reach.crumbs("Surface.Control.Button.TitleButton", scopes, labels), ["Window", "Title bar", "Minimise", "Title bar button"])
        }
        // the close is one of the title bar's buttons: a pick of either reaches both,
        // at the states each has
        function test_close_is_a_title_bar_button() {
            compare(Reach.options("Surface.Control.Button.Close", ["title.close", "title", "window"], { "title.close": "Close" }).map(r => r.label).slice(0, 2),
                    ["Title bar buttons everywhere", "Close only"])
            compare(Reach.selectorFor("Surface.Control.Button.Close:hover", { everything: false }, "face"),
                    "Surface.Control.Button.TitleButton:hover+Surface.Control.Button.Close:hover")
            compare(Reach.selectorFor("Surface.Control.Button.TitleButton:active", { everything: false }, "face"), "Surface.Control.Button.TitleButton:active")
            compare(Reach.selectorFor("Ink.Dim.TitleGlyph", { everything: false }, "ink"), "Ink.Dim.TitleGlyph+Ink.Dim.Close")
            compare(Reach.selectorFor("Ink.Text", { everything: false }, "ink"), "Ink.Text")
        }
        // one tab alone, named by the words on it: its own crumb and "<it> only"
        function test_one_tab_alone() {
            const scopes = ["tab.library", "tabs", "window"], labels = { "tab.library": "Library tab" }
            const opts = Reach.options("Ink.Dim", scopes, labels)
            compare(opts.map(r => r.label),
                    ["Dim text everywhere", "Library tab only", "Dim text in Tabs", "Everything in Library tab", "Everything in Tabs"])
            compare(Reach.crumbs("Ink.Dim", scopes, labels), ["Window", "Tabs", "Library tab", "Dim text"])
            fake.calls = []
            Reach.setColour(fake, "Ink.Dim", opts[1], "ink", "#ff3d7f", scopes)
            compare(fake.calls[0], ["colour", "Ink.Dim", "tab.library", "", "#ff3d7f", false])
        }
        function test_titles_in_cards_writes_the_scoped_kind_and_reset_drops_it() {
            fake.calls = []
            const reach = Reach.options("Ink.Text", titleScopes)[1]
            Reach.setColour(fake, "Ink.Text", reach, "ink", "#ff3d7f", titleScopes)
            compare(fake.calls[0], ["colour", "Ink.Text", "card", "", "#ff3d7f", false])
            Reach.reset(fake, "Ink.Text", reach, "ink")
            compare(fake.calls[1], ["reset", "Ink.Text", "card", ""])
        }
        function test_everything_in_a_scope_writes_the_classes() {
            fake.calls = []
            const scopes = ["bar.play", "player", "window"]
            const opts = Reach.options("Surface.Control.Button", scopes)
            const all = opts.find(r => r.label === "Everything in Player")
            verify(all !== undefined)
            Reach.setColour(fake, "Surface.Control.Button", all, "face", "#2a1f36", scopes)
            Reach.setColour(fake, "Surface.Control.Button", all, "edge", "#445566", scopes)
            Reach.setColour(fake, "Ink.Soft.Control", all, "ink", "#ffffff", scopes)
            compare(fake.calls[0], ["colour", "Surface", "player", "", "#2a1f36", false])
            compare(fake.calls[1], ["colour", "Line", "player", "edge", "#445566", false])
            compare(fake.calls[2], ["colour", "Ink", "player", "", "#ffffff", false])
        }
        function test_assigning_a_part_to_a_tint() {
            fake.calls = []
            const reach = Reach.options("Ink.Text", titleScopes)[1]
            Reach.assign(fake, "Ink.Text", reach, "ink", "t1", -1, titleScopes)
            Reach.setOffsets(fake, "Ink.Text", reach, "ink", 0, { l: -0.1 }, titleScopes)
            Reach.unassign(fake, "Ink.Text", reach, "ink", -1, titleScopes)
            compare(fake.calls[0], ["assign", "Ink.Text", "card", "", "t1", -1, false])
            compare(fake.calls[1], ["offsets", "Ink.Text", "card", "", 0, "{\"l\":-0.1}", false])
            compare(fake.calls[2], ["unassign", "Ink.Text", "card", "", -1])
        }
        function test_ownInside_lists_places_with_their_own_entry() {
            const chain = ["title.account", "title", "window"]
            const everywhere = { scope: "", everything: false }
            const own = Reach.ownInside(fake, "Ink.Dim.OnTitle", everywhere, "ink", chain)
            compare(own.length, 1)
            compare(own[0].scope, "title.account")
            compare(Reach.ownLabel(own, { "title.account": "Account" }), "Account")
            const title = { scope: "title", everything: false }
            compare(Reach.ownInside(fake, "Ink.Dim.OnTitle", title, "ink", chain).length, 0)
        }
        function test_push_up_goes_one_container_out() {
            const opts = Reach.options("Ink.Text", titleScopes)
            compare(Reach.nextOut(opts[1], titleScopes), "page")
            compare(Reach.nextOut(opts[2], titleScopes), "")
            compare(Reach.nextOut(opts[0], titleScopes), null)
        }
        function test_winner_labels() {
            const names = { card: "Surface.Card", text: "Ink.Text" }
            compare(Reach.fromLabel("text@card", names), "Ink.Text @card")
            compare(Reach.fromLabel("Surface@player", names), "Surface @player")
            compare(Reach.fromLabel("card::edge", names), "Surface.Card::edge")
            compare(Reach.fromLabel("", names), "default")
        }
        // the State row: a state, then a state on a state (active:hover), each in words
        function test_states_include_the_states_on_a_state() {
            const parents = { "Surface.Card": "Surface", "Surface.Card:hover": "Surface.Card", "Surface.Card:press": "Surface.Card",
                              "Surface.Card:playing": "Surface.Card", "Surface.Card:playing:hover": "Surface.Card:playing",
                              "Surface.Cardigan": "Surface" }
            compare(Reach.statesOf(parents, "Surface.Card"), ["", "hover", "press", "playing", "playing:hover"])
            compare(Reach.stateWords(""), "Rest")
            compare(Reach.stateWords("active:hover"), "Active hover")
        }
        // an edge's width is a field of its entry; a colour without one stays a colour
        function test_edge_width_is_a_field() {
            compare(Reach.edgeWithWidth("#3060ff", 3), ({ colour: "#3060ff", width: 3 }))
            compare(Reach.edgeWithWidth({ colour: "#3060ff", width: 3 }, undefined), "#3060ff")
            const tinted = { colour: "#3060ff", tint: { id: "t1", l: 0, c: 1, h: 0 } }
            compare(Reach.edgeWithWidth(tinted, 2), ({ colour: "#3060ff", tint: { id: "t1", l: 0, c: 1, h: 0 }, width: 2 }))
            const stack = { layers: ["#000000", { colour: "#ffffff", opacity: 0.5 }] }
            compare(Reach.edgeWithWidth(stack, 4).width, 4)
            compare(Reach.edgeWithWidth(stack, 4).layers.length, 2)
        }
        // ---- Find: every themeable thing has an entry, by its label and the words it answers to ----
        readonly property var tree: Roles.build()
        readonly property var nodes: ({ card: "Surface.Card", menu: "Surface.Menu", checkBox: "Surface.Control.Button.Input.CheckBox" })
        readonly property var fm: FindIdx.model(tree, (r) => nodes[r] !== undefined ? nodes[r] : r, ["play", "close", "layoutList"])
        function find(kinds) { return FindIdx.build(fm, (kinds || []).map(k => Object.assign({}, k, FindIdx.parts(fm, k.role, k.edge === true)))) }
        function targets(opts) { const t = {}; for (const o of opts) t[o.target] = true; return t }
        function test_every_role_key_and_panel_row_has_an_entry() {
            const t = targets(find())
            for (const r of tree.roles) verify(t["role:" + r], r)
            for (const el of E.ELEMENTS)
                for (const row of el.keys || []) {
                    if (row.k === "typeRamp" || row.when) continue
                    const k = row.kind === "inset" ? "key:insets." + row.sub
                            : row.path && (row.k === "radii" || row.k === "motion") ? "key:" + row.k + "." + row.path[0] : "key:" + row.k
                    verify(t[k], el.id + " " + k)
                }
            for (const st of E.typeSteps) verify(t["key:typeRamp." + st.value], st.value)
            for (const k of ["splash", "startSound", "splash.tile", "windowShape", "windowFrame", "background", "glyphs", "barNp", "backMini"])
                verify(t["key:" + k], k)
            for (const g of ["play", "close", "layoutList"]) verify(t["glyph:" + g], g)
            for (const r of E.EDGED) verify(t["edge:" + r], r)
            verify(t["shadow:card"]); verify(t["effect:text"]); verify(t["bar:play"])
        }
        // "border" lists an Edge per on-screen element drawing one, and the Border and Strong border colours
        function test_border_lists_the_edges() {
            const kinds = [{ key: "card@home", role: "card", label: "Card", where: "Home", count: 3, element: "card", edge: true },
                           { key: "button@player", role: "button", label: "Button", where: "Player", count: 2, element: "button", edge: false },
                           { key: "text@card", role: "text", label: "Title", where: "Card", count: 3, element: "card", ink: true }]
            const found = Locales.filter(find(kinds), "border")
            const edge = found.find(o => o.value === "card@home::edge")
            verify(edge !== undefined)
            compare(edge.label, "Edge · Card · Home")
            compare(edge.go.edge, true)
            compare(edge.go.reveal, "partEdge")
            verify(!found.some(o => o.value === "button@player::edge"))
            verify(found.some(o => o.target === "role:border" && o.label.indexOf("Border") === 0))
            verify(found.some(o => o.target === "role:borderStrong" && o.label.indexOf("Strong border") === 0))
            // an edge not on screen picks its role, Edge first
            const hover = found.find(o => o.target === "edge:hover")
            compare(hover.go.kind, "role"); compare(hover.go.part, "edge"); compare(hover.go.element, "listRow")
            for (const w of ["edge", "outline"]) verify(Locales.filter(find(kinds), w).some(o => o.value === "card@home::edge"), w)
        }
        function test_part_words_find_their_rows() {
            const opts = find()
            const has = (q, target) => Locales.filter(opts, q).some(o => o.target === target)
            verify(has("radius card", "key:radii.card")); verify(has("corner card", "key:radii.card"))
            verify(has("shadow card", "shadow:card")); verify(has("glow", "effect:text"))
            verify(has("font", "key:font")); verify(has("icon play", "glyph:play"))
            verify(has("splash", "key:splash")); verify(has("sound", "key:startSound"))
            verify(has("hover", "role:hover")); verify(has("scrim", "role:scrim"))
            verify(has("badge", "key:badgeInset")); verify(has("duration", "key:badgeInset"))
            compare(opts.find(o => o.target === "key:badgeInset").go.element, "card")
            const splash = opts.find(o => o.target === "key:splash")
            compare(splash.go.panel, "theme"); compare(splash.go.reveal, "rowSplash")
            const corners = opts.find(o => o.value === "key:radii.card@card")
            verify(opts.some(o => o.value === "key:tabPad@chips:left") && opts.some(o => o.value === "key:tabPad@chips:right"))
            compare(opts.find(o => o.target === "key:splash.tile").go.reveal, "splashPart:tile|rowSplash")
            compare(corners.go.element, "card"); compare(corners.go.reveal, "key:radii:card")
        }

        // what is on screen stands in for the same thing by name; its states' edges come with its edge
        function test_on_screen_kinds_replace_their_names() {
            const kinds = [{ key: "checkBox@settings", role: "checkBox", label: "Checkbox", where: "Settings", count: 4, element: "toggle", edge: true },
                           { key: "scrim@dialog", role: "scrim", label: "Scrim", where: "Dialog", count: 1, element: "dialog" }]
            const opts = find(kinds)
            compare(opts.filter(o => o.target === "role:scrim").map(o => o.value), ["scrim@dialog"])
            const on = opts.find(o => o.target === "edge:checkBoxOnHover")
            compare(on.go.kind, "item"); compare(on.go.state, "on:hover"); compare(on.go.key, "checkBox@settings")
            verify(opts.some(o => o.target === "edge:checkBoxHover"))
            // the names are built once; a screen merges onto them
            const stat = FindIdx.statics(fm)
            compare(FindIdx.merge(stat, []).length, stat.length + 1)
            compare(FindIdx.parts(fm, "card", false).shadow, true)
            compare(FindIdx.parts(fm, "text", true).edge, false)
            compare(FindIdx.elementOfRole("scrim"), "dialog")
        }
        // a Find choice's row: the first of its names that is shown
        function test_reveal_takes_the_first_shown() {
            const f = Qt.createQmlObject('import QtQuick; Flickable { width: 100; height: 50; contentHeight: 400; Column { Item { objectName: "a"; width: 10; height: 300; visible: false } Item { objectName: "b"; width: 10; height: 30 } Item { objectName: "c"; width: 10; height: 30 } } }', scene)
            compare(W.reveal(f, "a|c").objectName, "c")
            compare(W.reveal(f, "a"), null)
            f.destroy()
        }
        function test_contrast() {
            fuzzyCompare(Reach.contrast(Qt.color("#ffffff"), Qt.color("#000000")), 21, 0.01)
            fuzzyCompare(Reach.contrast(Qt.color("#eeeeee"), Qt.color("#717171")), 4.21, 0.02)
        }
    }
}
