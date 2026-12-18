// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 200; height: 100

    TestCase {
        name: "ParametricWindow"
        when: windowShown

        property var win: null
        property var ui: ({})
        property var keep: ({})
        property var edits: []
        readonly property var other: ({ name: "Other", preampDb: 0, bands: [{ type: "peak", freq: 3000, gainDb: -2, q: 2 }] })
        readonly property var hd600: ({ name: "HD 600", preampDb: -6.2,
                                        bands: [{ type: "lowshelf", freq: 105, gainDb: 5.5, q: 0.7 },
                                                { type: "peak", freq: 2000, gainDb: -3, q: 1.4 }] })

        function initTestCase() {
            const g = Function("return this")()
            keep = { Settings: g.Settings }
            const tc = this
            g.Settings = {
                uiGet: (k, f) => (k in tc.ui ? tc.ui[k] : f),
                uiSet: (k, v) => {
                    const m = Object.assign({}, tc.ui); m[k] = v; tc.ui = m
                    if (k === "peqPresets") tc.edits = tc.edits.concat([v.find((p) => p && p.name === "HD 600")])
                }
            }
            Theme.held = true
            const c = Qt.createComponent("../../src/qml/components/ParametricWindow.qml")
            verify(c.status === Component.Ready, c.errorString())
            win = c.createObject(null)
            verify(win !== null)
        }
        function cleanupTestCase() {
            win.destroy()
            Function("return this")().Settings = keep.Settings
            Theme.held = false
        }
        function init() {
            ui = { peqPresets: [other, hd600] }
            edits = []
            win.openFor("HD 600")
            waitForRendering(win.contentItem)
        }
        function cleanup() { win.visible = false }

        function find(name) {
            let hit = null
            const walk = (it) => { if (it.objectName === name) hit = it; for (const c of it.children) if (!hit) walk(c) }
            walk(win.contentItem)
            return hit
        }
        function stored(name) { return ui.peqPresets.find((p) => p.name === name) }
        function enter(field, text) { field.text = text; field.editingFinished() }

        function test_opens_on_the_named_preset() {
            compare(win.heading, "HD 600")
            compare(find("type0").label, "Low shelf")
            compare(find("type1").label, "Peak")
            compare(find("freq0").text, "105")
            compare(find("gain0").text, "5.5")
            compare(find("q0").text, "0.7")
            compare(find("preamp").text, "-6.2")
            verify(find("freq2") === null)
        }

        function test_edit_band_writes_the_preset() {
            enter(find("freq0"), "250")
            compare(stored("HD 600").bands[0].freq, 250)
            compare(stored("HD 600").bands[1], hd600.bands[1])
            compare(stored("Other"), other, "another preset stays as it was")
            compare(edits.length, 1)
            compare(edits[0].bands[0].freq, 250)
            compare(find("freq0").text, "250")
            enter(find("gain1"), "40")
            compare(stored("HD 600").bands[1].gainDb, 20)
            compare(find("gain1").text, "20")
            enter(find("q1"), "0.01")
            compare(stored("HD 600").bands[1].q, 0.1)
            enter(find("q0"), "abc")
            compare(stored("HD 600").bands[0].q, 0.7)
            compare(find("q0").text, "0.7")
            compare(edits.length, 3)
            enter(find("gain0"), "4,5")
            compare(stored("HD 600").bands[0].gainDb, 4.5)
            find("type1").pick("highshelf")
            compare(stored("HD 600").bands[1].type, "highshelf")
            compare(stored("HD 600").bands[1].freq, 2000)
            compare(find("type1").label, "High shelf")
            enter(find("preamp"), "-3.5")
            compare(stored("HD 600").preampDb, -3.5)
            enter(find("preamp"), "30")
            compare(stored("HD 600").preampDb, 12)
            compare(stored("HD 600").name, "HD 600")
        }

        function test_add_and_remove_band() {
            find("addBand").clicked()
            compare(stored("HD 600").bands.length, 3)
            compare(stored("HD 600").bands[2], { type: "peak", freq: 1000, gainDb: 0, q: 0.71 })
            verify(find("freq2") !== null)
            find("remove0").clicked()
            compare(stored("HD 600").bands.map((b) => b.freq), [2000, 1000])
            compare(find("freq0").text, "2000")
            verify(find("freq2") === null)
            compare(edits.length, 2)
            for (let i = 0; i < 25; ++i) find("addBand").clicked()
            compare(stored("HD 600").bands.length, 20)
            verify(!find("addBand").enabled)
            find("remove19").clicked()
            verify(find("addBand").enabled)
            while (stored("HD 600").bands.length) find("remove0").clicked()
            compare(stored("HD 600").bands, [])
            compare(stored("HD 600").preampDb, -6.2)
        }

        function test_tab_walks_the_controls() {
            win.requestActivate()
            tryVerify(() => win.active, 2000)
            find("type0").forceActiveFocus()
            const order = ["type0", "freq0", "gain0", "q0", "remove0", "type1", "freq1", "gain1", "q1", "remove1",
                           "addBand", "preamp"]
            for (let i = 1; i < order.length; ++i) {
                keyClick(Qt.Key_Tab)
                verify(find(order[i]).activeFocus, "Tab reaches " + order[i])
            }
            keyClick(Qt.Key_A, Qt.ControlModifier)
            keyClick(Qt.Key_Minus); keyClick(Qt.Key_2)
            keyClick(Qt.Key_Return)
            compare(stored("HD 600").preampDb, -2)
            find("type0").forceActiveFocus()
            keyClick(Qt.Key_Down)
            compare(stored("HD 600").bands[0].type, "highshelf")
            find("addBand").forceActiveFocus()
            keyClick(Qt.Key_Space)
            compare(stored("HD 600").bands.length, 3)
            find("remove2").forceActiveFocus()
            keyClick(Qt.Key_Space)
            compare(stored("HD 600").bands.length, 2)
            tryVerify(() => find("remove1").activeFocus, 1000, "the keys stay on a remove key")
            keyClick(Qt.Key_Space); keyClick(Qt.Key_Space)
            compare(stored("HD 600").bands.length, 0)
            tryVerify(() => find("addBand").activeFocus, 1000, "then on Add band")
        }
    }
}
