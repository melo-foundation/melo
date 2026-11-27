import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components/barstyles"
import "../../src/qml/components/barkeys.js" as Keys
import "../../src/qml/components/creatormenu.js" as CreatorMenu
import "../../src/qml/components/shortcuts.js" as SC

// The shelf's buttons: every one named and drawn, Like and Dislike only for a
// signed-in account, on the shelf and on the bar alike, and Go to channel and
// Subscribe acting on the playing track's creator.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_barbuttons.qml
Item {
    id: scene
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
    QtObject {
        id: store
        property var subscribed: ({})
        property var calls: []
        signal listChanged()
        function stateOf(id, other) { return subscribed[id] ? { subscribed: true, origin: "melo" } : { subscribed: false } }
        function subscribe(c) { calls = calls.concat(["sub " + c.id]) }
        function unsubscribe(c) { calls = calls.concat(["unsub " + c.id]) }
    }
    readonly property var creatorA: ({ id: "UCaaaaaaaaaaaaaaaaaaaaaa", name: "A" })
    readonly property var added: ["shuffle", "lyrics", "mini", "download", "link", "like", "dislike",
                                  "channel", "subscribe"]
    BarGroup { id: group; bar: stubBar; explicitIds: added; signedIn: false; subs: store }
    // the player's state as MPRIS and the plugin bridge write it: repeat 0 off, 1 one, 2 all
    QtObject {
        id: stubState
        property int repeat: 0
        property bool hasTrack: false
        property var currentTrack: null
        property bool showPanel: false
        property bool radioActive: false
        signal trackChanged()
    }
    Component { id: groupC; BarGroup { bar: stubBar; signedIn: false; subs: store } }
    SignalSpy { id: navSpy; target: CreatorNav; signalName: "creatorRequested" }

    TestCase {
        name: "BarButtons"
        when: windowShown

        function cleanup() {
            group.signedIn = false; stubBar.lyricsActive = false; stubBar.miniActive = false
            group.creator = null; store.subscribed = ({}); store.calls = []; navSpy.clear()
            CreatorNav.available = false
        }
        function button(id) {
            for (const c of group.children)
                if (c.modelData === id) return c
            return null
        }

        function test_the_shelf_lists_each_with_its_label() {
            const labels = { shuffle: "Shuffle", lyrics: "Lyrics", mini: "Mini player",
                             download: "Download", link: "Copy link", like: "Like",
                             dislike: "Dislike", channel: "Go to channel", subscribe: "Subscribe" }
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
            for (const id of ["shuffle", "lyrics", "mini", "download", "link", "channel", "subscribe"])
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
            verify(group.enabledOf("mini"))
        }
        // the mini button restores the full window: inside the mini player it is not on
        function test_the_mini_button_is_not_active_in_the_mini_player() {
            stubBar.miniActive = true
            verify(!group.activeOf("mini"))
            const g = button("mini").children[1]
            verify(!g.active)
        }

        function test_channel_and_subscribe_are_shown_but_off_without_a_creator() {
            CreatorNav.available = true
            for (const id of ["channel", "subscribe"]) {
                tryCompare(button(id), "width", group.size)
                verify(!group.enabledOf(id), id)
                verify(!button(id).on, id)
            }
            group.creator = creatorA
            verify(group.enabledOf("channel"))
            verify(group.enabledOf("subscribe"))
            // no creator page to open into: off, as the menu leaves the entry out
            CreatorNav.available = false
            verify(!group.enabledOf("channel"))
        }

        function test_channel_opens_the_creator() {
            CreatorNav.available = true
            group.creator = creatorA
            group.press("channel")
            compare(navSpy.count, 1)
            compare(navSpy.signalArguments[0][0].id, creatorA.id)
        }

        function test_subscribe_is_on_while_subscribed() {
            group.creator = creatorA
            verify(!group.activeOf("subscribe"))
            group.press("subscribe")
            compare(store.calls, ["sub " + creatorA.id])
            store.subscribed = { [creatorA.id]: true }
            store.listChanged()
            verify(group.activeOf("subscribe"))
            group.press("subscribe")
            compare(store.calls, ["sub " + creatorA.id, "unsub " + creatorA.id])
            store.subscribed = ({})
            store.listChanged()
            verify(!group.activeOf("subscribe"))
        }

        function test_each_button_shortcut_names_a_button_of_the_same_label() {
            for (const a in SC.BAR_BUTTONS) {
                const id = SC.BAR_BUTTONS[a]
                verify(Theme.buttonIds.indexOf(id) >= 0, id)
                compare(SC.LABELS[a], Keys.BUTTON_LABELS[id])
            }
        }

        function test_button_shortcuts_are_gated_as_the_buttons() {
            // signed out, Like and Dislike are hidden, so their shortcuts do nothing
            verify(group.hides("like"))
            verify(group.hides("dislike"))
            group.signedIn = true
            verify(!group.hides("like"))
            // no creator, no Subscribe
            verify(!group.enabledOf("subscribe"))
            group.creator = creatorA
            verify(group.enabledOf("subscribe"))
        }

        // Repeat cycles off, all, one, as Winamp's; one draws repeatOne
        function test_repeat_cycles_off_all_one() {
            compare(Keys.cellLabel({ type: "button", id: "repeat" }, null), "Repeat")
            verify(Theme.buttonIds.indexOf("repeat") >= 0)
            verify(Theme.glyphOf("repeat") !== undefined)
            verify(Theme.glyphOf("repeatOne") !== undefined)
            Function("return this")().PlayerState = stubState
            stubState.repeat = 0
            const g = groupC.createObject(scene, { explicitIds: ["repeat"] })
            try {
                const b = g.children[0], glyph = b.children[1]
                verify(b.on, "repeat needs no track")
                compare(glyph.name, "repeat"); verify(!glyph.active)
                g.press("repeat")
                compare(stubState.repeat, 2); compare(glyph.name, "repeat"); verify(glyph.active)
                g.press("repeat")
                compare(stubState.repeat, 1); compare(glyph.name, "repeatOne"); verify(glyph.active)
                g.press("repeat")
                compare(stubState.repeat, 0); compare(glyph.name, "repeat"); verify(!glyph.active)
            } finally { g.destroy(); stubState.repeat = 0 }
        }
        // a change from outside (MPRIS LoopStatus, a plugin) shows on the button
        function test_repeat_follows_the_player() {
            Function("return this")().PlayerState = stubState
            const g = groupC.createObject(scene, { explicitIds: ["repeat"] })
            try {
                const glyph = g.children[0].children[1]
                stubState.repeat = 1
                compare(glyph.name, "repeatOne"); verify(glyph.active)
                stubState.repeat = 2
                compare(glyph.name, "repeat"); verify(glyph.active)
                stubState.repeat = 0
                verify(!glyph.active)
            } finally { g.destroy(); stubState.repeat = 0 }
        }

        function test_the_bar_acts_on_the_first_of_several_creators() {
            const t = { id: "v", channelId: creatorA.id, artists: ["A", "B"],
                        artistIds: [creatorA.id, "UCbbbbbbbbbbbbbbbbbbbbbb"] }
            compare(CreatorMenu.firstCreator(t).id, creatorA.id)
            compare(CreatorMenu.firstCreator({ id: "local-1", channel: "Someone" }), null)
            compare(CreatorMenu.firstCreator(null), null)
        }
    }
}
