import QtQuick
import ".."
import "../.."
import "../downloads.js" as Dl

// The plain page at rest: the cover is the screen, with the title and the
// artist under it, and nothing to read.
Item {
    id: pane
    property var np
    clip: true

    // With the words on, the cover shrinks and moves up to make room for them.
    readonly property bool words: !!(np && np.showWords && np.hasWords)
    // Only the words switch animates, through wordsT, and the geometry is read
    // off it. Easing the geometry itself would ease every resize frame, and
    // the cover would trail the edge being dragged.
    property real wordsT: words ? 1 : 0
    Behavior on wordsT { NumberAnimation { duration: 260; easing.type: Easing.OutCubic } }
    function lerp(a, b) { return a + (b - a) * wordsT }

    // The page it morphs FROM already has the artwork on screen at this exact
    // size, so it travels here rather than being drawn twice and cross-faded.
    // The cover keeps its place in the layout eitherway.
    property bool coverVisible: true
    property bool metaVisible: true
    readonly property real coverX: header.x + cover.x
    readonly property real coverY: header.y + cover.y
    readonly property real coverW: cover.width
    // where the title block lands, so the one travelling in can aim at it
    readonly property real metaX: header.x
    readonly property real metaY: header.y + cover.height + 14
    readonly property real metaW: header.width

    // npText "plate": the words on a solid plate
    Surface {
        objectName: "npWordsPlate"
        readonly property string themeScope: "np.wordsPlate"
        readonly property string themeLabel: "Lyrics plate"
        visible: Theme.npPlates && classicWords.visible
        opacity: classicWords.opacity
        x: classicWords.x - Theme.npPlatePad
        y: classicWords.y - Theme.npPlatePad
        width: classicWords.width + 2 * Theme.npPlatePad
        height: classicWords.height + 2 * Theme.npPlatePad
        role: "window"
    }
    NpWords {
        id: classicWords
        np: pane.np
        x: (pane.width - width) / 2
        y: header.y + header.height + 26
        // the page's inset, plus the wider band a full-page column stands in
        width: Math.min(pane.width - GridUi.padX - 60, 620)
        height: pane.height - y - GridUi.padBottom - 14
        fontSize: 17
        align: Text.AlignHCenter
        opacity: pane.wordsT
        visible: opacity > 0.01 && height > 80
    }

    Item {
        id: header
        x: GridUi.padLeft + 10
        width: parent.width - GridUi.padX - 20
        y: pane.lerp(Math.max(GridUi.padTop + 10, (pane.height - height) / 2),
                     GridUi.padTop + 18)
        height: cover.height + 14 + meta.height

        Surface {
            id: cover
            readonly property string themeScope: "np.cover"
            readonly property string themeLabel: "Cover"
            width: pane.lerp(Math.min(pane.width - GridUi.padX - 20, pane.height * 0.5, 320),
                             Math.min(pane.width - GridUi.padX - 20, pane.height * 0.22, 170))
            height: width
            x: (header.width - width) / 2
            y: 0
            radius: Theme.radii.large
            role: "button"
            clip: true
            visible: pane.coverVisible
            Image {
                id: coverImg
                anchors.fill: parent
                // the same picture at a new size keeps its frame until the new one is decoded
                property url readySource: ""
                source: pane.np ? GridUi.tone(pane.np.art, visible, parent) : ""; retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                sourceSize: GridUi.cellPictures ? GridUi.decodeSize(width, height, Screen.devicePixelRatio, -1) : Qt.size(-1, -1)
                fillMode: Image.PreserveAspectCrop
                asynchronous: true
                onStatusChanged: if (status === Image.Ready || status === Image.Error) {
                    if (status === Image.Ready) readySource = source
                    console.info("[np-art] classic", status === Image.Ready ? "ready" : "error", source,
                                 sourceSize.width + "x" + sourceSize.height, "box",
                                 Math.round(width * Screen.devicePixelRatio) + "x" + Math.round(height * Screen.devicePixelRatio))
                }
            }
            Image {   // the card's picture over the last one until the large one is in
                anchors.fill: parent
                readonly property bool waiting: !!pane.np && pane.np.lowArt.length > 0 && coverImg.status !== Image.Ready
                                                && coverImg.readySource !== coverImg.source
                source: waiting ? GridUi.tone(pane.np.lowArt, visible, parent) : ""
                smooth: !GridUi.cellPictures
                fillMode: Image.PreserveAspectCrop
                asynchronous: true
                visible: waiting && status === Image.Ready
            }
        }

        Column {
            id: meta
            x: 0
            y: cover.height + 14
            width: header.width
            spacing: 3
            visible: pane.metaVisible

            ScrollText {
                readonly property string themeScope: "np.title"
                readonly property string themeLabel: "Track title"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                text: pane.np ? pane.np.title : ""
                ink: "text"
                step: Theme.typeOn ? "npTitle@19" : ""; font { pixelSize: Theme.fs(19, "npTitle"); family: Theme.fontFamily
                       weight: Theme.fw(Theme.weightBold, "npTitle@19") }
            }
            ScrollText {
                readonly property string themeScope: "np.artist"
                readonly property string themeLabel: "Artist"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                id: classicArtist
                text: pane.np ? pane.np.shownChannel : ""
                onTextChanged: function() { Dl.pulse(classicArtist, classicArtist.text) }
                Component.onCompleted: if (text.charAt(0) === "\u2060") Dl.pulse(classicArtist, text)
                ink: "textDim"
                step: Theme.typeOn ? "npArtist@14" : ""; font { pixelSize: Theme.fs(14, "npArtist"); family: Theme.fontFamily; weight: Theme.fw(Theme.weightBase, "npArtist@14") }
            }
            InkText {
                readonly property string themeScope: "np.nothing"
                readonly property string themeLabel: "Nothing playing"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                visible: !pane.np || !pane.np.vid
                text: "Nothing playing"
                ink: Theme.emptyInk.length ? Theme.emptyInk : "textFaint"
                step: Theme.stepSet("placeholder") ? "placeholder@12" : ""
                font { pixelSize: Theme.stepSet("placeholder") ? Theme.fs(12, "placeholder") : Theme.fs(12); family: Theme.fontFamily
                       weight: Theme.stepSet("placeholder") ? Theme.fw(Theme.weightBase, "placeholder@12") : Theme.weightBase }
            }
        }
    }
}
