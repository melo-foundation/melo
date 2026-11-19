// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"

// No sampler in Main is left with nothing to read: Qt warns "Texture tN is not
// assigned a valid texture provider" each time a bound one goes null, hidden
// or not. Needs an RHI backend; the software scene graph has no ShaderEffect.
// Run: QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl \
//      QML_IMPORT_PATH=tests/qml/stubs qmltestrunner -input tests/qml/tst_nulltextures.qml
Item {
    width: 200; height: 100

    TestCase {
        name: "NullTextures"
        when: windowShown

        property var main: null
        property var saved: ({})

        function initTestCase() {
            saved = Object.assign({}, Theme.ts)
            const c = Qt.createComponent("../../src/qml/Main.qml")
            verify(c.status === Component.Ready, c.errorString())
            main = c.createObject(null)
            verify(main !== null)
            main.visible = true
            // the stub planes have no size of their own; melo's fill the window
            const walk = (it) => {
                if (String(it).indexOf("DepthPlane") === 0) {
                    it.width = Qt.binding(() => main.width); it.height = Qt.binding(() => main.height)
                }
                for (const k of it.children) walk(k)
            }
            walk(main.contentItem)
        }
        function cleanupTestCase() {
            if (main) main.visible = false
            for (const k in Theme.ts) if (saved[k] === undefined) delete Theme.ts[k]
            Object.assign(Theme.ts, saved)
            Theme.tsChanged()
        }
        function wear(radius) {
            Theme.ts.background = { type: "gradient", gradient: "linear-gradient(90deg, #ff0000 0%, #0000ff 100%)" }
            Theme.ts.windowRadius = radius
            Theme.tsChanged()
        }
        function frames() { for (let i = 0; i < 3; ++i) { main.update(); wait(50) } }

        // the rounded background's mask: square corners (a maximised window, a
        // radius edited to 0) hide it, and a background turned off
        function test_the_background_mask_keeps_a_texture() {
            failOnWarning(/is not assigned a valid texture provider/)
            wear(12)
            frames()
            compare(Theme.windowRadius, 12)
            const masks = []
            const walk = (it) => { if (String(it).indexOf("OpacityMask") === 0) masks.push(it); for (const k of it.children) walk(k) }
            walk(main.contentItem)
            const mask = masks.find(m => m.visible)
            verify(mask !== undefined, "the background is rounded")
            verify(mask.width > 0)
            wear(0)
            frames()
            wear(12)
            frames()
            Theme.ts.background = { type: "none" }
            Theme.tsChanged()
            frames()
        }
        // to the mini player and back, with the background on the panels
        function test_mini_and_back_keep_their_textures() {
            failOnWarning(/is not assigned a valid texture provider/)
            wear(12)
            Theme.ts.background.depth = "onPanels"
            Theme.tsChanged()
            frames()
            main.miniPlayer = true
            frames()
            main.miniPlayer = false
            frames()
        }
    }
}
