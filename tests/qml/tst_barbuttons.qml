import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/barstyles"
import "../../src/qml/components/barkeys.js" as Keys

// The shelf's buttons: every one named and drawn, and Like and Dislike only
// for a signed-in account, on the shelf and on the bar alike.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_barbuttons.qml
Item {
    width: 400; height: 60

    QtObject {
        id: stubBar
        property bool visAllowed: true
        property bool visActive: false
        property bool eqActive: false
        property bool miniActive: false
        property bool lyricsActive: false
        property bool lyricsMissing: false
        property bool customising: false
        signal visToggle()
        signal eqToggle()
        signal queueToggle()
        signal lyricsToggle()
    }
    readonly property var added: ["shuffle", "lyrics", "mini", "download", "link", "like", "dislike"]
    BarGroup { id: group; bar: stubBar; explicitIds: added; signedIn: false }

    TestCase {
        name: "BarButtons"
        when: windowShown

        function cleanup() { group.signedIn = false; stubBar.lyricsActive = false; stubBar.miniActive = false }
        function button(id) {
            for (const c of group.children)
                if (c.modelData === id) return c
            return null
        }

        function test_the_shelf_lists_each_with_its_label() {
            const labels = { shuffle: "Shuffle", lyrics: "Lyrics", mini: "Mini player",
                             download: "Download", link: "Copy link", like: "Like",
                             dislike: "Dislike" }
            for (const id in labels) {
                verify(Theme.buttonIds.indexOf(id) >= 0, id)
                compare(Keys.BUTTON_LABELS[id], labels[id])
                compare(Keys.cellLabel({ type: "button", id: id }, null), labels[id])
                verify(Theme.glyphOf(id) !== undefined, "glyph " + id)
            }
        }

        function test_like_and_dislike_are_on_the_shelf_only_when_signed_in() {
            for (const id of ["like", "dislike"]) {
                verify(Keys.buttonsFor(Theme.buttonIds, false).indexOf(id) < 0)
                verify(Keys.buttonsFor(Theme.buttonIds, true).indexOf(id) >= 0)
            }
            // nothing else depends on the account
            compare(Keys.buttonsFor(Theme.buttonIds, false).length, Theme.buttonIds.length - 2)
        }

        function test_like_and_dislike_are_not_drawn_when_signed_out() {
            for (const id of ["like", "dislike"]) {
                tryCompare(button(id), "width", 0)
                verify(!button(id).visible)
            }
            for (const id of ["shuffle", "lyrics", "mini", "download", "link"])
                tryCompare(button(id), "width", group.size)
            group.signedIn = true
            // they unfold in place, as a hidden button does
            verify(button("like").width < group.size)
            tryCompare(button("like"), "width", group.size)
            tryCompare(button("dislike"), "width", group.size)
        }

        function test_lyrics_and_mini_follow_the_bar() {
            verify(!group.activeOf("lyrics"))
            stubBar.lyricsActive = true
            verify(group.activeOf("lyrics"))
            stubBar.miniActive = true
            verify(group.activeOf("mini"))
            verify(group.enabledOf("mini"))
        }
    }
}
