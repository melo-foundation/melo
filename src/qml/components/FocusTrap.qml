import QtQuick
import "focuschain.js" as FocusChain

Item {
    id: trap
    property Item scope: null
    property Item actions: null
    readonly property bool on: enabled && scope !== null && scope.visible
    function step(forward) {
        const w = trap.Window.window
        FocusChain.move(scope, actions, w ? w.activeFocusItem : null, forward)
    }
    Shortcut { sequence: "Tab"; enabled: trap.on; onActivated: trap.step(true) }
    Shortcut { sequences: ["Backtab", "Shift+Tab", "Shift+Backtab"]; enabled: trap.on; onActivated: trap.step(false) }
}
