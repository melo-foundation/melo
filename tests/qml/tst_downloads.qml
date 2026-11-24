import QtQuick
import QtTest
import "../../src/qml/components/downloads.js" as D

// One download state, the same words everywhere a track shows.
TestCase {
    name: "Downloads"

    function test_an_audio_download_from_queued_to_done() {
        let st = D.withState(D.empty(), { videoId: "a", kind: "audio", state: "queued", progress: 0 })
        compare(D.mark(st, "a"), "active")
        compare(D.prefix(st, "a"), "\u2060", "a download under way is no words")
        st = D.withState(st, { videoId: "a", kind: "audio", state: "active", progress: 0.426 })
        compare(D.prefix(st, "a"), "\u2060")
        st = D.withState(st, { videoId: "a", kind: "audio", state: "done", progress: 1 })
        compare(D.mark(st, "a"), "audio")
        compare(D.prefix(st, "a"), "", "downloaded is no words")
    }

    function test_a_video_download_shows_its_audio_step_as_the_video() {
        let st = D.withState(D.empty(), { videoId: "v", kind: "video", state: "active", progress: 0.1 })
        compare(D.prefix(st, "v"), "\u2060")
        st = D.withState(st, { videoId: "v", kind: "video", state: "done", progress: 1 })
        compare(D.mark(st, "v"), "video")
        compare(D.prefix(st, "v"), "")
    }

    function test_a_failure_leaves_what_was_there() {
        let st = D.withSnapshot({ active: [], audio: ["a"], video: [] })
        st = D.withState(st, { videoId: "a", kind: "video", state: "active", progress: 0.5 })
        compare(D.mark(st, "a"), "active")
        st = D.withState(st, { videoId: "a", kind: "video", state: "failed", progress: 0.5 })
        compare(D.mark(st, "a"), "audio")
        compare(D.prefix(st, "a"), "", "downloaded is no words")
    }

    // an imported file is in the library's folder, not downloaded from YouTube
    function test_a_local_import_has_no_mark() {
        const st = D.withSnapshot({ active: [], audio: ["local-1"], video: ["local-1"] })
        compare(D.mark(st, "local-1"), "")
        compare(D.prefix(st, "local-1"), "")
    }

    function test_a_snapshot_and_nothing() {
        const st = D.withSnapshot({ active: [{ videoId: "q", kind: "audio", state: "queued", progress: 0 }], audio: ["x"], video: ["x"] })
        compare(D.mark(st, "q"), "active")
        compare(D.mark(st, "x"), "video")
        compare(D.mark(st, "nope"), "")
        compare(D.mark(st, ""), "")
        compare(D.prefix(st, "nope"), "")
    }

    // the menu offers to delete what is downloaded, and nothing else
    function test_delete_entries_follow_what_is_downloaded() {
        const calls = []
        const del = (kind, id) => calls.push(kind + " " + id)
        const labels = (st, id) => D.deleteEntries(st, id, del).map((e) => e.label)
        let st = D.withSnapshot({ active: [], audio: ["a", "v", "local-1"], video: ["v"] })
        compare(labels(st, "a"), ["Delete downloaded audio"])
        compare(labels(st, "v"), ["Delete downloaded audio", "Delete downloaded video"])
        compare(labels(st, "x"), [])
        compare(labels(st, "local-1"), [], "an import is not a download")
        st = D.withState(st, { videoId: "v", kind: "video", state: "active", progress: 0.2 })
        compare(labels(st, "v"), [], "none while a download of it runs")
        for (const e of D.deleteEntries(D.withSnapshot({ active: [], audio: ["v"], video: ["v"] }), "v", del)) e.act()
        compare(calls, ["audio v", "video v"])
    }

    function test_a_library_delta_rereads_downloads_only_when_they_change() {
        const st = D.withSnapshot({ active: [], audio: ["a"], video: ["v"] })
        verify(!D.deltaTouches(st, { tracks: { upsert: [{ id: "n", downloaded: false }], remove: [] } }), "a new track, not downloaded")
        verify(!D.deltaTouches(st, { tracks: { upsert: [{ id: "a", downloaded: true, title: "retagged" }], remove: [] } }), "a downloaded track retagged")
        verify(D.deltaTouches(st, { tracks: { upsert: [{ id: "a", downloaded: false }], remove: [] } }), "its download deleted")
        verify(D.deltaTouches(st, { tracks: { upsert: [{ id: "v", downloaded: true }], remove: [] } }), "its video deleted")
        verify(D.deltaTouches(st, { tracks: { upsert: [{ id: "n", downloaded: true }], remove: [] } }), "a download finished")
        verify(!D.deltaTouches(st, { tracks: { upsert: [{ id: "local-1", downloaded: true }], remove: [] } }), "an imported file is not a download")
        verify(D.deltaTouches(st, { tracks: { upsert: [], remove: ["a"] } }), "a downloaded track removed")
        verify(!D.deltaTouches(st, { tracks: { upsert: [], remove: ["n"] } }), "a track that had no download removed")
    }
}
