pragma Singleton
import QtQuick
import "accounts.js" as Accounts
import "profileseed.js" as Seed

// The accounts, held once, so the title-bar menu, the wizard's dropdown and
// the settings window's Account choice change together.
// A browser is read only once melo may read it: at start the one in use, when
// an account menu opens every allowed one (a login changes outside melo), and
// when it is picked.
QtObject {
    id: store

    property var profiles: []
    property var browsers: []
    // cookies/status answers, keyed Accounts.statusKey(kind, id)
    property var status: ({})
    // Browser reads in flight, shown as checking until they land.
    property var checking: ({})
    function settle(key) {
        if (!(key in store.checking)) return
        const c = Object.assign({}, store.checking); delete c[key]; store.checking = c
    }

    // The active guest profile is always listed: the fetched list lags a
    // switch made elsewhere by a round trip, and the sidecar makes a guest
    // profile on first use, so the one in use exists.
    readonly property var shownProfiles:
        Settings.cookieSource === "guest" && Settings.cookieProfile.length
                && store.profiles.indexOf(Settings.cookieProfile) < 0
            ? store.profiles.concat([Settings.cookieProfile]) : store.profiles

    // profiles being made from a playlist (profileseed.js), by name
    property var seeding: ({})
    readonly property var seedNotices: Seed.notices(store.seeding)
    function seedDismissed(profile) { store.seeding = Seed.without(store.seeding, profile) }
    // a playlist's tracks as the history of a new guest profile; `list` is
    // { title, playlistId, browseId } or { title, tracks }; done(error) on failure
    function createFromPlaylist(list, done) {
        if (!ready()) return
        sidecar.rpc("profile/fromPlaylist", list, (r) => {
            if (!r.ok) { if (done) done(String(r.error || "")); return }
            // its first reports can land before this answer
            if (!(r.result.profile in store.seeding))
                store.seeding = Seed.merged(store.seeding, { profile: r.result.profile, done: 0, failed: 0,
                                                              total: r.result.total, state: "seeding" })
            store.refresh(false)
        })
    }

    readonly property var access: Settings.browserAccess || ({})
    readonly property var entries: Accounts.entries({
        profiles: store.shownProfiles, browsers: store.browsers,
        cookieSource: Settings.cookieSource, cookieProfile: Settings.cookieProfile,
        browser: Settings.browser, status: store.status, checking: store.checking,
        access: store.access, seeding: store.seeding,
    })

    // a browser turned off forgets what was read from it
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
        if (kind === "browser" && !Accounts.allowedIn(store.access, id)) return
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

    // `then` runs once melo may read the browser; asked first if it may not.
    // `prompt` is the window's PromptDialog.
    function withAccess(browser, prompt, then) {
        if (Accounts.allowedIn(store.access, browser)) { then(); return }
        if (!prompt) return
        prompt.askDialog(Accounts.accessQuestion(browser), "Allow", "Cancel", "", (ok) => {
            if (ok !== true) return
            Settings.setBrowserAllowed(browser, true)
            then()
        })
    }

    // Picking an entry in any account menu: one click switches to it. A browser
    // melo may not read is asked about first; a browser picked is read afresh
    // (a login changes outside melo) and shows as checking until it answers.
    function choose(e, prompt) {
        if (e.kind !== "browser") { Accounts.applyChoice(e, Settings); return }
        store.withAccess(e.id, prompt, () => {
            Accounts.applyChoice(e, Settings)
            store.ask("browser", e.id, true)
        })
    }

    // The lists, and the identities on them. `menu`: an account menu opened,
    // which re-reads every allowed browser.
    function refresh(menu) {
        if (!ready()) return
        // checking from the first frame: the browser list is a round trip away
        if (menu) {
            const c = Object.assign({}, store.checking)
            for (const b of store.browsers)
                if (Accounts.allowedIn(store.access, b)) c[Accounts.statusKey("browser", b)] = true
            store.checking = c
        }
        sidecar.rpc("cookies/profiles", {}, (r) => {
            const list = r.ok && r.result ? r.result.profiles : null
            store.profiles = (list && list.length) ? list : []
            for (const p of store.profiles) store.ask("guest", p, false)
            // a deleted or renamed profile's count goes with it
            store.seeding = Seed.pruned(store.seeding, store.profiles)
        })
        sidecar.rpc("profile/seeds", {}, (r) => {
            for (const p of (r.ok && r.result && r.result.seeds) || []) store.seeding = Seed.merged(store.seeding, p)
        })
        sidecar.rpc("cookies/browsers", {}, (r) => {
            store.browsers = r.ok && r.result && r.result.browsers ? r.result.browsers : []
            const ask = Accounts.browsersToAsk(store.browsers, menu, Settings.cookieSource, Settings.browser, store.access)
            for (const k in store.checking)
                if (!ask.some((b) => Accounts.statusKey("browser", b) === k)
                        && k !== Accounts.statusKey("browser", Settings.browser)) store.settle(k)
            for (const b of ask) store.ask("browser", b, menu)
        })
    }

    readonly property string identity:
        Settings.cookieSource + "\u0000" + Settings.cookieProfile + "\u0000" + Settings.browser
    function followIdentity() { refresh(false); askActive(false) }
    onIdentityChanged: Qt.callLater(followIdentity)

    property Connections sidecarUp: Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onReadyChanged() { if (sidecar.ready) store.refresh(false) }
        function onNotified(method, params) {
            if (method === "profile/seedProgress") store.seeding = Seed.merged(store.seeding, params)
        }
    }
    Component.onCompleted: refresh(false)
}
