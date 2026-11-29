import QtQuick
import ".."
import "creatorpage.js" as CP

// The channel page's header: banner, avatar, name with its badge, what the
// creator is and its counts, its links, and Subscribe / Play / Shuffle / Radio.
Column {
    id: head
    property var hdr: CP.header(null)
    property var about: null
    property bool aboutLoading: false
    property bool loading: false
    property bool subscribed: false
    property bool canSubscribe: false
    property int playable: 0
    signal subscribe()
    signal play()
    signal shuffle()
    signal radio()
    signal more(real sceneX, real sceneY)   // the ⋯ menu: Copy link, Open in browser

    readonly property string statsLine: CP.stats(hdr, about)
    readonly property var links: about && about.links ? about.links : []
    readonly property string descText: CP.description(hdr, about)
    property bool descOpen: false
    onHdrChanged: descOpen = false
    // an artist's picture is 2.4:1 and cropped from the top, where the faces are
    readonly property bool artist: CP.isArtist(hdr.kind)
    // no banner: the avatar, decoded small so it reads as a soft wash
    readonly property bool washed: !loading && hdr.banner.length === 0 && hdr.avatar.length > 0
    // one gap between the banner, the avatar and its column, and the column's text and buttons
    readonly property real air: Theme.gap(14)

    spacing: air

    property real bleedL: 0
    property real bleedR: 0
    Skeleton {
        id: banner
        objectName: "channelBanner"
        // the page's own inset the banner runs past, to the frame (headerGrid)
        x: -head.bleedL
        width: parent.width + head.bleedL + head.bleedR
        // YouTube channel art is 2560×1440 with its 1546×423 safe area in the middle: at
        // width/5 (never under width/6.05) the safe area is always whole, and more shows above
        // and below it as the window widens. One height for every kind: the kind is known
        // only once the page loads, and the shelves under it hold their places.
        height: Math.round(Math.max(Theme.sp(110), Math.min(Theme.sp(440), width / 5)))
        radius: Theme.radii.large
        shimmer: head.loading
        loading: head.loading
        needed: bannerImg.status !== Image.Ready && !GridUi.held(bannerImg.status, bannerImg.implicitWidth)
        Image {
            id: bannerImg
            anchors.fill: parent
            // not through the thumbnail cache: one picture this large is decoded per visit
            source: head.washed ? GridUi.channel(head.hdr.avatar, visible, parent) : GridUi.channel(head.hdr.banner || "", visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
            fillMode: Image.PreserveAspectCrop
            verticalAlignment: head.artist ? Image.AlignTop : Image.AlignVCenter
            asynchronous: true
            // a constant: bound to the width it would re-decode on every resize step
            sourceSize.width: head.washed ? 48 : 3840
            opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
            Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
        }
        // `channelEdge`: a rule round the banner
        Rectangle {
            visible: Theme.channelEdge > 0
            anchors.fill: parent; radius: banner.radius
            color: "transparent"; border.width: Theme.channelEdge; border.color: Theme.border
        }
    }
    // the avatar's top on the name's cap height, as YouTube sets them
    FontMetrics { id: nameFm; font: nameText.font }
    Row {
        width: parent.width
        spacing: head.air
        Skeleton {
            picture: avatarImg
            id: avatar
            objectName: "channelAvatar"
            y: Math.round(nameFm.ascent + nameFm.tightBoundingRect("H").y)
            width: Theme.art(112); height: width
            radius: Theme.avatarRadius(width)
            shimmer: head.loading
            loading: head.loading
            needed: avatarImg.status !== Image.Ready && !GridUi.held(avatarImg.status, avatarImg.implicitWidth)
            Image {
                id: avatarImg
                anchors.fill: parent
                source: GridUi.channel(head.hdr.avatar, visible, parent); retainWhileLoading: GridUi.retain; smooth: !GridUi.cellPictures
                fillMode: Image.PreserveAspectCrop
                asynchronous: true
                sourceSize.width: 224
                opacity: status === Image.Ready || GridUi.held(status, implicitWidth) ? 1 : 0
                Behavior on opacity { enabled: Theme.fades; NumberAnimation { duration: 150 } }
            }
            // no picture: the name's first letter
            InkText {
                objectName: "avatarLetter"
                readonly property string themeScope: "channel.avatarLetter"
                readonly property string themeLabel: "Avatar letter"
                anchors.centerIn: parent
                visible: !head.loading && head.hdr.avatar.length === 0 && head.hdr.name.length > 0
                text: (Array.from(head.hdr.name)[0] || "").toUpperCase()
                ink: "textDim"
                font { pixelSize: Theme.fs(44); weight: Theme.weightBold; family: Theme.fontFamily }
            }
            Rectangle {
                visible: Theme.channelEdge > 0
                anchors.fill: parent; radius: avatar.radius
                color: "transparent"; border.width: Theme.channelEdge; border.color: Theme.border
            }
        }
        // hung from the top, so a short column and a long one start alike
        Column {
            id: info
            width: parent.width - avatar.width - parent.spacing
            spacing: Theme.gap(6)
            Item {
                width: parent.width
                height: nameText.height
                SkeletonText {
                    id: nameText
                    objectName: "channelName"
                    readonly property string themeScope: "channel.name"
                    readonly property string themeLabel: "Channel name"
                    width: Math.min(implicitWidth, parent.width - Theme.sp(30))
                    text: head.hdr.name
                    ink: "text"
                    loading: head.loading && head.hdr.name.length === 0
                    placeholderWidth: Theme.sp(220); barHeight: 22
                    step: Theme.typeOn ? "heading@26" : ""; font { pixelSize: Theme.fs(26, "heading"); weight: Theme.fw(Theme.weightBold, "heading@26"); family: Theme.fontFamily }
                }
                Surface {
                    objectName: "verifiedBadge"
                    readonly property string themeScope: "channel.verified"
                    readonly property string themeLabel: "Verified badge"
                    visible: !head.loading && (head.hdr.verified || head.hdr.oac)
                    anchors.left: nameText.right; anchors.leftMargin: Theme.gap(8)
                    anchors.verticalCenter: nameText.verticalCenter
                    width: Theme.sp(18); height: width; radius: Theme.avatarRadius(width)
                    role: "accent"
                    Icon { anchors.centerIn: parent; name: "check"; size: Theme.glyph(11); ink: "textOnAccent" }
                }
            }
            SkeletonText {
                font.capitalization: Theme.labelCaps
                objectName: "channelMeta"
                readonly property string themeScope: "channel.meta"
                readonly property string themeLabel: "Kind and counts"
                width: parent.width
                text: head.hdr.meta
                ink: "textDim"
                loading: head.loading
                placeholderWidth: Theme.sp(300); barHeight: 12
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            }
            SkeletonText {
                font.capitalization: Theme.labelCaps
                objectName: "channelStats"
                readonly property string themeScope: "channel.stats"
                readonly property string themeLabel: "Views, joined and country"
                width: parent.width
                visible: head.loading || head.aboutLoading || head.statsLine.length > 0
                text: head.statsLine
                ink: "textDim"
                loading: head.loading || (head.aboutLoading && head.statsLine.length === 0)
                placeholderWidth: Theme.sp(260); barHeight: 12
                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
            }
            // the description: one line, More opens it in place
            Item {
                id: aboutBox
                objectName: "channelAbout"
                // held to a reading width
                width: Math.min(parent.width, Theme.sp(960))
                visible: head.loading || head.descText.length > 0
                height: head.descOpen ? descFull.implicitHeight + Theme.gap(4) + moreBtn.height : descLine.height
                // the description on one line, and whether that line is cut
                readonly property string oneLine: head.descText.replace(/\s+/g, " ").trim()
                readonly property bool cut: Math.ceil(descMeasure.advanceWidth) > width
                // the whole line's width, for whether it is cut
                TextMetrics { id: descMeasure; text: aboutBox.oneLine; font.pixelSize: Theme.fs(12); font.family: Theme.fontFamily
                              font.capitalization: Theme.contentCaps }
                SkeletonText {
                    font.capitalization: Theme.contentCaps
                    id: descLine
                    readonly property string themeScope: "channel.description"
                    readonly property string themeLabel: "Description"
                    visible: !head.descOpen
                    // cut, it ends where More begins; whole, it is as long as its words
                    width: aboutBox.cut ? Math.max(0, parent.width - moreBtn.implicitWidth - Theme.gap(8))
                                        : Math.min(parent.width, Math.ceil(descMeasure.advanceWidth))
                    text: aboutBox.oneLine
                    ink: "textSoft"
                    loading: head.loading
                    placeholderWidth: Theme.sp(420); barHeight: 12
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                InkText {
                    font.capitalization: Theme.contentCaps
                    id: descFull
                    readonly property string themeScope: "channel.descriptionOpen"
                    readonly property string themeLabel: "Description, opened"
                    visible: head.descOpen
                    width: parent.width
                    text: head.descText
                    ink: "textSoft"
                    wrapMode: Text.WordWrap
                    lineHeight: 1.15
                    font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                }
                // More right after the cut line; Less under the opened text's left edge
                WordPlate { word: moreBtn; on: moreMa.containsMouse }
                InkText {
                    id: moreBtn
                    objectName: "descMore"
                    readonly property string themeScope: "channel.more"
                    readonly property string themeLabel: "More"
                    visible: !head.loading && (head.descOpen || aboutBox.cut)
                    x: head.descOpen ? 0 : descLine.width + Theme.gap(8)
                    y: head.descOpen ? descFull.implicitHeight + Theme.gap(4) : 0
                    text: head.descOpen ? "Less" : "More"
                    ink: Theme.linkButtons ? "link" : moreMa.containsMouse ? "text" : "textDim"
                    font { pixelSize: Theme.fs(12); weight: Theme.weightMedium; family: Theme.fontFamily }
                    MouseArea { id: moreMa; anchors.fill: parent; anchors.margins: -Theme.gap(4); hoverEnabled: true
                                onClicked: head.descOpen = !head.descOpen }
                }
            }
            Flow {
                objectName: "channelLinks"
                width: parent.width
                visible: head.links.length > 0 || head.aboutLoading || head.loading
                // wrapped, a line's air as the text's above; across, the rest as padding
                spacing: info.spacing
                Skeleton {
                    visible: head.links.length === 0
                    width: Theme.sp(180); height: 12
                    radius: Theme.squared ? 0 : 3
                    shimmer: true
                }
                Repeater {
                    model: head.links
                    InkText {
                        font.capitalization: Theme.contentCaps
                        required property var modelData
                        text: modelData.title || modelData.url
                        rightPadding: Theme.gap(12) - info.spacing
                        ink: lnk.containsMouse ? "text" : "link"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily; underline: lnk.containsMouse }
                        MouseArea { id: lnk; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                    onClicked: Qt.openUrlExternally(CP.linkUrl(parent.modelData.url)) }
                    }
                }
            }
            Flow {
                objectName: "channelButtons"
                width: parent.width
                // the header's air under the text
                topPadding: Math.max(0, head.air - info.spacing)
                // link words have no frame to part them: more air between them
                spacing: Theme.linkButtons ? Theme.gap(14) : Theme.gap(8)
                PushButton {
                    objectName: "subscribeBtn"
                    readonly property string themeScope: "channel.subscribe"
                    label: head.subscribed ? "Subscribed" : "Subscribe"
                    accent: !head.subscribed
                    active: head.subscribed
                    enabled: head.canSubscribe
                    onClicked: head.subscribe()
                }
                PushButton { readonly property string themeScope: "channel.play"; objectName: "playBtn"; intent: "pageAction"; label: "Play"; enabled: head.playable > 0; onClicked: head.play() }
                PushButton { readonly property string themeScope: "channel.shuffle"; label: "Shuffle"; enabled: head.playable > 1; onClicked: head.shuffle() }
                PushButton { readonly property string themeScope: "channel.radio"; label: "Radio"; enabled: head.playable > 0; onClicked: head.radio() }
                PushButton {
                    id: moreBtnHead
                    objectName: "channelMore"
                    readonly property string themeScope: "channel.menu"
                    readonly property string themeLabel: "Channel menu"
                    label: Theme.mark("more")
                    enabled: !head.loading && head.hdr.name.length > 0
                    onClicked: { const p = moreBtnHead.mapToItem(null, 0, moreBtnHead.height); head.more(p.x, p.y) }
                }
            }
        }
    }
}
