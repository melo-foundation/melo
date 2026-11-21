import QtQuick
import QtTest
import "../../src/qml/components/videodelay.js" as VideoDelay

// The audio delay as it is shown and typed.
TestCase {
    name: "VideoDelay"

    function test_shown_with_its_sign() {
        compare(VideoDelay.format(120), "+120 ms")
        compare(VideoDelay.format(-80), "−80 ms")
        compare(VideoDelay.format(0), "0 ms")
        compare(VideoDelay.format(9e9), "+600000 ms")
    }

    function test_typed_values() {
        compare(VideoDelay.parse("120"), 120)
        compare(VideoDelay.parse("+120 ms"), 120)
        compare(VideoDelay.parse("-80"), -80)
        compare(VideoDelay.parse("−80 ms"), -80)
        compare(VideoDelay.parse("1.5 s"), 1500)
        compare(VideoDelay.parse("-2,25s"), -2250)
        compare(VideoDelay.parse(VideoDelay.format(-345)), -345)
        compare(VideoDelay.parse("1e9"), null)
        compare(VideoDelay.parse("abc"), null)
        compare(VideoDelay.parse(""), null)
        compare(VideoDelay.parse("9999 s"), 600000)
    }
}
