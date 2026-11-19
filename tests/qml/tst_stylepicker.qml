import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/appearance"

// A style row's one control: the head reads the style in use, its list has
// each style with a picture, the one in use ticked, then the row's actions
// under a rule; the arrows and Enter pick, a group's name is skipped.
Item {
    id: root
    width: 400; height: 300

    DropMenu { id: dm }
    property string chose: ""
    property string did: ""
    Item {
        id: row
        width: 380; height: 40
        StylePicker {
            id: sp
            menu: dm
            options: [{ value: "Theme", label: "Theme's own", preview: "dark" },
                      { value: "p1", label: "Warm", preview: "variant:palette:p1" },
                      { value: "p2", label: "A much longer preset name", preview: "variant:palette:p2" }]
            value: "Theme"
            more: () => [{ label: "Save as…", act: () => root.did = "save" }, { label: "Export…", act: () => root.did = "export" }]
            onPicked: (v) => { root.chose = v; sp.value = v }
        }
    }

    TestCase {
        name: "StylePicker"
        when: windowShown
        function cleanup() { dm.close(); root.chose = ""; root.did = ""; sp.value = "Theme" }

        function test_the_head_reads_the_style_in_use() {
            compare(sp.label, "Theme's own")
            sp.value = "p1"
            compare(sp.label, "Warm")
            sp.value = "Custom"
            compare(sp.label, "Custom")
        }

        function test_the_list_is_the_styles_then_the_actions() {
            sp.clicked()
            verify(dm.visible)
            const a = dm.actions
            compare(a.length, 5)
            compare(a.map(r => r.label), ["Theme's own", "Warm", "A much longer preset name", "Save as…", "Export…"])
            compare(a[0].picture, "dark")
            compare(a[1].picture, "variant:palette:p1")
            verify(a[0].check === true && a[1].check === false)
            verify(a[3].rule === true && a[3].picture === undefined)
            compare(dm.hi, 0)
        }

        function test_the_list_fits_its_longest_label() {
            sp.clicked()
            verify(findChild(dm.contentItem, "menuPicture"))
            // the widest row's label is not elided
            const t = findAll(dm.contentItem, x => x.text === "A much longer preset name")[0]
            verify(t)
            tryVerify(() => t.width >= t.implicitWidth - 0.5, 1000, "label " + t.width + " of " + t.implicitWidth)
        }

        function test_arrows_and_enter_pick() {
            sp.clicked()
            dm.step(1)
            dm.step(1)
            compare(dm.hi, 2)
            dm.activate(dm.hi)
            compare(root.chose, "p2")
            verify(!dm.visible)
            sp.clicked()
            compare(dm.hi, 2)          // the ticked one
            dm.step(1)
            dm.activate(dm.hi)
            compare(root.did, "save")
        }

        // taller than half the screen and shorter than it: whole, no scrolling
        function test_a_list_that_fits_opens_whole() {
            const n = Math.ceil(dm.Screen.desktopAvailableHeight * 0.7 / dm.heightOf({ picture: "variant:background:p" }))
            const rows = []
            for (let i = 0; i < n; ++i) rows.push({ label: "Style " + i, picture: "variant:background:p" + i, act: () => {} })
            dm.openAt(root.Window.window, 0, 40, rows, null)
            verify(dm.listH > dm.Screen.desktopAvailableHeight * 0.5, "list " + dm.listH)
            verify(dm.listH < dm.Screen.desktopAvailableHeight, "list " + dm.listH)
            compare(dm.height, dm.listH + Theme.inset("menu", "top") + Theme.inset("menu", "bottom"))
            const fl = findChild(dm.contentItem, "menuFlick")
            tryVerify(() => fl.height >= fl.contentHeight - 0.5, 1000, "view " + fl.height + " of " + fl.contentHeight)
            verify(!fl.interactive)
        }

        function test_a_heading_is_skipped() {
            dm.openAt(root.Window.window, 0, 40, [{ label: "Wear", act: () => {} },
                                                  { label: "Take", heading: true, rule: true },
                                                  { label: "Colours", act: () => root.did = "colours" }], null)
            compare(dm.hi, -1)
            dm.step(1); compare(dm.hi, 0)
            dm.step(1); compare(dm.hi, 2)
            dm.step(-1); compare(dm.hi, 0)
            dm.activate(1)
            verify(dm.visible, "a heading closed the menu")
            dm.activate(2)
            compare(root.did, "colours")
        }

        function findAll(it, pred) {
            const out = []
            const walk = (x) => { if (pred(x)) out.push(x); for (const c of x.children) walk(c) }
            walk(it)
            return out
        }
    }
}
