import QtQuick
import QtTest
import "../../src/qml/components"
import "../../src/qml/components/creatorpage.js" as CP

// The channel header's description: More sits right after the cut line, Less
// under the opened text, and a line that fits has neither.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_channelheader.qml
Item {
    id: rootItem
    width: 1400; height: 700

    ChannelHeader { id: head; width: 1200 }

    function find(item, name) {
        if (item.objectName === name) return item
        for (let i = 0; i < item.children.length; i++) { const f = find(item.children[i], name); if (f) return f }
        return null
    }
    function hdr(desc) { return Object.assign(CP.header(null), { name: "X", description: desc }) }

    TestCase {
        name: "ChannelHeader"
        when: windowShown

        function check(desc, width) {
            head.width = width
            head.hdr = hdr(desc)
            wait(20)
            return { box: find(head, "channelAbout"), more: find(head, "descMore") }
        }

        // the banner keeps YouTube's 1546×423 safe area whole (height ≥ width / 6.05) and grows with the width
        function test_banner_keeps_the_safe_area() {
            let last = 0
            for (const w of [600, 1100, 1600, 2120]) {
                head.width = w
                wait(10)
                const b = find(head, "channelBanner")
                verify(b.height >= w * 423 / 2560 - 1, "safe area whole at " + w)
                verify(b.height > last, "grows at " + w)
                last = b.height
            }
        }

        function test_short_line_has_no_more() {
            const r = check("The official YouTube channel for George Michael.", 1200)
            verify(!r.more.visible)
            const two = check("First line.\nSecond line.", 1200)
            verify(!two.more.visible, "two short paragraphs fit on the line")
        }

        function test_more_follows_the_cut_line() {
            for (const desc of ["George Michael was an English singer-songwriter and record producer. ".repeat(12),
                                "佐藤乃子は日本のシンガーソングライター、ボカロPである。".repeat(20)]) {
                for (const w of [1200, 600]) {
                    const r = check(desc, w)
                    verify(r.more.visible, "cut at " + w)
                    const end = r.more.x + r.more.implicitWidth
                    verify(end <= r.box.width + 1, "inside the line at " + w)
                    verify(r.box.width - end < 40, "right after the text at " + w)
                    compare(r.more.y, 0)
                    mouseClick(r.more)
                    verify(head.descOpen)
                    compare(r.more.text, "Less")
                    compare(r.more.x, 0)
                    verify(r.more.y > 20, "under the opened text")
                    mouseClick(r.more)
                    verify(!head.descOpen)
                }
            }
        }
    }
}
