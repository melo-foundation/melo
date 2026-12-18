import QtQuick
import ".."

Transition {
    id: t
    property int duration: 150
    readonly property Component fade: Component {
        NumberAnimation {
            property: "opacity"; from: 0; to: 1
            onStopped: destroy()
        }
    }
    ScriptAction {
        script: {
            const it = t.ViewTransition.item
            if (it && Theme.fades) t.fade.createObject(it, { target: it, duration: t.duration, running: true })
        }
    }
}
