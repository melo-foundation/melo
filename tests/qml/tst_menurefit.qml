import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 600; height: 400

    QtObject {
        id: ctl
        function availableGeometry(w) { return Qt.rect(0, 0, 800, 600) }
    }
    DropMenu { id: drop; screenCtl: ctl }

    TestCase {
        name: "MenuRefit"
        when: windowShown

        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false; drop.close() }

        function test_a_menu_that_grows_open_stays_on_screen() {
            if (Qt.platform.pluginName === "wayland") skip("the compositor places popups")
            const win = root.Window.window
            const short = [{ label: "Firefox", act: () => {} }, { label: "Default", act: () => {} }]
            drop.openAt(win, 760 - win.x, 40 - win.y, short, null)
            wait(50)
            verify(drop.x + drop.width <= 800, "fits when opened")
            const opened = drop.width
            drop.actions = [{ label: "Firefox · Ada Lovelace of the Analytical Engine", act: () => {} },
                            { label: "Default", act: () => {} }]
            tryVerify(() => drop.width > opened, 1000, "widens")
            verify(drop.x + drop.width <= 800, "still on screen after growing: " + drop.x + "+" + drop.width)
            verify(drop.x >= 0)
        }
    }
}
