import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// ctest: melo stubs
Item {
    id: root
    width: 600; height: 400
    Column {
        SelectTab { id: chosen; style: Theme.toggles; label: "Light"; active: true }
        SelectTab { id: other; style: Theme.toggles; label: "Dark" }
        PushButton { id: btn; label: "Rename" }
        PushButton { id: del; label: "Delete"; danger: true }
        SelectHead { id: head; label: "Firefox" }
        InputField { id: field; searchBox: true; width: 200; height: 24 }
        InputField { id: plain; width: 200; height: 24 }
        Item { width: 200; height: 24; HoverMark { id: mark; on: true } }
        PushButton { id: subbed; label: "Subscribed"; active: true }
        TextKey { id: gridKey; word: "grid"; active: true; bracket: Theme.toggles === "bracket" }
        TextKey { id: listKey; word: "list"; bracket: Theme.toggles === "bracket" }
        Spinner { id: spin; width: 16; height: 16 }
        IconButton { id: play; push: true; name: "play"; ink: "text" }
    }

    TestCase {
        name: "WordControls"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { cleanup(); Theme.held = false }
        function cleanup() {
            for (const k of ["toggles", "pushButtons", "selects", "searchFields", "hoverStyle", "hoverMarker",
                             "avatarShape", "channelEdge", "headingRule", "newMark", "spinner", "menuRules", "wordHover", "glyphs"]) delete Theme.ts[k]
            delete Theme.p.link
            play.hovered = false; play.enabled = true
            Theme.tsChanged(); Theme.pChanged(); wait(20)
        }
        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function label(o, name) {
            const walk = (it) => { if (it.objectName === name) return it; for (const c of it.children) { const r = walk(c); if (r) return r } return null }
            return walk(o)
        }

        function test_unset_is_framed() {
            verify(btn.borderWidth > 0)
            verify(label(head, "selFace").visible)
            verify(field.borderWidth > 0)
        }
        function test_bracket_choices_are_words() {
            set("toggles", "bracket")
            compare(chosen.role, "")
            compare(chosen.words, "[Light]")
            compare(other.words, "Dark")
            const w = other.implicitWidth
            other.active = true; wait(20)
            compare(other.words, "[Dark]")
            compare(other.implicitWidth, w, "choosing moves nothing")
            other.active = false
        }
        function test_link_buttons_have_no_face() {
            set("pushButtons", "link")
            compare(btn.role, "")
            compare(btn.borderWidth, 0)
            compare(btn.ink, "link")
            compare(label(del, "btnLabel").color, Theme.danger)
        }
        function test_link_icon_buttons_are_links() {
            verify(play.framed)
            verify(!label(play, "iconPlate").visible)
            set("glyphs", { play: { text: ">" } })
            set("pushButtons", "link")
            Theme.p.link = { colour: "#0000ee", effect: { kind: "underline" } }; Theme.pChanged(); wait(20)
            verify(!play.framed)
            compare(play.drawnInk, "link")
            verify(play.lined)
            const glyph = label(play, "iconGlyph")
            const text = (function find(it) { if (it.text === ">") return it; for (const c of it.children) { const r = find(c); if (r) return r } return null })(glyph)
            verify(text !== null)
            verify(text.font.underline, "the link ink's underline")
            set("wordHover", "invert")
            play.hovered = true; wait(20)
            verify(label(play, "iconPlate").visible, "on a plate of its ink under the pointer")
            compare(label(play, "iconPlate").color, Qt.color("#0000ee"))
            play.enabled = false; wait(20)
            compare(play.drawnInk, "controlOff")
            verify(!label(play, "iconPlate").visible)
        }
        function test_word_selects_have_no_box() {
            set("selects", "word")
            verify(!label(head, "selFace").visible)
            compare(label(head, "selLabel").ink, "link")
        }
        function test_hover_marker_only_where_asked() {
            verify(!mark.active, "no marker, nothing built")
            set("hoverStyle", "marker")
            verify(mark.active)
            compare(mark.item.text, ">")
            set("hoverMarker", "*")
            compare(mark.item.text, "*")
        }
        function test_bare_search_fields() {
            set("searchFields", "bare")
            compare(field.role, "")
            compare(field.borderWidth, 0)
            verify(plain.borderWidth > 0, "only search fields go bare")
        }
    
        function test_a_link_that_is_on_is_bracketed() {
            compare(label(subbed, "btnLabel").text, "Subscribed")
            set("pushButtons", "link")
            compare(label(subbed, "btnLabel").text, "[Subscribed]")
        }
        function test_bracketed_layout_words_keep_their_width() {
            compare(gridKey.label.text, "grid")
            const w = listKey.implicitWidth
            set("toggles", "bracket")
            compare(gridKey.label.text, "[grid]")
            compare(listKey.label.text, "list")
            verify(listKey.implicitWidth > w, "room for the brackets either way")
            listKey.active = true; wait(20)
            compare(listKey.label.text, "[list]")
            listKey.active = false
        }
        function test_channel_keys_unset_change_nothing() {
            compare(Theme.avatarRadius(40), 20)
            compare(Theme.channelEdge, 0)
            compare(Theme.headingRule, 0)
            verify(!Theme.newStar)
            verify(!Theme.textSpinner)
            compare(Theme.markerColumn, 0)
            set("avatarShape", "square"); compare(Theme.avatarRadius(40), 0)
            set("channelEdge", 9); compare(Theme.channelEdge, 4)
            set("headingRule", 1); compare(Theme.headingRule, 1)
            set("newMark", "star"); verify(Theme.newStar)
            set("hoverStyle", "marker"); verify(Theme.markerColumn > 0)
            verify(Theme.menuRules, "a list menu's rules stay unless turned off")
            set("menuRules", false); verify(!Theme.menuRules)
        }
        function test_a_typed_spinner_steps() {
            set("spinner", "text")
            const t = spin.children[spin.children.length - 1].item
            verify(t && "|/-\\".indexOf(t.text) >= 0)
            const was = t.text
            tryVerify(() => t.text !== was, 1000, "it turns")
        }
    }
}
