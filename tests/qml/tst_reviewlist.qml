import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// The library's review list: fields in columns, a changed field marked, long
// text elided to one line, Accept and Reject naming the track.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_reviewlist.qml
Item {
    id: root
    width: 900; height: 400

    ReviewList {
        id: list
        width: 900
        items: [
            { id: "3iUgKH8c7p4", artist: "NAKISO", title: "いますぐ輪廻", album: "", year: 0,
              suggested: { artist: "なきそ", cleanTitle: "いますぐ輪廻", album: "いますぐ輪廻", year: 2025, confidence: 0.631 } },
            { id: "zh7ihYKaqYs", artist: "r-906", title: "怪電話", album: "", year: 0,
              suggested: { artist: "r-906", cleanTitle: "怪電話 " + "(a very long version title that cannot fit its column) ".repeat(4),
                           album: "怪電話", year: 2023, confidence: 0.68 } },
        ]
    }

    SignalSpy { id: spy; target: list; signalName: "settled" }

    function all(name) {
        const out = []
        const walk = (it) => { if (it.objectName === name) out.push(it); for (const c of it.children || []) walk(c) }
        walk(list)
        return out.sort((a, b) => a.mapToItem(root, 0, 0).y - b.mapToItem(root, 0, 0).y)
    }

    TestCase {
        name: "ReviewList"
        when: windowShown

        function test_fields_line_up() {
            const artists = all("suggested-artist"), titles = all("suggested-title"), nowTitles = all("now-title")
            compare(artists.length, 2)
            // each field in one column, current above suggested
            compare(titles[0].mapToItem(root, 0, 0).x, nowTitles[0].mapToItem(root, 0, 0).x)
            compare(titles[0].mapToItem(root, 0, 0).x, titles[1].mapToItem(root, 0, 0).x)
            verify(nowTitles[0].mapToItem(root, 0, 0).y < titles[0].mapToItem(root, 0, 0).y)
        }

        function test_changed_fields_are_marked() {
            const a = all("suggested-artist"), t = all("suggested-title"), y = all("suggested-year")
            verify(a[0].changed)        // NAKISO -> なきそ
            verify(!t[0].changed)       // the same title
            verify(y[0].changed)        // a year where there was none
            verify(!a[1].changed)
            compare(all("reviewScore")[0].text, "63%")
        }

        function test_long_titles_elide_to_one_line() {
            const t = all("suggested-title")[1]
            verify(t.truncated)
            compare(t.lineCount, 1)
            compare(t.height, all("suggested-artist")[1].height)
        }

        function test_accept_and_reject_name_the_track() {
            spy.clear()
            mouseClick(all("reviewReject")[0])
            mouseClick(all("reviewAccept")[1])
            compare(spy.count, 2)
            compare(spy.signalArguments[0][0], "3iUgKH8c7p4"); compare(spy.signalArguments[0][1], false)
            compare(spy.signalArguments[1][0], "zh7ihYKaqYs"); compare(spy.signalArguments[1][1], true)
        }
    }
}
