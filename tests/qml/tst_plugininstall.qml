import QtQuick
import QtTest
import "../../src/qml/components/plugininstall.js" as PI

TestCase {
    name: "PluginInstall"

    readonly property var fresh: ({ id: "jellyfin", name: "Jellyfin", version: "0.2.0", author: "melo",
                                     action: "install", installed: "", grows: false,
                                     warnings: ["Sees what you play."], newWarnings: [] })

    function test_newPlugin() {
        compare(PI.title(fresh), "Jellyfin  0.2.0")
        compare(PI.button(fresh), "Install")
        compare(PI.cancel(fresh), "Cancel")
        compare(PI.rows(fresh), [{ label: "Author", value: "melo" }, { label: "From", value: "File" },
                                 { label: "Signed", value: "No" }])
        compare(PI.warnings(fresh), ["Sees what you play."])
    }

    function test_againstInstalled() {
        compare(PI.button(Object.assign({}, fresh, { action: "update", installed: "0.1.0" })), "Update")
        compare(PI.button(Object.assign({}, fresh, { action: "reinstall", installed: "0.2.0" })), "Reinstall")
        compare(PI.button(Object.assign({}, fresh, { action: "older", installed: "0.3.0" })), "Install older")
        const rows = PI.rows(Object.assign({}, fresh, { action: "older", installed: "0.3.0" }))
        compare(rows[rows.length - 1], { label: "Installed", value: "0.3.0" })
    }

    function test_grownUpdateShowsOnlyNewLines() {
        const i = Object.assign({}, fresh, { action: "update", installed: "0.1.0", grows: true,
                                             newWarnings: ["Draws its own interface."] })
        compare(PI.warnings(i), ["Draws its own interface."])
        compare(PI.button(i), "Update")
        compare(PI.cancel(i), "Not now")
    }

    function test_files() {
        compare(PI.fileName({ id: "jellyfin", version: "0.2.0" }), "jellyfin-0.2.0.meloplugin")
        verify(PI.isPluginFile("file:///home/a/Jellyfin-0.2.0.MELOPLUGIN"))
        verify(!PI.isPluginFile("file:///home/a/song.mp3"))
        compare(PI.localPath("file:///home/a/x%20y.meloplugin"), "/home/a/x y.meloplugin")
        compare(PI.localPath("file:///C:/x.meloplugin"), "C:/x.meloplugin")
    }

    function test_rollBack() {
        verify(PI.rollBackShown({ backup: true, state: "error" }))
        verify(PI.rollBackShown({ backup: true, state: "crashed" }))
        verify(!PI.rollBackShown({ backup: true, state: "running" }))
        verify(!PI.rollBackShown({ backup: false, state: "error" }))
    }
}
