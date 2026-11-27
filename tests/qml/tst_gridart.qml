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
}
