pragma Singleton
import QtQml

// Parts a component builds only while it needs them: one Component per file for
// every instance, in place of an idle Loader item in each.
QtObject {
    readonly property var comps: ({})
    function make(file, parent, props) {
        let c = comps[file]
        if (!c) {
            c = Qt.createComponent("../components/" + file)
            if (c.status === Component.Error) console.warn("Parts:", c.errorString())
            comps[file] = c
        }
        return c.status === Component.Ready ? c.createObject(parent, props ?? {}) : null
    }
}
