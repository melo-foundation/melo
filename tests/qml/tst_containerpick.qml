import QtQuick
import QtQuick.Window
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// A container crumb in the editor's Where row picks that container's own
// ground, never something placed inside it.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_containerpick.qml
Item {
    id: root
    width: 900; height: 600

    // Main's page: the ground is drawn only when the theme sets it
    Item {
        id: page
        readonly property string themeScope: "page"
        width: 400; height: 300
        property bool shown: false
        GroundPicture {
            anchors.fill: parent
            visible: page.shown
            Surface { id: pageGround; anchors.fill: parent; role: "page" }
        }
        PushButton { id: pageButton; x: 10; y: 10; width: 300; height: 200; label: "Play all" }
        InkText { id: pageDim; x: 10; y: 250; text: "12 tracks"; ink: "textDim" }
    }

    // Main's toast
    Surface {
        id: toast
        readonly property string themeScope: "toast"
        x: 420; width: 200; height: 40
        role: "toast"
        InkText { id: toastText; anchors.centerIn: parent; text: "Copied"; ink: "text" }
    }

    PromptDialog { id: prompt }
    ChoiceDialog { id: choice }
    ContextMenu { id: menu }

    Loader { id: barLoader; y: 500; width: 900; height: 90; source: "../../src/qml/components/PlayerBar.qml" }

    MeloWindow {
        id: melo
        themeScope: "eq"
        width: 300; height: 200
        PushButton { id: meloButton; parent: melo.body; width: 200; height: 120; label: "Reset" }
    }

    // Main in mini mode: the window is the popup, its ground the queue's or the visualizer's
    Window {
        id: mini
        width: 300; height: 300
        property bool vis: false
        readonly property Item themeGround: vis ? visSlot : queue.themeGround
        Component.onCompleted: contentItem.objectName = "scope:mini"
        QueuePanel { id: queue; anchors.fill: parent; miniHost: true; fullWidth: true; visible: !mini.vis }
        Surface {
            id: visSlot
            anchors.fill: parent
            visible: mini.vis
            role: "window"
            InkText { id: visText; anchors.centerIn: parent; text: "Visualizer"; ink: "text" }
        }
    }

    TestCase {
        name: "ContainerPick"
        when: windowShown

        function cleanup() { ThemeEdit.clear() }

        function kindItems(from, pred) {
            const out = []
            function walk(it) {
                if (ThemeEdit.kindItemOf(it) === it && pred(it)) out.push(it)
                for (const c of it.children) walk(c)
            }
            walk(from)
            return out
        }
        function crumb(item, win, scope) {
            ThemeEdit.pick(item, win)
            verify(ThemeEdit.scopes.indexOf(scope) >= 0, scope + " not in " + ThemeEdit.scopes)
            ThemeEdit.pickContainer(scope)
            return ThemeEdit.item
        }

        function test_page_picks_the_page_with_the_ground_hidden() {
            page.shown = false
            const got = crumb(pageDim, root.Window.window, "page")
            verify(got !== pageButton && got !== pageButton.children[0], "picked the button")
            compare(got, pageGround)
            compare(ThemeEdit.role, "page")
        }
        function test_page_picks_the_page_with_the_ground_shown() {
            page.shown = true
            compare(crumb(pageDim, root.Window.window, "page"), pageGround)
            page.shown = false
        }
        function test_toast_picks_the_toast() {
            compare(crumb(toastText, root.Window.window, "toast"), toast)
        }
        function test_prompt_dialog_picks_its_panel() {
            prompt.confirmDialog("Remove this playlist?", () => {})
            const words = kindItems(prompt, (it) => ThemeEdit.isInk(it) && it.visible)
            verify(words.length > 0)
            compare(crumb(words[0], root.Window.window, "dialog"), prompt.themeGround)
            compare(ThemeEdit.role, "dialog")
            prompt.visible = false
        }
        function test_choice_dialog_picks_its_panel() {
            choice.ask("Keep the change?", ["Keep", "Discard"], () => {})
            const words = kindItems(choice, (it) => ThemeEdit.isInk(it) && it.visible)
            verify(words.length > 0)
            compare(crumb(words[0], root.Window.window, "dialog"), choice.themeGround)
            compare(ThemeEdit.role, "dialog")
            choice.visible = false
        }
        function test_context_menu_picks_its_box() {
            menu.open(50, 50, [{ label: "Play", act: () => {} }, { label: "Queue", act: () => {} }])
            const box = menu.menuItem
            const words = kindItems(box, (it) => ThemeEdit.isInk(it))
            verify(words.length > 0)
            compare(crumb(words[0], box.Window.window, "menu"), box)
            compare(ThemeEdit.role, "menu")
            menu.close()
        }
        function test_player_bar_picks_its_ground() {
            tryCompare(barLoader, "status", Loader.Ready)
            const bar = barLoader.item
            const inner = kindItems(bar, (it) => it !== bar.themeGround && Theme.scopesOf(it)[0] !== "toast")
            verify(inner.length > 0)
            compare(crumb(inner[inner.length - 1], root.Window.window, "player"), bar.themeGround)
            compare(ThemeEdit.role, "player")
        }
        function test_melo_window_picks_its_ground() {
            melo.visible = true
            const label = kindItems(meloButton, (it) => ThemeEdit.isInk(it))[0]
            const got = crumb(label, melo, "eq")
            verify(got !== meloButton, "picked the button")
            compare(ThemeEdit.role, "window")
            melo.visible = false
        }
        function test_mini_picks_the_queue_ground_then_the_visualizer() {
            mini.vis = false
            mini.visible = true
            const words = kindItems(queue, (it) => ThemeEdit.isInk(it))
            verify(words.length > 0)
            compare(crumb(words[0], mini, "mini"), queue.themeGround)
            compare(ThemeEdit.role, "window")
            mini.vis = true
            compare(crumb(visText, mini, "mini"), visSlot)
            mini.visible = false
        }

        // a role picked at an element (Find, Colours): one pick, made with the role it names
        function test_pick_role_is_one_pick_with_its_role() {
            const seen = []
            const f = () => seen.push(ThemeEdit.role + "/" + ThemeEdit.part)
            ThemeEdit.pickGenChanged.connect(f)
            ThemeEdit.pickRole("text", toast, null)
            ThemeEdit.pickRole("toast", toast, null, "edge")
            ThemeEdit.pickRole("scrim", null, null)
            ThemeEdit.pickGenChanged.disconnect(f)
            compare(seen, ["text/ink", "toast/edge", "scrim/face"])
            compare(ThemeEdit.surfaceRole, "scrim")
        }
    }
}
