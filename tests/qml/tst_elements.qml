import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/appearance/elements.js" as E

Item {
    TestCase {
        name: "Elements"

        function knownRoles() {
            const out = {}
            for (const r of Theme.surfaceRoles) out[r] = 1
            for (const r of Theme.inkRoles) out[r] = 1
            for (const r in Theme.roleParents) { out[r] = 1; out[Theme.roleParents[r]] = 1 }
            for (const r in Theme.roleFallback) out[r] = 1
            for (const r of Theme.tree.roles) out[r] = 1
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
                if (k.kind === "word") verify(String(k.placeholder || "").length > 0, e.id + "." + k.k)
            }
        }

        function test_rows_are_labels_not_sentences() {
            for (const e of E.ELEMENTS) {
                for (const r of e.roles) verify(r.l.length <= 20 && r.l.indexOf(".") < 0, r.l)
                for (const k of e.keys) verify(k.l.length <= 22 && k.l.indexOf(".") < 0, k.l)
            }
        }

        function reaches(k, v) {
            for (const e of E.ELEMENTS) for (const r of e.keys) {
                if (r.k !== k) continue
                if (r.kind === "select" && r.options.some(o => String(o.value) === String(v))) return true
                if (r.kind === "slider" && v >= r.from && v <= r.to
                    && Math.abs(v / r.step - Math.round(v / r.step)) < 1e-6) return true
            }
            return false
        }
        function test_shipped_values_are_reachable() {
            const shipped = [["windowRadius", 22], ["windowRadiusBottom", 20], ["windowBorderWidth", 24],
                             ["headerGroup", "searchTabs"], ["toggles", "button"], ["checkWeight", 2],
                             ["volumeKnobInset", 12], ["volumeKnobAspect", 1], ["sliderKnobInset", 6.5],
                             ["scrubberKnobInset", 3.5], ["volumeTrackHeight", 100], ["volumeTrackHeight", 120]]
            for (const [k, v] of shipped) verify(reaches(k, v), k + " " + v)
            verify(E.ELEMENTS.some(e => e.keys.some(r => r.kind === "inset" && r.sub === "tool")))
        }
        function test_the_list_row_reaches_every_edge() {
            for (const v of ["bottom", "top", "both", "box"]) verify(reaches("rowEdge", v), v)
            for (const v of [1, 2, 8]) verify(reaches("rowEdgeWidth", v), String(v))
            verify(E.byId("listRow").keys.some(r => r.k === "rowEdge"))
        }
        function test_the_menu_lists_its_skeleton() {
            verify(E.byId("menu").roles.some(r => r.r === "menuSkeleton"))
            compare(E.ROLE_LABELS.menuSkeleton, "Menu skeleton")
            verify(Theme.surfaceRoles.indexOf("menuSkeleton") >= 0)
        }

        function test_the_disabled_faces_are_listed() {
            verify(E.byId("textInput").roles.some(r => r.r === "inputDisabled"))
            verify(E.byId("toggle").roles.some(r => r.r === "checkBoxDisabled"))
            compare(E.ROLE_LABELS.inputDisabled, "Text input disabled")
            compare(E.ROLE_LABELS.checkBoxDisabled, "Checkbox disabled")
            for (const r of ["inputDisabled", "checkBoxDisabled"]) verify(Theme.surfaceRoles.indexOf(r) >= 0, r)
        }
        function test_the_disabled_faces_fall_back_to_their_rest_faces() {
            compare(Theme.chainOf("inputDisabled"), ["inputDisabled", "input", "button"])
            compare(Theme.chainOf("checkBoxDisabled"), ["checkBoxDisabled", "checkBox", "input", "button"])
            const pal = { button: "#111111", buttonDisabled: "#222222" }
            compare(Theme.roleFrom(pal, {}, "inputDisabled").colour.toString(), "#111111")
            compare(Theme.roleFrom(pal, {}, "checkBoxDisabled").colour.toString(), "#111111")
            pal.input = "#333333"; pal.checkBox = "#444444"
            compare(Theme.roleFrom(pal, {}, "inputDisabled").colour.toString(), "#333333")
            compare(Theme.roleFrom(pal, {}, "checkBoxDisabled").colour.toString(), "#444444")
            pal.inputDisabled = "#555555"
            compare(Theme.roleFrom(pal, {}, "checkBoxDisabled").colour.toString(), "#444444")
            pal.checkBoxDisabled = "#666666"
            compare(Theme.roleFrom(pal, {}, "inputDisabled").colour.toString(), "#555555")
            compare(Theme.roleFrom(pal, {}, "checkBoxDisabled").colour.toString(), "#666666")
        }

        function test_the_menu_skeleton_falls_back_to_the_skeleton() {
            compare(Theme.roleFrom({ skeleton: "#123456" }, {}, "menuSkeleton").colour.toString(), "#123456")
            compare(Theme.roleFrom({ skeleton: "#123456", menuSkeleton: "#abcdef" }, {}, "menuSkeleton").colour.toString(), "#abcdef")
            compare(Theme.roleFrom({ skeleton: "#123456", menuSkeleton: "#abcdef" }, {}, "skeleton").colour.toString(), "#123456")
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
