import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/focusring.js" as FocusRings

Item {
    id: top
    width: 600; height: 300

    Component {
        id: controls
        Column {
            spacing: 12; x: 20; y: 20
            PushButton { objectName: "push"; label: "Play all" }
            IconButton { objectName: "icon"; name: "settings"; framed: true }
            SelectTab { objectName: "tab"; label: "Home"; style: "button" }
            MToggle { objectName: "toggle" }
            MSlider { objectName: "slider" }
            SelectHead { objectName: "select"; label: "Dark" }
        }
    }
    QtObject { id: mouseFirst; property bool keyFocus: false }

    TestCase {
        name: "FocusRing"
        when: windowShown
        property var col: null
        property var savedP: ({})
        property var savedTs: ({})

        function init() {
            savedP = Object.assign({}, Theme.p)
            savedTs = Object.assign({}, Theme.ts)
            col = controls.createObject(top)
        }
        function cleanup() {
            col.destroy(); col = null
            FocusRings.setModality(null)
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, savedP); Theme.pChanged()
            for (const k in Theme.ts) delete Theme.ts[k]
            Object.assign(Theme.ts, savedTs); Theme.tsChanged()
            wait(10)
        }
        function find(item, name) {
            if (item.objectName === name) return item
            for (const c of item.children) { const f = find(c, name); if (f) return f }
            return null
        }
        function rings(item) {
            let n = item.objectName === "focusRing" ? 1 : 0
            for (const c of item.children) n += rings(c)
            return n
        }
        function control(name) { return find(col, name) }
        function ringHost(name) {
            const c = control(name)
            return name === "slider" ? find(c, "sliderKnob") : c
        }
        function focusOn(name) {
            if (name === "icon") control("icon").focused = true
            else control(name).forceActiveFocus(Qt.TabFocusReason)
        }
        function setRing() { Theme.p.focusRing = "#ff00ff"; Theme.pChanged(); wait(10) }
        function ringOf(name) { const h = ringHost(name); return h ? find(h, "focusRing") : null }

        function test_unset_builds_no_ring() {
            for (const n of ["push", "icon", "tab", "toggle", "slider", "select"]) focusOn(n)
            wait(10)
            compare(rings(col), 0)
        }

        function test_set_rings_the_tab_focused_control_data() {
            return ["push", "icon", "tab", "toggle", "slider", "select"].map(n => ({ tag: n, name: n }))
        }
        function test_set_rings_the_tab_focused_control(d) {
            setRing()
            compare(rings(col), 0, "nothing before focus")
            focusOn(d.name)
            const ring = ringOf(d.name)
            verify(ring !== null, "a ring on " + d.name)
            ring.modality = null
            verify(ring.visible)
            compare(ring.borderWidth, 2)
            compare(ring.borderRole, "focusRing")
            const host = ringHost(d.name)
            const boxW = d.name === "icon" ? control("icon").width : d.name === "toggle" && control("toggle").box ? find(host, "checkBoxFace").width : host.width
            compare(ring.width, boxW + 6)
            const r = d.name === "icon" ? find(control("icon"), "iconFace").radius : d.name === "toggle" && control("toggle").box ? find(host, "checkBoxFace").radius
                    : d.name === "select" ? find(host, "selFace").radius : host.radius
            compare(ring.radius, Math.max(0, r + 3))
        }

        function test_word_select_rings_its_head() {
            setRing()
            Theme.ts.selects = "word"; Theme.tsChanged(); wait(10)
            focusOn("select")
            const ring = find(control("select"), "focusRing")
            verify(ring !== null)
            ring.modality = null
            verify(ring.visible)
            compare(ring.width, control("select").width + 6)
            compare(ring.radius, 3)
        }

        function test_width_and_offset_move_the_ring() {
            setRing()
            focusOn("push")
            const ring = ringOf("push"), b = control("push")
            ring.modality = null
            Theme.ts.focusRingWidth = 4; Theme.ts.focusRingOffset = -2; Theme.tsChanged(); wait(10)
            compare(ring.borderWidth, 4)
            compare(ring.width, b.width + 4)
            compare(ring.radius, Math.max(0, b.radius + 2))
            Theme.ts.focusRingWidth = 9; Theme.ts.focusRingOffset = -10; Theme.tsChanged(); wait(10)
            compare(Theme.focusRingWidth, 4)
            compare(Theme.focusRingOffset, -4)
            Theme.ts.focusRingWidth = "x"; delete Theme.ts.focusRingOffset; Theme.tsChanged(); wait(10)
            compare(Theme.focusRingWidth, 2)
            compare(Theme.focusRingOffset, 1)
        }

        function test_radius_squares_the_ring() {
            setRing()
            focusOn("push")
            const ring = ringOf("push"), b = control("push")
            ring.modality = null
            compare(Theme.focusRingRadius, -1)
            compare(ring.radius, Math.max(0, b.radius + 3))
            Theme.ts.focusRingRadius = 0; Theme.tsChanged(); wait(10)
            compare(ring.radius, 0)
            Theme.ts.focusRingRadius = 5; Theme.tsChanged(); wait(10)
            compare(ring.radius, 5)
            Theme.ts.focusRingRadius = 99; Theme.tsChanged(); wait(10)
            compare(Theme.focusRingRadius, 24)
            Theme.ts.focusRingRadius = -1; Theme.tsChanged(); wait(10)
            compare(ring.radius, Math.max(0, b.radius + 3))
            for (const n of ["toggle", "select", "tab", "icon"]) {
                Theme.ts.focusRingRadius = 0; Theme.tsChanged()
                focusOn(n); wait(10)
                const r = find(control(n), "focusRing")
                verify(r !== null, n)
                compare(r.radius, 0, n)
            }
        }

        function test_mouse_focus_hides_it_a_field_shows_it() {
            setRing()
            focusOn("push")
            const ring = ringOf("push")
            ring.modality = mouseFirst
            mouseFirst.keyFocus = false
            verify(!ring.visible, "focus after a press")
            mouseFirst.keyFocus = true
            verify(ring.visible, "focus from the keyboard")
            mouseFirst.keyFocus = false
            ring.always = true
            verify(ring.visible, "a field: any focus")
        }

        function test_focus_leaving_or_the_role_unset_hides_it() {
            setRing()
            focusOn("push")
            const ring = ringOf("push")
            ring.modality = null
            verify(ring.visible)
            control("tab").forceActiveFocus(Qt.TabFocusReason)
            verify(!ring.visible, "focus moved on")
            control("push").forceActiveFocus(Qt.TabFocusReason)
            verify(ring.visible)
            compare(rings(control("push")), 1, "kept, not rebuilt")
            delete Theme.p.focusRing; Theme.pChanged(); wait(10)
            verify(!ring.visible, "unset")
        }

        function test_a_press_builds_nothing() {
            setRing()
            FocusRings.setModality(mouseFirst)
            mouseFirst.keyFocus = false
            mousePress(control("slider"), 10, 10); mouseRelease(control("slider"), 10, 10)
            verify(control("slider").activeFocus)
            compare(rings(col), 0)
            mouseFirst.keyFocus = true
            control("tab").forceActiveFocus(Qt.TabFocusReason)
            control("slider").forceActiveFocus(Qt.TabFocusReason)
            const ring = ringOf("slider"); verify(ring !== null)
            ring.modality = mouseFirst
            verify(ring.visible)
        }

        function test_the_slider_ring_gives_way() {
            const knob = find(control("slider"), "sliderKnob")
            let own = null
            for (const c of knob.children) if (c.objectName !== "focusRing" && c.borderWidth === 1) own = c
            verify(own !== null)
            focusOn("slider")
            verify(own.visible, "unset: the slider's own")
            setRing()
            verify(!own.visible, "set: the theme's")
            control("tab").forceActiveFocus(Qt.TabFocusReason)
            control("slider").forceActiveFocus(Qt.TabFocusReason)
            verify(ringOf("slider").visible)
            verify(!own.visible)
        }
    }
}
