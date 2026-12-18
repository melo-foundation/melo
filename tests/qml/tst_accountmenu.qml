import QtQuick
import QtTest
import "../../src/qml/components/accounts.js" as Accounts

TestCase {
    name: "AccountMenu"

    readonly property var profiles: ["Default", "Jazz"]
    readonly property var browsers: ["firefox", "chromium"]
    readonly property var ada: ({ signedIn: true, account: { name: "Ada Lovelace", handle: "@ada",
                                                             photo: "https://yt3.ggpht.com/a" } })

    function list(over) {
        const o = { profiles: profiles, browsers: browsers, cookieSource: "guest",
                    cookieProfile: "Default", browser: "chromium", status: {},
                    access: { firefox: true, chromium: true } }
        for (const k in over) o[k] = over[k]
        return Accounts.entries(o)
    }
    function labels(e) { return e.map((x) => x.label) }

    function test_browsers_come_first_then_profiles_then_no_account() {
        compare(labels(list({})), ["Firefox", "Chromium", "Default", "Jazz", "No account"])
    }

    function test_exactly_one_entry_is_active() {
        const e = list({ cookieSource: "browser", browser: "chromium" })
        compare(e.filter((x) => x.active).length, 1)
        compare(e.find((x) => x.active).id, "chromium")
    }

    function test_a_signed_in_browser_says_who_it_is() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": ada } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · Ada Lovelace")
    }

    function test_a_signed_out_browser_says_so() {
        const e = list({ cookieSource: "browser", browser: "firefox", status: { "browser:firefox": { signedIn: false, account: null } } })
        compare(e.find((x) => x.id === "firefox").label, "Firefox · signed out")
    }

    function test_a_browser_not_asked_about_yet_is_just_its_name() {
        compare(list({}).find((x) => x.id === "firefox").label, "Firefox")
    }

    function test_signed_in_without_a_name_still_says_signed_in() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": { signedIn: true, account: null } } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · signed in")
    }

    function test_the_browser_in_use_stays_listed_when_detection_misses_it() {
        const e = list({ browsers: ["firefox"], cookieSource: "browser", browser: "brave" })
        const b = e.find((x) => x.id === "brave")
        verify(b)
        verify(b.active)
    }

    function test_no_account_is_always_offered() {
        const n = list({}).find((x) => x.kind === "none")
        verify(n)
        verify(!n.active)
        verify(list({ cookieSource: "none" }).find((x) => x.kind === "none").active)
    }

    function test_nothing_set_up_is_no_account_alone() {
        const e = Accounts.entries({ profiles: [], browsers: [], cookieSource: "guest",
                                     cookieProfile: "", browser: "", status: {} })
        compare(labels(e), ["No account"])
        verify(e[0].active)
    }

    function test_an_unknown_active_profile_marks_nothing() {
        const e = list({ cookieProfile: "gone" })
        compare(e.filter((x) => x.active).length, 0)
    }

    function test_the_title_bar_shows_the_account_name_when_signed_in() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": ada } })
        compare(Accounts.titleOf(e), "Ada Lovelace")
        compare(Accounts.photoOf(e), "https://yt3.ggpht.com/a")
    }

    function test_the_title_bar_falls_back_to_the_identity_name() {
        compare(Accounts.titleOf(list({ cookieProfile: "Jazz" })), "Jazz")
        compare(Accounts.titleOf(list({ cookieSource: "browser" })), "Chromium")
        compare(Accounts.photoOf(list({ cookieSource: "browser" })), "")
        compare(Accounts.titleOf(list({ cookieProfile: "gone" })), "No account")
    }

    function test_status_keys_match_the_sidecar() {
        compare(Accounts.statusKey("browser", "chromium"), "browser:chromium")
        compare(Accounts.statusKey("guest", "Jazz"), "guest:Jazz")
    }

    function test_the_browser_is_named_the_way_settings_names_it() {
        compare(Accounts.browserLabel("chromium"), "Chromium")
        compare(Accounts.browserLabel("librewolf"), "librewolf")
        compare(Accounts.browserLabel(""), "")
    }

    function fakeSettings(src, prof, br) {
        const s = { writes: [], v: { cookieSource: src, cookieProfile: prof, browser: br } }
        for (const k of ["cookieSource", "cookieProfile", "browser"])
            Object.defineProperty(s, k, { get() { return this.v[k] },
                                          set(x) { this.v[k] = x; this.writes.push(k) } })
        return s
    }
    function test_picking_a_browser_writes_the_browser_before_the_source() {
        const s = fakeSettings("guest", "Jazz", "firefox")
        Accounts.applyChoice({ kind: "browser", id: "chromium" }, s)
        compare(s.browser, "chromium")
        compare(s.cookieSource, "browser")
        compare(s.writes, ["browser", "cookieSource"])
    }
    function test_picking_a_profile_writes_the_profile_before_the_source() {
        const s = fakeSettings("browser", "Default", "chromium")
        Accounts.applyChoice({ kind: "guest", id: "Jazz" }, s)
        compare(s.writes, ["cookieProfile", "cookieSource"])
        compare(s.cookieSource, "guest")
    }
    function test_picking_what_is_already_on_writes_nothing() {
        const s = fakeSettings("guest", "Jazz", "chromium")
        Accounts.applyChoice({ kind: "guest", id: "Jazz" }, s)
        compare(s.writes, [])
    }
    function test_picking_no_account_leaves_the_rest_alone() {
        const s = fakeSettings("browser", "Jazz", "chromium")
        Accounts.applyChoice({ kind: "none", id: "none" }, s)
        compare(s.writes, ["cookieSource"])
        compare(s.browser, "chromium")
    }
    function test_an_entry_has_a_key_the_settings_select_can_hold() {
        const e = list({})
        compare(e.find((x) => x.id === "chromium").key, "browser:chromium")
        compare(e.find((x) => x.kind === "none").key, "none:none")
    }

    function fakeRpc(reply) {
        return { calls: [], rpc(m, p, cb) { this.calls.push({ m: m, p: p }); cb(reply) } }
    }
    function test_asking_about_a_browser_names_the_browser() {
        const host = fakeRpc({ ok: true, result: { signedIn: true, account: { name: "Ada" } } })
        let got = null
        Accounts.askStatus(host, "browser", "chromium", (k, st) => got = { k: k, st: st })
        compare(host.calls[0].m, "cookies/status")
        compare(host.calls[0].p, { source: "browser", browser: "chromium" })
        compare(got.k, "browser:chromium")
        verify(got.st.signedIn)
        compare(got.st.account.name, "Ada")
    }
    function test_asking_about_a_profile_names_the_profile() {
        const host = fakeRpc({ ok: true, result: { signedIn: false } })
        let got = null
        Accounts.askStatus(host, "guest", "Jazz", (k, st) => got = { k: k, st: st })
        compare(host.calls[0].p, { source: "guest", profile: "Jazz" })
        compare(got.st, { signedIn: false, account: null, unread: false })
    }
    function test_a_failed_ask_reports_nothing() {
        let called = false
        Accounts.askStatus(fakeRpc({ ok: false }), "browser", "firefox", () => called = true)
        verify(!called)
    }

    function test_a_fresh_ask_tells_the_sidecar_to_reread_the_browser() {
        const host = fakeRpc({ ok: true, result: { signedIn: false } })
        Accounts.askStatus(host, "browser", "chromium", () => {}, true)
        compare(host.calls[0].p, { source: "browser", browser: "chromium", fresh: true })
    }
    function test_a_plain_ask_uses_what_the_sidecar_holds() {
        const host = fakeRpc({ ok: true, result: { signedIn: false } })
        Accounts.askStatus(host, "browser", "chromium", () => {})
        compare(host.calls[0].p, { source: "browser", browser: "chromium" })
    }

    function test_a_browser_being_re_read_says_checking() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": ada }, checking: { "browser:chromium": true } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · checking…")
        compare(e.find((x) => x.id === "chromium").account, null)
    }
    function test_a_failed_ask_reports_its_key_to_the_failure_handler() {
        let failedKey = ""
        Accounts.askStatus(fakeRpc({ ok: false }), "browser", "firefox", () => {}, true, (k) => failedKey = k)
        compare(failedKey, "browser:firefox")
    }

    function test_a_browser_whose_keyring_said_no_is_not_called_signed_out() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": { signedIn: false, account: null, unread: true } } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · couldn't read")
        compare(e.find((x) => x.id === "chromium").account, null)
    }
    function test_an_unread_answer_is_passed_on() {
        let got = null
        Accounts.askStatus(fakeRpc({ ok: true, result: { signedIn: false, unread: true } }), "browser", "chrome",
                           (k, st) => got = st, false)
        compare(got.unread, true)
    }

    function test_a_refresh_reads_the_browser_in_use_only_when_allowed() {
        const all = { firefox: true, chromium: true }
        compare(Accounts.browsersToAsk(browsers, false, "guest", "firefox", all), [])
        compare(Accounts.browsersToAsk(browsers, false, "browser", "chromium", all), ["chromium"])
        compare(Accounts.browsersToAsk(browsers, false, "browser", "chromium", { firefox: true }), [])
        compare(Accounts.browsersToAsk(browsers, false, "browser", "chromium", {}), [])
    }
    function test_a_menu_opening_reads_exactly_the_allowed_browsers() {
        compare(Accounts.browsersToAsk(browsers, true, "guest", "firefox", { firefox: true, chromium: true }), browsers)
        compare(Accounts.browsersToAsk(browsers, true, "guest", "firefox", { chromium: true }), ["chromium"])
        compare(Accounts.browsersToAsk(browsers, true, "browser", "firefox", { firefox: false }), [])
    }

    function test_a_browser_melo_may_not_read_is_its_name_and_asks_first() {
        const e = list({ access: {}, status: { "browser:chromium": ada } })
        const c = e.find((x) => x.id === "chromium")
        compare(c.label, "Chromium")
        compare(c.account, null)
        verify(!c.allowed)
        compare(Accounts.pickStep(c), "ask")
    }
    function test_an_allowed_browser_is_used_in_one_pick() {
        const c = list({}).find((x) => x.id === "chromium")
        compare(c.label, "Chromium")
        compare(Accounts.pickStep(c), "use")
    }
    function test_the_browser_in_use_says_whose_it_is() {
        const e = list({ cookieSource: "browser", status: { "browser:chromium": ada } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · Ada Lovelace")
    }
    function test_an_allowed_browser_read_says_whose_it_is() {
        const e = list({ status: { "browser:chromium": ada } })
        compare(e.find((x) => x.id === "chromium").label, "Chromium · Ada Lovelace")
    }
    function test_the_browser_in_use_being_read_is_busy() {
        const e = list({ cookieSource: "browser", checking: { "browser:chromium": true } })
        verify(Accounts.busyOf(e))
        verify(!Accounts.busyOf(list({ cookieSource: "browser" })))
        verify(!Accounts.busyOf(list({ checking: { "browser:chromium": true } })))
        compare(list({ checking: { "browser:chromium": true } }).find((x) => x.id === "chromium").label, "Chromium · checking…")
    }
    function test_profiles_and_no_account_are_used_at_once() {
        const e = list({ access: {} })
        compare(Accounts.pickStep(e.find((x) => x.id === "Jazz")), "use")
        compare(Accounts.pickStep(e.find((x) => x.kind === "none")), "use")
    }
    function test_the_dialog_names_the_browser() {
        compare(Accounts.accessQuestion("firefox"), "Let melo read Firefox's cookies?")
        compare(Accounts.accessQuestion("chromium"), "Let melo read Chromium's cookies?")
    }
    function test_access_is_read_by_yt_dlp_name() {
        verify(Accounts.allowedIn({ chrome: true }, "Chrome"))
        verify(!Accounts.allowedIn({ chrome: false }, "chrome"))
        verify(!Accounts.allowedIn(undefined, "chrome"))
    }

    function test_with_legacy_off_no_browser_is_listed() {
        compare(labels(list({ legacy: false })), ["Default", "Jazz", "No account"])
    }
    function test_the_browser_in_use_stays_listed() {
        const e = list({ legacy: false, cookieSource: "browser", browser: "chromium" })
        compare(labels(e), ["Chromium", "Default", "Jazz", "No account"])
        verify(e[0].active)
    }
    function test_legacy_used_lists_browsers_as_before() {
        verify(Accounts.legacyShown("used"))
        verify(Accounts.legacyShown(""))
        verify(Accounts.legacyShown(undefined))
        verify(Accounts.legacyShown("on"))
        verify(!Accounts.legacyShown("off"))
        compare(labels(list({ legacy: Accounts.legacyShown("used") })), ["Firefox", "Chromium", "Default", "Jazz", "No account"])
    }
    function test_a_guest_entry_says_whether_it_is_signed_in() {
        const e = list({ status: { "guest:Jazz": ada } })
        verify(e.find((x) => x.id === "Jazz").signedIn)
        verify(!e.find((x) => x.id === "Default").signedIn)
    }

    readonly property var idle: ({ state: "idle" })
    function rows(over, signin, busy) {
        const e = list(over)
        return Accounts.signInRows({ active: Accounts.activeOf(e), signin: signin || idle, busy: !!busy })
    }
    function test_a_signed_out_profile_offers_sign_in() {
        compare(rows({}), [{ label: "Sign in", act: "signin", enabled: true }])
    }
    function test_a_signed_in_profile_offers_sign_out() {
        compare(rows({ status: { "guest:Default": ada } }), [{ label: "Sign out", act: "signout", enabled: true }])
    }
    function test_no_account_offers_sign_in() {
        compare(rows({ cookieSource: "none" }), [{ label: "Sign in", act: "signin", enabled: true }])
        compare(Accounts.signInRows({ active: null, signin: idle, busy: false }),
                [{ label: "Sign in", act: "signin", enabled: true }])
    }
    function test_a_browser_identity_offers_neither() {
        compare(rows({ cookieSource: "browser", status: { "browser:chromium": ada } }), [])
        compare(rows({ cookieSource: "browser" }), [])
    }
    function test_while_signing_in_the_menu_shows_signing_in_and_cancel() {
        const w = { state: "waiting", profile: "Default", browser: "Chrome" }
        compare(rows({}, w), [{ label: "Signing in…", act: "", enabled: false },
                              { label: "Cancel", act: "cancel", enabled: true }])
        compare(rows({ cookieSource: "browser" }, w).map((r) => r.label), ["Signing in…", "Cancel"])
    }
    function test_a_request_in_flight_disables_the_action() {
        compare(rows({}, idle, true), [{ label: "Sign in", act: "signin", enabled: false }])
    }
    function test_the_account_value_names_who_is_signed_in() {
        const w = { state: "waiting", profile: "Default", browser: "Chrome" }
        compare(Accounts.signInLabel(w, Accounts.activeOf(list({}))), "Signing in…")
        compare(Accounts.signInLabel(idle, Accounts.activeOf(list({ status: { "guest:Default": ada } }))), "Ada Lovelace")
        compare(Accounts.signInLabel(idle, Accounts.activeOf(list({ status: { "guest:Default": { signedIn: true, account: null } } }))), "Signed in")
        compare(Accounts.signInLabel(idle, Accounts.activeOf(list({}))), "Signed out")
        compare(Accounts.signInLabel(idle, null), "Signed out")
    }

    function test_each_account_has_its_own_add_new_liked_songs() {
        compare(Accounts.likedAddNewKey({ cookieSource: "guest", cookieProfile: "Jazz", browser: "chrome" }),
                "sourceAddNew.youtube:guest:Jazz")
        compare(Accounts.likedAddNewKey({ cookieSource: "browser", cookieProfile: "Jazz", browser: "firefox" }),
                "sourceAddNew.youtube:browser:firefox")
        compare(Accounts.likedAddNewKey({ cookieSource: "none", cookieProfile: "", browser: "" }), "sourceAddNew.youtube:none")
    }
}
