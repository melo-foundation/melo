// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 200; height: 100

    TestCase {
        id: tc
        name: "SettingsProxy"
        when: windowShown

        property var win: null
        property var keep: ({})
        property var vals: ({ proxy: "system", proxyUrl: "" })
        function setVal(k, v) { const m = Object.assign({}, vals); m[k] = v; vals = m; win.uiGen++ }
        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings }
            g.Settings = {
                playFrom: "order", hideUnplayable: true, merge: "likely", matchBySound: "played",
                groupInSearch: true, history: true, cookieSource: "guest", discordStatus: false,
                playOrder: () => undefined, videoOrder: () => undefined,
                get proxy() { return tc.vals.proxy }, set proxy(v) { tc.setVal("proxy", v) },
                get proxyUrl() { return tc.vals.proxyUrl }, set proxyUrl(v) { tc.setVal("proxyUrl", v) },
                uiGet: (k, f) => f,
                uiSet: (k, v) => {},
                sourcesFor: (list) => undefined
            }
            Theme.held = true
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
            win.tab = "general"; wait(50)
        }
        function cleanupTestCase() {
            win.destroy()
            Function("return this")().Settings = keep.Settings
            Theme.held = false
        }

        function find(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function rowOf(key) {
            let hit = null
            const walk = (it) => { if (Theme.scopeName(it) === "settings." + key) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }

        function test_proxy_flips_and_custom_takes_a_url() {
            const sel = find("proxy")
            verify(sel !== null)
            compare(sel.rows().map((r) => r.label), ["System", "None", "Custom"])
            compare(sel.label, "System")
            verify(!rowOf("proxyURL").visible)
            sel.rows()[2].act()
            compare(Settings.proxy, "custom")
            compare(sel.label, "Custom")
            wait(20)
            const row = rowOf("proxyURL")
            verify(row.visible)
            compare(row.name, "Proxy URL")
            find("proxyUrl").committed("socks5://127.0.0.1:10808")
            compare(Settings.proxyUrl, "socks5://127.0.0.1:10808")
            compare(row.error, "")
            find("proxyUrl").committed("not a url")
            verify(row.error.length > 0)
            sel.rows()[1].act()
            compare(Settings.proxy, "none")
            wait(20)
            verify(!rowOf("proxyURL").visible)
        }
    }
}
