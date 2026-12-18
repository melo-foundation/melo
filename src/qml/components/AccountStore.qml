pragma Singleton
import QtQuick
import "accounts.js" as Accounts
import "profileseed.js" as Seed

QtObject {
    id: store

    property var profiles: []
    property var browsers: []
    property var status: ({})
    property var checking: ({})
    function settle(key) {
        if (!(key in store.checking)) return
        const c = Object.assign({}, store.checking); delete c[key]; store.checking = c
    }

    readonly property var shownProfiles:
        Settings.cookieSource === "guest" && Settings.cookieProfile.length
                && store.profiles.indexOf(Settings.cookieProfile) < 0
            ? store.profiles.concat([Settings.cookieProfile]) : store.profiles

    property var seeding: ({})
    readonly property var seedNotices: Seed.notices(store.seeding)
    function seedDismissed(profile) { store.seeding = Seed.without(store.seeding, profile) }
    function createFromPlaylist(list, done) {
        if (!ready()) return
        sidecar.rpc("profile/fromPlaylist", list, (r) => {
            if (!r.ok) { if (done) done(String(r.error || "")); return }
            if (!(r.result.profile in store.seeding))
                store.seeding = Seed.merged(store.seeding, { profile: r.result.profile, done: 0, failed: 0,
                                                              total: r.result.total, state: "seeding" })
            store.refresh(false)
        })
    }

    readonly property var access: Settings.browserAccess || ({})
    readonly property bool legacy: Accounts.legacyShown(Settings.legacyLogin)
    onLegacyChanged: Qt.callLater(followIdentity)
    readonly property var entries: Accounts.entries({
        legacy: store.legacy,
        profiles: store.shownProfiles, browsers: store.browsers,
        cookieSource: Settings.cookieSource, cookieProfile: Settings.cookieProfile,
        browser: Settings.browser, status: store.status, checking: store.checking,
        access: store.access, seeding: store.seeding,
    })

    onAccessChanged: {
        const st = Object.assign({}, store.status)
        let dropped = false
        for (const k in st)
            if (k.indexOf("browser:") === 0 && !Accounts.allowedIn(store.access, k.slice(8))) { delete st[k]; dropped = true }
        if (dropped) store.status = st
    }

    function ready() { return typeof sidecar !== "undefined" && sidecar && sidecar.ready }

    function ask(kind, id, fresh, done) {
        if (!ready()) return
        if (kind === "browser" && (!store.legacy || !Accounts.allowedIn(store.access, id))) return
        const key = Accounts.statusKey(kind, id)
        if (fresh && kind === "browser") {
            const c = Object.assign({}, store.checking); c[key] = true; store.checking = c
        }
        Accounts.askStatus(sidecar, kind, id, (k, st) => {
            const next = Object.assign({}, store.status)
            next[k] = st
            store.status = next
            store.settle(k)
            if (done) done()
        }, fresh, (k) => store.settle(k))
    }
    function askActive(fresh) {
        if (Settings.cookieSource === "browser") ask("browser", Settings.browser, fresh)
        else if (Settings.cookieSource === "guest") ask("guest", Settings.cookieProfile, fresh)
    }

    function withAccess(browser, prompt, then) {
        if (Accounts.allowedIn(store.access, browser)) { then(); return }
        if (!prompt) return
        prompt.askDialog(Accounts.accessQuestion(browser), "Allow", "Cancel", "", (ok) => {
            if (ok !== true) return
            Settings.setBrowserAllowed(browser, true)
            then()
        })
    }

    function choose(e, prompt) {
        if (e.kind !== "browser") { Accounts.applyChoice(e, Settings); return }
        store.withAccess(e.id, prompt, () => {
            Accounts.applyChoice(e, Settings)
            store.ask("browser", e.id, true)
        })
    }

    function refresh(menu) {
        if (!ready()) return
        if (menu && store.legacy) {
            const c = Object.assign({}, store.checking)
            for (const b of store.browsers)
                if (Accounts.allowedIn(store.access, b)) c[Accounts.statusKey("browser", b)] = true
            store.checking = c
        }
        sidecar.rpc("cookies/profiles", {}, (r) => {
            const list = r.ok && r.result ? r.result.profiles : null
            store.profiles = (list && list.length) ? list : []
            for (const p of store.profiles) store.ask("guest", p, false)
            store.seeding = Seed.pruned(store.seeding, store.profiles)
        })
        sidecar.rpc("profile/seeds", {}, (r) => {
            for (const p of (r.ok && r.result && r.result.seeds) || []) store.seeding = Seed.merged(store.seeding, p)
        })
        if (!store.legacy) {
            for (const k in store.checking) if (k.indexOf("browser:") === 0) store.settle(k)
            return
        }
        sidecar.rpc("cookies/browsers", {}, (r) => {
            store.browsers = r.ok && r.result && r.result.browsers ? r.result.browsers : []
            const ask = Accounts.browsersToAsk(store.browsers, menu, Settings.cookieSource, Settings.browser, store.access)
            for (const k in store.checking)
                if (!ask.some((b) => Accounts.statusKey("browser", b) === k)
                        && k !== Accounts.statusKey("browser", Settings.browser)) store.settle(k)
            for (const b of ask) store.ask("browser", b, menu)
        })
    }

    property var signin: ({ state: "idle" })
    property var signinError: null
    property bool signinPending: false
    property var signinFrom: null
    property var pluginSignIns: []
    readonly property var signInServices: Accounts.signInServices(store.entries, store.pluginSignIns)
    function createParams(name, picks) { return Accounts.createParams(name, picks) }
    function withSignInServices(then) {
        if (!ready()) { then(store.signInServices); return }
        sidecar.rpc("cookies/signInSources", {}, (r) => {
            store.pluginSignIns = r.ok && r.result && r.result.services ? r.result.services : []
            then(store.signInServices)
        })
    }

    readonly property bool guestSignedIn: {
        const a = Accounts.activeOf(store.entries)
        return a !== null && a.kind === "guest" && a.signedIn === true
    }
    readonly property var signInRows: Accounts.signInRows({
        active: Accounts.activeOf(store.entries), signin: store.signin, busy: store.signinPending })

    function signInMenuRows(prompt) {
        return store.signInRows.map((r, i) => ({
            label: r.label, rule: i === 0, inert: !r.enabled,
            act: () => r.act === "signin" ? store.signIn(prompt)
                     : r.act === "cancel" ? store.cancelSignIn()
                     : r.act === "signout" ? store.signOut(prompt) : undefined,
        }))
    }

    function refusalOf(r, code, detail) {
        return r.data && r.data.code ? { code: String(r.data.code), browser: String(r.data.browser || ""),
                                         detail: String(r.data.detail || "") }
                                     : { code: code, browser: "", detail: detail }
    }

    function signIn(prompt) {
        if (!ready() || store.signinPending) return
        const profile = Settings.cookieProfile
        const before = store.signinFrom
        const from = { profile: profile, source: Settings.cookieSource, current: profile, prompt: prompt || null }
        store.signinError = null
        store.signinPending = true
        store.signinFrom = from
        const ctl = typeof WindowCtl !== "undefined" && WindowCtl ? WindowCtl : null
        if (ctl && typeof ctl.allowForeground === "function") ctl.allowForeground()
        const start = (token) => {
            const p = { profile: profile }
            if (token) p.activationToken = String(token)
            sidecar.rpc("signin/start", p, (r) => {
                store.signinPending = false
                if (r.ok) return
                const e = store.refusalOf(r, "start-failed", "")
                if (e.code === "busy") { store.signinFrom = before; store.signinError = e; return }
                if (store.signinFrom !== from) return
                store.signinFrom = null
                store.signinError = e
            })
        }
        if (ctl && typeof ctl.activationToken === "function") ctl.activationToken(start)
        else start("")
    }
    function cancelSignIn() {
        if (ready()) sidecar.rpc("signin/cancel", {}, () => {})
    }
    function signOut(prompt) {
        if (!ready() || !prompt) return
        const a = Accounts.activeOf(store.entries)
        if (!a || a.kind !== "guest") return
        const profile = a.id
        const name = a.account && a.account.name ? a.account.name : a.name
        prompt.confirmDialog("Sign out of " + name + "?", (ok) => {
            if (ok !== true || !ready()) return
            store.signinError = null
            store.signinPending = true
            sidecar.rpc("signin/signOut", { profile: profile }, (r) => {
                store.signinPending = false
                if (!r.ok) store.signinError = store.refusalOf(r, "signout", "error")
                store.refresh(false)
                store.askActive(true)
            })
        })
    }
    function sameProfile(a, b) {
        return String(a || "").normalize("NFC") === String(b || "").normalize("NFC")
    }
    function followSignIn(s) {
        store.signin = s || { state: "idle" }
        const st = store.signin.state
        if (st === "waiting") {
            if (!store.signinFrom)
                store.signinFrom = { profile: store.signin.profile, source: Settings.cookieSource,
                                     current: Settings.cookieProfile }
            return
        }
        const from = store.signinFrom
        store.signinFrom = null
        if (!from) return
        if (st === "failed")
            store.signinError = { code: store.signin.code, browser: store.signin.browser || "", detail: store.signin.detail || "" }
        if (st !== "done") return
        const switched = store.sameProfile(from.profile, store.signin.profile)
                && Settings.cookieSource === from.source && Settings.cookieProfile === from.current
        if (switched) Accounts.applyChoice({ kind: "guest", id: from.profile }, Settings)
        store.refresh(false)
        if (switched && from.prompt) store.askLibrary(from.prompt)
    }
    function askLibrary(prompt) {
        if (typeof prompt.askDialog !== "function") return
        prompt.askDialog("Add your liked songs to the Library?", "All", "None", "", (ok) => {
            Settings.uiSet(Accounts.likedAddNewKey(Settings), ok === true ? "on" : "off")
            if (ok === true && ready()) sidecar.rpc("sources/import", { sourceId: "youtube", mode: "all" }, () => {})
        })
    }
    function askSignIn() {
        if (ready()) sidecar.rpc("signin/state", {}, (r) => { if (r.ok && r.result && r.result.state) store.followSignIn(r.result) })
    }

    readonly property string identity:
        Settings.cookieSource + "\u0000" + Settings.cookieProfile + "\u0000" + Settings.browser
    function followIdentity() { refresh(false); askActive(false) }
    onIdentityChanged: Qt.callLater(followIdentity)

    property Connections sidecarUp: Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onReadyChanged() { if (sidecar.ready) { store.refresh(false); store.askSignIn() } }
        function onNotified(method, params) {
            if (method === "profile/seedProgress") store.seeding = Seed.merged(store.seeding, params)
            else if (method === "signin/state") store.followSignIn(params)
        }
    }
    Component.onCompleted: { refresh(false); askSignIn() }
}
