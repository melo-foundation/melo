import QtQuick
import QtTest
import "../../src/qml/components/errortext.js" as ErrorText

TestCase {
    name: "ErrorText"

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
            { tag: "download age", f: "download",
              raw: "ERROR: [youtube] rHChIrKqjNE: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication.",
              text: "This video is age-restricted.", fix: "", report: false },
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
            { tag: "download missing import", f: "download", raw: "the imported file is missing",
              text: "This file is missing. Use Replace\u2026 in Edit metadata to find it.", fix: "", report: false },
            { tag: "download unknown", f: "download", raw: "KeyError: 'formats'", text: "The download failed.", fix: "retry", report: true },
            { tag: "radio offline", f: "radio", raw: "fetch failed", text: "The radio didn't start. Check your connection.", fix: "", report: false },
            { tag: "home offline", f: "home", raw: "fetch failed", text: "Home didn't load. " + net, fix: "retry", report: false },
            { tag: "home unknown", f: "home", raw: "Cannot read properties of undefined", text: "Home didn't load.", fix: "retry", report: true },
            { tag: "playlist gone", f: "playlist", raw: "The playlist does not exist.",
              text: "YouTube says this playlist is unavailable.", fix: "", report: false },
            { tag: "playlist offline", f: "playlist", raw: "timeout", text: "The playlist didn't load. " + net, fix: "retry", report: false },
            { tag: "file missing", f: "metadataFile", raw: "file not found", text: "That file can't be found.", fix: "", report: false },
            { tag: "file not audio", f: "metadataFile", raw: "not an audio file", text: "That isn't an audio file.", fix: "", report: false },
            { tag: "no folder", f: "metadataFile", raw: "no download folder is set", text: "Set a download folder in Settings first.", fix: "settings", report: false },
            { tag: "video missing", f: "localVideo", raw: "file not found", text: "That file can't be found.", fix: "", report: false },
            { tag: "video not video", f: "localVideo", raw: "not a video file", text: "That isn't a video file.", fix: "", report: false },
            { tag: "video unreadable", f: "localVideo", raw: "the file cannot be read", text: "That file can't be read.", fix: "", report: false },
            { tag: "video already", f: "localVideo", raw: "already", text: "This song has that video.", fix: "", report: false },
            { tag: "video unknown", f: "localVideo", raw: "EIO", text: "The video wasn't added.", fix: "", report: true },
            { tag: "sync no sound", f: "videoSync", raw: "no audio", text: "The video has no sound to sync by. Set the delay by hand.", fix: "", report: false },
            { tag: "sync no match", f: "videoSync", raw: "no match", text: "The video's sound doesn't match the track. Set the delay by hand.", fix: "", report: false },
            { tag: "sync uncertain", f: "videoSync", raw: "no certain match", text: "The track's sound plays more than once in the video. Set the delay by hand.", fix: "", report: false },
            { tag: "sync track", f: "videoSync", raw: "track: timed out", text: "The track's audio didn't load. Check your connection and try again.", fix: "retry", report: false },
            { tag: "sync unknown", f: "videoSync", raw: "internal data stream error", text: "Auto sync failed.", fix: "retry", report: true },
            { tag: "file unreadable", f: "metadataFile", raw: "the file cannot be read", text: "That file can't be read.", fix: "", report: false },
            { tag: "file folder", f: "metadataFile", raw: "EACCES: permission denied, copyfile", text: "melo can't write to the download folder. Pick another one in Settings.", fix: "settings", report: false },
            { tag: "file unknown", f: "metadataFile", raw: "this entry cannot hold a file", text: "The replacement didn't go through.", fix: "", report: true },
            { tag: "bad link", f: "metadataLink", raw: "not a YouTube link", text: "That isn't a YouTube link.", fix: "", report: false },
            { tag: "add not a link", f: "addLink", raw: "notALink", text: "Not a link melo can play.", fix: "", report: false },
            { tag: "add has it", f: "addLink", raw: "already", text: "This song has that copy.", fix: "", report: false },
            { tag: "add unknown", f: "addLink", raw: "refused", text: "The copy wasn't added.", fix: "", report: true },
            { tag: "check no match", f: "videoCheck", raw: "unmatched", text: "The video doesn't match this song.", fix: "", report: false },
            { tag: "check too long", f: "videoCheck", raw: "tooLong", text: "The video is too long to sync.", fix: "", report: false },
        ]
    }
    function test_words_fix_and_report(data) {
        const t = ErrorText[data.f](data.raw)
        compare(t.text, data.text)
        compare(t.fix, data.fix)
        compare(t.report, data.report)
        verify(t.text.indexOf(data.raw) < 0, "the backend's line never shows")
    }

    function test_a_missing_import_says_where_to_find_it() {
        const t = ErrorText.download("the imported file is missing")
        compare(t.retry, false)
        compare(t.report, false)
    }

    function test_a_song_with_no_copy_says_where_to_find_it() {
        const missing = "This file is missing. Use Replace\u2026 in Edit metadata to find it."
        for (const src of ["", "youtube", "local", "wt"]) {
            const t = ErrorText.play("other", "Kept Tape has no copy to play", false, false, src, "weebtube")
            compare(t.text, missing, src)
            compare(t.fix, "skip", src)
            compare(t.report, false, src)
            compare(t.retry, false, src)
        }
    }

    function test_pasted_address_line() {
        compare(ErrorText.pasted("No music found on this page."), "No music found on this page.")
        compare(ErrorText.pasted("Error: This site does not allow melo to read the page."), "This site does not allow melo to read the page.")
        compare(ErrorText.pasted("The site did not answer."), "The site did not answer.")
        compare(ErrorText.pasted("fetch failed"), "")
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

    function test_library_playlist_edits_say_what_did_not_happen() {
        const none = ErrorText.libraryPlaylist("This song has no copy to add", "add")
        compare(none.text, "The track wasn't added to the playlist. No source can play it.")
        compare(none.retry, false)
        compare(none.report, false)
        compare(ErrorText.libraryPlaylist("This song has no copy to add", "create").text,
                "The playlist wasn't created. No source can play this track.")
        compare(ErrorText.libraryPlaylist("sqlite busy", "add").text, "The track wasn't added to the playlist.")
        compare(ErrorText.libraryPlaylist("sqlite busy", "add").fix, "retry")
        compare(ErrorText.libraryPlaylist("sqlite busy", "create").report, true)
    }

    function test_copies_say_what_did_not_load() {
        compare(ErrorText.copies("Lost has no copy to play").text, "No source can play this track.")
        compare(ErrorText.copies("timeout").text, "melo's backend didn't answer.")
        compare(ErrorText.copies("SidecarDied: crashed").text, "melo's backend didn't answer.")
        compare(ErrorText.copies("TypeError: x is undefined").text, "The copies didn't load.")
        compare(ErrorText.copies("").text, "The copies didn't load.")
        compare(ErrorText.copies("TypeError: x is undefined").report, false)
        compare(ErrorText.copies(undefined, "separate").text, "The copy wasn't separated.")
        compare(ErrorText.copies("TypeError: x", "link").text, "The copy wasn't linked.")
        compare(ErrorText.copies("", "search").text, "The search didn't load.")
        compare(ErrorText.copies("timeout", "link").text, "The copy wasn't linked. melo's backend didn't answer.")
        compare(ErrorText.copies("SidecarDied: crashed", "separate").text, "The copy wasn't separated. melo's backend didn't answer.")
        compare(ErrorText.copies("Lost has no copy to play", "search").text, "The search didn't load. No source can play this track.")
    }

    function test_subscription_failures_say_why() {
        compare(ErrorText.subscription("fetch failed").text, "The subscription didn't change. Check your connection.")
        compare(ErrorText.subscription("not signed in").text, "YouTube didn't accept the sign-in. Sign in to YouTube again.")
        compare(ErrorText.subscription("YouTube did not take it").text, "The subscription didn't change. YouTube refused it.")
        compare(ErrorText.subscription("status code 500").report, false)
        const odd = ErrorText.subscription("TypeError: x")
        compare(odd.text, "The subscription didn't change.")
        compare(odd.report, true)
        compare(odd.fix, "")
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
        compare(ErrorText.plugin({ id: "x", state: "crashed", error: "stopped answering 3 times; stopped" }).text,
                "This plugin stopped answering and was stopped.")
        verify(!ErrorText.plugin({ id: "someone-elses", state: "error", error: "no activate" }).report)
        compare(ErrorText.plugin({ id: "x", state: "running" }), null)
    }

    function test_home_part() {
        compare(ErrorText.homePart("timeout").text, "Some of Home didn't load. Check your connection.")
        compare(ErrorText.homePart("HTTP 503").text, "Some of Home didn't load. YouTube had a problem.")
        compare(ErrorText.homePart("something odd").text, "Some of Home didn't load.")
    }

    function test_a_refusal_and_a_proxy_are_not_the_connection() {
        compare(ErrorText.home("Request to https://www.youtube.com/youtubei/v1/browse failed with status code 429: HTTP 429 [direct (system)]").text,
                "Home didn't load. YouTube refused the connection. Try again later.")
        compare(ErrorText.search("Sign in to confirm you're not a bot").text,
                "Search didn't load. YouTube refused the connection. Try again later.")
        compare(ErrorText.home("fetch failed: proxy: Proxy response (502) !== 200 when HTTP Tunneling [windows: https http://127.0.0.1:10809]").text,
                "Home didn't load. The proxy didn't connect. Check Proxy in Settings.")
        compare(ErrorText.homePart("fetch failed: proxy: SOCKS5 connection failed").text,
                "Some of Home didn't load. The proxy didn't connect. Check Proxy in Settings.")
        compare(ErrorText.home("fetch failed: connection refused by 142.250.1.1:443 [direct (system)]").text,
                "Home didn't load. Check your connection and try again.")
        compare(ErrorText.home("Request failed with status code 429").report, false)
    }

    function test_a_host_that_did_not_start() {
        const t = ErrorText.plugin({ id: "someone-elses", state: "error",
                                     error: "host: Error: EPERM: operation not permitted, open 'C:\\m\\melo-plugin-host.mjs'" })
        compare(t.text, "Didn't start: Error: EPERM: operation not permitted, open 'C:\\m\\melo-plugin-host.mjs'.")
        verify(t.report)
    }

    function test_a_secret_no_keyring_took() {
        const t = ErrorText.pluginSecret("none")
        compare(t.text, "Kept until melo quits: no keyring took it. Set up a keyring, such as GNOME Keyring or KWallet.")
        verify(!t.report)
        verify(!t.retry)
        compare(ErrorText.pluginSecret("off").text, "Kept until melo quits.")
        compare(ErrorText.pluginSecret("retry").text, "Not saved yet: the keyring didn't answer. Unlock it, then open this page again.")
        compare(ErrorText.pluginSecret("ok"), null)
        compare(ErrorText.pluginSecret("waiting"), null)
    }

    function test_a_plugin_that_did_not_load_says_why() {
        compare(ErrorText.plugin({ id: "x", state: "error", error: "capabilities: unknown capability: uii" }).text,
                "Didn't start: capabilities: unknown capability: uii. Update the plugin.")
        compare(ErrorText.plugin({ id: "x", state: "error", error: "plugin failed to load." }).text,
                "Didn't start: plugin failed to load. Update the plugin.")
        compare(ErrorText.plugin({ id: "dir:a", state: "error",
                                   error: "duplicate plugin id \"a\": also in b; keep one folder" }).text,
                "Didn't start: duplicate plugin id \"a\": also in b; keep one folder.")
        compare(ErrorText.plugin({ id: "x", state: "error",
                                   error: "the plugin folder contains a link (a.txt); remove it to load this plugin" }).text,
                "Didn't start: the plugin folder contains a link (a.txt); remove it to load this plugin.")
        const box = ErrorText.plugin({ id: "someone-elses", state: "error", error: "Plugin sandbox missing" })
        compare(box.text, "Didn't start: the plugin sandbox is missing. Reinstall melo.")
        verify(box.report)
        const refused = ErrorText.plugin({ id: "someone-elses", state: "error", error: "Plugin sandbox unavailable" })
        compare(refused.text, "Didn't start: this system refused the plugin sandbox. Report it.")
        verify(refused.report)
        compare(ErrorText.plugin({ id: "x", state: "error", error: "apiVersion 4 unsupported (this melo speaks 1, 2, 3)" }).text,
                "Didn't start: apiVersion 4 unsupported (this melo speaks 1, 2, 3). Update melo.")
        const long = ErrorText.plugin({ id: "x", state: "error", error: "e".repeat(500) }).text
        compare(long, "Didn't start: " + "e".repeat(199) + "\u2026 Update the plugin.")
        compare(ErrorText.plugin({ id: "dir:a", state: "error", error: "x".repeat(300) + "; keep one folder" }).text,
                "Didn't start: " + "x".repeat(199) + "\u2026 Keep one folder.")
        compare(ErrorText.plugin({ id: "x", state: "error", error: "y".repeat(300) + "; remove it to load this plugin" }).text,
                "Didn't start: " + "y".repeat(199) + "\u2026 Remove the link to load this plugin.")
        compare(ErrorText.plugin({ id: "x", state: "error", error: "" }).text, "Didn't start. Update the plugin.")
        compare(ErrorText.pluginReportLine({ id: "soundcloud", state: "error", error: "Cannot find /home/me/x.js" }),
                "This plugin didn't start.")
        compare(ErrorText.plugin({ id: "x", state: "stopped", error: "old" }), null)
    }

    function test_backend_failures_have_one_surface() {
        compare(ErrorText.rpc("sidecar"), null)
        compare(ErrorText.rpc("initialize"), null)
        compare(ErrorText.rpc("search"), null)
        compare(ErrorText.rpc("plugins/rescan").text, "The plugin change didn't go through.")
        verify(ErrorText.rpc("plugins/rescan").report)
    }

    function test_a_refused_stream_is_its_own_failure() {
        const t = ErrorText.play("other", "YouTube refused the stream", false, false)
        compare(t.text, "YouTube refused this track's stream. Try again.")
        compare(t.fix, "retry")
        verify(!t.report)
        verify(t.text.indexOf("network") < 0)
        compare(ErrorText.download("ERROR: Unable to download webpage: HTTP Error 403: Forbidden").text, "The download failed.")
    }

    function test_a_plugin_source_shows_its_own_line() {
        const reason = "weebtube: your pass expired — reload the episode in weebtube.cc"
        const t = ErrorText.play("other", reason, false, false, "wt", "weebtube")
        compare(t.text, reason)
        compare(t.fix, "retry")
        verify(t.text.indexOf("YouTube") < 0)
        const s = ErrorText.play("other", "HTTP Error 503 Service Unavailable", false, false, "wt", "weebtube")
        compare(s.text, "HTTP Error 503 Service Unavailable")
        verify(s.text.indexOf("YouTube") < 0)
        compare(ErrorText.play("network", "fetch failed", false, false, "wt", "weebtube").text,
                "weebtube didn't answer. Check your connection and try again.")
        for (const r of ["resolveStream timed out", "timeout"]) {
            const t = ErrorText.play("network", r, false, false, "wt", "weebtube")
            compare(t.text, "weebtube didn't answer.", r)
            compare(t.fix, "retry", r)
        }
        compare(ErrorText.play("dropped", "There was a problem with playback.", false, false, "wt", "weebtube").text,
                "The connection to weebtube dropped. Try again.")
        verify(ErrorText.play("network", "timeout", false, false, "wt", "weebtube").text.indexOf("YouTube") < 0)
        const g = ErrorText.play("other", "", false, false, "wt", "")
        compare(g.text, "This track didn't load.")
        verify(g.report)
        verify(g.text.indexOf("YouTube") < 0)
        const off = ErrorText.play("pluginUnavailable", "SoundCloud is turned off. Turn it on in Settings \u2192 Sources.", false, false, "soundcloud", "SoundCloud")
        compare(off.fix, "setup")
        compare(off.retry, false)
        compare(off.report, false)
        const gone = ErrorText.play("pluginUnavailable", "The plugin for \"ghost\" isn't installed.", false, false, "ghost", "ghost")
        compare(gone.fix, "skip")
        compare(gone.retry, false)
        const setup = ErrorText.play("pluginSetup", "Jellyfin: no user set.", false, false, "jellyfin", "Jellyfin")
        compare([setup.text, setup.fix, setup.retry, setup.report], ["Jellyfin: no user set.", "setup", false, false])
        const keyring = ErrorText.play("pluginUnavailable", "Jellyfin is waiting for the keyring. Unlock it, then try again.", false, false, "jf", "Jellyfin")
        compare(keyring.text, "Jellyfin is waiting for the keyring. Unlock it, then try again.")
        compare(keyring.fix, "retry")
        const dlKeyring = ErrorText.download("Jellyfin is waiting for the keyring. Unlock it, then try again.")
        compare(dlKeyring.text, "Jellyfin is waiting for the keyring. Unlock it, then try again.")
        compare(dlKeyring.fix, "retry")
        const starting = ErrorText.play("pluginUnavailable", "SoundCloud is still starting up. Try again in a moment.", false, false, "soundcloud", "SoundCloud")
        compare(starting.fix, "retry")
        compare(starting.retry, true)
        const again = ErrorText.play("pluginUnavailable", "SoundCloud stopped and is starting again. Try again in a moment.", false, false, "soundcloud", "SoundCloud")
        compare([again.text, again.fix], ["SoundCloud stopped and is starting again. Try again in a moment.", "retry"])
        compare(ErrorText.radio("SoundCloud stopped and is starting again. Try again in a moment.", -32050).retry, true)
        const dlCrashed = ErrorText.download("SoundCloud is not running. Check it in Settings \u2192 Sources.")
        compare(dlCrashed.text, "The source of this track isn't running. Check it in Settings \u2192 Sources.")
        compare(dlCrashed.tab, "sources")
        compare(ErrorText.download("SoundCloud is still starting up. Try again in a moment.").fix, "retry")
        const busy = ErrorText.download("This song is already downloading")
        compare([busy.text, busy.fix, busy.retry], ["This song is already downloading.", "", false])
        const left = ErrorText.download("Not a copy of this song to download")
        compare([left.text, left.fix, left.retry], ["That copy is no longer one of this song's.", "", false])
        const noDl = ErrorText.download("Plugin source does not support downloading.")
        compare(noDl.text, "This source doesn't support downloading.")
        compare(noDl.fix, "")
        compare(noDl.report, false)
        const live = ErrorText.download("A live stream can't be downloaded.")
        compare([live.text, live.fix, live.retry, live.report], ["A live stream can't be downloaded.", "", false, false])
        const noVid = ErrorText.download("Plugin source does not support video downloads.")
        compare(noVid.text, "This source doesn't support video downloads.")
        const dlOff = ErrorText.download("SoundCloud is turned off. Turn it on in Settings \u2192 Sources to download this track.")
        compare(dlOff.text, "The source of this track is turned off. Turn it on in Settings \u2192 Sources.")
        compare(dlOff.fix, "settings")
        compare(dlOff.tab, "sources")
    }

    function test_a_failed_source_search_data() {
        return [
            { tag: "wrong password", m: "Jellyfin: wrong user or password.", d: { kind: "setup", setting: "password" }, text: "Wrong user or password.", fix: "setup" },
            { tag: "bad address", m: "Jellyfin: not a server address.", d: { kind: "setup", setting: "server" }, text: "Not a server address.", fix: "setup" },
            { tag: "no answer", m: "Jellyfin: the server did not answer (ECONNREFUSED)", d: { kind: "noAnswer", host: "127.0.0.1" }, text: "No answer from 127.0.0.1.", fix: "retry" },
            { tag: "no answer, no host", m: "fetch failed", d: { kind: "noAnswer" }, text: "No answer.", fix: "retry" },
            { tag: "melo timed out", m: "timeout", d: {}, text: "No answer.", fix: "retry" },
            { tag: "crashed", m: "Jellyfin stopped and is starting again. Try again in a moment.", d: { kind: "crashed" }, text: "Crashed.", fix: "retry" },
            { tag: "stopped", m: "Jellyfin isn't running. Check it in Settings \u2192 Sources.", d: { kind: "stopped" }, text: "Not running.", fix: "setup" },
            { tag: "its own line", m: "Jellyfin: HTTP 418", d: { kind: "own" }, text: "HTTP 418.", fix: "retry" },
            { tag: "a line not naming it", m: "the keyring has not answered yet. Unlock it, then try again.", d: { kind: "own" },
              text: "The keyring has not answered yet. Unlock it, then try again.", fix: "retry" },
            { tag: "a line naming another", m: "Subsonic: HTTP 418", d: { kind: "own" }, text: "Subsonic: HTTP 418.", fix: "retry" },
        ]
    }
    function test_a_failed_source_search(d) {
        const t = ErrorText.sourceSearch("Jellyfin", d.m, d.d)
        compare(t.text, d.text)
        compare(t.fix, d.fix)
    }

    function test_a_station_shows_its_plugins_line() {
        const off = ErrorText.radio("SoundCloud is turned off. Turn it on in Settings \u2192 Sources.", -32050)
        compare(off.text, "SoundCloud is turned off. Turn it on in Settings \u2192 Sources.")
        compare(off.fix, "settings")
        compare(off.tab, "sources")
        compare(off.report, false)
        compare(off.retry, false)
        const perm = ErrorText.radio("SoundCloud needs the scrobbling permission. Turn on Scrobbling in Settings \u2192 Sources.", -32050)
        compare(perm.text, "SoundCloud needs the scrobbling permission. Turn on Scrobbling in Settings \u2192 Sources.")
        compare(perm.tab, "sources")
        const gone = ErrorText.radio("The plugin for soundcloud isn't installed.", -32050)
        compare(gone.text, "The plugin for soundcloud isn't installed.")
        compare(gone.fix, "")
        compare(ErrorText.radio("SoundCloud is still starting up. Try again in a moment.", -32050).retry, true)
        compare(ErrorText.radio("SoundCloud is turned off. Turn it on in Settings \u2192 Sources.", 0).text,
                "The radio didn't start.")
        compare(ErrorText.radio("no source makes stations", -32000).text, "The radio didn't start.")
        compare(ErrorText.radio("", -32050).text, "The radio didn't start.")
        compare(ErrorText.radio("fetch failed").text, "The radio didn't start. Check your connection.")
    }

    function test_a_station_with_nothing_to_play() {
        const none = ErrorText.radio("no source makes stations", -32051)
        compare(none.text, "No source is on for Stations. Turn one on in Settings \u2192 Sources.")
        compare(none.fix, "settings")
        compare(none.tab, "sources")
        compare(none.report, false)
        compare(none.retry, false)
        const empty = ErrorText.radio("No tracks found", -32051)
        compare(empty.text, "The station found no songs. Try another track.")
        compare(empty.fix, "")
        compare(empty.report, false)
        compare(empty.retry, false)
        const yt = ErrorText.radio("No tracks found", 0)
        compare(yt.text, "The radio didn't start.")
        compare(yt.report, true)
    }

    function test_a_refused_plugin_setting() {
        compare(ErrorText.pluginSetting("url").text, "That isn't a web address. Enter one starting with https://")
        compare(ErrorText.pluginSetting("text").text, "That's too long. Shorten it.")
        compare(ErrorText.pluginSetting("secret").text, "That's too long. Shorten it.")
        verify(ErrorText.pluginSetting("select").report)
    }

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
            compare(empty.text, bare.text, c.join(" "))
        }
    }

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

    function test_sign_in_words_data() {
        const install = "Install Chromium, Chrome, Edge, Brave or Firefox"
        const again = " Press Sign in to try again."
        const disk = "The disk is full. Free some space."
        return [
            { tag: "no-browser, switch shown", code: "no-browser", b: "", d: "", legacy: false,
              text: install + ", or turn on Enable legacy YouTube login.", report: false },
            { tag: "no-browser, legacy rows shown", code: "no-browser", b: "", d: "", legacy: true,
              text: install + ".", report: false },
            { tag: "sandboxed flatpak", code: "sandboxed", b: "Chromium", d: "flatpak", legacy: false,
              text: "Chromium from Flatpak can't sign in to melo. " + install + " from your distribution.", report: false },
            { tag: "sandboxed snap", code: "sandboxed", b: "Firefox", d: "snap", legacy: false,
              text: "Firefox from Snap can't sign in to melo. " + install + " from your distribution.", report: false },
            { tag: "start-failed", code: "start-failed", b: "Chrome", d: "ENOENT", legacy: false,
              text: "Chrome didn't start: ENOENT.", report: true },
            { tag: "crashed", code: "crashed", b: "Edge", d: "", legacy: false,
              text: "Edge closed unexpectedly." + again, report: true },
            { tag: "timeout", code: "timeout", b: "Chrome", d: "", legacy: false,
              text: "Sign-in timed out." + again, report: false },
            { tag: "refused", code: "refused", b: "Chrome", d: "401", legacy: false,
              text: "YouTube didn't accept the sign-in." + again, report: true },
            { tag: "folder full", code: "folder", b: "Chrome", d: "ENOSPC", legacy: false, text: disk, report: false },
            { tag: "save full", code: "save", b: "Chrome", d: "ENOSPC", legacy: false, text: disk, report: false },
            { tag: "folder other", code: "folder", b: "Chrome", d: "not owner-only", legacy: false,
              text: "melo can't make the sign-in folder: not owner-only.", report: true },
            { tag: "save other", code: "save", b: "Chrome", d: "EACCES", legacy: false,
              text: "melo can't save the sign-in: EACCES.", report: true },
            { tag: "busy", code: "busy", b: "", d: "", legacy: false, text: "Finish or cancel the open sign-in.", report: false },
            { tag: "signout full", code: "signout", b: "", d: "ENOSPC", legacy: false, text: disk, report: false },
            { tag: "signout other", code: "signout", b: "", d: "EACCES", legacy: false, text: "Sign-out failed.", report: true },
            { tag: "reset full", code: "reset", b: "", d: "ENOSPC", legacy: false, text: disk, report: false },
            { tag: "reset other", code: "reset", b: "", d: "EACCES", legacy: false, text: "Reset failed.", report: true },
            { tag: "start-failed, no code", code: "start-failed", b: "Chrome", d: "", legacy: false,
              text: "Chrome didn't start.", report: true },
        ]
    }
    function test_sign_in_words(d) {
        const t = ErrorText.signIn(d.code, d.b, d.d, d.legacy)
        compare(t.text, d.text)
        compare(t.report, d.report)
    }
    function test_a_cancelled_or_closed_sign_in_says_nothing() {
        compare(ErrorText.signIn("cancelled", "Chrome", "", false), null)
        compare(ErrorText.signIn("closed", "Chrome", "", false), null)
    }
    function test_a_failed_start_with_no_browser_says_the_browser() {
        compare(ErrorText.signIn("start-failed", "", "EIO", false).text, "The browser didn't start: EIO.")
    }
    function test_lookup_names_the_service_that_did_not_answer() {
        compare(ErrorText.lookup("unanswered: MusicBrainz"), "MusicBrainz isn't answering. Try again later.")
        compare(ErrorText.lookup("unanswered: MusicBrainz, Deezer"), "MusicBrainz and Deezer aren't answering. Try again later.")
        compare(ErrorText.lookup("unanswered: YouTube Music, MusicBrainz, Deezer"),
                "YouTube Music, MusicBrainz and Deezer aren't answering. Try again later.")
        compare(ErrorText.lookup("No results found"), "No match found.")
    }

    function test_library_pick_words_drop_the_prefix_and_the_name() {
        compare(ErrorText.libraryPick("Jellyfin", "Error: Jellyfin: wrong user or password."), "Wrong user or password.")
        compare(ErrorText.libraryPick("Plex", "Plex: no answer"), "No answer.")
        compare(ErrorText.libraryPick("Plex", "something broke"), "something broke.")
    }
}
