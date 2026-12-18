import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/report.js" as Report
import "../../src/qml/components/playfail.js" as PlayFail
import "../../src/qml/components/errortext.js" as ErrorText

Item {
    id: root
    width: 520; height: 420
    readonly property string browserWall: "YouTube is blocking playback from your network, even with your browser's account. Use yt-dlp nightly."

    Item { id: tall; anchors.fill: parent
        PlayFailDialog { id: dlg; reason: "YouTube is blocking guest playback from your network. Use your browser's YouTube account." }
    }
    Item { id: short; width: 520; height: 64
        PlayFailDialog { id: mini; reason: "YouTube is blocking guest playback from your network. Use your browser's YouTube account." }
    }
    Item { width: 520; height: 420
        PlayFailDialog { id: walled; legacy: false; cause: fakePlayer.cause; reason: root.signInReason
                         busy: failSignIn.busy
                         onAnswered: (a) => { if (a === "signin") failSignIn.start(fakePrompt) } }
    }
    readonly property string guestReason: "YouTube is blocking guest playback from your network. Use your browser's YouTube account."
    readonly property string signInReason: "YouTube is blocking guest playback from your network. Sign in to YouTube."
    readonly property string ageRefused: "YouTube won't play this age-restricted video for your account. Confirm your age on YouTube, then try again."
    readonly property string ageRaw: "Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies."
    FailSignIn { id: failSignIn; player: fakePlayer; failCause: fakePlayer.cause; failTrack: fakePlayer.track }
    SignalSpy { id: signInFailures; target: failSignIn; signalName: "failed" }

    QtObject {
        id: fakePlayer
        property string cause: "guestWall"
        property string track: "trackA"
        property var calls: []
        function answerFailure(a) {
            calls = calls.concat([{ a: a, source: fakeSettings.cookieSource, profile: fakeSettings.cookieProfile }])
            cause = ""
        }
    }
    QtObject {
        id: fakeSettings
        property string cookieSource: "none"
        property string cookieProfile: "Default"
        property string browser: "firefox"
        property string legacyLogin: "off"
        property var browserAccess: ({})
    }
    QtObject {
        id: fakeSidecar
        property bool ready: true
        property var calls: []
        property var held: []
        signal notified(string method, var params)
        function rpc(method, params, cb) {
            calls = calls.concat([method])
            const auto = { "cookies/profiles": { profiles: ["Default"] }, "profile/seeds": { seeds: [] },
                           "cookies/browsers": { browsers: [] }, "signin/state": { state: "idle" }, "signin/cancel": {} }
            if (method === "cookies/status") cb({ ok: true, result: { signedIn: false } })
            else if (method in auto) cb({ ok: true, result: auto[method] })
            else held = held.concat([{ m: method, cb: cb }])
        }
        function answer(method, reply) {
            const i = held.findIndex((h) => h.m === method)
            const h = held[i]
            held = held.filter((x, j) => j !== i)
            h.cb(reply)
        }
    }
    QtObject { id: fakePrompt; function confirmDialog(msg, cb) { cb(true) } }

    SignalSpy { id: answers; target: dlg; signalName: "answered" }
    SignalSpy { id: miniAnswers; target: mini; signalName: "answered" }

    TestCase {
        name: "PlayFailDialog"
        when: windowShown

        function initTestCase() {
            const g = Function("return this")()
            g.Settings = fakeSettings
            g.sidecar = fakeSidecar
            failSignIn.store = AccountStore
        }

        function init() {
            fakeSidecar.notified("signin/state", { state: "idle" })
            AccountStore.signinError = null; AccountStore.signinPending = false; AccountStore.signinFrom = null
            wait(0)
            fakeSidecar.calls = []; fakeSidecar.held = []
            fakeSettings.cookieSource = "none"; fakeSettings.cookieProfile = "Default"
            fakePlayer.cause = "guestWall"; fakePlayer.track = "trackA"; fakePlayer.calls = []
            walled.shown = false; signInFailures.clear()
            dlg.legacy = true; dlg.signedIn = false
            answers.clear(); miniAnswers.clear(); dlg.shown = false; mini.shown = false
            dlg.choices = []; dlg.busy = false; dlg.stale = false; dlg.nightly = false
            dlg.source = ""; dlg.sourceName = ""
            dlg.reason = "YouTube is blocking guest playback from your network. Use your browser's YouTube account."
        }

        function buttons(d) {
            const out = []
            for (const a of d.actions) {
                const b = findChild(d, "playFail_" + a)
                if (b && b.visible) out.push({ action: a, label: b.label, accent: b.accent, item: b })
            }
            return out
        }

        function test_buttons_per_cause_data() {
            const browser = root.browserWall
            const onNightly = "YouTube is blocking playback from your network, even with your browser's account."
            const signedOut = "YouTube is blocking playback from your network, and your browser isn't signed in to YouTube. Sign in there, then try again."
            return [
                { tag: "guest wall", cause: "guestWall", reason: "YouTube is blocking guest playback from your network. Use your browser's YouTube account.", text: "YouTube is blocking guest playback from your network. Use your browser's YouTube account.",
                  labels: ["Use browser account", "Try again", "Skip"] },
                { tag: "browser wall", cause: "browserWall", reason: browser, text: browser,
                  labels: ["Use yt-dlp nightly", "Try again", "Skip"] },
                { tag: "browser wall on nightly", cause: "browserWall", reason: onNightly, text: onNightly,
                  labels: ["Try again", "Skip"] },
                { tag: "browser signed out", cause: "browserWall", reason: signedOut, text: signedOut,
                  labels: ["Try again", "Skip"] },
                { tag: "dropped", cause: "dropped", reason: "There was a problem with playback.",
                  text: "The connection to YouTube dropped. Try again.", labels: ["Try again", "Skip"] },
                { tag: "network", cause: "network", reason: "timeout",
                  text: "YouTube didn't answer. Check your connection and try again.", labels: ["Try again", "Skip"] },
                { tag: "unavailable", cause: "other", reason: "Video unavailable. This video is private",
                  text: "YouTube says this video is unavailable.",
                  labels: ["Skip", "Try again"] },
                { tag: "region", cause: "region", reason: "The uploader has not made this video available in your country",
                  text: "This video isn't available in your country.", labels: ["Skip"] },
                { tag: "region from yt-dlp's line", cause: "other",
                  reason: "This video is not available from your location due to geo restriction",
                  text: "This video isn't available in your country.", labels: ["Skip"] },
                { tag: "no yt-dlp", cause: "other", reason: "yt-dlp could not be downloaded; check the connection and try again",
                  text: "yt-dlp didn't download. Check your connection and try again.",
                  labels: ["Try again", "Skip"] },
                { tag: "offline", cause: "other", reason: "getaddrinfo ENOTFOUND www.youtube.com",
                  text: "YouTube didn't answer. Check your connection and try again.", labels: ["Try again", "Skip"] },
                { tag: "server error", cause: "other", reason: "ERROR: Unable to download webpage: HTTP Error 503: Service Unavailable",
                  text: "YouTube had a problem. Try again.", labels: ["Try again", "Skip"] },
                { tag: "age restricted", cause: "ageRestricted", reason: "This video is age-restricted. Use your browser's YouTube account.",
                  text: "This video is age-restricted. Use your browser's YouTube account.", labels: ["Use browser account", "Skip"] },
                { tag: "age refused to the account", cause: "ageRefused", reason: root.ageRefused,
                  text: root.ageRefused, labels: ["Try again", "Skip"] },
                { tag: "age from yt-dlp's line", cause: "other", reason: root.ageRaw,
                  text: "This video is age-restricted.", labels: ["Skip"] },
                { tag: "unknown", cause: "other", reason: "Unexpected token < in JSON at position 0",
                  text: "This track didn't load.", labels: ["Try again", "Skip", "Report…"] },
            ]
        }
        function test_buttons_per_cause(data) {
            dlg.cause = data.cause; dlg.reason = data.reason; dlg.shown = true
            waitForRendering(dlg)
            verify(dlg.visible)
            verify(!dlg.compact)
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), data.labels)
            compare(bs.map(b => b.accent), data.labels.map((l, i) => i === 0))
            compare(findChild(dlg, "playFailReason").text, data.text)
        }

        function test_a_walled_guest_is_offered_sign_in_when_legacy_is_off() {
            dlg.legacy = false
            dlg.cause = "guestWall"; dlg.choices = ["firefox", "chrome"]; dlg.shown = true
            dlg.reason = root.signInReason
            waitForRendering(dlg)
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), ["Sign in", "Try again", "Skip"])
            compare(findChild(dlg, "playFailReason").text, root.signInReason)
            mouseClick(bs[0].item)
            compare(answers.signalArguments[0][0], "signin")
            dlg.reason = "YouTube is blocking playback without an account from your network. Sign in to YouTube."
            compare(findChild(dlg, "playFailReason").text, "YouTube is blocking playback without an account from your network. Sign in to YouTube.")
            dlg.busy = true
            waitForRendering(dlg)
            compare(buttons(dlg)[0].label, "Signing in…")
            verify(!buttons(dlg)[0].item.enabled)
        }

        function test_the_wall_line_is_never_rewritten() {
            const browserLine = "YouTube is blocking guest playback from your network. Use your browser's YouTube account."
            for (const legacy of [true, false]) {
                dlg.legacy = legacy; dlg.cause = "guestWall"; dlg.reason = browserLine; dlg.shown = true
                waitForRendering(dlg)
                compare(findChild(dlg, "playFailReason").text, browserLine, "legacy " + legacy)
                dlg.reason = root.signInReason
                compare(findChild(dlg, "playFailReason").text, root.signInReason, "legacy " + legacy)
            }
            compare(PlayFail.messageFor("guestWall", browserLine, false, "youtube", "YouTube"), browserLine)
            compare(ErrorText.play("guestWall", browserLine, false, false, "youtube", "YouTube", false).text, browserLine)
        }

        function test_a_signed_in_guest_is_never_offered_sign_in() {
            dlg.legacy = false; dlg.signedIn = true
            dlg.cause = "guestWall"; dlg.reason = "YouTube is blocking playback from your network."; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Try again", "Skip"])
            compare(findChild(dlg, "playFailReason").text, "YouTube is blocking playback from your network.")
            dlg.legacy = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Use browser account", "Try again", "Skip"])
            compare(PlayFail.actionsFor("guestWall", [], "x", false, false, "youtube", "YouTube", false, true), ["retry", "skip"])
            compare(PlayFail.actionsFor("guestWall", [], "x", false, false, "youtube", "YouTube", false, false), ["signin", "retry", "skip"])
        }

        function test_an_age_restricted_video_offers_sign_in() {
            dlg.legacy = false
            dlg.cause = "ageRestricted"; dlg.reason = "This video is age-restricted. Sign in to YouTube."; dlg.shown = true
            waitForRendering(dlg)
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), ["Sign in", "Skip"])
            compare(findChild(dlg, "playFailReason").text, "This video is age-restricted. Sign in to YouTube.")
            mouseClick(bs[0].item)
            compare(answers.signalArguments[0][0], "signin")
            dlg.signedIn = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Try again", "Skip"])
            compare(PlayFail.actionsFor("ageRestricted", ["firefox", "chrome"], "x", false, false, "youtube", "YouTube", true, false),
                    ["browser:firefox", "browser:chrome", "skip"])
        }

        function test_legacy_users_are_still_offered_use_browser_account() {
            dlg.cause = "guestWall"; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Use browser account", "Try again", "Skip"])
            compare(findChild(dlg, "playFailReason").text, "YouTube is blocking guest playback from your network. Use your browser's YouTube account.")
            dlg.choices = ["firefox", "chrome"]
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Firefox", "Chrome", "Skip"])
        }

        function test_a_finished_sign_in_retries_the_track() {
            walled.shown = true
            waitForRendering(walled)
            mouseClick(findChild(walled, "playFail_signin"))
            compare(fakeSidecar.calls.filter((m) => m === "signin/start").length, 1)
            fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
            fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
            waitForRendering(walled)
            compare(buttons(walled).map(b => b.label), ["Signing in…", "Try again", "Skip"])
            compare(fakePlayer.calls, [])
            fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
            tryVerify(() => fakePlayer.calls.length === 1)
            compare(fakePlayer.calls[0], { a: "retry", source: "guest", profile: "Default" })
            verify(!failSignIn.busy)
            compare(signInFailures.count, 0)
        }

        function test_a_finished_sign_in_leaves_a_newer_track_alone() {
            walled.shown = true
            waitForRendering(walled)
            mouseClick(findChild(walled, "playFail_signin"))
            fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
            fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
            fakePlayer.track = "trackB"
            fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
            wait(50)
            compare(fakePlayer.calls, [])
            verify(!failSignIn.busy)
        }

        function test_a_finished_sign_in_leaves_a_dismissed_failure_alone() {
            walled.shown = true
            waitForRendering(walled)
            mouseClick(findChild(walled, "playFail_signin"))
            fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
            fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
            fakePlayer.cause = ""; fakePlayer.track = ""
            fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
            wait(50)
            compare(fakePlayer.calls, [])
        }

        function test_a_cancelled_sign_in_leaves_the_dialog() {
            walled.shown = true
            waitForRendering(walled)
            mouseClick(findChild(walled, "playFail_signin"))
            fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
            fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
            fakeSidecar.notified("signin/state", { state: "cancelled", profile: "Default" })
            wait(50)
            compare(fakePlayer.calls, [])
            verify(walled.visible)
            compare(buttons(walled).map(b => b.label), ["Sign in", "Try again", "Skip"])
            compare(signInFailures.count, 0)
            mouseClick(findChild(walled, "playFail_signin"))
            fakeSidecar.answer("signin/start", { ok: false, error: "start-failed: ENOENT",
                                                 data: { code: "start-failed", browser: "Chrome", detail: "ENOENT" } })
            tryCompare(signInFailures, "count", 1)
            compare(signInFailures.signalArguments[0][0], { code: "start-failed", browser: "Chrome", detail: "ENOENT" })
            compare(fakePlayer.calls, [])
            verify(walled.visible)
            compare(buttons(walled)[0].label, "Sign in")
            fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
            wait(50)
            compare(fakePlayer.calls, [])
        }

        function test_report_only_for_an_unknown_cause() {
            for (const c of [["guestWall", "x"], ["browserWall", "x"], ["dropped", ""], ["network", ""], ["region", ""],
                             ["other", "Video unavailable"], ["other", "timed out"],
                             ["other", "yt-dlp could not be downloaded"]])
                verify(PlayFail.actionsFor(c[0], [], c[1], false).indexOf("report") < 0, c.join(" "))
            verify(PlayFail.actionsFor("other", [], "something new", false).indexOf("report") >= 0)
        }

        function test_a_stale_ytdlp_offers_the_update() {
            dlg.cause = "other"; dlg.reason = "Requested format is not available"; dlg.stale = true; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Use yt-dlp nightly", "Try again", "Skip"])
            compare(findChild(dlg, "playFailReason").text, "yt-dlp is out of date.")
        }

        function test_a_region_lock_never_offers_the_update() {
            dlg.cause = "region"; dlg.reason = "The uploader has not made this video available in your country"
            dlg.stale = true; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Skip"])
            compare(findChild(dlg, "playFailReason").text, "This video isn't available in your country.")
        }

        function test_on_nightly_there_is_no_switch_to_offer() {
            dlg.nightly = true
            dlg.cause = "other"; dlg.reason = "Requested format is not available"; dlg.stale = true; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Try again", "Skip"])
            dlg.cause = "browserWall"; dlg.reason = root.browserWall
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Try again", "Skip"])
            dlg.nightly = false
        }

        function test_each_button_answers_its_action() {
            dlg.cause = "guestWall"; dlg.shown = true
            waitForRendering(dlg)
            const bs = buttons(dlg)
            for (const b of bs) mouseClick(b.item)
            compare(answers.count, 3)
            compare([0, 1, 2].map(i => answers.signalArguments[i][0]), ["browser", "retry", "skip"])
        }

        function test_report_answers_report() {
            dlg.cause = "other"; dlg.reason = "something new"; dlg.shown = true
            waitForRendering(dlg)
            mouseClick(buttons(dlg)[2].item)
            compare(answers.signalArguments[0][0], "report")
        }

        function test_report_url_names_only_the_cause() {
            compare(Report.issueUrl("playback", "network"),
                    "https://github.com/melo-foundation/melo/issues/new?template=bug_report.yml"
                    + "&title=Playback%20problem%20(network)")
        }

        function test_several_signed_in_browsers_are_a_choice() {
            dlg.cause = "guestWall"; dlg.choices = ["firefox", "chrome"]; dlg.shown = true
            waitForRendering(dlg)
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), ["Firefox", "Chrome", "Skip"])
            mouseClick(bs[1].item)
            compare(answers.signalArguments[0][0], "browser:chrome")
        }

        function test_one_browser_is_no_choice() {
            dlg.cause = "guestWall"; dlg.choices = ["chrome"]; dlg.shown = true
            waitForRendering(dlg)
            compare(buttons(dlg).map(b => b.label), ["Use browser account", "Try again", "Skip"])
        }

        function test_checking_takes_only_skip_and_report() {
            dlg.cause = "guestWall"; dlg.busy = true; dlg.shown = true
            waitForRendering(dlg)
            const bs = buttons(dlg)
            compare(bs[0].label, "Checking…")
            for (const b of bs) mouseClick(b.item)
            keyClick(Qt.Key_Return)
            compare(answers.count, 1)
            compare(answers.signalArguments[0][0], "skip")
        }

        function test_escape_dismisses_and_enter_takes_the_first() {
            dlg.cause = "browserWall"; dlg.reason = root.browserWall; dlg.shown = true
            waitForRendering(dlg)
            keyClick(Qt.Key_Escape)
            keyClick(Qt.Key_Return)
            compare(answers.count, 2)
            compare(answers.signalArguments[0][0], "dismiss")
            compare(answers.signalArguments[1][0], "update")
        }

        function test_hidden_without_a_cause_or_when_another_window_has_it() {
            dlg.cause = ""; dlg.shown = true
            verify(!dlg.visible)
            dlg.cause = "other"; dlg.shown = false
            verify(!dlg.visible)
        }

        function test_a_plugin_source_shows_its_own_line() {
            dlg.cause = "other"; dlg.source = "wt"; dlg.sourceName = "weebtube"
            dlg.reason = "weebtube: your pass expired — reload the episode in weebtube.cc"
            dlg.shown = true
            waitForRendering(dlg)
            compare(findChild(dlg, "playFailReason").text,
                    "weebtube: your pass expired — reload the episode in weebtube.cc")
            compare(buttons(dlg).map(b => b.label), ["Try again", "Skip"])
            verify(findChild(dlg, "playFailReason").text.indexOf("YouTube") < 0)
        }

        function test_a_disabled_plugin_offers_set_up_and_skip() {
            dlg.cause = "pluginUnavailable"; dlg.source = "soundcloud"; dlg.sourceName = "SoundCloud"
            dlg.reason = "SoundCloud is turned off. Turn it on in Settings → Sources."
            dlg.shown = true
            waitForRendering(dlg)
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), ["Set up", "Skip"])
            mouseClick(bs[0].item)
            compare(answers.count, 1)
            compare(answers.signalArguments[0][0], "setup")
        }

        function test_a_source_not_set_up_offers_set_up_and_skip() {
            dlg.cause = "pluginSetup"; dlg.source = "jellyfin"; dlg.sourceName = "Jellyfin"
            dlg.reason = "Jellyfin: no server set."
            dlg.shown = true
            waitForRendering(dlg)
            compare(findChild(dlg, "playFailReason").text, "Jellyfin: no server set.")
            const bs = buttons(dlg)
            compare(bs.map(b => b.label), ["Set up", "Skip"])
            mouseClick(bs[0].item)
            compare(answers.signalArguments[answers.count - 1][0], "setup")
        }

        function test_one_row_in_the_mini_player() {
            mini.cause = "browserWall"; mini.reason = root.browserWall; mini.shown = true
            waitForRendering(mini)
            verify(mini.compact)
            const bs = buttons(mini)
            compare(bs.map(b => b.label), ["Use yt-dlp nightly", "Try again", "Skip"])
            for (const b of bs) {
                const p = b.item.mapToItem(short, 0, 0)
                verify(p.y >= 0 && p.y + b.item.height <= short.height, b.label + " inside the bar")
            }
            mouseClick(bs[2].item)
            compare(miniAnswers.signalArguments[0][0], "skip")
        }
    }
}
