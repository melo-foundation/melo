import QtQuick
import QtTest
import "../../src/qml"

TestCase {
    id: tc
    name: "SignInStore"

    QtObject {
        id: fakeSettings
        property string cookieSource: "none"
        property string cookieProfile: "Default"
        property string browser: "firefox"
        property string legacyLogin: "off"
        property var browserAccess: ({ firefox: true })
        property var ui: ({})
        function uiGet(k, f) { return k in ui ? ui[k] : f }
        function uiSet(k, v) { const m = Object.assign({}, ui); m[k] = v; ui = m }
        function setBrowserAllowed(b, on) { const m = Object.assign({}, browserAccess); m[b] = on; browserAccess = m }
    }

    QtObject {
        id: fakeSidecar
        property bool ready: true
        property var calls: []
        property var held: []
        property var status: ({})
        property var signinState: ({ state: "idle" })
        signal notified(string method, var params)
        function rpc(method, params, cb) {
            calls = calls.concat([{ m: method, p: params }])
            const auto = {
                "cookies/profiles": { profiles: ["Default", "Jazz"] },
                "profile/seeds": { seeds: [] },
                "cookies/browsers": { browsers: ["firefox"] },
                "signin/state": signinState,
                "signin/cancel": {},
            }
            if (method === "cookies/status") {
                const k = params.source === "browser" ? "browser:" + params.browser : "guest:" + params.profile
                cb({ ok: true, result: status[k] || { signedIn: false } })
            } else if (method in auto) cb({ ok: true, result: auto[method] })
            else held = held.concat([{ m: method, cb: cb }])
        }
        function answer(method, reply) {
            const i = held.findIndex((h) => h.m === method)
            const h = held[i]
            held = held.filter((x, j) => j !== i)
            h.cb(reply)
        }
    }

    QtObject {
        id: fakeWindowCtl
        property int allowed: 0
        function allowForeground() { allowed++; fakeSidecar.calls = fakeSidecar.calls.concat([{ m: "allowForeground", p: {} }]) }
        property string token: ""
        property bool hold: false
        property var waiting: null
        function activationToken(cb) { if (hold) waiting = cb; else cb(token) }
        function give(t) { const cb = waiting; waiting = null; cb(t) }
    }

    QtObject {
        id: fakePrompt
        property string asked: ""
        property var cb: null
        function confirmDialog(msg, callback) { asked = msg; cb = callback }
        property var buttons: []
        function askDialog(msg, ok, cancel, check, callback) { asked = msg; buttons = [ok, cancel]; cb = callback }
    }

    property int errorsShown: 0

    function initTestCase() {
        const g = Function("return this")()
        g.Settings = fakeSettings
        g.sidecar = fakeSidecar
        g.WindowCtl = fakeWindowCtl
        AccountStore.signinErrorChanged.connect(() => { if (AccountStore.signinError) tc.errorsShown++ })
    }

    function init() {
        fakeSettings.cookieSource = "none"
        fakeSettings.cookieProfile = "Default"
        fakeSettings.legacyLogin = "off"
        fakeSidecar.status = ({})
        fakeSidecar.signinState = ({ state: "idle" })
        fakeSidecar.notified("signin/state", { state: "idle" })
        AccountStore.signinError = null
        AccountStore.signinPending = false
        AccountStore.signinFrom = null
        wait(0)
        fakeSidecar.calls = []
        fakeSidecar.held = []
        fakePrompt.asked = ""
        fakePrompt.cb = null
        fakePrompt.buttons = []
        fakeSettings.ui = ({})
        errorsShown = 0
    }

    function called(m) { return fakeSidecar.calls.filter((c) => c.m === m) }
    function labels() { return AccountStore.signInMenuRows(fakePrompt).map((r) => r.label) }

    function test_a_reload_shows_a_sign_in_still_open() {
        fakeSidecar.signinState = { state: "waiting", profile: "Default", browser: "Chrome" }
        fakeSidecar.ready = false
        fakeSidecar.ready = true
        compare(called("signin/state").length, 1)
        compare(labels(), ["Signing in…", "Cancel"])
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
        compare(fakeSettings.cookieSource, "guest")
    }

    function test_a_failure_from_before_a_reload_is_not_shown() {
        fakeSidecar.notified("signin/state", { state: "failed", profile: "Default", code: "timeout", browser: "Chrome", detail: "" })
        compare(errorsShown, 0)
        compare(AccountStore.signinError, null)
    }

    function test_a_finished_sign_in_matches_its_profile_in_any_normal_form() {
        fakeSettings.cookieProfile = "Caf\u00e9"
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSidecar.notified("signin/state", { state: "done", profile: "Cafe\u0301", account: null })
        compare(fakeSettings.cookieSource, "guest")
    }

    function test_while_signing_in_the_menu_shows_signing_in_and_cancel() {
        compare(labels(), ["Sign in"])
        fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
        compare(labels(), ["Signing in…", "Cancel"])
        const rows = AccountStore.signInMenuRows(fakePrompt)
        verify(rows[0].inert)
        verify(rows[0].rule)
        verify(!rows[1].rule)
        rows[1].act()
        compare(called("signin/cancel").length, 1)
    }

    function test_a_finished_sign_in_switches_to_its_profile() {
        AccountStore.signIn(fakePrompt)
        compare(called("signin/start").map((c) => c.p), [{ profile: "Default" }])
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSidecar.notified("signin/state", { state: "waiting", profile: "Default", browser: "Chrome" })
        compare(fakeSettings.cookieSource, "none")
        fakeSidecar.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: { name: "Ada Lovelace" } })
        compare(fakeSettings.cookieSource, "guest")
        compare(fakeSettings.cookieProfile, "Default")
        tryVerify(() => called("cookies/profiles").length > 0)
        tryVerify(() => labels().join() === "Sign out")
    }

    function test_a_finished_sign_in_asks_about_the_library() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: { name: "Ada Lovelace" } })
        compare(fakePrompt.asked, "Add your liked songs to the Library?")
        compare(fakePrompt.buttons, ["All", "None"])
        fakePrompt.cb(true, false)
        compare(called("sources/import").map((c) => c.p), [{ sourceId: "youtube", mode: "all" }])
        compare(fakeSettings.ui["sourceAddNew.youtube:guest:Default"], "on")
    }
    function test_none_adds_nothing() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
        fakePrompt.cb(false, false)
        compare(called("sources/import").length, 0)
        compare(fakeSettings.ui["sourceAddNew.youtube:guest:Default"], "off")
        compare(fakeSettings.ui["sourceAddNew.youtube"], undefined)
    }
    function test_a_sign_in_not_switched_to_or_adopted_after_a_reload_does_not_ask() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSettings.cookieProfile = "Jazz"
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
        compare(fakePrompt.asked, "")
        fakeSidecar.signinState = { state: "waiting", profile: "Default", browser: "Chrome" }
        fakeSidecar.ready = false
        fakeSidecar.ready = true
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
        compare(fakePrompt.asked, "")
    }

    function test_a_sign_in_finished_after_a_switch_made_by_hand_does_not_switch_back() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSettings.cookieProfile = "Jazz"
        fakeSettings.cookieSource = "guest"
        fakeSidecar.notified("signin/state", { state: "done", profile: "Default", account: null })
        compare(fakeSettings.cookieSource, "guest")
        compare(fakeSettings.cookieProfile, "Jazz")
    }

    function test_the_window_may_come_forward_before_the_browser_starts() {
        AccountStore.signIn(fakePrompt)
        compare(fakeSidecar.calls.map((c) => c.m).filter((m) => m === "allowForeground" || m === "signin/start"),
                ["allowForeground", "signin/start"])
    }

    function test_the_browser_gets_the_activation_token() {
        fakeWindowCtl.token = "kwin-42"
        try { AccountStore.signIn(fakePrompt) } finally { fakeWindowCtl.token = "" }
        compare(called("signin/start").map((c) => c.p), [{ profile: "Default", activationToken: "kwin-42" }])
    }
    function test_sign_in_waits_for_the_token_and_takes_one_press() {
        fakeWindowCtl.hold = true
        try {
            AccountStore.signIn(fakePrompt)
            compare(called("signin/start").length, 0)
            verify(AccountStore.signinPending)
            AccountStore.signIn(fakePrompt)
            fakeWindowCtl.give("")
            compare(called("signin/start").map((c) => c.p), [{ profile: "Default" }])
        } finally { fakeWindowCtl.hold = false; fakeWindowCtl.waiting = null }
    }

    function test_guest_signed_in_is_true_only_for_a_signed_in_guest_profile() {
        verify(!AccountStore.guestSignedIn)
        fakeSidecar.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
        fakeSettings.cookieSource = "guest"
        tryVerify(() => AccountStore.guestSignedIn)
        fakeSettings.cookieSource = "none"
        tryVerify(() => !AccountStore.guestSignedIn)
    }

    function test_sign_out_asks_first_and_names_the_account() {
        fakeSidecar.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
        fakeSettings.cookieSource = "guest"
        tryVerify(() => labels().join() === "Sign out")
        AccountStore.signOut(fakePrompt)
        compare(fakePrompt.asked, "Sign out of Ada Lovelace?")
        compare(called("signin/signOut").length, 0)
        fakePrompt.cb(true)
        compare(called("signin/signOut").map((c) => c.p), [{ profile: "Default" }])
        fakeSidecar.calls = []
        fakeSidecar.status = ({})
        fakeSidecar.answer("signin/signOut", { ok: true, result: {} })
        verify(called("cookies/profiles").length > 0)
        verify(called("cookies/status").some((c) => c.p.profile === "Default"))
        tryVerify(() => labels().join() === "Sign in")
    }

    function test_a_failed_sign_out_shows_its_error() {
        fakeSidecar.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
        fakeSettings.cookieSource = "guest"
        tryVerify(() => labels().join() === "Sign out")
        AccountStore.signOut(fakePrompt)
        fakePrompt.cb(true)
        fakeSidecar.answer("signin/signOut", { ok: false, error: "signout: EACCES",
                                               data: { code: "signout", browser: "", detail: "EACCES" } })
        compare(AccountStore.signinError, { code: "signout", browser: "", detail: "EACCES" })
    }

    function test_sign_out_declined_does_nothing() {
        fakeSidecar.status = { "guest:Default": { signedIn: true, account: { name: "Ada Lovelace" } } }
        fakeSettings.cookieSource = "guest"
        tryVerify(() => labels().join() === "Sign out")
        AccountStore.signOut(fakePrompt)
        fakePrompt.cb(false)
        compare(called("signin/signOut").length, 0)
    }

    readonly property var noBrowser: ({ code: "no-browser", browser: "", detail: "" })
    function test_a_failed_sign_in_is_shown_once() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.notified("signin/state", { state: "failed", profile: "Default", code: "no-browser", browser: "", detail: "" })
        fakeSidecar.answer("signin/start", { ok: false, error: "no-browser", data: noBrowser })
        compare(errorsShown, 1)
        compare(AccountStore.signinError, noBrowser)
    }
    function test_a_refusal_answered_first_is_shown_once() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: false, error: "sandboxed: flatpak",
                                             data: { code: "sandboxed", browser: "Chrome", detail: "flatpak" } })
        fakeSidecar.notified("signin/state", { state: "failed", profile: "Default", code: "sandboxed", browser: "Chrome", detail: "flatpak" })
        compare(errorsShown, 1)
        compare(AccountStore.signinError, { code: "sandboxed", browser: "Chrome", detail: "flatpak" })
    }

    function test_a_busy_refusal_is_shown_from_the_answer() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: false, error: "busy", data: { code: "busy", browser: "", detail: "" } })
        compare(errorsShown, 1)
        compare(AccountStore.signinError, { code: "busy", browser: "", detail: "" })
    }

    function test_any_other_refusal_has_a_fixed_detail() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: false, error: "Invalid profile name /home/someone" })
        compare(AccountStore.signinError, { code: "start-failed", browser: "", detail: "" })
    }

    function test_a_new_sign_in_clears_the_last_error() {
        AccountStore.signIn(fakePrompt)
        fakeSidecar.answer("signin/start", { ok: true, result: { browser: "Chrome", browserPid: 7 } })
        fakeSidecar.notified("signin/state", { state: "failed", profile: "Default", code: "timeout", browser: "Chrome", detail: "" })
        verify(AccountStore.signinError)
        AccountStore.signIn(fakePrompt)
        compare(AccountStore.signinError, null)
    }

    function test_with_legacy_hidden_opening_the_menu_reads_no_browser() {
        fakeSettings.legacyLogin = "off"
        AccountStore.refresh(true)
        wait(20)
        compare(called("cookies/status").filter((c) => c.p.source === "browser"), [])
        fakeSettings.legacyLogin = "used"
        wait(20)
        fakeSidecar.calls = []
        AccountStore.refresh(true)
        wait(20)
        compare(called("cookies/status").filter((c) => c.p.source === "browser").length, 1)
    }

    function test_the_title_bar_menu_puts_sign_in_between_the_accounts_and_new_profile() {
        const c = Qt.createComponent("../../src/qml/components/AccountButton.qml")
        verify(c.status === Component.Ready, c.errorString())
        const b = c.createObject(tc, { prompt: fakePrompt })
        tryVerify(() => b.menuRows().some((r) => r.label === "Jazz"))
        const rows = b.menuRows()
        compare(rows.map((r) => r.label), ["Default", "Jazz", "No account", "Sign in", "New profile…"])
        verify(rows[3].rule)
        verify(rows[4].rule)
        rows[3].act()
        compare(called("signin/start").length, 1)
        b.destroy()
    }
}
