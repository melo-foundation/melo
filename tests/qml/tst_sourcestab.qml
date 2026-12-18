import QtQuick
import QtTest
import "../../src/qml/components/sourcestab.js" as ST

TestCase {
    name: "SourcesTab"

    function src(id, o) {
        return Object.assign({ id: id, name: id.toUpperCase(), capabilities: ["source"], enabled: true,
                               state: "running", error: null, held: false, checks: false }, o || {})
    }

    function test_pluginEntries() {
        const jf = (id, name, on) => ({ id: id, name: name, plugin: "jellyfin", pluginName: "Jellyfin",
                                        multiInstance: true, enabled: on })
        const out = ST.pluginEntries([jf("jellyfin.a", "Jellyfin · home", false), src("lb"),
                                      jf("jellyfin", "Attic", true), src("folder", { builtin: true })])
        compare(out.map((e) => [e.id, e.name, e.enabled, e.members.map((m) => m.id)]),
                [["jellyfin.a", "Jellyfin", true, ["jellyfin.a", "jellyfin"]], ["lb", "LB", true, ["lb"]]])
        compare(ST.pluginEntries([jf("jellyfin", "Jellyfin · 1", false)])[0].name, "Jellyfin")
    }

    function test_onlySources() {
        const rows = ST.rows([src("lb"), src("skin", { capabilities: ["ui"] }), src("dir:x")], {})
        compare(rows.map((r) => r.id), ["lb"])
    }

    function test_states() {
        compare(ST.state(src("a", { enabled: false, state: "stopped" }), {}), { value: "", error: "" })
        compare(ST.state(src("a", { state: "stopped" }), {}), { value: "Starting…", error: "" })
        compare(ST.state(src("a", { held: true, state: "stopped" }), {}), { value: "Waiting for the keyring", error: "" })
        compare(ST.state(src("a"), { a: { ok: true, account: "anna" } }), { value: "anna", error: "" })
        compare(ST.state(src("a"), { a: { ok: false, error: "Invalid token" } }), { value: "", error: "Invalid token" })
        compare(ST.state(src("jf", { name: "Jellyfin" }), { jf: { ok: false, error: "Jellyfin: no user set.", setting: "user" } }),
                { value: "", error: "No user set." })
        compare(ST.state(src("jf2", { name: "Jellyfin · 2" }), { jf2: { ok: false, error: "Jellyfin: the server did not answer (ECONNREFUSED)" } }),
                { value: "", error: "The server did not answer (ECONNREFUSED)" })
        compare(ST.state(src("p", { name: "Plex" }), { p: { ok: false, error: "Subsonic: no user set." } }),
                { value: "", error: "Subsonic: no user set." })
        const crashed = ST.state(src("a", { state: "crashed" }), {})
        compare(crashed.error, "This plugin kept crashing and was stopped.")
    }

    function test_checkedOnce() {
        const ps = [src("a", { checks: true }), src("b"), src("c", { checks: true, state: "stopped" })]
        compare(ST.toCheck(ps, {}), ["a"])
        compare(ST.toCheck(ps, { a: { ok: true } }), [])
    }

    function test_removeWhileAnotherStays() {
        const a = src("jf", { plugin: "jf", multiInstance: true }), b = src("jf.k3x9q2", { plugin: "jf", multiInstance: true })
        verify(ST.canRemove([a, b], b))
        verify(ST.canRemove([a, b], a))
        verify(!ST.canRemove([a], a))
        verify(!ST.canRemove([src("sc"), src("sc2")], src("sc")))
    }

    function test_copies() {
        const jf = (id, o) => src(id, Object.assign({ plugin: "jf", multiInstance: true, checks: true }, o || {}))
        const lb = (id, o) => src(id, Object.assign({ plugin: "lb", multiInstance: true, kind: "scrobbler",
                                                      sourceRoles: ["scrobbler"] }, o || {}))
        const ps = [jf("jf"), jf("jf.k3x9q2", { enabled: false }), src("sc"), lb("lb", { enabled: false })]
        compare(ST.copies(ps, ps[0], { jf: { ok: true, account: "anna" } }).map((r) => [r.id, r.value, r.on]),
                [["jf", "anna", true], ["jf.k3x9q2", "", false]])
        compare(ST.copies(ps, ps[3], {}), [])
        compare(ST.copies([lb("lb"), lb("lb.a", { enabled: false })].map((x) => Object.assign(x, { enabled: false })),
                          lb("lb"), {}).length, 2)
        compare(ST.copies(ps, ps[2], {}), [])
        compare(ST.addRole(ps[0]), "source")
        compare(ST.addRole(ps[3]), "scrobbler")
    }

    function dual(o) {
        return src("jf", Object.assign({ sourceRoles: ["stream", "catalogue", "scrobbler"], grants: { scrobbling: false } }, o || {}))
    }
    function test_rolesSplitTheLists() {
        const lb = src("lb", { sourceRoles: ["scrobbler"] }), sc = src("sc", { sourceRoles: ["stream"] })
        compare(ST.rows([lb, sc, dual()], {}, "source").map((r) => r.id), ["sc", "jf"])
        compare(ST.rows([lb, sc, dual()], {}, "scrobbler").map((r) => r.id), ["lb", "jf"])
        verify(ST.provides(src("x")))
        verify(!ST.scrobbles(src("x")))
        verify(ST.both(dual()))
        verify(!ST.both(lb))
    }
    function test_onAs() {
        verify(ST.onAs(dual(), "source"))
        verify(!ST.onAs(dual(), "scrobbler"))
        verify(ST.onAs(dual({ grants: { scrobbling: true, source: false } }), "scrobbler"))
        verify(!ST.onAs(dual({ grants: { scrobbling: true, source: false } }), "source"))
        verify(!ST.onAs(dual({ enabled: false }), "source"))
        verify(ST.onAs(src("lb", { sourceRoles: ["scrobbler"] }), "scrobbler"))
        compare(ST.rows([dual()], { jf: { ok: true, account: "anna" } }, "scrobbler")[0],
                { id: "jf", name: "JF", value: "", error: "", on: false })
        compare(ST.rows([dual()], { jf: { ok: true, account: "anna" } }, "source")[0].value, "anna")
    }
    function test_switched() {
        compare(ST.switched(src("sc"), "source", true), { grants: null, enabled: true })
        compare(ST.switched(src("sc"), "source", false), { grants: null, enabled: false })
        compare(ST.switched(dual({ enabled: false }), "source", true), { grants: { source: true, scrobbling: false }, enabled: true })
        compare(ST.switched(dual({ enabled: false }), "scrobbler", true), { grants: { scrobbling: true, source: false }, enabled: true })
        compare(ST.switched(dual({ grants: { scrobbling: true, source: false } }), "source", true),
                { grants: { source: true }, enabled: true })
        compare(ST.switched(dual(), "scrobbler", true), { grants: { scrobbling: true }, enabled: true })
        compare(ST.switched(dual({ grants: { scrobbling: true } }), "source", false), { grants: { source: false }, enabled: true })
        compare(ST.switched(dual({ grants: { scrobbling: true } }), "scrobbler", false), { grants: { scrobbling: false }, enabled: true })
        compare(ST.switched(dual(), "source", false), { grants: null, enabled: false })
    }
}
