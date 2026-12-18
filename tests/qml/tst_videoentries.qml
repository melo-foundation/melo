import QtQuick
import QtTest
import "../../src/qml/components/videoentries.js" as VideoEntries

TestCase {
    name: "VideoEntries"

    property var calls: []
    readonly property var lib: ({
        downloadVideo: (id) => calls.push("download " + id),
        deleteVideoDownload: (id) => calls.push("delete " + id),
        clearLocalVideo: (id) => calls.push("unlink " + id)
    })
    function labels(id, info) { return VideoEntries.entries(id, info, lib, (x) => calls.push("pick " + x)).map(e => e.label) }
    function init() { calls = [] }

    function test_a_youtube_track_downloads_once() {
        compare(labels("abc", { downloaded: false, downloading: false, linked: false }), ["Download video", "Add video…"])
        compare(labels("abc", { downloaded: false, downloading: true, linked: false }), ["Add video…"])
        compare(labels("abc", { downloaded: true, downloading: false, linked: false }), ["Add video…"])
    }

    function test_an_import_has_no_download() {
        compare(labels("local-1", { downloaded: false, downloading: false, linked: true }), ["Remove video"])
    }

    function test_audio_only_plugin_hides_download_video_but_keeps_local_video_link() {
        const out = VideoEntries.entries("sc:1", { downloaded: false, downloading: false, linked: false },
                                         lib, (x) => calls.push("pick " + x), false).map(e => e.label)
        compare(out, ["Add video…"])
    }

    function test_each_entry_calls_the_library() {
        for (const e of VideoEntries.entries("abc", { downloaded: true, linked: true }, lib, (x) => calls.push("pick " + x))) e.act()
        for (const e of VideoEntries.entries("abc", { downloaded: false, linked: false }, lib, (x) => calls.push("pick " + x))) e.act()
        compare(calls, ["unlink abc", "download abc", "pick abc"])
    }
}
