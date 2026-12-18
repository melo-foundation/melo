// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

Item {
    id: root
    width: 200; height: 100

    PromptDialog { id: prompt }
    SegmentPick {
        id: seg
        key: "mode"
        options: [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "auto", label: "Auto" }]
        value: "light"
        onPicked: (v) => value = v
    }
    IconButton {
        id: iconKey
        objectName: "iconKey"
        x: 120
        push: true; name: "play"
        activeFocusOnTab: true
        property int hits: 0
        onActivated: hits++
    }
    Item {
        y: 50; width: 200; height: 30
        CloseKey { id: closeKey; property int hits: 0; onClicked: hits++ }
    }

    TestCase {
        name: "TabFocus"
        when: windowShown

        property var win: null
        property var g: Function("return this")()
        property var wasSidecar: null
        property var wasUi: null
        property var wasSettings: null
        property var log: []
        property var answers: ({})
        function initTestCase() {
            const tc = this
            wasSettings = g.Settings
            g.Settings = { playFrom: "order", playOrder: () => undefined, uiGet: (k, f) => f, uiSet: () => {},
                           cookieProfile: "Default", cookieSource: "guest", homeSource: "ytmusic", sourcesFor: () => undefined }
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null, { width: 900, height: 700 })
            verify(win !== null)
            wasSidecar = g.sidecar; wasUi = g.PluginUi
            g.PluginUi = { has: () => false }
            g.sidecar = { setPluginEnabled: () => {}, setPluginGrants: () => {}, rescanPlugins: () => {},
                          rpc: (m, a, cb) => { tc.log.push(m)
                                               const r = tc.answers[m] ? tc.answers[m](a) : { values: {}, files: [] }
                                               cb(r && r.failed ? Object.assign({ ok: false }, r.failed) : { ok: true, result: r }) } }
            win.show(); win.requestActivate(); waitForRendering(win.contentItem)
        }
        function cleanupTestCase() { win.hide(); win.destroy(); g.sidecar = wasSidecar; g.PluginUi = wasUi; g.Settings = wasSettings }
        function init() {
            win.requestActivate()
            tryVerify(() => win.active)
            log = []
            answers = { "plugins/newPluginsFolder": () => ({ dir: "/home/a/melo-plugins" }),
                        "plugins/setSetting": (a) => ({ values: { [a.key]: a.value } }),
                        "plugins/check": () => ({ ok: false, error: "No answer." }) }
        }
        function cleanup() { win.cancelSheet(); win.closeWizard(); win.pluginList = []; win.tab = "general"; wait(20) }

        function shown(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name && it.visible) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function has(name) {
            const box = shown(name)
            verify(box !== null, name + " is shown")
            const target = box.textInput !== undefined ? box.textInput : box
            return target.activeFocus
        }
        function walk(names, key, mod) {
            for (let i = 1; i < names.length; ++i) {
                keyClick(key, mod || Qt.NoModifier); wait(10)
                verify(has(names[i]), (mod ? "Shift+Tab" : "Tab") + " from " + names[i - 1] + " reaches " + names[i]
                       + ", focus is on " + win.activeFocusItem + " " + (win.activeFocusItem ? win.activeFocusItem.objectName : ""))
            }
        }

        function serverPlugin() {
            return { id: "jf", name: "Jellyfin", state: "stopped", enabled: false, capabilities: ["source"],
                     permissions: { server: "server" }, warnings: [], grants: {}, sourceRoles: ["stream", "catalogue"],
                     sources: [], kind: "server", connect: ["server", "user", "password"],
                     settings: [{ key: "server", type: "text", label: "Server", connect: true },
                                { key: "user", type: "text", label: "User", connect: true },
                                { key: "password", type: "secret", label: "Password", connect: true }] }
        }

        function test_connect_walks_server_user_password_next() {
            win.pluginList = [serverPlugin()]
            win.tab = "sources"; wait(50)
            win.addSource("jf"); wait(50)
            compare(win.wiz.step, "connect")
            shown("wizInput_server").textInput.forceActiveFocus()
            verify(has("wizInput_server"))
            const order = ["wizInput_server", "wizInput_user", "wizInput_password", "wizNext"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
        }

        function test_library_walks_pick_next() {
            const lib = ["stream", "catalogue", "library"]
            win.pluginList = [Object.assign(serverPlugin(), { sourceRoles: lib, sources: [{ id: "jf", name: "Jellyfin", roles: lib }] })]
            win.tab = "sources"; wait(50)
            win.addSource("jf"); wait(50)
            win.goStep("library"); wait(50)
            shown("wizAllSongs").forceActiveFocus()
            verify(has("wizAllSongs"))
            const order = ["wizAllSongs", "wizLibraryNext"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
        }

        function test_library_chosen_walks_libraries_and_checklist() {
            const lib = ["stream", "catalogue", "library"]
            answers["sources/libraries"] = () => ({ ok: true, libraries: [{ id: "1", title: "Music" }, { id: "5", title: "Live" }] })
            answers["sources/browse"] = (a) => a.album ? { ok: true, tracks: [{ id: "s1", title: "Hello" }] }
                                             : a.artist ? { ok: true, albums: [{ id: "al1", title: "21" }] }
                                             : { ok: true, artists: [{ id: "ar1", title: "Adele" }, { id: "ar2", title: "Björk" }] }
            win.pluginList = [Object.assign(serverPlugin(), { sourceRoles: lib, sources: [{ id: "jf", name: "Jellyfin", roles: lib }],
                                                              browses: true, libraries: true })]
            win.tab = "sources"; wait(50)
            win.addSource("jf"); wait(50)
            win.goStep("library"); wait(50)
            shown("wizAllSongs").toggled(false); wait(50)
            verify(shown("libraryPick_ar2") !== null)
            shown("wizAllSongs").forceActiveFocus()
            const order = ["wizAllSongs", "libraryOn_1", "libraryOn_5", "libraryPickFind", "libraryPick_ar1", "wizLibraryNext"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
            shown("libraryPick_ar1").forceActiveFocus()
            walk(["libraryPick_ar1", "libraryPick_ar2"], Qt.Key_Down)
            walk(["libraryPick_ar2", "libraryPick_ar1"], Qt.Key_Up)
            keyClick(Qt.Key_Right); wait(50)
            verify(shown("libraryPick_al1") !== null, "Right opens the artist")
            walk(["libraryPick_ar1", "libraryPick_al1"], Qt.Key_Down)
            keyClick(Qt.Key_Right); wait(50)
            verify(shown("libraryPick_s1") !== null, "Right opens the album")
            walk(["libraryPick_al1", "libraryPick_s1", "libraryPick_ar2"], Qt.Key_Down)
            keyClick(Qt.Key_Space); wait(20)
            compare(shown("libraryPick_ar2").checked, true)
            walk(["libraryPick_ar2", "wizLibraryNext"], Qt.Key_Tab)
            walk(["wizLibraryNext", "libraryPick_ar2"], Qt.Key_Backtab, Qt.ShiftModifier)
            walk(["libraryPick_ar2", "libraryPick_s1", "libraryPick_al1"], Qt.Key_Up)
            keyClick(Qt.Key_Left); wait(50)
            verify(shown("libraryPick_s1") === null, "Left closes the album")
            walk(["libraryPick_al1", "libraryPick_ar1"], Qt.Key_Up)
            keyClick(Qt.Key_Left); wait(50)
            verify(shown("libraryPick_al1") === null, "Left closes the artist")
            verify(has("libraryPick_ar1"))
        }

        function test_connect_enter_is_still_next() {
            win.pluginList = [serverPlugin()]
            win.tab = "sources"; wait(50)
            win.addSource("jf"); wait(50)
            shown("wizInput_server").textInput.forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("wizInput_user"))
            log = []
            keyClick(Qt.Key_Return); wait(20)
            verify(log.indexOf("plugins/check") >= 0, "Enter ran the step: " + log)
        }

        function test_space_presses_a_focused_button() {
            win.pluginList = [serverPlugin()]
            win.tab = "sources"; wait(50)
            win.addSource("jf"); wait(50)
            shown("wizInput_password").textInput.forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("wizNext"))
            const spy = Qt.createQmlObject("import QtTest; SignalSpy { signalName: 'clicked' }", root)
            spy.target = shown("wizNext")
            keyClick(Qt.Key_Space); wait(20)
            compare(spy.count, 1)
            spy.destroy()
        }

        function test_new_plugin_walks_roles() {
            win.tab = "sources"; wait(50)
            win.newPlugin(""); wait(50)
            compare(win.np.step, "connect")
            verify(shown("npKind") === null)
            shown("npRole_catalogue").forceActiveFocus()
            const order = ["npRole_catalogue", "npRole_stream", "npRole_suggestions", "npRole_stations", "npRole_matcher",
                           "npRole_scrobbler", "npName"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
        }

        function test_new_plugin_walks_name_network() {
            win.tab = "sources"; wait(50)
            win.newPlugin(""); wait(50)
            compare(win.np.step, "connect")
            shown("npName").textInput.forceActiveFocus()
            const order = ["npName", "npNetwork"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
        }

        function test_new_plugin_walks_hosts() {
            win.tab = "sources"; wait(50)
            win.newPlugin(""); wait(50)
            win.npEdit({ name: "Song Service" }); wait(20)
            compare(win.np.step, "connect")
            shown("npHosts").textInput.forceActiveFocus()
            keyClick(Qt.Key_Tab); wait(10)
            verify(has("npAuth"), "Tab from Hosts reaches Sign-in")
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(has("npHosts"), "Shift+Tab from Sign-in reaches Hosts")
        }

        function test_new_plugin_test_query_enter_tries() {
            win.tab = "sources"; wait(50)
            win.newPlugin(""); wait(50)
            win.npEdit({ step: "search", name: "Song Service", hosts: "api.example.com" }); wait(20)
            let tried = 0
            const was = answers["plugins/try"]
            answers["plugins/try"] = () => { tried++; return { status: 200, kind: "json", tree: null } }
            try {
                shown("npTestQuery").textInput.forceActiveFocus()
                keyClick(Qt.Key_Return); wait(20)
                compare(tried, 0, "an empty Test query waits")
                win.npSet("search", { testQuery: "blue moon" }); wait(20)
                shown("npTestQuery").textInput.forceActiveFocus()
                keyClick(Qt.Key_Return); wait(20)
                compare(win.np.step, "search")
                compare(tried, 1)
                verify(!win.npShowAll.search)
            } finally { answers["plugins/try"] = was }
        }

        function test_share_inline_boxes_walk() {
            const shareRows = [{ key: "shares", type: "list", label: "Shares", connect: true,
                items: [{ key: "address", type: "text", label: "Address", placeholder: "smb://nas/music" }, { key: "user", type: "text", label: "User" },
                        { key: "password", type: "secret", label: "Password" }] }]
            const p = serverPlugin()
            Object.assign(p, { id: "share", name: "Network share", kind: "share", builtin: true, bundled: true,
                               settings: shareRows, connect: ["shares"], permissions: {} })
            answers["plugins/check"] = () => ({ ok: false, error: "Wrong user or password." })
            answers["plugins/setSetting"] = (a) => ({ values: { shares: a.value.map((e) => Object.assign({ key: "s" }, e)) } })
            win.pluginList = [p]
            win.tab = "sources"; wait(50)
            win.addSource(""); wait(50)
            shown("wizInlineInput_share_address").committed("smb://nas/music"); wait(50)
            verify(shown("wizInlineInput_share_user") !== null)
            shown("wizInlineInput_share_user").text = "anna"; wait(20)
            verify(shown("wizInlineInput_share_password") !== null)
            shown("wizInlineInput_share_address").textInput.forceActiveFocus()
            const order = ["wizInlineInput_share_address", "wizAdd_share", "wizInlineInput_share_user", "wizInlineInput_share_password"]
            walk(order, Qt.Key_Tab)
            walk(order.slice().reverse(), Qt.Key_Backtab, Qt.ShiftModifier)
        }

        function test_prompt_keeps_tab_inside() {
            let answer = "unset"
            root.Window.window.requestActivate()
            tryVerify(() => root.Window.window.active)
            prompt.promptDialog("Name", "a", (v) => answer = v)
            wait(20)
            const input = prompt.bodyItem.input
            verify(input.activeFocus)
            const cancel = findChild(prompt, "promptCancel"), ok = findChild(prompt, "promptOk")
            keyClick(Qt.Key_Tab); wait(10)
            verify(cancel.activeFocus, "Tab from the box reaches Cancel")
            keyClick(Qt.Key_Tab); wait(10)
            verify(ok.activeFocus, "Tab from Cancel reaches OK")
            keyClick(Qt.Key_Tab); wait(10)
            verify(input.activeFocus, "Tab from OK wraps to the box")
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(ok.activeFocus, "Shift+Tab from the box wraps to OK")
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(cancel.activeFocus)
            keyClick(Qt.Key_Space); wait(10)
            compare(answer, null, "Space presses Cancel")
            prompt.promptDialog("Name", "b", (v) => answer = v)
            wait(20)
            keyClick(Qt.Key_Return); wait(10)
            compare(answer, "b", "Enter in the box is still OK")
        }
        function test_settings_tree_walks_with_arrows() {
            win.tab = "general"; wait(20)
            const keys = shown("settingsTreeKeys")
            keys.forceActiveFocus(Qt.TabFocusReason)
            verify(keys.activeFocus)
            keyClick(Qt.Key_Down); wait(20)
            compare([win.tab, win.group], ["general", "Playback"])
            keyClick(Qt.Key_Down); wait(20)
            compare([win.tab, win.group], ["general", "Windows"])
            keyClick(Qt.Key_Up); keyClick(Qt.Key_Up); wait(20)
            compare([win.tab, win.group], ["general", ""])
            keyClick(Qt.Key_Up); wait(20)
            compare([win.tab, win.group], ["general", ""])
            for (let i = 0; i < 6; i++) keyClick(Qt.Key_Down)
            wait(20)
            compare([win.tab, win.group], ["general", "Memory"])
            keyClick(Qt.Key_Down); wait(20)
            compare([win.tab, win.group], ["sources", ""])
            verify(keys.activeFocus, "the tree keeps focus")
            keyClick(Qt.Key_Tab); wait(20)
            verify(!keys.activeFocus, "Tab left the tree for " + win.activeFocusItem)
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(20)
            verify(keys.activeFocus, "Shift+Tab from the page reaches the tree, focus is on " + win.activeFocusItem)
        }

        function focusRoot() {
            root.Window.window.requestActivate()
            tryVerify(() => root.Window.window.active)
        }
        function segment(v) { return findChild(seg, "mode:" + v) }

        function test_segment_pick_keys() {
            focusRoot()
            seg.value = "light"; wait(10)
            segment("light").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Right); wait(10)
            compare(seg.value, "dark")
            verify(segment("dark").activeFocus)
            keyClick(Qt.Key_Right); wait(10)
            compare(seg.value, "auto")
            keyClick(Qt.Key_Right); wait(10)
            compare(seg.value, "auto", "no segment past the last")
            keyClick(Qt.Key_Left); wait(10)
            compare(seg.value, "dark")
            segment("light").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Space); wait(10)
            compare(seg.value, "light")
            seg.value = "auto"; wait(10)
            iconKey.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(segment("auto").activeFocus, "Shift+Tab reaches the chosen segment")
            keyClick(Qt.Key_Tab); wait(10)
            verify(iconKey.activeFocus, "Tab from the chosen segment leaves the row")
            segment("auto").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            const back = root.Window.window.activeFocusItem
            verify(back !== null && String(back.objectName).indexOf("mode:") !== 0, "Shift+Tab from the row leaves it, focus is on " + back)
            seg.value = ""; wait(10)
            iconKey.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(segment("light").activeFocus)
            seg.value = "light"
        }

        function test_icon_buttons_take_tab_and_keys() {
            focusRoot()
            seg.value = "light"; wait(10)
            segment("light").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Tab); wait(10)
            verify(iconKey.activeFocus, "Tab from the segments reaches the icon button, focus on " + root.Window.window.activeFocusItem)
            verify(iconKey.focused)
            iconKey.hits = 0
            keyClick(Qt.Key_Space); wait(10)
            keyClick(Qt.Key_Return); wait(10)
            compare(iconKey.hits, 2)
            keyClick(Qt.Key_Tab); wait(10)
            verify(closeKey.activeFocus, "Tab from the icon button reaches the close")
            verify(!iconKey.focused)
            closeKey.hits = 0
            keyClick(Qt.Key_Space); wait(10)
            compare(closeKey.hits, 1)
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier); wait(10)
            verify(iconKey.activeFocus)
        }
    }
}
