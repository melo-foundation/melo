import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/views"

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
            shownTitle: ""
            shownArtist: ""
            shownAlbum: ""
        }
    }

    SearchView { id: sv; anchors.fill: parent; model: m; layout: "list" }
    SignalSpy { id: menuSpy; target: sv; signalName: "creatorMenu" }
    SignalSpy { id: openSpy; target: CreatorNav; signalName: "creatorRequested" }

    TestCase {
        name: "SearchViewMarquee"
        when: windowShown

        function test_a_private_link_plays_as_one() {
            const t = sv.trackOf({ vid: "sc:1", title: "T", src: "soundcloud", pageUrl: "https://soundcloud.com/a/b", privateLink: true })
            compare(t.privateLink, true)
            compare(sv.trackOf({ vid: "sc:2", title: "T", src: "soundcloud" }).privateLink, false)
        }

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

        function texts(item, out) {
            for (let i = 0; i < item.children.length; i++) {
                const c = item.children[i]
                if (c.visible && typeof c.text === "string") out.push(c.text)
                texts(c, out)
            }
            return out
        }

        function test_a_row_shows_its_shown_names() {
            m.setProperty(0, "shownTitle", "Shown title")
            m.setProperty(0, "shownArtist", "Shown artist")
            tryVerify(() => texts(sv, []).indexOf("Shown title") >= 0)
            verify(texts(sv, []).some((t) => t.indexOf("Shown artist") >= 0))
            compare(sv.trackOf(m.get(0)).title, m.get(0).title)
            compare(sv.trackOf(m.get(0)).shownTitle, "Shown title")
            m.setProperty(0, "shownTitle", "")
            m.setProperty(0, "shownArtist", "")
            tryVerify(() => texts(sv, []).indexOf("Shown title") < 0)
        }

        function firstItem(item, test) {
            if (test(item)) return item
            for (let i = 0; i < item.children.length; i++) {
                const f = firstItem(item.children[i], test)
                if (f) return f
            }
            return null
        }

        function test_a_pressed_row_takes_its_shown_names_at_release() {
            const row = firstItem(sv, (it) => it.themeElement === "listRow")
            verify(row)
            const applied = []
            const take = (now) => {
                for (const c of now) {
                    applied.push(c.id)
                    m.set(0, Object.assign({}, m.get(0), { shownTitle: c.shownTitle, shownArtist: c.shownArtist }))
                }
            }
            sv.rowShown.connect(take)
            try {
                const y = row.mapToItem(rootItem, 0, 0).y
                mousePress(row, row.width / 2, row.height / 2)
                sv.applyShown([{ id: "x", shownTitle: "Late title", shownArtist: "Late artist" }])
                compare(applied, [], "pressed: the change waits")
                verify(texts(sv, []).indexOf("Late title") < 0)
                mouseRelease(row, row.width / 2, row.height / 2)
                compare(applied, ["x"])
                tryVerify(() => texts(sv, []).indexOf("Late title") >= 0)
                compare(row.mapToItem(rootItem, 0, 0).y, y, "the row stays where it is")
                compare(firstItem(sv, (it) => it.themeElement === "listRow"), row, "the same delegate")
                m.setProperty(0, "shownTitle", "")
                m.setProperty(0, "shownArtist", "")
            } finally {
                sv.rowShown.disconnect(take)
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
                tryVerify(() => st.scrollX < -1, st.ms * 0.45, "st[" + i + "] moved: " + st.scrollX)
            }
        }
    }
}
