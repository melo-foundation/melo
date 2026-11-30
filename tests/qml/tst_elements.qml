import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance/elements.js" as E

// elements.js is what Edit appearance shows: every role it names is a role
// the theme draws, every element has a label and a parent that exists, and
// every row is a kind the inspector can draw. The keys are checked against
// kAppearanceKeys in tst_themekeys.
Item {
    TestCase {
        name: "Elements"

        // the roles a palette may set: surfaces, inks, the ones that follow
        // another, the ones with a fallback, and the lines and accents
        function knownRoles() {
            const out = {}
            for (const r of Theme.surfaceRoles) out[r] = 1
            for (const r of Theme.inkRoles) out[r] = 1
            for (const r in Theme.roleParents) { out[r] = 1; out[Theme.roleParents[r]] = 1 }
            for (const r in Theme.roleFallback) out[r] = 1
            for (const r of Theme.tree.roles) out[r] = 1   // the role table
            for (const r of ["accent", "accentHover", "border", "borderStrong", "danger", "windowBorder"]) out[r] = 1
            return out
        }

        function test_every_role_is_a_role() {
            const known = knownRoles(), bad = []
            for (const e of E.ELEMENTS)
                for (const r of e.roles) if (known[r.r] === undefined) bad.push(e.id + "." + r.r)
            compare(bad, [])
        }

        function test_every_element_has_a_label_and_a_parent() {
            const ids = {}
            for (const e of E.ELEMENTS) {
                verify(e.label.length > 0, e.id)
                verify(ids[e.id] === undefined, "twice: " + e.id)
                ids[e.id] = 1
            }
            for (const e of E.ELEMENTS) {
                if (e.id === "theme") { compare(e.parent, ""); continue }
                verify(E.byId(e.parent) !== null, e.id + " -> " + e.parent)
                // every chain ends at the whole theme
                const c = E.chain(e.id)
                compare(c[c.length - 1], "theme", e.id)
            }
        }

        function test_every_row_has_a_kind_it_can_draw() {
            const kinds = ["select", "slider", "opacity", "toggle", "inset", "layout", "font", "background", "local", "word", "bezier"]
            for (const e of E.ELEMENTS) for (const k of e.keys) {
                verify(kinds.indexOf(k.kind) >= 0, e.id + "." + k.k + " " + k.kind)
                verify(String(k.l || "").length > 0, e.id + "." + k.k + " has no label")
                if (k.kind === "select" || k.kind === "background") verify(k.options.length > 1, e.id + "." + k.k)
                if (k.kind === "slider" || k.kind === "opacity") verify(k.from < k.to, e.id + "." + k.k)
                if (k.kind === "inset") verify(String(k.sub || "").length > 0, e.id + "." + k.k)
                // a word row is KeyRow's text field: it shows the default word while unset
                if (k.kind === "word") verify(String(k.placeholder || "").length > 0, e.id + "." + k.k)
            }
        }

        function test_rows_are_labels_not_sentences() {
            // a row is a label: short, no full stop
            for (const e of E.ELEMENTS) {
                for (const r of e.roles) verify(r.l.length <= 20 && r.l.indexOf(".") < 0, r.l)
                for (const k of e.keys) verify(k.l.length <= 22 && k.l.indexOf(".") < 0, k.l)
            }
        }

        // a value a row can write: an option, or a slider stop
        function reaches(k, v) {
            for (const e of E.ELEMENTS) for (const r of e.keys) {
                if (r.k !== k) continue
                if (r.kind === "select" && r.options.some(o => String(o.value) === String(v))) return true
                if (r.kind === "slider" && v >= r.from && v <= r.to
                    && Math.abs(v / r.step - Math.round(v / r.step)) < 1e-6) return true
            }
            return false
        }
        // values shipped themes carry, each one a row can write
        function test_shipped_values_are_reachable() {
            const shipped = [["windowRadius", 22], ["windowRadiusBottom", 20], ["windowBorderWidth", 24],
                             ["headerGroup", "searchTabs"], ["toggles", "button"], ["checkWeight", 2],
                             ["volumeKnobInset", 12], ["volumeKnobAspect", 1], ["sliderKnobInset", 6.5],
                             ["scrubberKnobInset", 3.5], ["volumeTrackHeight", 100], ["volumeTrackHeight", 120]]
            for (const [k, v] of shipped) verify(reaches(k, v), k + " " + v)
            // every shipped theme sets the tool windows' inset
            verify(E.ELEMENTS.some(e => e.keys.some(r => r.kind === "inset" && r.sub === "tool")))
        }
        function test_the_list_row_reaches_every_edge() {
            for (const v of ["bottom", "top", "both", "box"]) verify(reaches("rowEdge", v), v)
            for (const v of [1, 2, 8]) verify(reaches("rowEdgeWidth", v), String(v))
            verify(E.byId("listRow").keys.some(r => r.k === "rowEdge"))
        }
        function test_the_card_has_its_rows() {
            const c = E.byId("card")
            compare(c.roles.map(r => r.l), ["Face", "Face hover", "Face press", "Playing face", "Playing face hover", "Border", "Title", "Subtitle", "Playing title", "Playing subtitle", "Text over art", "Loading",
                                         "Art frame", "Duration badge", "Duration badge text", "Mark", "Mark text", "New upload dot"])
            compare(c.roles.length + c.keys.length, 40)
            compare(E.labelOf("scrub"), "Player bar · Scrub")
            compare(E.chain("scrub"), ["scrub", "playerBar", "window", "theme"])
        }
    }
}
