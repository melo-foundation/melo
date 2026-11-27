import QtQuick
import QtTest
import "../../src/qml"

// Every picture takes the media filter as it stands: on screen as a preview moves, one
// scrolled in during the preview on the next look, and all of them on OK or Cancel.
Item {
    id: host
    width: 400; height: 300
    Flickable {
        id: scroller
        anchors.fill: parent
        contentHeight: 12 * 100
        Column {
            Repeater {
                id: pics
                model: 12
                // a card: the picture in a box of its own, as MediaTile's
                Item {
                    id: card
                    required property int index
                    width: 400; height: 100
                    property alias picture: pic
                    Image {
                        id: pic
                        anchors.fill: parent
                        asynchronous: true
                        source: GridUi.art("http://pictures.invalid/" + card.index + ".jpg", visible, parent)
                    }
                }
            }
        }
    }
    TestCase {
        name: "MediaRefresh"
        when: windowShown
        function codeOf(img) {
            const m = String(img.source).match(/^image:\/\/thumb\/mf\/([^/]*)\//)
            return m ? decodeURIComponent(m[1]) : ""
        }
        function stale(want, onlyShown) {
            const out = []
            for (let i = 0; i < pics.count; ++i) {
                const it = pics.itemAt(i).picture, y = it.mapToItem(host, 0, 0).y
                if (onlyShown && (y + it.height <= 0 || y >= host.height)) continue
                if (codeOf(it) !== want) out.push(i)
            }
            return out
        }
        function set(v) { Theme.ts.mediaFilter = v; Theme.tsChanged() }
        function cleanup() { Theme.endMediaPreview(); delete Theme.ts.mediaFilter; Theme.tsChanged(); scroller.contentY = 0 }
        function test_a_saved_change_reaches_every_picture() {
            set({ layers: [{ source: "posterize", params: { levels: 4 } }], on: ["art"] })
            compare(stale(Theme.mediaArtCode, false), [])
            set({ layers: [{ source: "posterize", params: { levels: 6 } }], on: ["art"] })
            compare(stale(Theme.mediaArtCode, false), [], "an option alone changes every picture's source")
            set({ layers: [{ source: "dither", params: { contrast: 1.6 } }], on: ["art"] })
            compare(stale(Theme.mediaArtCode, false), [])
        }
        function test_b_a_preview_reaches_pictures_on_screen_and_those_scrolled_in() {
            set({ layers: [{ source: "posterize", params: { levels: 4 } }], on: ["art"] })
            Theme.previewMedia("mediaFilter", { layers: [{ source: "posterize", params: { levels: 9 } }], on: ["art"] })
            compare(stale(Theme.mediaArtCodeShown, true), [], "on screen at once")
            scroller.contentY = 700
            tryVerify(() => stale(Theme.mediaArtCodeShown, true).length === 0, 1000, "scrolled in: on the next look")
            Theme.endMediaPreview()
            set({ layers: [{ source: "posterize", params: { levels: 9 } }], on: ["art"] })
            compare(stale(Theme.mediaArtCode, false), [], "OK: every one")
        }
        function test_c_cancel_puts_every_picture_back() {
            set({ layers: [{ source: "posterize", params: { levels: 4 } }], on: ["art"] })
            const was = Theme.mediaArtCode
            Theme.previewMedia("mediaFilter", { layers: [{ source: "posterize", params: { levels: 11 } }], on: ["art"] })
            Theme.endMediaPreview()
            compare(Theme.mediaArtCode, was)
            compare(stale(was, false), [])
        }
    }
}
