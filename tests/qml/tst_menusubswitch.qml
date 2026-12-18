import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 400; height: 300

    component Panel: QtObject {
        property bool visible: false
        property string arg: ""
        function openAt(a) { arg = a; visible = true }
        function close() { visible = false }
        onVisibleChanged: if (!visible) cm.subGone()
    }
    Panel { id: panelA }
    Panel { id: panelB }
    Connections { target: cm; function onSubClosed() { panelA.close(); panelB.close() } }
    property bool plainFired: false
    property bool downloadFired: false

    QtObject { id: pressSource; signal windowPressed(var window) }
    ContextMenu { id: cm; presses: pressSource }

    function rowAt(label) {
        function find(it) {
            if (it.objectName === "menuRow" && it.modelData.label === label) return it
            for (const c of it.children) { const r = find(c); if (r) return r }
            return null
        }
        return find(cm.menuItem)
    }

    TestCase {
        name: "MenuSubSwitch"
        when: windowShown
        function init() {
            root.plainFired = false
            root.downloadFired = false
            cm.open(20, 20, [
                { label: "Add to Playlist", sub: true, act: () => panelA.openAt("add") },
                { label: "Add to Playlist & Download", sub: true, act: () => panelA.openAt("download") },
                { label: "Go to channel", sub: true, act: () => panelB.openAt("channels") },
                { label: "Plain", act: () => root.plainFired = true },
                { label: "Download", sub: true, click: () => root.downloadFired = true, act: () => panelB.openAt("copies") },
            ])
            tryCompare(cm, "visible", true)
            tryVerify(() => rowAt("Plain") && rowAt("Plain").y > 0)
        }
        function cleanup() { cm.close() }
        function pressRow(label) {
            const r = rowAt(label)
            mouseMove(r.frame, r.frame.width / 2, r.frame.height / 2)
            panelA.close(); panelB.close()
            mouseClick(r.frame, r.frame.width / 2, r.frame.height / 2)
            wait(20)
        }
        function test_click_switches_both_ways() {
            pressRow("Add to Playlist")
            verify(panelA.visible); compare(panelA.arg, "add")
            pressRow("Add to Playlist & Download")
            verify(cm.visible, "the menu stays")
            verify(panelA.visible); compare(panelA.arg, "download")
            pressRow("Add to Playlist")
            verify(cm.visible)
            compare(panelA.arg, "add")
            pressRow("Go to channel")
            verify(cm.visible); verify(panelB.visible); verify(!panelA.visible)
            pressRow("Add to Playlist & Download")
            verify(cm.visible); verify(panelA.visible); verify(!panelB.visible)
        }
        function test_resting_switches() {
            pressRow("Add to Playlist")
            const r = rowAt("Go to channel")
            mouseMove(r.frame, r.frame.width / 2, r.frame.height / 2)
            tryVerify(() => panelB.visible, 1000)
            verify(!panelA.visible); verify(cm.visible)
            const back = rowAt("Add to Playlist")
            mouseMove(back.frame, back.frame.width / 2, back.frame.height / 2)
            tryVerify(() => panelA.visible, 1000)
            verify(!panelB.visible); verify(cm.visible)
        }
        function test_plain_row_still_acts() {
            pressRow("Add to Playlist")
            pressRow("Plain")
            verify(root.plainFired)
            verify(!cm.visible)
        }
        function test_sub_row_with_a_click_acts_on_click() {
            const r = rowAt("Download")
            mouseMove(r.frame, r.frame.width / 2, r.frame.height / 2)
            tryVerify(() => panelB.visible, 1000)
            compare(panelB.arg, "copies")
            verify(!root.downloadFired)
            pressRow("Download")
            verify(root.downloadFired)
            verify(!cm.visible)
        }
        function test_sub_row_with_a_click_acts_before_its_panel_opens() {
            const r = rowAt("Download")
            mouseClick(r.frame, r.frame.width / 2, r.frame.height / 2)
            verify(root.downloadFired)
            verify(!cm.visible)
            wait(300)
            verify(!panelB.visible)
        }
        function test_panel_closed_away_from_menu_closes_menu() {
            pressRow("Add to Playlist")
            mouseMove(cm.menuItem, cm.menuItem.width + 60, -40)
            const r = rowAt("Add to Playlist")
            tryVerify(() => !r.hovered)
            panelA.close()
            tryVerify(() => !cm.visible, 1000)
        }
    }
}
