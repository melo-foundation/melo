// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    id: root
    width: 200; height: 100

    Component {
        id: barC
        BarLayout {
            width: 900
            doc: ({ dir: "down", gap: 4, height: 80, padLeft: 8, padRight: 8, items: [
                { type: "panel", dir: "across", gap: 8, maxH: 40, items: [ { type: "thumb" }, { type: "title" }, { type: "artist" }, { type: "source" }, { type: "spacer", width: "fill" },
                    { type: "prev" }, { type: "play" }, { type: "next" }, { type: "volume" } ] },
                { type: "panel", dir: "across", gap: 8, maxH: 24, items: [ { type: "elapsed" }, { type: "scrub", width: "fill" }, { type: "total" }, { type: "countdown" }, { type: "time" },
                    { type: "button", id: "library" }, { type: "button", id: "radio" }, { type: "button", id: "eq" },
                    { type: "button", id: "queue" }, { type: "button", id: "vis" } ] } ] })
        }
    }

    TestCase {
        name: "ElementScopes"
        when: windowShown

        function typeOf(o) { return String(o).split("(")[0].split("_QML")[0].replace(/QQuick/, "") }
        function delegateOf(it) {
            for (let a = it; a && a.parent; a = a.parent) {
                const p = a.parent
                if (p.parent && p.parent.delegate !== undefined && p.parent.contentItem === p) return a
                for (const k of p.children) {
                    if (!(k instanceof Repeater) || k.themeInstances === true) continue
                    for (let i = 0; i < k.count; ++i) if (k.itemAt(i) === a) return a
                }
            }
            return null
        }
        function container(it) {
            for (let a = it; a; a = a.parent) if (Theme.scopeName(a)) return a
            return null
        }
        function where(it) {
            const out = []
            for (let a = it; a && out.length < 6; a = a.parent)
                out.push((a.objectName ? a.objectName + "/" : "") + typeOf(a) + (Theme.scopeName(a) ? "[" + Theme.scopeName(a) + "]" : ""))
            const words = typeof it.text === "string" ? it.text : it.parent && typeof it.parent.label === "string" ? it.parent.label : ""
            return ThemeEdit.roleOf(it) + (words ? " \"" + words.slice(0, 30) + "\"" : "") + " at " + out.join(" < ")
        }
        function problems(from) {
            const out = []
            const walk = (it) => {
                if (ThemeEdit.kindItemOf(it) === it) {
                    const d = delegateOf(it)
                    if (d) {
                        for (let a = it; a; a = a.parent) {
                            if (ThemeEdit.isElementScope(Theme.scopeName(a))) { out.push("delegate with an element scope: " + where(it)); break }
                            if (a === d) break
                        }
                    } else {
                        let own = false
                        for (let a = it; a && !own; a = a.parent)
                            if (ThemeEdit.isElementScope(Theme.scopeName(a))) {
                                if (ThemeEdit.labelOf(a).length) own = true
                                else { out.push("element scope without a label: " + where(it)); own = true }
                            }
                        const c = container(it), g = c ? ThemeEdit.groundOf(c) : null
                        const ground = g === it || (g !== null && g.parent === it.parent && ThemeEdit.roleOf(g) === ThemeEdit.roleOf(it))
                        if (!own && !ground) out.push("no reach of its own: " + where(it))
                    }
                }
                for (const c of it.children) walk(c)
            }
            walk(from)
            return out
        }
        function check(from, what) {
            const bad = problems(from)
            if (bad.length) console.warn(what + ":\n" + bad.join("\n"))
            compare(bad.length, 0, what + ": " + bad.length + " without a reach of their own")
        }

        property var main: null
        function initTestCase() {
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
        }
        function windowsOf(w) {
            const out = []
            for (const o of w.data) if (o && o.contentItem !== undefined && o.flags !== undefined) out.push(o)
            return out
        }

        function test_the_main_window() { check(main.contentItem, "main window") }
        function test_the_mini_player() {
            const mini = windowsOf(main).filter(w => String(w.contentItem.objectName) === "scope:mini")
            verify(mini.length > 0)
            check(mini[0].contentItem, "mini player")
        }
        function test_the_other_windows() {
            let n = 0, bad = []
            for (const w of windowsOf(main)) {
                const s = String(w.contentItem.objectName)
                if (s === "scope:mini" || String(w).indexOf("ThemeEditorWindow") === 0) continue
                bad = bad.concat(problems(w.contentItem).map(p => typeOf(w) + " " + s + ": " + p))
                ++n
            }
            verify(n >= 4, "windows walked: " + n)
            if (bad.length) console.warn("other windows:\n" + bad.join("\n"))
            compare(bad.length, 0, "other windows: " + bad.length + " without a reach of their own")
        }
        function test_the_onboarding_window() {
            const c = Qt.createComponent("../../src/qml/components/OnboardingWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            const w = c.createObject(null)
            check(w.contentItem, "onboarding")
            w.destroy()
        }
        function test_the_settings_window() {
            const c = Qt.createComponent("../../src/qml/components/SettingsWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            const w = c.createObject(null)
            check(w.contentItem, "settings")
            w.destroy()
        }
        function test_the_equaliser() {
            const c = Qt.createComponent("../../src/qml/components/EqWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            const w = c.createObject(null)
            check(w.contentItem, "equaliser")
            w.destroy()
        }
        function test_the_player_bar_cells() {
            const bar = barC.createObject(root)
            const findScope = (it, name) => {
                if (Theme.scopeName(it) === name) return it
                for (const c of it.children) { const f = findScope(c, name); if (f) return f }
                return null
            }
            let queue = null, source = null
            tryVerify(() => (queue = findScope(bar, "bar.queue")) !== null, 5000, "bar.queue built")
            tryVerify(() => (source = findScope(bar, "bar.source")) !== null, 5000, "bar.source built")
            compare(ThemeEdit.labelOf(queue), "Queue")
            compare(ThemeEdit.labelOf(source), "Source + quality")
            check(bar, "player bar")
            bar.destroy()
        }
        function test_delegates_have_no_element_scope() {
            const lv = Qt.createQmlObject('import QtQuick; import "../../src/qml/components"; ListView { width: 100; height: 100; model: 3; delegate: PushButton { width: 100; height: 20; label: "Row" } }', root)
            wait(20)
            compare(problems(lv).length, 0)
            lv.destroy()
            const bad = Qt.createQmlObject('import QtQuick; import "../../src/qml/components"; ListView { width: 100; height: 100; model: 3; delegate: PushButton { readonly property string themeScope: "list.row"; width: 100; height: 20; label: "Row" } }', root)
            wait(20)
            verify(problems(bad).length > 0 && problems(bad)[0].indexOf("delegate with an element scope") === 0)
            bad.destroy()
        }
        function test_the_library_tab_is_named_by_its_words() {
            let tab = null
            const find = (it) => { if (Theme.scopeName(it) === "tab.library") tab = it; for (const c of it.children) if (!tab) find(c) }
            find(main.contentItem)
            verify(tab !== null)
            let kind = null
            const firstKind = (it) => { if (ThemeEdit.kindItemOf(it) === it) kind = it; for (const c of it.children) if (!kind) firstKind(c) }
            firstKind(tab)
            verify(kind !== null)
            ThemeEdit.pick(kind, main)
            compare(ThemeEdit.scopeLabels["tab.library"], "Library tab")
            compare(ThemeEdit.scopes.slice(0, 2), ["tab.library", "tabs"])
            ThemeEdit.clear()
            let subs = null
            const findSubs = (it) => { if (Theme.scopeName(it) === "tab.subs") subs = it; for (const c of it.children) if (!subs) findSubs(c) }
            findSubs(main.contentItem)
            verify(subs !== null, "Subscriptions tab has themeScope tab.subs")
            compare(ThemeEdit.labelOf(subs), "Subscriptions tab")
        }
    }
}
