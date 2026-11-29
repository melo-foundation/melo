import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/barstyles"

// Motion tokens (`motion`) and control face fades: unset, every length is
// its default and a face changes in the frame its state does; `face` fades the
// five control faces on a state change and never on an apply.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_motion.qml
Item {
    id: root
    width: 600; height: 300

    PushButton { id: btn; x: 10; y: 10; width: 100; height: 30; label: "Save" }
    SelectTab { id: tab; x: 150; y: 10; label: "Library"; style: "button"; width: 100; height: 30
                hover: tabMa.containsMouse
                MouseArea { id: tabMa; anchors.fill: parent; hoverEnabled: true } }
    IconButton { id: ib; x: 300; y: 10; name: "settings"; framed: true; face: "icon"; ink: "text"
                 hovered: ibMa.containsMouse
                 MouseArea { id: ibMa; anchors.fill: parent; hoverEnabled: true } }
    MToggle { id: tog; x: 400; y: 10 }
    // a filled tab: no face at rest, the hover face over it
    SelectTab { id: ftab; x: 150; y: 60; label: "Home"; style: "filled"; width: 100; height: 30
                hover: ftabMa.containsMouse
                MouseArea { id: ftabMa; anchors.fill: parent; hoverEnabled: true } }
    // a bare icon: its face is hidden
    IconButton { id: bare; x: 300; y: 60; name: "settings"; framed: false; face: "icon"; ink: "text"
                 hovered: bareMa.containsMouse
                 MouseArea { id: bareMa; anchors.fill: parent; hoverEnabled: true } }
    TransportButton { id: disc; x: 500; y: 10; which: "play"; disc: true; role: "button" }
    // a site's easing, as the motion sites bind it
    NumberAnimation { id: site; duration: Theme.motionMove; easing.type: Theme.motionEase; easing.bezierCurve: Theme.motionBezier }
    SignalSpy { id: motionSpy; target: Theme; signalName: "motionChanged" }

    TestCase {
        name: "Motion"
        when: windowShown
        // faces the hover and the flips move between
        readonly property var faces: ({ button: "#202020", buttonHover: "#808080", toggleOff: "#303030",
                                        toggleOn: "#4a9eff", accent: "#4a9eff" })
        property var saved: ({})
        function initTestCase() {
            saved = Object.assign({}, Theme.p)
            Object.assign(Theme.p, faces); Theme.pChanged(); wait(20)
        }
        function cleanupTestCase() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, saved); Theme.pChanged()
        }
        function cleanup() {
            delete Theme.ts.motion; delete Theme.ts.barSwapMs; Theme.tsChanged()
            Theme.picking = false
            mouseMove(root, 590, 290); wait(250)
        }
        function set(v) { Theme.ts.motion = v; Theme.tsChanged(); wait(20) }
        function find(item, name) {
            for (const c of item.children) {
                if (c.objectName === name) return c
                const deep = find(c, name)
                if (deep !== null) return deep
            }
            return null
        }
        function between(c, a, b) {
            const inside = (x, lo, hi) => x > Math.min(lo, hi) - 1e-6 && x < Math.max(lo, hi) + 1e-6
            return !Qt.colorEqual(c, a) && !Qt.colorEqual(c, b)
                && inside(c.r, a.r, b.r) && inside(c.g, a.g, b.g) && inside(c.b, a.b, b.b) && inside(c.a, a.a, b.a)
        }
        // a colour's value now, not a reference to the property
        function snap(c) { return Qt.color(c.toString()) }
        // a hover's resting and hovered face, measured with fades off
        function ends(item, face) {
            mouseMove(root, 590, 290); wait(20)
            const rest = snap(face.color)
            mouseMove(item, item.width / 2, item.height / 2); wait(20)
            const hot = snap(face.color)
            mouseMove(root, 590, 290); wait(20)
            verify(!Qt.colorEqual(rest, hot), "the hover moves the face")
            return [rest, hot]
        }

        function test_unset_is_today() {
            compare(Theme.motionFast, 120); compare(Theme.motionMove, 180); compare(Theme.motionSwap, 300)
            compare(Theme.motionToggle, 100); compare(Theme.motionFace, 0)
            compare(Theme.motionEase, Easing.OutCubic)
            compare(Theme.motionFaceEase, Easing.OutCubic)
            compare(Theme.barSwapMs, 300)
            compare(site.easing.type, Easing.OutCubic, "an empty bezier leaves the type")
        }

        function test_unset_a_hover_changes_the_face_in_the_same_frame() {
            const e = ends(btn, btn)
            mouseMove(btn, 50, 15)
            verify(Qt.colorEqual(btn.color, e[1]), "no wait: the hovered face")
        }

        function test_fields_set_and_clamp() {
            set({ fast: 90, move: 2000, swap: -5, toggle: 200, face: 100 })
            compare(Theme.motionFast, 90); compare(Theme.motionMove, 1000); compare(Theme.motionSwap, 0)
            compare(Theme.motionToggle, 200); compare(Theme.motionFace, 100)
            set({ fast: "slow", face: 12.6 })
            compare(Theme.motionFast, 120, "a non-number is unset")
            compare(Theme.motionFace, 13)
        }

        function test_barSwapMs_follows_swap() {
            set({ swap: 240 })
            compare(Theme.barSwapMs, 240)
            Theme.ts.barSwapMs = 500; Theme.tsChanged()
            compare(Theme.barSwapMs, 500, "its own key wins")
        }

        function test_curve_names() {
            set({ curve: "linear" })
            compare(Theme.motionEase, Easing.Linear)
            compare(Theme.motionFaceEase, Easing.Linear, "faceCurve follows curve")
            set({ curve: "inOutQuad", faceCurve: "outQuart" })
            compare(Theme.motionEase, Easing.InOutQuad)
            compare(Theme.motionFaceEase, Easing.OutQuart)
            set({ curve: "wobbly" })
            compare(Theme.motionEase, Easing.OutCubic, "an unknown name is unset")
            set({ curve: "bezierSpline" })
            compare(Theme.motionEase, Easing.OutCubic, "only an array is a bezier")
        }

        function test_a_bezier_array_is_a_bezier() {
            set({ curve: [0.33, 0, 0.67, 1] })
            compare(Theme.motionEase, Easing.BezierSpline)
            compare(Theme.motionBezier, [0.33, 0, 0.67, 1, 1, 1])
            compare(Theme.motionFaceEase, Easing.BezierSpline)
            compare(site.easing.type, Easing.BezierSpline)
            compare(site.easing.bezierCurve.length, 6)
            fuzzyCompare(site.easing.bezierCurve[0], 0.33, 1e-6)
            set({ curve: [1.5, 0, -1, 1] })
            compare(Theme.motionBezier, [1, 0, 0, 1, 1, 1], "x is clamped to 0 … 1")
            set({ curve: [0.3, 0, 0.6] })
            compare(Theme.motionEase, Easing.OutCubic, "three numbers are unset")
            compare(site.easing.type, Easing.OutCubic)
            set({ curve: "linear" })
            set({ curve: [0.1, 0.2, 0.3, 0.4] })
            compare(site.easing.type, Easing.BezierSpline, "a name, then a bezier")
            fuzzyCompare(site.easing.bezierCurve[3], 0.4, 1e-6)
        }

        // `motion` is built from a string: a write to another key notifies nothing
        function test_only_a_motion_change_notifies() {
            motionSpy.clear()
            Theme.ts.hoverOpacity = 0.31; Theme.tsChanged()
            delete Theme.ts.hoverOpacity; Theme.tsChanged()
            compare(motionSpy.count, 0)
            set({ face: 0 })
            compare(motionSpy.count, 0, "a value equal to the default")
            set({ face: 100 })
            compare(motionSpy.count, 1)
        }

        function test_face_fades_on_hover() {
            const faces = [[btn, btn], [tab, tab], [ib, find(ib, "iconFace")]]
            for (const [item, face] of faces) {
                const e = ends(item, face)
                set({ face: 100 })
                mouseMove(item, item.width / 2, item.height / 2)
                wait(50)
                verify(between(face.color, e[0], e[1]), item + " mid-fade at 50 ms: " + face.color)
                tryVerify(() => Qt.colorEqual(face.color, e[1]), 400)
                set({ face: 0 })
                mouseMove(root, 590, 290); wait(20)
            }
        }

        // a state flip fades the toggle's track and the disc, as a hover does
        function test_the_toggle_and_the_disc_fade() {
            const discFace = disc.children[0]
            const flips = [[tog, () => tog.checked = true, () => tog.checked = false],
                           [discFace, () => disc.role = "accent", () => disc.role = "button"]]
            for (const [face, on, off] of flips) {
                const rest = snap(face.color)
                on(); const hot = snap(face.color); off()
                verify(!Qt.colorEqual(rest, hot), face + " the flip moves the face")
                set({ face: 100 })
                on(); wait(50)
                verify(between(face.color, rest, hot), face + " mid-fade at 50 ms: " + face.color)
                tryVerify(() => Qt.colorEqual(face.color, hot), 400)
                set({ face: 0 })
                off(); wait(20)
            }
        }

        function test_the_knob_takes_toggle() {
            set({ toggle: 300 })
            const knob = find(tog, "toggleKnob")
            const from = knob.x
            tog.checked = true; wait(150)
            verify(knob.x > from && knob.x < tog.width - knob.width - Theme.ctl(2), "mid-travel at 150 of 300 ms: " + knob.x)
            tog.checked = false; wait(400)
        }

        // an empty face fades in and out in the other end's colour: a light hover never darkens
        function test_an_empty_face_fades_in_its_own_colour() {
            const before = Object.assign({}, Theme.p)
            Theme.p.hover = "#e0e0e0"; Theme.pChanged(); wait(20)
            set({ face: 200 })
            mouseMove(root, 590, 290); wait(250)
            compare(ftab.color.a, 0, "no face at rest")
            const samples = []
            const watch = () => samples.push(snap(ftab.color))
            ftab.colorChanged.connect(watch)
            mouseMove(ftab, 50, 15)
            tryVerify(() => Qt.colorEqual(ftab.color, "#e0e0e0"), 600)
            const inCount = samples.length
            mouseMove(root, 590, 290)
            tryVerify(() => ftab.color.a === 0, 600)
            ftab.colorChanged.disconnect(watch)
            verify(inCount > 3 && samples.length - inCount > 3, "fade frames: " + inCount + " in, " + (samples.length - inCount) + " out")
            for (const c of samples)
                if (c.a > 0) verify(Math.abs(c.r - 0xe0 / 255) < 0.01, "a fading step darkens: " + c)
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged()
        }

        // a hidden face does not animate: the bare icon's face changes at once
        function test_a_hidden_face_does_not_fade() {
            set({ face: 100 })
            const face = find(bare, "iconFace")
            verify(!face.visible)
            const rest = snap(face.color)
            mouseMove(bare, bare.width / 2, bare.height / 2)
            verify(!Qt.colorEqual(face.color, rest), "no wait: the hovered face")
        }

        // a pick moves colours at once, fades or not
        function test_a_pick_changes_faces_at_once() {
            set({ face: 100 })
            const before = Object.assign({}, Theme.p)
            const was = btn.color
            Theme.picking = true
            Theme.p.button = "#ff00ff"; Theme.pChanged()
            verify(Qt.colorEqual(btn.color, "#ff00ff"), "no wait: the picked face " + btn.color + " was " + was)
            Theme.picking = false
            // the same change outside a pick is a state change: it fades
            Theme.p.button = "#00ff00"; Theme.pChanged()
            verify(!Qt.colorEqual(btn.color, "#00ff00"), "outside a pick it fades")
            Theme.picking = true
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before); Theme.pChanged()
            Theme.picking = false
        }
    }
}
