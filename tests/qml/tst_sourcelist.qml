import QtQuick
import QtTest
import "../../src/qml/components/sourcelist.js" as SL

TestCase {
    name: "SourceList"

    readonly property var folders: ({ key: "folders", type: "list", label: "Folders", add: "Add folder…",
                                      items: [{ key: "path", type: "text", label: "Folder", pick: "folder" }] })

    function test_rows() {
        const list = [{ key: "a", path: "/m/a" }, { key: "b", path: "/m/b" }, { key: "c", path: "/m/c" }]
        const states = { a: { key: "a", value: "12 songs" }, b: { key: "b", error: "No folder at /m/b." } }
        compare(SL.rows(folders, list, states, true), [
            { key: "a", title: "/m/a", value: "12 songs", error: "" },
            { key: "b", title: "/m/b", value: "", error: "No folder at /m/b." },
            { key: "c", title: "/m/c", value: "Reading…", error: "" }])
        compare(SL.rows(folders, list, states, false)[2].value, "")
        compare(SL.rows(folders, undefined, {}, false), [])
    }

    function test_edits() {
        const list = [{ key: "a", path: "/a" }, { key: "b", path: "/b" }]
        compare(SL.removed(list, "a"), [{ key: "b", path: "/b" }])
        compare(SL.added(list, { path: "/c" }), [{ key: "a", path: "/a" }, { key: "b", path: "/b" }, { path: "/c" }])
        compare(SL.edited(list, "b", "path", "/x"), [{ key: "a", path: "/a" }, { key: "b", path: "/x" }])
        compare(SL.added(list, { path: "/a" }), list)
    }

    function test_entryRows() {
        const shares = { key: "shares", type: "list", items: [{ key: "address", type: "text", label: "Address" },
                                                              { key: "user", type: "text", label: "User" },
                                                              { key: "password", type: "secret", label: "Password" }] }
        compare(SL.entryRows(shares).map((f) => f.key), ["user", "password"])
        compare(SL.entryRows(folders), [])
        verify(SL.picksFolder(folders))
        verify(!SL.picksFolder(shares))
    }

    function test_pageRows() {
        const jf = { multiInstance: true, author: "melo", sourceRoles: ["stream", "catalogue"] }
        compare(SL.pageRows(jf, "sources"),
                { about: false, author: false, uninstall: false, name: true, settings: true, quality: true, library: false,
                  copies: false })
        compare(SL.pageRows(jf, "plugins"),
                { about: true, author: false, uninstall: true, name: false, settings: false, quality: false, library: false,
                  copies: true })
        compare(SL.pageRows({ sourceRoles: ["stream"], author: "Anna" }, "plugins"),
                { about: true, author: true, uninstall: true, name: false, settings: true, quality: true, library: false,
                  copies: false })
        compare(SL.pageRows({ sourceRoles: ["stream"], author: "Anna", bundled: true }, "plugins").uninstall, false)
        compare(SL.pageRows({ sourceRoles: ["stream"], author: "Anna" }, "sources"),
                { about: false, author: false, uninstall: false, name: false, settings: true, quality: true, library: false,
                  copies: false })
        compare(SL.pageRows({ sourceRoles: ["scrobbler"], multiInstance: true }, "sources"),
                { about: false, author: false, uninstall: false, name: true, settings: true, quality: false, library: false,
                  copies: false })
        compare(SL.pageRows({ builtin: true, sourceRoles: ["stream", "catalogue"] }, "sources"),
                { about: false, author: false, uninstall: false, name: false, settings: true, quality: false, library: false,
                  copies: false })
        compare(SL.pageRows({ sourceRoles: ["stream", "library"], listsQuality: true }, "sources").quality, false)
        compare(SL.pageRows(null, "sources"),
                { about: false, author: false, uninstall: false, name: false, settings: false, quality: false, library: false,
                  copies: false })
        compare(SL.pageRows({ multiInstance: true, sourceRoles: ["stream", "catalogue", "library"] }, "sources").library, true)
        compare(SL.pageRows({ builtin: true, sourceRoles: ["stream", "catalogue", "library"] }, "sources").library, true)
        compare(SL.pageRows({ sourceRoles: ["stream", "catalogue", "library"] }, "plugins").library, false)
    }

    function test_gap() {
        verify(!SL.gapBefore(0))
        verify(SL.gapBefore(1))
    }
}
