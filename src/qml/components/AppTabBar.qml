import QtQuick
import ".."

Rectangle {
    id: tabBar
    readonly property string themeScope: "tabs"
    readonly property real baseTabH: Theme.viewTabs === "underline" ? (Theme.ownKeys.tabHeight === true ? Theme.tabHeight : 30)
                                   : Theme.viewTabs === "button" ? Theme.btnH : Theme.tabHeight
    readonly property real tabH: Math.max(baseTabH, Theme.lineH(13, "label") + 2)
    readonly property real trackPad: Theme.viewTabs === "segment" ? segTrack.pad : 0
    property bool ownRow: true
    property bool visualizerTab: true
    readonly property bool grid: Theme.headerGrid && ownRow
    readonly property real rule: Theme.gridRule
    height: grid ? tabH + rule : tabH + 2 * trackPad + Theme.inset("tabs", "top") + Theme.inset("tabs", "bottom")
    color: "transparent"
    readonly property real tabsNatural: {
        let w = 0, n = 0
        for (const t of tabRow.children) if (t.visible && t.implicitWidth > 0) { w += t.implicitWidth; ++n }
        return w + Math.max(0, n - 1) * tabRow.spacing
    }
    implicitWidth: tabsNatural + 2 * trackPad + Theme.inset("tabs", "left") + Theme.inset("tabs", "right")
    readonly property bool squeezes: true
    WordFit {
        id: tabFit
        strip: tabRow
        on: tabBar.squeezes
        room: tabBar.grid ? tabBar.width + tabBar.rule - tabRow.anchors.leftMargin
            : tabBar.width - Theme.inset("tabs", "left") - Theme.inset("tabs", "right") - 2 * tabBar.trackPad
        separator: Theme.tabSeparator
        keep: tabBar.grid ? Theme.gap(6) + tabBar.rule
            : !tabBar.faced || Theme.tabSeparator !== "none" ? -1
            : Theme.gap(6) + (Theme.radii.tab < 0 ? tabBar.tabH / 4 : Math.min(Theme.radii.tab, tabBar.tabH / 2) / 2)
        fontSize: 13
    }
    readonly property bool faced: Theme.viewTabs !== "underline" && Theme.viewTabs !== "bracket"
    readonly property real airBelow: faced ? height - tabRow.y - tabRow.height
        : height - tabRow.y - firstTab.y - firstTab.wordsBaseline - Theme.wordInk(Theme.fontFamily, Theme.weightBase, Theme.fs(13, "label")).below
    readonly property real fillEnd: grid ? width + rule - tabRow.x : -1

    property Item backdrop: null
    property bool ground: true
    property bool overBackground: false

    Surface {
        anchors.fill: parent
        z: -1
        visible: tabBar.ground
        role: "chrome"
        backdrop: tabBar.backdrop
        overBackground: tabBar.overBackground
    }

    Rectangle {
        visible: tabBar.grid
        width: parent.width; height: tabBar.rule
        color: Theme.roleColour(Theme.scoped("border", tabBar))
    }
    SegmentTrack { id: segTrack; strip: tabRow; style: Theme.viewTabs; separator: Theme.tabSeparator
                   readonly property string themeScope: "tabs.track"
                   readonly property string themeLabel: "Tab track" }
    Row {
        id: tabRow
        anchors.top: parent.top
        anchors.topMargin: tabBar.grid ? 0 : Theme.inset("tabs", "top") + tabBar.trackPad
        height: tabBar.grid ? tabBar.tabH + 2 * tabBar.rule : tabBar.tabH
        anchors.left: parent.left
        anchors.leftMargin: tabBar.grid ? (Theme.tabSeparator === "none" ? -tabBar.rule : Theme.inset("tabs", "left"))
                                        : Theme.inset("tabs", "left") + tabBar.trackPad
        spacing: Theme.viewTabs === "segment" ? 0 : Theme.stripGap(Theme.gap(Theme.tabGap), "tabFace")

        component Tab: SelectTab {
            id: tab
            property int view: -1
            readonly property string themeScope: "tab." + (["home", "library", "", "", "visualizer", "nowPlaying", "subs"][view] || view)
            readonly property string themeLabel: label + " tab"
            property bool available: true
            visible: available
            style: Theme.viewTabs
            squeeze: tabFit.fit.squeeze
            textRoom: tabFit.roomOf(tab)
            fitW: tabFit.widthOf(tab)
            width: fitW + fillStretch
            height: tabRow.height
            anchors.verticalCenter: parent.verticalCenter
            active: PlayerState.view === view
            hover: tabMa.containsMouse; pressed: tabMa.pressed && tabMa.containsMouse
            fontSize: 13

            activeFocusOnTab: available
            Accessible.role: Accessible.PageTab
            Accessible.name: tab.label
            Accessible.checkable: true
            Accessible.checked: PlayerState.view === tab.view
            Accessible.onPressAction: PlayerState.view = tab.view
            Keys.onPressed: (e) => {
                if (e.key === Qt.Key_Space || e.key === Qt.Key_Return
                    || e.key === Qt.Key_Enter) {
                    PlayerState.view = tab.view
                    e.accepted = true
                }
            }
            Rectangle {
                anchors.fill: parent
                anchors.margins: -2
                radius: parent.radius + 2
                color: "transparent"
                border.color: Theme.accent
                border.width: 2
                visible: tab.activeFocus && !Theme.focusRingOn
            }
            MouseArea { id: tabMa; anchors.fill: parent; hoverEnabled: true
                        onClicked: PlayerState.view = parent.view }
        }

        Tab { id: firstTab; label: "Home"; view: 0
              padLeft: Theme.textAxis > 0 ? Theme.textAxis + (tabBar.grid ? tabBar.rule : -tabRow.anchors.leftMargin) - Theme.inkLead(firstTab.words.toUpperCase(), Theme.fontFamily, Theme.fw(Theme.tabActiveWeight, "label@" + firstTab.fontSize), Theme.fs(firstTab.fontSize, "label")) : -1 }
        Tab { label: "Library"; view: 1 }
        Tab { label: "Subscriptions"; view: 6; fillTo: PlayerState.hasTrack ? -1 : tabBar.fillEnd }
        Tab { label: "Now playing"; view: 5; available: PlayerState.hasTrack; fillTo: available && !visTab.available ? tabBar.fillEnd : -1 }
        Tab { id: visTab; label: "Visualizer"; view: 4; available: PlayerState.hasTrack && tabBar.visualizerTab; fillTo: available ? tabBar.fillEnd : -1 }
    }
}
