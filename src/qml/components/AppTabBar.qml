import QtQuick
import ".."

// View tabs: Home, Library, Subscriptions, and the conditional Now playing and Visualizer.
Rectangle {
    id: tabBar
    readonly property string themeScope: "tabs"
    // As tall as its tabs plus the insets above and below, so each inset adds
    // its own space.
    // underline tabs: the theme's tabHeight, else 30; always tall enough for the label face
    readonly property real baseTabH: Theme.viewTabs === "underline" ? (Theme.ownKeys.tabHeight === true ? Theme.tabHeight : 30)
                                   : Theme.viewTabs === "button" ? Theme.btnH : Theme.tabHeight
    readonly property real tabH: Math.max(baseTabH, Theme.lineH(13, "label") + 2)
    // Plus the segment track, drawn a pad outside the tabs on every side; a
    // bar sized to the tabs alone lets it hang past the header, where the page
    // draws over its bottom edge.
    readonly property real trackPad: Theme.viewTabs === "segment" ? segTrack.pad : 0
    // headerGrid: a rule over the row, the tabs cells from it down through the next row's rule,
    // the first butting the frame; on its own row only
    property bool ownRow: true
    // off while the visualizer has its own window
    property bool visualizerTab: true
    readonly property bool grid: Theme.headerGrid && ownRow
    readonly property real rule: Theme.gridRule
    height: grid ? tabH + rule : tabH + 2 * trackPad + Theme.inset("tabs", "top") + Theme.inset("tabs", "bottom")
    color: "transparent"
    // as wide as its tabs, for a header that puts it beside the search
    // the tabs at their own widths: the row's width carries the last tab's fill, which follows the bar's
    readonly property real tabsNatural: {
        let w = 0, n = 0
        for (const t of tabRow.children) if (t.visible && t.implicitWidth > 0) { w += t.implicitWidth; ++n }
        return w + Math.max(0, n - 1) * tabRow.spacing
    }
    implicitWidth: tabsNatural + 2 * trackPad + Theme.inset("tabs", "left") + Theme.inset("tabs", "right")
    // Short of room, the tabs give up their padding first, then the widest labels elide until the
    // row fits; the chosen one stays whole. Tabs parted by a separator keep its half and gap(1) a
    // side, faces gap(6) and half a round end, the grid's cells gap(6) inside their rule. Read from the
    // natural widths, so nothing it sets feeds back. The grid's row runs on to the frame's rule.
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
    // the air under the tabs' visible bottom: under a face's edge, else under the words' ink
    readonly property bool faced: Theme.viewTabs !== "underline" && Theme.viewTabs !== "bracket"
    readonly property real airBelow: faced ? height - tabRow.y - tabRow.height
        : height - tabRow.y - firstTab.y - firstTab.wordsBaseline - Theme.wordInk(Theme.fontFamily, Theme.weightBase, Theme.fs(13, "label")).below
    // in the grid the last tab runs to the frame: the row ends with no empty box after it
    readonly property real fillEnd: grid ? width + rule - tabRow.x : -1

    // What an adaptive chrome reads. Set by Main to the background layer:
    // that is the thing actually behind the header, and the shader cannot
    // sample the framebuffer the way a hardware blend does.
    property Item backdrop: null
    // its own chrome, unless it sits inside a row that is the chrome already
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
        // cells butt the frame; words parted by a separator keep the row's inset
        anchors.leftMargin: tabBar.grid ? (Theme.tabSeparator === "none" ? -tabBar.rule : Theme.inset("tabs", "left"))
                                        : Theme.inset("tabs", "left") + tabBar.trackPad
        spacing: Theme.viewTabs === "segment" ? 0 : Theme.stripGap(Theme.gap(Theme.tabGap), "tabFace")

        component Tab: SelectTab {
            id: tab
            property int view: -1
            // each tab its own scope, so a theme can colour one alone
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

            // Keyboard and screen-reader access.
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
            // The focus ring, so keyboard focus is visible.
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

        // the first word on the window's text axis: its cell starts under the frame's rule
        // its word's ink, past the letter's own side bearing
        Tab { id: firstTab; label: "Home"; view: 0
              padLeft: Theme.textAxis > 0 ? Theme.textAxis + (tabBar.grid ? tabBar.rule : -tabRow.anchors.leftMargin) - Theme.inkLead(firstTab.words.toUpperCase(), Theme.fontFamily, Theme.fw(Theme.tabActiveWeight, "label@" + firstTab.fontSize), Theme.fs(firstTab.fontSize, "label")) : -1 }
        Tab { label: "Library"; view: 1 }
        Tab { label: "Subscriptions"; view: 6; fillTo: PlayerState.hasTrack ? -1 : tabBar.fillEnd }
        Tab { label: "Now playing"; view: 5; available: PlayerState.hasTrack; fillTo: available && !visTab.available ? tabBar.fillEnd : -1 }
        Tab { id: visTab; label: "Visualizer"; view: 4; available: PlayerState.hasTrack && tabBar.visualizerTab; fillTo: available ? tabBar.fillEnd : -1 }
    }
}
