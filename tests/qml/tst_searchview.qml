import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

// Hover-marquee test against the REAL SearchView delegate structure.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml
Item {
    id: rootItem
    width: 500; height: 300

    ListModel {
        id: m
        ListElement {
            vid: "x"
            title: "An extremely long track title that will surely overflow the available width of the row"
            channel: "A channel name that is also very long and will overflow its narrow row for certain, yes truly"
            duration: 200
            thumbnail: ""
        }
    }

    SearchView { id: sv; anchors.fill: parent; model: m; layout: "list" }
    SignalSpy { id: menuSpy; target: sv; signalName: "creatorMenu" }
    SignalSpy { id: openSpy; target: CreatorNav; signalName: "creatorRequested" }

    TestCase {
        name: "SearchViewMarquee"
        when: windowShown

        function test_channel_row_opens_the_channel_or_its_menu() {
            const t = sv.trackOf({ vid: "UCx", title: "Lofi Girl", channel: "15.8M subscribers",
                                   isPlaylist: true, kind: "Channel", channelId: "UCx" })
            verify(t.isChannel)
            sv.activate(t, Qt.LeftButton, 0, 0)
            compare(openSpy.count, 1)
            compare(openSpy.signalArguments[0][0].id, "UCx")
            sv.activate(t, Qt.RightButton, 4, 5)
            compare(menuSpy.count, 1)
            compare(menuSpy.signalArguments[0][0].name, "Lofi Girl")
        }

        function findScrollTexts(item, out) {
            for (let i = 0; i < item.children.length; i++) {
                const c = item.children[i]
                if (c.scrollX !== undefined && c.overflow !== undefined) out.push(c)
                findScrollTexts(c, out)
            }
        }

        function test_row_marquee() {
            wait(200)
            const sts = []
            findScrollTexts(sv, sts)
            verify(sts.length >= 2, "found ScrollTexts in delegate: " + sts.length)
            for (let i = 0; i < sts.length; i++) {
                const st = sts[i]
                if (!st.visible) continue
                const c = st.mapToItem(rootItem, st.width / 2, st.height / 2)
                mouseMove(rootItem, c.x, c.y)
                wait(60)
                verify(st.overflow > 1, "st[" + i + "] overflow=" + st.overflow)
                verify(st.scrolling, "st[" + i + "] scrolling (extHover=" + st.extHover
                       + " hoverSource=" + st.hoverSource + ")")
                wait(st.ms * 0.2)
                verify(st.scrollX < -1, "st[" + i + "] moved: " + st.scrollX)
            }
        }
    }
}
