import QtQuick
import QtQuick.Window
import ".."

ShaderEffect {
    id: fill
    property Item host: null
    property real pictureScale: Theme.uiScale
    property var modelData: null
    property var picture: null

    visible: lKind !== "adaptive"
    readonly property string lKind: Theme.sourceOf(modelData)
    property bool follows: true
    readonly property var lPrm: Theme.styledOf(Theme.leverLayer(modelData, follows && host !== null && host.visible))
    readonly property color lCol: Theme.colorOf(modelData, "#ffffff")
    readonly property bool lImage: Theme.fillImage(lKind)
    readonly property string lShader: lImage ? Qt.resolvedUrl(Theme.driveOf(lPrm) ? "imagedrive.frag.qsb" : "imagefill.frag.qsb")
                                             : Theme.fillShader(lKind)
    fragmentShader: lShader.length > 0 ? lShader : Qt.resolvedUrl("styled.frag.qsb")
    blending: true
    property variant mask: host.mask ? host.mask : host.blank
    property variant shapeMap: host.field ? host.field : host.blank
    property vector4d colourA: Qt.vector4d(lCol.r, lCol.g, lCol.b, 1)
    property bool maskColour: false
    property vector4d mcol: maskColour ? Qt.vector4d(modelData.place ? 1 : 0, modelData.placeStops || 0, 0, 0)
                                       : Qt.vector4d(0, 0, 0, 0)
    function stopAt(i) {
        const list = lPrm.colours || []
        const c = Theme.colorOf(i < list.length ? list[i] : "#ffffff", "#ffffff")
        return Qt.vector4d(c.r, c.g, c.b, c.a)
    }
    property vector4d pal0: lImage ? Theme.driveShape(lPrm) : stopAt(0)
    property vector4d pal1: lImage ? Theme.driveNow(lPrm) : stopAt(1)
    property vector4d pal2: stopAt(2)
    property vector4d pal3: stopAt(3)
    property vector4d pal4: stopAt(4)
    property vector4d pal5: stopAt(5)
    property real palN: Math.min(6, (lPrm.colours || []).length)
    readonly property string space: host.local ? "item" : String(modelData.space || "window")
    readonly property bool inItem: space === "item" || (lKind === "image" && par2.x === 5)
    property vector4d geo0: inItem || lKind === "colour" ? Qt.vector4d(0, 0, Math.max(1, host.width), Math.max(1, host.height))
                          : space === "scroll" && host.scroller ? host.geoScroll : host.geo0
    property vector4d geo1: Qt.vector4d(inItem ? Math.max(1, host.width) : 800,
                                        inItem ? Math.max(1, host.height) : 800,
                                        host.mask ? 1 : 0,
                                        lImage ? (picture && picture.width > 0
                                                  ? picture.height / picture.width : 1)
                                               : Theme.fillIndex(lKind))
    property variant tex: picture && picture.status === Image.Ready ? picture : host.blank
    readonly property bool sourceSized: lImage && par2.x >= 4
    property vector4d par: Qt.vector4d(host.lineHeightPx,
                                       sourceSized ? (Number(lPrm.scale) || 0) / pictureScale : lPrm.scale,
                                       lPrm.angle, lPrm.speed)
    property vector4d imageGeometry: Qt.vector4d(
        picture && picture.status === Image.Ready ? picture.width : 0,
        picture && picture.status === Image.Ready ? picture.height : 0,
        inItem ? host.width : space === "scroll" && host.scroller ? host.scroller.contentWidth
                 : host.Window.window ? host.Window.window.width : host.width,
        inItem ? host.height : space === "scroll" && host.scroller ? host.scroller.contentHeight
                 : host.Window.window ? host.Window.window.height : host.height)
    property vector4d msk: Qt.vector4d(Math.max(0, Theme.maskModes.indexOf(String(modelData.mask))),
                                       modelData.maskDist !== undefined ? modelData.maskDist : 3,
                                       modelData.phase !== undefined ? modelData.phase : 0, host.fieldReach)
    property real mskSoft: modelData.maskSoft !== undefined ? modelData.maskSoft : 0
    function ownAt(i) {
        const t = Theme.fillOptions(lKind), o = lPrm.own || ({})
        for (let j = 0; j < t.length; ++j)
            if (t[j].slot === i) return lKind === "image" ? Theme.imageOption(lPrm, t[j].name)
                : parseFloat(o[t[j].name] !== undefined ? o[t[j].name] : t[j].value) || 0
        return 0
    }
    property vector4d rad: host && host.rad ? host.rad : Qt.vector4d(-1, -1, -1, -1)
    property vector4d par2: Qt.vector4d(ownAt(0), ownAt(1), ownAt(2), ownAt(3))
    property vector4d par3: Qt.vector4d(ownAt(4), ownAt(5), ownAt(6), ownAt(7))
    property vector4d par4: lImage ? Qt.vector4d(ownAt(8), ownAt(9), ownAt(10),
                                                 host.Window.window ? host.Window.window.devicePixelRatio : 1)
                                   : Qt.vector4d(0, 0, 0, 1)
    readonly property bool animated: Theme.isStyled(lKind) && Theme.fillMoves(lKind, lPrm)
    readonly property bool live: animated && host.visible && host.width > 0 && host.height > 0
    property real time: live ? Theme.clock : 0
    property bool counted: false
    function recount() {
        if (live === counted) return
        counted = live
        Theme.movingLive += live ? 1 : -1
    }
    onLiveChanged: recount()
    Component.onCompleted: recount()
    Component.onDestruction: if (counted) { counted = false; Theme.movingLive -= 1 }
}
