import QtQuick
import QtTest
import "../../src/qml/components/videowanted.js" as VideoWanted

TestCase {
    name: "VideoWanted"

    function test_now_playing_with_the_toggle_on() {
        verify(VideoWanted.wanted(5, false, true, false, false, false))
        verify(!VideoWanted.wanted(5, false, false, false, false, false))
        verify(!VideoWanted.wanted(4, false, true, false, false, false))
        verify(!VideoWanted.wanted(5, true, true, false, false, false))
    }

    function test_expanding_from_mini_draws_the_page_with_its_video() {
        verify(VideoWanted.wanted(5, true, true, false, false, false, true))
        verify(!VideoWanted.wanted(5, true, false, false, false, false, true))
        verify(!VideoWanted.wanted(4, true, true, false, false, false, true))
    }

    function test_mini_popup_in_video_mode() {
        verify(VideoWanted.wanted(0, true, false, true, true, true))
        verify(!VideoWanted.wanted(0, true, false, true, true, false))
        verify(!VideoWanted.wanted(0, true, false, false, true, true))
        verify(!VideoWanted.wanted(0, true, false, true, false, true))
    }
}
