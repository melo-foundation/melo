import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/downloads.js" as Dl

// A download under way shows melo's loading pulse behind its line, and only then.
Item {
    width: 400; height: 200
    InkText { id: line; text: "artist" }
    MediaTile { id: tile; y: 40; width: 160; title_: "t"; meta_: "artist" }
    TestCase {
        name: "DownloadPulse"
        when: windowShown
        function pulseIn(host) {
            for (let i = 0; i < host.children.length; ++i)
                if (host.children[i].objectName === "dlPulse") return host.children[i]
            return null
        }
        function test_built_while_downloading_and_gone_after() {
            Dl.pulse(line, "artist")
            compare(pulseIn(line), null)
            Dl.pulse(line, "↓ 42% · artist")
            verify(pulseIn(line) !== null)
            verify(pulseIn(line).z < 0, "behind the words")
            Dl.pulse(line, "↓ 50% · artist")
            let n = 0
            for (let i = 0; i < line.children.length; ++i) if (line.children[i].objectName === "dlPulse") n++
            compare(n, 1, "one pulse, however often the line changes")
            Dl.pulse(line, "✓ artist")
            tryVerify(() => pulseIn(line) === null, 1000, "gone once done")
        }
        function test_a_card_builds_none_without_a_download() {
            let found = false
            function walk(it) { if (!it) return; if (it.objectName === "dlPulse") found = true
                                for (let i = 0; i < it.children.length; ++i) walk(it.children[i]) }
            walk(tile)
            verify(!found)
        }
    }
}
