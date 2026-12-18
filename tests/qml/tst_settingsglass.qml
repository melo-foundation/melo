// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 200; height: 100
    TestCase {
        name: "SettingsGlass"; when: windowShown
        property var win: null
        readonly property real ground: 0.35
        function initTestCase() {
            Theme.held = true
            const o = {}
            for (const r of Theme.surfaceRoles) o[r] = Theme.floatingRoles.indexOf(r) >= 0 ? 1 : ground
            Theme.ts.opacity = o
            Theme.ts.groundLevel = ground
            Theme.tsChanged()
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            win.visible = true
            win.tab = "general"
            wait(200)
        }
        function cleanupTestCase() {
            win.destroy()
            delete Theme.ts.opacity; delete Theme.ts.groundLevel
            Theme.tsChanged(); Theme.held = false
        }
        function scopeOf(it) {
            for (let p = it; p; p = p.parent) {
                if (p.themeScope) return p.themeScope
                if (p.objectName) return p.objectName
            }
            return ""
        }
        function find(it, name) {
            if (!it) return null
            if (it.objectName === name) return it
            for (let k = 0; k < it.children.length; ++k) { const f = find(it.children[k], name); if (f) return f }
            return null
        }
        function faces(top, skip) {
            const out = []
            const walk = (it) => {
                if (!it || !it.visible || it === skip) return
                if (it.fillOpacity !== undefined && it.role !== undefined && Theme.surfaceRoles.indexOf(it.role) >= 0
                        && it.width > 2 && it.height > 2
                        && (it.color.a > 0.01 || it.styled))
                    out.push(it)
                for (let k = 0; k < it.children.length; ++k) walk(it.children[k])
            }
            walk(top)
            return out
        }
        function solidIn(top, skip) {
            return faces(top, skip).filter(f => f.fillOpacity > 0.999)
                                   .map(f => f.role + " @" + scopeOf(f) + " " + Math.round(f.width) + "x" + Math.round(f.height))
        }
        function test_every_face_follows_the_window_data() {
            return [{ tag: "general", width: 900, query: "" },
                    { tag: "search", width: 900, query: "youtube" },
                    { tag: "narrow", width: 440, query: "" }]
        }
        function test_every_face_follows_the_window(d) {
            win.query = d.query; win.width = d.width; win.tab = "general"
            wait(200)
            const prompt = find(win.contentItem, "winPrompt")
            verify(faces(win.contentItem, prompt).length > 3, "the walk finds the window's faces")
            if (d.tag === "general") {
                const tree = find(win.contentItem, "settingsTree")
                verify(tree && tree.visible, "the tree shows")
                verify(tree.fillOpacity < 0.999, "the tree's face follows the window: " + tree.fillOpacity)
            }
            compare(solidIn(win.contentItem, prompt), [], "faces drawn whole under a see-through window")
        }
        function test_prompt_faces() {
            win.query = ""; win.width = 900
            const prompt = find(win.contentItem, "winPrompt")
            verify(prompt !== null)
            prompt.chooseDialog("A scan is running", "Finish in background", "Stop", "Cancel", "Don't ask again", () => {})
            wait(200)
            const panel = prompt.bodyItem.panel
            verify(panel.visible)
            compare(panel.role, "dialog")
            const inner = solidIn(panel, null).filter(s => !s.startsWith("dialog "))
            compare(inner, [], "faces on the prompt drawn whole")
            prompt.reject()
        }
    }
}
