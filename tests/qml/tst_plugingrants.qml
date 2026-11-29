pragma ComponentBehavior: Bound
import QtQuick
import QtTest
import "../../src/qml/components/plugingrants.js" as PG

// Grant writes from the Plugins tab, where one click can undo another:
//  1. An object rebuilt from a row is stale until pluginsChanged returns and
//     writes back fields the user did not touch, so each patch carries one key.
//  2. The Repeater's model is a JS array, so any plugin's refresh recreates
//     every delegate and wipes row-local in-flight state; test_z_ pins that,
//     and the grant path keeps none.
//
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml
Item {
    id: root

    // shaped like sidecar PluginInfo, trimmed to what the grant rows read
    function plugin(id, grants) {
        return { id: id, name: id, capabilities: ["ui"],
                 permissions: { rawNetwork: true, intercept: ["play", "seek"] },
                 // The sidecar's permissionWarnings copy verbatim, so a
                 // reworded warning cannot drift from the fixture and silently
                 // show nothing.
                 warnings: ["Runs code inside melo, and can reach the network from its own interface.",
                            "Network access is not limited to the sites it lists.",
                            "Handles play instead of melo."],
                 grants: grants }
    }

    // the Plugins tab's own model shape: a plain JS array, reassigned wholesale
    // on every pluginsChanged
    property var pluginList: [plugin("a", { ui: false, rawNetwork: false, intercept: [] }),
                              plugin("b", { ui: false, rawNetwork: false, intercept: [] })]
    property int rowBuilds: 0
    Repeater {
        id: rows
        model: root.pluginList
        Item {
            required property var modelData
            Component.onCompleted: root.rowBuilds++
        }
    }

    // A plugin that declares two browser-storage sites and one intercept, fed
    // through a Repeater exactly as the Plugins tab feeds PluginInfo. The grant
    // and permission arrays reach the delegate as V4Sequence (Array.isArray is
    // false); the delegate runs the real PG functions against that modelData and
    // publishes what they return.
    // Browser storage is granted by enabling the plugin (⚠ on its own row), so it
    // produces no grant row here; only the intercept does.
    property var seqPlugin: ({
        id: "seq", name: "seq", capabilities: ["source"],
        permissions: { network: ["soundcloud.com", "bandcamp.com"],
                       intercept: ["play"],
                       browserStorage: ["soundcloud.com", "bandcamp.com"] },
        warnings: ["Reads your browser's cookies and storage for soundcloud.com, bandcamp.com."],
        grants: { ui: false, rawNetwork: false, intercept: ["play"],
                  browserStorage: ["soundcloud.com", "bandcamp.com"],
                  storageSeen: ["soundcloud.com", "bandcamp.com"] },
        storageRead: {} })
    Repeater {
        id: seqRows
        model: [root.seqPlugin]
        Item {
            required property var modelData
            // the live runtime condition, not a plain-object stand-in for it
            readonly property bool nestedIsNativeArray: Array.isArray(modelData.permissions.browserStorage)
            readonly property int bsRowCount: PG.rows(modelData).filter(function (r) { return r.kind === "browserStorage" }).length
            readonly property var allActions: PG.rows(modelData).map(function (r) { return r.action })
            readonly property int interceptRowCount: PG.rows(modelData).filter(function (r) { return r.kind === "intercept" }).length
            readonly property bool playChecked: PG.checked(modelData, "intercept", "play")
        }
    }

    TestCase {
        name: "PluginGrants"

        function keys(o) {
            const ks = []
            for (const k in o) ks.push(k)
            ks.sort()
            return ks
        }

        // A ui click must not carry rawNetwork/intercept: those values are the
        // ones a concurrent click has already moved on the server.
        function test_a_ui_patch_is_one_key() {
            const p = root.plugin("a", { ui: false, rawNetwork: true, intercept: ["play"] })
            compare(keys(PG.patch(p, "ui", true)), ["ui"])
            compare(PG.patch(p, "ui", true).ui, true)
            compare(PG.patch(p, "ui", false).ui, false)
        }

        function test_b_rawnetwork_patch_is_one_key() {
            const p = root.plugin("a", { ui: true, rawNetwork: false, intercept: ["play"] })
            compare(keys(PG.patch(p, "rawNetwork", true)), ["rawNetwork"])
            compare(PG.patch(p, "rawNetwork", true).rawNetwork, true)
            compare(PG.patch(p, "rawNetwork", false).rawNetwork, false)
        }

        // The server replaces the intercept array wholesale, so this one patch
        // IS a list — but only this plugin's list plus/minus this click.
        function test_c_intercept_patch_carries_only_this_action() {
            const p = root.plugin("a", { ui: true, rawNetwork: true, intercept: ["play"] })
            const add = PG.patch(p, "intercept", true, "seek")
            compare(keys(add), ["intercept"])
            compare(add.intercept, ["play", "seek"])

            const drop = PG.patch(p, "intercept", false, "play")
            compare(drop.intercept, [])

            // idempotent: an on-click for an already-granted action adds nothing,
            // an off-click for an ungranted one removes nothing
            compare(PG.patch(p, "intercept", true, "play").intercept, ["play"])
            compare(PG.patch(p, "intercept", false, "seek").intercept, ["play"])
        }

        // patch() is read-only on its input: a mutated intercept array would
        // desync the row's checked binding from the sidecar's answer.
        function test_d_patch_does_not_mutate_the_plugin() {
            const p = root.plugin("a", { ui: false, rawNetwork: false, intercept: ["play"] })
            PG.patch(p, "intercept", true, "seek")
            PG.patch(p, "intercept", false, "play")
            compare(p.grants.intercept, ["play"])
        }

        // A corrupt/absent grants bag must read as "nothing granted" rather
        // than throwing inside a binding.
        function test_e_missing_or_nonarray_grants_read_as_empty() {
            const bad = [undefined, {}, { intercept: "play" }, { intercept: 7 }, { intercept: null }]
            for (let i = 0; i < bad.length; i++) {
                const p = root.plugin("a", bad[i])
                compare(PG.checked(p, "intercept", "play"), false, "case " + i)
                compare(PG.checked(p, "ui"), false, "case " + i)
                compare(PG.patch(p, "intercept", true, "play").intercept, ["play"], "case " + i)
            }
        }

        // No shared state: interleaving two plugins' clicks leaves each patch
        // derived from its own PluginInfo.
        function test_f_one_plugins_click_cannot_move_another() {
            const a = root.plugin("a", { ui: false, rawNetwork: false, intercept: ["play"] })
            const b = root.plugin("b", { ui: true, rawNetwork: false, intercept: [] })

            const a1 = PG.patch(a, "intercept", true, "seek")
            const b1 = PG.patch(b, "ui", false)
            const b2 = PG.patch(b, "intercept", true, "play")
            const a2 = PG.patch(a, "ui", true)

            compare(a1.intercept, ["play", "seek"])
            compare(keys(b1), ["ui"])
            compare(b2.intercept, ["play"])     // b's empty list, not a's
            compare(keys(a2), ["ui"])
            compare(a.grants.intercept, ["play"])
            compare(b.grants.intercept, [])
        }

        // Rows come from capabilities/permissions; ⚠ copy comes from the
        // sidecar's warnings, never invented here.
        function test_g_rows_and_warning_copy() {
            const p = root.plugin("a", { ui: false, rawNetwork: false, intercept: [] })
            const rs = PG.rows(p)
            compare(rs.length, 2)
            compare(rs[0].action, "play")
            compare(rs[1].action, "seek")
            compare(PG.warning(p, "ui"),
                    "⚠ Runs code inside melo, and can reach the network from its own interface.")
            compare(PG.warning(p, "rawNetwork"),
                    "⚠ Network access is not limited to the sites it lists.")
            compare(PG.warning(p, "intercept", "play"), "⚠ Handles play instead of melo.")
            compare(PG.warning(p, "intercept", "seek"), "")   // no sidecar line, no copy
            compare(PG.rows(undefined).length, 0)

            const plain = { id: "c", capabilities: [], permissions: {}, grants: {} }
            compare(PG.rows(plain).length, 0)
        }

        // An error plugin that is already on must still be clickable so the
        // user can turn it off. Turning an invalid plugin on is refused.
        // Production change that would make this fail: `enabled: state !== "error"`.
        function test_h_error_plugin_can_be_turned_off() {
            compare(PG.enableToggleEnabled({ state: "running", enabled: true }), true)
            compare(PG.enableToggleEnabled({ state: "stopped", enabled: false }), true)
            compare(PG.enableToggleEnabled({ state: "crashed", enabled: true }), true)
            compare(PG.enableToggleEnabled({ state: "error", enabled: true }), true)
            compare(PG.enableToggleEnabled({ state: "error", enabled: false }), false)
            compare(PG.enableToggleEnabled(undefined), false)
        }

        // A plugin that declares browserStorage sites, shaped like its
        // PluginInfo. Browser storage is granted by enabling the plugin, not a
        // per-site toggle, so its warning rides the plugin's own row.
        function storagePlugin() {
            return { id: "s", name: "s", capabilities: ["source"],
                     permissions: { network: ["soundcloud.com", "bandcamp.com"],
                                    intercept: ["play"],
                                    browserStorage: ["soundcloud.com", "bandcamp.com"] },
                     warnings: ["Reads your browser's cookies and storage for soundcloud.com, bandcamp.com."],
                     grants: { ui: false, rawNetwork: false, intercept: ["play"],
                               browserStorage: ["soundcloud.com", "bandcamp.com"],
                               storageSeen: ["soundcloud.com", "bandcamp.com"] },
                     storageRead: {} }
        }

        // A declared browser-storage site produces no grant row: only the
        // intercept does. The ⚠ copy about it lives on the plugin's own row.
        function test_i_storage_makes_no_grant_row() {
            const p = storagePlugin()
            const rs = PG.rows(p)
            compare(rs.length, 1, "only the intercept row, no browser-storage rows")
            compare(rs[0].kind, "intercept")
            compare(rs[0].action, "play")
            compare(rs.filter(r => r.kind === "browserStorage").length, 0)
        }

        // The storage warning is on the plugin's own row, the same join the
        // Plugins tab builds from PluginInfo.warnings, so enabling the plugin
        // is how the user consents to it.
        function test_j_storage_warning_is_on_the_plugin_row() {
            const p = storagePlugin()
            verify((p.warnings || []).length > 0, "the plugin is warned")
            const shown = "⚠ " + p.warnings.join("\n⚠ ")
            verify(shown.indexOf("cookies and storage for soundcloud.com, bandcamp.com") >= 0,
                   "the storage warning names its sites on the plugin row")
            // rows() emits no browser-storage grant row, so there is nothing to
            // confirm per-site: the whole consent is enabling the plugin
            compare(PG.rows(p).filter(function (r) { return r.kind === "browserStorage" }).length, 0)
        }

        // An array-like value that is not a native Array, as the V4Sequence a
        // Repeater wraps a grant array in; the grant functions must still read it.
        function seqLike(items) {
            const o = { length: items.length }
            for (let i = 0; i < items.length; i++) o[i] = items[i]
            return o
        }

        // Intercept rows must still render when the grant/permission arrays
        // arrive array-like rather than as native Arrays (the Plugins tab's
        // modelData), and a declared browser-storage site still makes no row.
        function test_l_rows_survive_array_like_grant_arrays() {
            const p = { id: "s", name: "s", capabilities: ["source"],
                        permissions: { intercept: seqLike(["play"]),
                                       browserStorage: seqLike(["soundcloud.com", "bandcamp.com"]) },
                        warnings: [],
                        grants: { ui: false, rawNetwork: false, intercept: seqLike(["play"]),
                                  browserStorage: seqLike(["soundcloud.com", "bandcamp.com"]),
                                  storageSeen: seqLike(["soundcloud.com", "bandcamp.com"]) },
                        storageRead: {} }
            verify(!Array.isArray(p.permissions.intercept), "fixture is the array-like shape, not a native Array")

            const rs = PG.rows(p)
            compare(rs.length, 1, "only the intercept row survives the array-like path")
            compare(rs[0].action, "play")
            compare(rs.filter(r => r.kind === "browserStorage").length, 0, "no browser-storage row")
            compare(PG.checked(p, "intercept", "play"), true)
        }

        // The same, driven through a real Repeater's modelData: the path the
        // Plugins tab uses, so an engine change to how it wraps the arrays is
        // covered too.
        function test_m_rows_render_from_repeater_modeldata() {
            const d = seqRows.itemAt(0)
            verify(d, "the Repeater built its delegate")
            compare(d.bsRowCount, 0, "a declared browser-storage site makes no grant row")
            compare(d.interceptRowCount, 1)
            compare(d.allActions, ["play"], "only the intercept action is a row")
            compare(d.playChecked, true, "granted intercept reads on through modelData")
        }

        // Why there is no busy flag on the row: this is a refresh for plugin
        // "a" only, and it still destroys plugin "b"'s delegate.
        function test_z_row_local_state_cannot_survive_a_refresh() {
            compare(rows.count, 2)
            compare(root.rowBuilds, 2)
            const bRow = rows.itemAt(1)

            // only plugin "a"'s grants moved, exactly as one setGrants reply looks
            root.pluginList = [root.plugin("a", { ui: true, rawNetwork: false, intercept: [] }),
                               root.plugin("b", { ui: false, rawNetwork: false, intercept: [] })]

            compare(root.rowBuilds, 4, "every row was rebuilt, including untouched \"b\"")
            verify(rows.itemAt(1) !== bRow,
                   "row objects are new, so any state held on a row is gone with them")
        }
    }
}
