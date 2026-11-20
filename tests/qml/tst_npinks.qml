import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/nowplaying"

// Now playing's words: synced lyrics take the lyric inks, which are text's and
// textDim's until a theme sets them; the facts are an element scope of their own.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_npinks.qml
Item {
    id: root
    width: 600; height: 400

    QtObject {
        id: np
        property var lines: [{ t: 0, text: "one" }, { t: 3, text: "two" }, { t: 6, text: "three" }]
        property string plain: ""
        property int activeLine: 1
        function seekTo(t) {}
    }
    NpWords { id: words; width: 600; height: 200; np: np; follow: false }
    QtObject { id: npf; property var facts: [{ k: "Views", v: "1M" }, { k: "Likes", v: "2K" }] }
    NpFacts { id: facts; y: 220; width: 400; np: npf }

    TestCase {
        name: "NpInks"
        when: windowShown
        property var before: ({})
        function init() { before = Object.assign({}, Theme.p) }
        function cleanup() {
            for (const k in Theme.p) delete Theme.p[k]
            Object.assign(Theme.p, before)
            Theme.pChanged(); wait(20)
        }
        function line(text) {
            let hit = null
            ;(function walk(it) { if (!hit && it.text === text && it.away !== undefined) hit = it; for (const c of it.children) walk(c) })(words)
            return hit
        }

        function test_lyrics_take_the_lyric_inks() {
            tryVerify(() => line("two") !== null, 1000)
            compare(Theme.lyricCurrent, Theme.text)
            compare(Theme.lyricRest, Theme.textDim)
            compare(line("two").color, Theme.text)
            compare(line("one").color, Theme.textDim)
            Theme.p.text = "#eeeeee"; Theme.p.textDim = "#888888"
            Theme.p.lyricCurrent = "#ffb444"; Theme.p.lyricRest = "#d98a2a"
            Theme.pChanged(); wait(20)
            compare(line("two").color, Qt.color("#ffb444"))
            compare(line("one").color, Qt.color("#d98a2a"))
            compare(Theme.text, Qt.color("#eeeeee"))
        }

        function test_the_facts_are_a_scope() {
            let label = null, value = null
            ;(function walk(it) { if (it.text === "Views") label = it; if (it.text === "1M") value = it; for (const c of it.children) walk(c) })(facts)
            verify(label && value)
            compare(Theme.scopesOf(label)[0], "np.facts")
            compare(label.color, Theme.textFaint)
            compare(value.color, Theme.textDim)
            Theme.p["textFaint@np.facts"] = "#ffffff"; Theme.p["textDim@np.facts"] = "#eeeeee"; Theme.p["@scoped"] = true
            Theme.pChanged(); Theme.invalidateRoles(); wait(20)
            compare(label.color, Qt.color("#ffffff"))
            compare(value.color, Qt.color("#eeeeee"))
        }

        function test_lyric_inks_follow_text_until_set() {
            const pal = { text: "#eeeeee", textDim: "#888888" }
            compare(Theme.inkFrom(pal, {}, "lyricCurrent").colour.toString(), "#eeeeee")
            compare(Theme.inkFrom(pal, {}, "lyricRest").colour.toString(), "#888888")
            compare(Theme.inkFrom(pal, { textDim: 0.6 }, "lyricRest").opacity, 0.6)
            pal.lyricRest = "#123456"
            compare(Theme.inkFrom(pal, {}, "lyricRest").colour.toString(), "#123456")
            compare(Theme.inkFrom(pal, {}, "textDim").colour.toString(), "#888888")
        }
    }
}
