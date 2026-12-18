import QtQuick
import QtQuick.Window
import ".."

Item {
    id: host
    required property Item base
    readonly property Item texture: here > 0 ? tex : base
    readonly property bool active: base.layer.enabled && here > 0
    readonly property int here: {
        const w = host.Window.window
        let n = 0
        for (const p of Theme.groundPictures) if (p.Window.window === w) n++
        return n
    }
    width: 0; height: 0
    clip: true
    property Item blank: null
    Component.onCompleted: blank = Theme.blankFor(Window.window)
    Window.onWindowChanged: blank = Theme.blankFor(Window.window)
    Item {
        id: tex
        width: host.base.width; height: host.base.height
        layer.enabled: host.active
        ShaderEffect {
            anchors.fill: parent
            z: -1
            visible: host.active
            property variant source: host.active ? host.base : host.blank
        }
        Repeater {
            model: host.active ? Theme.groundPictures : []
            Item {
                id: copy
                required property GroundPicture modelData
                readonly property bool mine: modelData !== null && modelData.Window.window === host.Window.window
                                             && (modelData.asDrawn || modelData.layer.enabled)
                readonly property bool drawn: mine && modelData.asDrawn
                readonly property bool layered: mine && !modelData.asDrawn
                z: modelData ? modelData.groundOrder : 0
                visible: mine
                opacity: mine ? modelData.opacity : 0
                ShaderEffect {
                    anchors.fill: parent
                    visible: copy.layered
                    property variant source: copy.layered ? copy.modelData : host.blank
                }
                ShaderEffectSource {
                    anchors.fill: parent
                    visible: copy.drawn
                    sourceItem: copy.drawn ? copy.modelData : null
                    hideSource: false
                }
                function place() {
                    if (!mine) return
                    const p = modelData.mapToItem(tex, 0, 0)
                    x = p.x; y = p.y
                    width = modelData.width; height = modelData.height
                }
                onMineChanged: place()
                Component.onCompleted: place()
                Connections {
                    target: copy.mine ? copy.modelData : null
                    function onXChanged() { copy.place() }
                    function onYChanged() { copy.place() }
                    function onWidthChanged() { copy.place() }
                    function onHeightChanged() { copy.place() }
                }
                Connections {
                    target: Theme
                    enabled: copy.mine
                    function onSlowTickChanged() { copy.place() }
                }
            }
        }
    }
}
