import QtQuick
import QtTest
import "../../src/qml/components/errortext.js" as ErrorText

// Every failure's words: what happened and what to do, never the backend's
// own line; Report… only where melo cannot say why; one cause, one wording.
TestCase {
    name: "ErrorText"

    // [function, raw line, words, fix, report]
    function test_words_fix_and_report_data() {
        const net = "Check your connection and try again."
        return [
            { tag: "search offline", f: "search", raw: "fetch failed", text: "Search didn't load. " + net, fix: "retry", report: false },
            { tag: "search unknown", f: "search", raw: "TypeError: x is undefined", text: "Search didn't load.", fix: "retry", report: true },
            { tag: "download private", f: "download", raw: "ERROR: [youtube] abc: Video unavailable. This video is private",
              text: "YouTube says this video is unavailable.", fix: "", report: false },
            { tag: "download region", f: "download",
              raw: "ERROR: [youtube] sJL6WA-aGkQ: The uploader has not made this video available in your country\nThis video is available in Japan.",
              text: "This video isn't available in your country.", fix: "", report: false },
            { tag: "download offline", f: "download", raw: "Unable to download webpage: <urlopen error [Errno -3]>",
              text: "The download stopped. " + net, fix: "retry", report: false },
            { tag: "download disk", f: "download", raw: "OSError: [Errno 28] No space left on device",
              text: "The disk is full. Free some space.", fix: "", report: false },
            { tag: "download server", f: "download", raw: "ERROR: Unable to download webpage: HTTP Error 503: Service Temporarily Unavailable",
              text: "The download stopped. YouTube had a problem. Try again.", fix: "retry", report: false },
            { tag: "download refused", f: "download", raw: "ERROR: Unable to download webpage: HTTP Error 403: Forbidden",
              text: "The download failed.", fix: "retry", report: true },
            { tag: "download folder", f: "download", raw: "PermissionError: [Errno 13] Permission denied: '/music/x.opus'",
              text: "melo can't write to the download folder. Pick another one in Settings.",
              fix: "settings", report: false },
            { tag: "download no yt-dlp", f: "download", raw: "yt-dlp could not be downloaded; check the connection and try again",
              text: "yt-dlp didn't download. " + net, fix: "retry", report: false },
            { tag: "download unknown", f: "download", raw: "KeyError: 'formats'", text: "The download failed.", fix: "retry", report: true },
            { tag: "radio offline", f: "radio", raw: "fetch failed", text: "The radio didn't start. Check your connection.", fix: "", report: false },
            { tag: "home offline", f: "home", raw: "fetch failed", text: "Home didn't load. " + net, fix: "retry", report: false },
            { tag: "home unknown", f: "home", raw: "Cannot read properties of undefined", text: "Home didn't load.", fix: "retry", report: true },
            { tag: "playlist gone", f: "playlist", raw: "The playlist does not exist.",
              text: "YouTube says this playlist is unavailable.", fix: "", report: false },
            { tag: "playlist offline", f: "playlist", raw: "timeout", text: "The playlist didn't load. " + net, fix: "retry", report: false },
            { tag: "tagging offline", f: "tagging", raw: "request to musicbrainz.org timed out",
              text: "The tag services didn't answer. Check your connection.", fix: "", report: false },
            { tag: "tagging key", f: "tagging", raw: "Last.fm: Invalid API key", text: "Last.fm refused the API key. Check the key.", fix: "", report: false },
            { tag: "file missing", f: "metadataFile", raw: "file not found", text: "That file can't be found.", fix: "", report: false },
            { tag: "file not audio", f: "metadataFile", raw: "not an audio file", text: "That isn't an audio file.", fix: "", report: false },
            { tag: "no folder", f: "metadataFile", raw: "no download folder is set", text: "Set a download folder in Settings first.", fix: "settings", report: false },
            { tag: "video missing", f: "localVideo", raw: "file not found", text: "That file can't be found.", fix: "", report: false },
            { tag: "video not video", f: "localVideo", raw: "not a video file", text: "That isn't a video file.", fix: "", report: false },
            { tag: "video unreadable", f: "localVideo", raw: "the file cannot be read", text: "That file can't be read.", fix: "", report: false },
            { tag: "video unknown", f: "localVideo", raw: "EIO", text: "The video wasn't added.", fix: "", report: true },
            { tag: "sync no sound", f: "videoSync", raw: "no audio", text: "The video has no sound to sync by. Set the delay by hand.", fix: "", report: false },
            { tag: "sync no match", f: "videoSync", raw: "no match", text: "The video's sound doesn't match the track. Set the delay by hand.", fix: "", report: false },
            { tag: "sync track", f: "videoSync", raw: "track: timed out", text: "The track's audio didn't load. Check your connection and try again.", fix: "retry", report: false },
            { tag: "sync unknown", f: "videoSync", raw: "internal data stream error", text: "Auto sync failed.", fix: "retry", report: true },
            { tag: "file unreadable", f: "metadataFile", raw: "the file cannot be read", text: "That file can't be read.", fix: "", report: false },
            { tag: "file folder", f: "metadataFile", raw: "EACCES: permission denied, copyfile", text: "melo can't write to the download folder. Pick another one in Settings.", fix: "settings", report: false },
            { tag: "file unknown", f: "metadataFile", raw: "this entry cannot hold a file", text: "The replacement didn't go through.", fix: "", report: true },
            { tag: "bad link", f: "metadataLink", raw: "not a YouTube link", text: "That isn't a YouTube link.", fix: "", report: false },
        ]
    }
    function test_words_fix_and_report(data) {
        const t = ErrorText[data.f](data.raw)
        compare(t.text, data.text)
        compare(t.fix, data.fix)
        compare(t.report, data.report)
        verify(t.text.indexOf(data.raw) < 0, "the backend's line never shows")
    }

    function test_feedback_says_which_way() {
        const net = "Check your connection and try again."
        compare(ErrorText.feedback("fetch failed", false).text, "YouTube didn't take the feedback. " + net)
        compare(ErrorText.feedback("fetch failed", true).text, "The undo didn't go through. " + net)
        compare(ErrorText.feedback("feedback 500", false).fix, "retry")
        compare(ErrorText.feedback("feedback 401: not signed in", false).text,
                "YouTube didn't accept the sign-in. Sign in to YouTube again.")
        compare(ErrorText.feedback("feedback not processed", true).text, "The undo didn't go through.")
    }

    function test_account_playlist_edits_say_what_did_not_happen() {
        const net = "Check your connection and try again."
        compare(ErrorText.accountPlaylist("fetch failed", "add").text, "The track wasn't added on YouTube. " + net)
        compare(ErrorText.accountPlaylist("rename 500", "rename").fix, "retry")
        compare(ErrorText.accountPlaylist("Request failed with status code 401", "delete").text,
                "YouTube didn't accept the sign-in. Sign in to YouTube again.")
        const refused = ErrorText.accountPlaylist("refused: add on PLsaved", "add")
        compare(refused.text, "The track wasn't added on YouTube.")
        compare(refused.fix, "")
        compare(ErrorText.accountPlaylist("create: added 50 of 120; 500", "create").text, "Copied to YouTube with 50 of 120 tracks.")
        compare(ErrorText.accountPlaylist("create 400", "create").text, "The playlist wasn't created on YouTube.")
        compare(ErrorText.accountPlaylist("STATUS_FAILED", "unsave").report, true)
    }

    function test_like_says_which_way_and_never_the_status_line() {
        const net = "Check your connection and try again."
        compare(ErrorText.like("fetch failed", "LIKE").text, "The like didn't go through. " + net)
        compare(ErrorText.like("fetch failed", "DISLIKE").text, "The dislike didn't go through. " + net)
        compare(ErrorText.like("fetch failed", "INDIFFERENT").text, "The rating wasn't removed. " + net)
        compare(ErrorText.like("like 500", "LIKE").fix, "retry")
        const refused = ErrorText.like("like 401", "DISLIKE")
        compare(refused.text, "YouTube didn't accept the sign-in. Sign in to YouTube again.")
        compare(refused.fix, "")
        compare(refused.report, false)
        const odd = ErrorText.like("TypeError: x", "INDIFFERENT")
        compare(odd.text, "The rating wasn't removed.")
        compare(odd.report, true)
    }

    function test_cookie_import_names_the_browser_and_the_fix() {
        compare(ErrorText.cookieImport("could not find firefox cookies database in /home/u/.mozilla", "Firefox").text,
                "No Firefox cookies were found. Pick the browser you use YouTube in.")
        compare(ErrorText.cookieImport("database is locked", "Chrome").text, "Close Chrome, then import again.")
        verify(!ErrorText.cookieImport("could not find firefox cookies database", "Firefox").report)
        verify(!ErrorText.cookieImport("secretstorage not available", "Chromium").report)
        verify(ErrorText.cookieImport("Something else entirely", "Firefox").report)
    }

    function test_plugins_report_only_to_melo_for_its_own() {
        compare(ErrorText.plugin({ id: "soundcloud", state: "crashed", error: "exited (code 1) too often; parked" }).text,
                "This plugin kept crashing and was stopped.")
        verify(ErrorText.plugin({ id: "soundcloud", state: "crashed" }).report)
        verify(!ErrorText.plugin({ id: "someone-elses", state: "error", error: "no activate" }).report)
        compare(ErrorText.plugin({ id: "x", state: "running" }), null)
    }

    // the surfaces another one already covers raise nothing of their own
    function test_backend_failures_have_one_surface() {
        compare(ErrorText.rpc("sidecar"), null)       // the backend bar says it
        compare(ErrorText.rpc("initialize"), null)
        compare(ErrorText.rpc("search"), null)        // search's own bar
        compare(ErrorText.rpc("plugins/rescan").text, "The plugin change didn't go through.")
        verify(ErrorText.rpc("plugins/rescan").report)
    }

    // a refused stream is YouTube's refusal, never the network wall or "unavailable"
    function test_a_refused_stream_is_its_own_failure() {
        const t = ErrorText.play("other", "YouTube refused the stream", false, false)
        compare(t.text, "YouTube refused this track's stream. Try again.")
        compare(t.fix, "retry")
        verify(!t.report)
        verify(t.text.indexOf("network") < 0)
        compare(ErrorText.download("ERROR: Unable to download webpage: HTTP Error 403: Forbidden").text, "The download failed.")
    }

    // a plugin source's playback failure shows the plugin's own line, never a
    // YouTube/yt-dlp template, and names the source in any generic text
    function test_a_plugin_source_shows_its_own_line() {
        const reason = "weebtube: your pass expired — reload the episode in weebtube.cc"
        const t = ErrorText.play("other", reason, false, false, "wt", "weebtube")
        compare(t.text, reason)         // verbatim
        compare(t.fix, "retry")
        verify(t.text.indexOf("YouTube") < 0)
        // the YouTube server/unavailable templates never apply: the plugin's line stands
        const s = ErrorText.play("other", "HTTP Error 503 Service Unavailable", false, false, "wt", "weebtube")
        compare(s.text, "HTTP Error 503 Service Unavailable")
        verify(s.text.indexOf("YouTube") < 0)
        // network/dropped are melo's own classification: templated with the source's name
        compare(ErrorText.play("network", "timeout", false, false, "wt", "weebtube").text,
                "weebtube didn't answer. Check your connection and try again.")
        compare(ErrorText.play("dropped", "There was a problem with playback.", false, false, "wt", "weebtube").text,
                "The connection to weebtube dropped. Try again.")
        verify(ErrorText.play("network", "timeout", false, false, "wt", "weebtube").text.indexOf("YouTube") < 0)
        // no plugin line and no name: neutral, Report offered, still never YouTube
        const g = ErrorText.play("other", "", false, false, "wt", "")
        compare(g.text, "This track didn't load.")
        verify(g.report)
        verify(g.text.indexOf("YouTube") < 0)
    }

    // a youtube, missing or empty source leaves the wording as with no source
    function test_youtube_source_leaves_wording_unchanged() {
        const cases = [["other", "ERROR: Unable to download webpage: HTTP Error 503: x"],
                       ["network", "timeout"], ["dropped", "x"], ["guestWall", ""],
                       ["other", "Video unavailable. This video is private"],
                       ["other", "yt-dlp could not be downloaded; check the connection"]]
        for (const c of cases) {
            const bare = ErrorText.play(c[0], c[1], false)
            const yt = ErrorText.play(c[0], c[1], false, false, "youtube", "YouTube")
            const empty = ErrorText.play(c[0], c[1], false, false, "", "")
            compare(yt.text, bare.text, c.join(" "))
            compare(yt.fix, bare.fix, c.join(" "))
            compare(empty.text, bare.text, c.join(" "))   // empty source is YouTube
        }
    }

    // the yt-dlp download failing reads the same in the dialog and the download bar
    function test_one_cause_one_wording() {
        const raw = "yt-dlp could not be downloaded; check the connection and try again"
        compare(ErrorText.play("other", raw, false).text, ErrorText.download(raw).text)
        compare(ErrorText.home("fetch failed").text.indexOf("Check your connection"),
                ErrorText.home("fetch failed").text.length - "Check your connection and try again.".length)
    }

    function test_profile_from_playlist() {
        compare(ErrorText.profileFromPlaylist("No tracks to add").text, "This list has no YouTube tracks.")
        compare(ErrorText.profileFromPlaylist("fetch failed").fix, "retry")
        compare(ErrorText.profileFromPlaylist("Error: weird").report, true)
    }
}
