// ctest: melo stubs
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// Every titled window wears the Colour window's frame. Built without melo's
// backends, so their warnings are allowed; only the chrome is checked.
Item {
    width: 200; height: 100
    ColorPicker { id: picker }
    TestCase {
        name: "WindowFrames"
        when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        // every other titled window's chrome sits where the Colour window's does, on whole pixels at scale 2
        function test_every_window_frame_data() {
            return [ { tag: "plain", border: false, width: 1, inTitle: false },
                     { tag: "thick", border: true, width: 10, inTitle: true },
                     { tag: "thick-apart", border: true, width: 6, inTitle: false } ]
        }
        function test_every_window_frame(data) {
            Theme.ts.windowBorder = data.border
            Theme.ts.windowBorderWidth = data.width
            Theme.ts.borderTitle = data.inTitle
            Theme.tsChanged()
            picker.open("#315080", ({ commit: () => {}, adaptive: true }))
            picker.width = 480; picker.height = 520
            wait(40)
            const chrome = (w) => {
                const out = {}
                const walk = (it) => {
                    const l = it.themeLabel
                    if ((l === "Title bar" || l === "Window heading" || l === "Close") && !out[l]) out[l] = it
                    for (const c of it.children) walk(c)
                }
                walk(w.contentItem)
                return out
            }
            const at = (it) => it.mapToItem(null, 0, 0)
            // left, top and right inset of an item in its window
            const place = (w, it) => [at(it).x, at(it).y, w.width - at(it).x - it.width]
            const ref = chrome(picker)
            for (const file of ["EqWindow", "SettingsWindow", "UpdateNotesWindow", "OnboardingWindow",
                                "appearance/AllThemesWindow", "appearance/ThemeEditorWindow"]) {
                const c = Qt.createComponent("../../src/qml/components/" + file + ".qml")
                verify(c.status === Component.Ready, file + ": " + c.errorString())
                const w = c.createObject(null, { width: 480, height: 520 })
                verify(w !== null, file)
                w.visible = true
                wait(40)
                for (const k of ["frL", "frT", "frR", "frB", "titleGap"]) compare(w[k], picker[k], file + " " + k)
                const own = chrome(w)
                for (const l of ["Title bar", "Close"]) {
                    verify(own[l], file + " has its " + l)
                    // the close keeps to the right edge, so only its top and right inset
                    compare(place(w, own[l]).slice(l === "Close" ? 1 : 0), place(picker, ref[l]).slice(l === "Close" ? 1 : 0), file + " " + l)
                    compare(own[l].height, ref[l].height, file + " " + l + " height")
                }
                const h = own["Window heading"]
                verify(h, file + " has its heading")
                compare(at(h), at(ref["Window heading"]), file + " heading")
                compare(h.font.pixelSize, ref["Window heading"].font.pixelSize, file + " heading size")
                for (const it of [own["Title bar"], own["Close"], h])
                    for (const v of [at(it).x, at(it).y]) compare(v * 2, Math.round(v * 2), file + " " + it.themeLabel + " on a whole pixel")
                w.visible = false
                w.destroy()
            }
            picker.reject()
            delete Theme.ts.windowBorder; delete Theme.ts.windowBorderWidth; delete Theme.ts.borderTitle
            Theme.tsChanged()
        }
    }
}
