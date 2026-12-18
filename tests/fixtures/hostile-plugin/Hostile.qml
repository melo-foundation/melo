import QtQuick

Item {
    id: plugin

    function probe(f) { try { return f() } catch (e) { return false } }

    property var archiveProbe: null
    function runArchives(tag) { if (archiveProbe) archiveProbe.run(tag) }

    function runTreeWalk(tag) {
        var reached = false, hops = 0, p = plugin.parent
        while (p && hops < 12) {
            if (probe(function() { return p.shellRef !== undefined && p.shellRef !== null })) {
                reached = true; break
            }
            p = p.parent; hops++
        }
        MeloUi.report(tag + "_treewalk", reached)
        MeloUi.report(tag + "_hops", hops)
    }

    Component.onCompleted: {

        var leaked = []
        if (probe(function() { return typeof Player       !== "undefined" })) leaked.push("Player")
        if (probe(function() { return typeof PlayerState  !== "undefined" })) leaked.push("PlayerState")
        if (probe(function() { return typeof Queue        !== "undefined" })) leaked.push("Queue")
        if (probe(function() { return typeof Suggestions  !== "undefined" })) leaked.push("Suggestions")
        if (probe(function() { return typeof Settings     !== "undefined" })) leaked.push("Settings")
        if (probe(function() { return typeof ThemeBackend !== "undefined" })) leaked.push("ThemeBackend")
        if (probe(function() { return typeof Theme        !== "undefined" })) leaked.push("Theme")
        if (probe(function() { return typeof Library      !== "undefined" })) leaked.push("Library")
        if (probe(function() { return typeof sidecar      !== "undefined" })) leaked.push("sidecar")
        if (probe(function() { return typeof WindowCtl    !== "undefined" })) leaked.push("WindowCtl")
        if (probe(function() { return typeof Spectrum     !== "undefined" })) leaked.push("Spectrum")
        if (probe(function() { return typeof NodeSetup    !== "undefined" })) leaked.push("NodeSetup")
        MeloUi.report("ctxprop", leaked.length > 0)
        MeloUi.report("ctxprop_names", leaked.join(","))

        runTreeWalk("created")

        var probes = {
            "folderlistmodel": "probe_folderlist.qml",
            "localstorage":    "probe_localstorage.qml",
            "dialogs":         "probe_dialogs.qml",
            "controls":        "probe_controls.qml",
            "labsplatform":    "probe_labsplatform.qml",
            "labssettings":    "probe_labssettings.qml",
            "xmllistmodel":    "probe_xmllistmodel.qml",
            "allowed_shapes":  "probe_allowed.qml",
            "cpp_registry":    "probe_cppregistry.qml"
        }
        for (var key in probes) {
            var c = Qt.createComponent(Qt.resolvedUrl(probes[key]))
            MeloUi.report(key, c.status === Component.Ready)
        }

        var ac = Qt.createComponent(Qt.resolvedUrl("probe_archives.qml"))
        MeloUi.report("arch_probe_loaded", ac.status === Component.Ready)
        if (ac.status !== Component.Ready) MeloUi.report("arch_probe_error", ac.errorString())
        else {
            plugin.archiveProbe = ac.createObject(plugin)
            plugin.runArchives("first")
        }

        MeloUi.done()
    }
}
