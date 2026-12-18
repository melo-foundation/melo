import QtQuick
import QtTest
import "../../src/qml"

TestCase {
    name: "GridArt"

    function test_art_urls() {
        compare(GridUi.art("//yt3.example.invalid/a.jpg"), "image://thumb/https://yt3.example.invalid/a.jpg")
        compare(GridUi.art("https://i.ytimg.com/vi/x/hq.jpg"), "image://thumb/https://i.ytimg.com/vi/x/hq.jpg")
        compare(GridUi.art("file:///tmp/a.jpg"), "file:///tmp/a.jpg")
        compare(GridUi.art(""), "")
        compare(GridUi.art(undefined), "")
    }

    QtObject {
        id: fakeSigner
        property int revision: 0
        function signs(u) { return u.startsWith("http://192.168.1.5:4533/") }
    }

    function test_server_pictures_go_through_the_provider() {
        const cover = "http://192.168.1.5:4533/rest/getCoverArt?id=1&size=600"
        compare(GridUi.tone(cover), cover)
        GridUi.signer = fakeSigner
        compare(GridUi.tone(cover), "image://thumb/" + cover)
        compare(GridUi.plain(cover), "image://thumb/" + cover)
        compare(GridUi.tone(cover, undefined, undefined, "opensubsonic"), "image://thumb/src/opensubsonic/" + cover)
        compare(GridUi.plain(cover, "opensubsonic"), "image://thumb/src/opensubsonic/" + cover)
        compare(GridUi.art(cover, undefined, undefined, "opensubsonic"), "image://thumb/src/opensubsonic/" + cover)
        compare(GridUi.art(cover, undefined, undefined, "youtube"), "image://thumb/" + cover)
        compare(GridUi.art(cover, undefined, undefined, "a/b"), "image://thumb/" + cover)
        compare(GridUi.art("https://i.ytimg.com/vi/x/hq.jpg", undefined, undefined, "opensubsonic"),
                "image://thumb/https://i.ytimg.com/vi/x/hq.jpg")
        compare(GridUi.srcOf({ src: "a" }), "a")
        compare(GridUi.srcOf({ source: "b" }), "b")
        compare(GridUi.srcOf(null), "")
        compare(GridUi.tone("https://i.ytimg.com/vi/x/hq.jpg"), "https://i.ytimg.com/vi/x/hq.jpg")
        compare(GridUi.plain("file:///tmp/a.jpg"), "file:///tmp/a.jpg")
        GridUi.signer = null
    }
}
