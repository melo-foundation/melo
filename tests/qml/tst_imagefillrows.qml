import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// ctest: file reads
Item {
    id: scene
    width: 1000; height: 900
    Component {
        id: editor
        ImageFillSettings {
            width: Theme.sp(260) - Theme.inset("tool", "left") - Theme.inset("tool", "right")
            picker: QtObject {
                property var stOwn: ({ fit: 2 })
                property string stSrc: ""
                property string layerSpace: ""
                function optionOf(name) { return Theme.imageOption(stOwn, name) }
                function setOption(name, value) { const o = Object.assign({}, stOwn); o[name] = value; stOwn = o }
                function livePreview() {}
            }
        }
    }
    TestCase {
        name: "ImageFillRows"; when: windowShown
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cells(it, out) {
            for (const c of it.children) {
                if (c.visible && /^(drive|image)_[a-z]+_\d+$/.test(c.objectName)) out.push(c)
                else if (c.visible) cells(c, out)
            }
            return out
        }
        function word(cell) { for (const c of cell.children) if (c.text === cell.modelData) return c; return null }
        function box(it, to) { const p = it.mapToItem(to, 0, 0); return { x: p.x, y: p.y, w: it.width, h: it.height } }
        function meets(a, b) { return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5 }
        function test_options_fit_data() {
            const out = []
            for (const t of ["modern", "hifi", "gel", "brutalissimo"])
                for (const s of [1, 2])
                    for (const fx of ["across", "frames"]) out.push({ tag: t + " x" + s + " " + fx, id: t, scale: s, effect: fx })
            return out
        }
        function test_options_fit(data) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/" + data.id + "/theme.json"), false)
            r.send()
            const settings = JSON.parse(r.responseText).settings, saved = {}
            settings.uiScale = data.scale
            for (const k in settings) { saved[k] = Theme.ts[k]; Theme.ts[k] = settings[k] }
            Theme.tsChanged()
            try {
                const ed = createTemporaryObject(editor, scene)
                ed.picker.stOwn = { fit: 2, drive: { by: "position", effect: data.effect } }
                wait(50)
                const all = cells(ed, [])
                verify(all.length >= 5 + 6 + 3, "the drive rows are shown: " + all.length)
                for (const name of ["drive_by_2", "drive_effect_0"]) verify(all.some(c => c.objectName === name), name)
                for (const row of ed.children) {
                    const l = row.visible && row.children.length > 1 ? row.children[0] : null
                    if (l && l.text !== undefined && l.text.length)
                        verify(l.implicitWidth <= l.width + 0.5, "label '" + l.text + "' " + l.implicitWidth + " in " + l.width)
                }
                for (let i = 0; i < all.length; ++i) {
                    const c = all[i], b = box(c, ed), w = word(c)
                    verify(w !== null, c.objectName + " has its word")
                    verify(w.implicitWidth <= c.width + 0.5, c.objectName + " '" + w.text + "' " + w.implicitWidth + " in " + c.width)
                    verify(b.x >= -0.5 && b.x + b.w <= ed.width + 0.5, c.objectName + " inside the window: " + b.x + " + " + b.w + " of " + ed.width)
                    const label = c.parent.parent.children[0]
                    verify(!meets(b, box(label, ed)), c.objectName + " clear of its label")
                    for (let j = i + 1; j < all.length; ++j)
                        verify(!meets(b, box(all[j], ed)), c.objectName + " clear of " + all[j].objectName)
                }
            } finally {
                for (const k in saved) { if (saved[k] === undefined) delete Theme.ts[k]; else Theme.ts[k] = saved[k] }
                Theme.tsChanged()
            }
        }
    }
}
