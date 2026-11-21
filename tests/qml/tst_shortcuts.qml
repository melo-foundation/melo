import QtQuick
import QtTest
import "../../src/qml/components/shortcuts.js" as SC

Item {
    id: rootItem
    width: 200; height: 200

    property int fired: 0
    property int ctrlFired: 0

    Shortcut { sequence: SC.toQt("KeyN"); onActivated: rootItem.fired++ }
    Shortcut { sequence: SC.toQt("ctrl+KeyF"); onActivated: rootItem.ctrlFired++ }

    TestCase {
        name: "Shortcuts"
        when: windowShown

        function test_conversions() {
            compare(SC.toQt("ctrl+KeyF"), "Ctrl+F")
            compare(SC.toQt("Space"), "Space")
            compare(SC.toQt("ArrowLeft"), "Left")
            compare(SC.toQt("KeyN"), "N")
            compare(SC.toQt("shift+Delete"), "Shift+Del")
            compare(SC.toQt("ctrl+shift+KeyL"), "Ctrl+Shift+L")
            compare(SC.toQt("BracketRight"), "]")
            compare(SC.toQt("Backspace"), "Backspace")
            compare(SC.format("ctrl+KeyF"), "Ctrl + F")
            compare(SC.format("ArrowRight"), "→")
        }

        function test_merged_defaults() {
            const m = SC.merged(null)
            compare(m.playPause, "Space")
            compare(m.toggleCompact, "")
            compare(m.toggleMaximize, "")
            const m2 = SC.merged({ playPause: "KeyX" })
            compare(m2.playPause, "KeyX")
            compare(m2.nextTrack, "KeyN")
            compare(m2.toggleCompact, "")
        }

        function test_merged_keeps_plugin_ids() {
            const m = SC.merged({ playPause: "KeyX", "winamp.toggleGroup": "KeyW" })
            compare(m.playPause, "KeyX")
            compare(m["winamp.toggleGroup"], "KeyW")
            compare(m.nextTrack, "KeyN")
            const empty = SC.merged({ "winamp.toggleGroup": "" })
            compare(empty.hasOwnProperty("winamp.toggleGroup"), false)
        }

        function test_queue_has_q() {
            const m = SC.merged(null)
            compare(m.toggleQueue, "KeyQ")
            compare(SC.ORDER.indexOf("bgPresetNext"), -1)
            compare(SC.ORDER.indexOf("bgPresetPrev"), -1)
        }

        function test_clear_keeps_the_default_away() {
            const saved = SC.rebind({}, SC.merged(null), "playPause", "")
            compare(saved.playPause, SC.NONE)
            compare(SC.merged(saved).playPause, "")
            compare(SC.merged(SC.rebind(saved, SC.merged(saved), "playPause", "Space")).playPause, "Space")
        }

        function test_a_taken_key_moves() {
            const saved = SC.rebind({}, SC.merged(null), "nextTrack", "Space")
            const m = SC.merged(saved)
            compare(m.nextTrack, "Space")
            compare(m.playPause, "")
            const p = SC.rebind({ "winamp.toggleGroup": "KeyW" },
                                SC.merged({ "winamp.toggleGroup": "KeyW" }), "playPause", "KeyW")
            compare(p.hasOwnProperty("winamp.toggleGroup"), false)
            compare(SC.merged(p).playPause, "KeyW")
        }

        function test_compact_maximize_listed() {
            compare(SC.DEFAULTS.toggleCompact, "")
            compare(SC.DEFAULTS.toggleMaximize, "")
            compare(SC.ORDER.indexOf("toggleCompact") >= 0, true)
            compare(SC.ORDER.indexOf("toggleMaximize") >= 0, true)
            compare(SC.LABELS.toggleCompact.length > 0, true)
            compare(SC.LABELS.toggleMaximize.length > 0, true)
        }

        function test_click_through_is_ctrl_shift_g() {
            compare(SC.toQt(SC.DEFAULTS.toggleClickThrough), "Ctrl+Shift+G")
            compare(SC.ORDER.indexOf("toggleClickThrough") >= 0, true)
            compare(SC.LABELS.toggleClickThrough, "Click through")
        }
        function test_back_is_alt_left_and_backspace_stays_previous_track() {
            compare(SC.toQt(SC.DEFAULTS.back), "Alt+Left")
            compare(SC.ORDER.indexOf("back") >= 0, true)
            compare(SC.LABELS.back, "Back")
            compare(SC.DEFAULTS.prevTrackAlt, "Backspace")
        }
        function test_window_shortcuts_are_ctrl_shift_q_w_e() {
            compare(SC.toQt(SC.DEFAULTS.toggleQueueWindow), "Ctrl+Shift+Q")
            compare(SC.toQt(SC.DEFAULTS.toggleVisualizerWindow), "Ctrl+Shift+W")
            compare(SC.toQt(SC.DEFAULTS.toggleVideoWindow), "Ctrl+Shift+E")
            for (const a of ["toggleQueueWindow", "toggleVisualizerWindow", "toggleVideoWindow"])
                compare(SC.ORDER.indexOf(a) >= 0, true)
            compare(SC.LABELS.toggleVisualizerWindow, "Visualizer window")
            compare(SC.DEFAULTS.toggleDetachedPopup, undefined)
        }

        readonly property var barActions: ["like", "dislike", "shuffle", "lyrics", "download",
                                           "copyLink", "subscribe", "refresh"]
        function test_bar_actions_are_listed_unbound() {
            const labels = { like: "Like", dislike: "Dislike", shuffle: "Shuffle", lyrics: "Lyrics",
                             download: "Download", copyLink: "Copy link", subscribe: "Subscribe",
                             refresh: "Refresh" }
            const m = SC.merged(null)
            for (const a of barActions) {
                compare(SC.DEFAULTS[a], "", a)
                compare(m[a], "", a)
                verify(SC.ORDER.indexOf(a) >= 0, a)
                compare(SC.LABELS[a], labels[a])
            }
            compare(SC.ORDER.length + SC.EDITOR_ORDER.length, Object.keys(SC.DEFAULTS).length)
        }
        function test_bar_actions_take_no_key_from_another() {
            const m = SC.merged(null)
            for (const k in SC.DEFAULTS)
                if (barActions.indexOf(k) < 0) verify(m[k] === SC.DEFAULTS[k], k)
        }
        function test_bar_actions_bind_and_reset_to_unbound() {
            let saved = SC.rebind({}, SC.merged(null), "shuffle", "KeyS")
            saved = SC.rebind(saved, SC.merged(saved), "refresh", "KeyR")
            compare(SC.merged(saved).shuffle, "KeyS")
            compare(SC.merged(saved).refresh, "KeyR")
            compare(SC.toQt(SC.merged(saved).shuffle), "S")
            // the row's Reset puts back the default, which is no key
            saved = SC.rebind(saved, SC.merged(saved), "shuffle", SC.DEFAULTS.shuffle)
            compare(SC.merged(saved).shuffle, "")
            compare(saved.shuffle, SC.NONE)
            // Reset all stores merged(null)
            const all = SC.merged(SC.merged(null))
            for (const a of barActions) compare(all[a], "", a)
            // taking a default key empties its old holder
            const t = SC.merged(SC.rebind({}, SC.merged(null), "like", "KeyL"))
            compare(t.like, "KeyL")
            compare(t.addToLibrary, "")
        }

        function test_record_shifted_keys() {
            // Shift+key reports the SHIFTED symbol; recorder must normalize
            compare(SC.fromKeyEvent({ key: Qt.Key_Delete, modifiers: Qt.ShiftModifier }),
                    "shift+Delete")
            compare(SC.fromKeyEvent({ key: Qt.Key_L,
                        modifiers: Qt.ControlModifier | Qt.ShiftModifier }),
                    "ctrl+shift+KeyL")
            compare(SC.fromKeyEvent({ key: Qt.Key_Exclam, modifiers: Qt.ShiftModifier }),
                    "shift+Digit1")
            // some deliveries omit the modifier when the symbol encodes it
            compare(SC.fromKeyEvent({ key: Qt.Key_Exclam, modifiers: 0 }),
                    "shift+Digit1")
            compare(SC.fromKeyEvent({ key: Qt.Key_BraceRight, modifiers: Qt.ShiftModifier }),
                    "shift+BracketRight")
            compare(SC.fromKeyEvent({ key: Qt.Key_N, modifiers: 0 }), "KeyN")
            compare(SC.fromKeyEvent({ key: Qt.Key_Escape, modifiers: 0 }), null)
            // bare modifier press records nothing
            compare(SC.fromKeyEvent({ key: Qt.Key_Shift, modifiers: Qt.ShiftModifier }), null)
        }

        function test_shortcut_fires() {
            rootItem.fired = 0
            keyClick(Qt.Key_N)
            compare(rootItem.fired, 1, "bare-key shortcut fires")
            keyClick(Qt.Key_F, Qt.ControlModifier)
            compare(rootItem.ctrlFired, 1, "modified shortcut fires")
        }
    }
}
