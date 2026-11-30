// ctest: file reads
import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The main window's wordmark on Swiss from the narrowest window up:
// its full cap height while its room holds it, then shrunk to the room, never hidden; it clears the keys;
// the account name gives way first.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner -import tests/qml/stubs -input tests/qml/tst_wordmark.qml
Item {
    width: 900; height: 100
    TitleBar { id: title; width: 900; showAccount: true }

    TestCase {
        name: "Wordmark"
        when: windowShown
        property var saved: ({})
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function cleanup() {
            for (const k in saved) { if (saved[k] === undefined) delete Theme.ts[k]; else Theme.ts[k] = saved[k] }
            saved = ({}); title.width = 900; Theme.tsChanged(); wait(20)
        }
        function wear(id) {
            const r = new XMLHttpRequest()
            r.open("GET", Qt.resolvedUrl("../../src/qml/themes/" + id + "/theme.json"), false)
            r.send()
            // themes that do not ship are absent from a shipped tree
            if (!r.responseText && ["raw", "signal", "concrete-raw", "swiss"].indexOf(id) >= 0) skip(id + " is not in this tree")
            const s = JSON.parse(r.responseText).settings
            for (const k in s) { if (!(k in saved)) saved[k] = Theme.ts[k]; Theme.ts[k] = s[k] }
            Theme.tsChanged(); wait(50)
        }
        function find(it, pred) {
            if (pred(it)) return it
            for (const c of it.children) { const r = find(c, pred); if (r) return r }
            return null
        }
        function test_full_size_or_shrunk_data() { return [{ tag: "swiss", id: "swiss" }] }
        function test_full_size_or_shrunk(d) {
            failOnWarning(/Binding loop/)
            wear(d.id)
            const heading = find(title, it => it.holdSize !== undefined && it.needW !== undefined)
            const name = find(title, it => it.elide === Text.ElideRight && it.ink === "textOnTitle")
            verify(heading && name)
            let full = -1, shrunkAt = -1, nameGoneAt = -1
            for (let w = 700; w >= 384; w -= 2) {
                title.width = w; wait(10)
                title.buttonRow.forceLayout()
                const words = find(heading, it => it.capH !== undefined && it.wordsW !== undefined)
                verify(words, "the wordmark at " + w)
                verify(words.visible && words.wordsW > 0, "shown at " + w)
                if (full < 0) { verify(heading.fits, "full size at 700"); full = words.capH; compare(full, heading.height, "fills the bar at 700") }
                if (heading.fits) {
                    compare(words.capH, full, "cap height at " + w)
                    verify(words.wordsW <= words.fullW + 0.5, "fullW holds the words at " + w + ": " + words.wordsW + " > " + words.fullW)
                    verify(heading.leftMargin + heading.needW <= title.buttonRow.x + 0.5,
                           "clears the keys at " + w + ": " + (heading.leftMargin + heading.needW) + " > " + title.buttonRow.x)
                } else {
                    if (shrunkAt < 0) shrunkAt = w
                    verify(words.capH <= full, "no taller than full at " + w)
                    verify(heading.leftMargin + words.wordsW <= title.buttonRow.x + 0.5,
                           "shrunk clear of the keys at " + w + ": " + (heading.leftMargin + words.wordsW) + " > " + title.buttonRow.x)
                }
                if (!name.visible && nameGoneAt < 0) nameGoneAt = w
                if (shrunkAt > 0) verify(!name.visible, "the name is gone before the wordmark shrinks at " + w)
            }
            console.log(d.id + ": cap " + full + ", name gone below " + nameGoneAt + ", wordmark shrunk below " + shrunkAt)
        }
    }
}
