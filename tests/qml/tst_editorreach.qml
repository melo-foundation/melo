import QtQuick
import QtTest
import "../../src/qml/components/appearance/reach.js" as Reach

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
        function test_contrast() {
            fuzzyCompare(Reach.contrast(Qt.color("#ffffff"), Qt.color("#000000")), 21, 0.01)
            fuzzyCompare(Reach.contrast(Qt.color("#eeeeee"), Qt.color("#717171")), 4.21, 0.02)
        }
    }
}
