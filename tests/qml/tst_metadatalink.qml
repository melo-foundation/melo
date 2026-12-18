import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/editor"

Item {
    width: 400; height: 300
    SongEditor { id: editor }
    TestCase {
        name: "MetadataLink"
        function linkRow() {
            const walk = (o) => {
                if (o.themeScope === "tags.youtube" && o.label !== undefined) return o
                for (const c of (o.children || [])) { const f = walk(c); if (f) return f }
                return null
            }
            return walk(editor.contentItem)
        }
        function test_the_link_row_names_its_source() {
            editor.tab = "copies"
            const row = linkRow()
            verify(row !== null)
            editor.track = { id: "dQw4w9WgXcQ", source: "youtube" }
            editor.fLink = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
            compare(row.label, "YouTube link"); verify(row.visible)
            editor.track = { id: "sc:1", source: "soundcloud", pageUrl: "https://soundcloud.com/a/b" }
            editor.fLink = "https://soundcloud.com/a/b"
            compare(row.label, "Page link"); verify(row.visible)
            editor.fLink = ""
            verify(!row.visible)
        }
    }
}
