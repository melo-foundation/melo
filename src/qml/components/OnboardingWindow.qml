import QtQuick
import QtQuick.Window
import ".."
import "accounts.js" as Accounts
import "onboarding.js" as Onboarding
import "locales.js" as Locales
import "commands.js" as CMD
import "appearance"
import "appearance/stylepick.js" as StylePick
import "sponsorblock.js" as SB
import "names.js" as Names

MeloWindow {
    id: obw
    heading: "Set up melo"
    themeScope: "onboarding"
    title: "melo setup"
    flags: Qt.Dialog | Qt.FramelessWindowHint
    width: 420
    readonly property real fitH: Math.min(Screen.desktopAvailableHeight * 0.85,
                     obw.body.y + Theme.inset("dialog", "top") + stepCol.height
                     + Theme.gap(14) + Theme.ctl(26) + Theme.inset("dialog", "bottom") + obw.frB)
    height: fitH
    minimumWidth: 380
    minimumHeight: 160
    modality: Qt.ApplicationModal
    onCloseRequested: obw.finish()

    FontMetrics { id: labelFm; font { pixelSize: Theme.fs(12); family: Theme.fontFamily } }
    readonly property real labelW: Math.max(Theme.ctl(96), Math.ceil(Math.max(...["Theme", "Mode", "Transparency", "Player",
        "Window fade", "Mini player", "Profile", "Source", "Language", "Region", "Names"].map(t => labelFm.advanceWidth(t)))) + Theme.gap(10))
    readonly property real rowH: Theme.ctl(30)
    readonly property real ringRoom: Theme.focusRingOn ? Math.max(0, Theme.focusRingOffset + Theme.focusRingWidth) + 1 : 1
    property int step: 0
    readonly property int steps: 3
    readonly property var importer: typeof ConfigImport !== "undefined" ? ConfigImport : null
    readonly property bool importing: !!importer && importer.offered
    readonly property bool importBusy: importing && (importer.state === "copying" || importer.state === "done")

    property var localeList: []
    property var regionList: []
    property int themeGen: 0
    Connections { target: ThemeBackend; function onPresetsChanged() { obw.themeGen++ } }
    property bool cfOnSkip: false
    property bool checkUpdates: true
    property bool sponsorBlock: false
    readonly property bool updatable: typeof Updater !== "undefined" && Updater !== null && Updater.supported
    readonly property bool menuable: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.available
    property bool addToMenu: true

    readonly property var entries: AccountStore.entries
    readonly property var moods: Onboarding.moodSuggestions(AccountStore.profiles)

    property var gestures: ({})
    function setGestures(g) { gestures = g; Settings.uiSet("gestures", g) }
    function open() {
        cfOnSkip = Settings.uiGet("crossfadeOnSkip", false) === true
        checkUpdates = Settings.uiGet("checkUpdates", true) !== false
        sponsorBlock = Settings.uiGet("sponsorBlock", SB.DEFAULT_ON) === true
        addToMenu = true
        const rawG = Settings.uiGet("gestures", null), g = {}
        if (rawG) for (const k in rawG) if (rawG[k]) g[k] = rawG[k]
        gestures = g
        step = 0
        refresh()
        openWindow()
    }
    function finish(done) {
        if (importBusy) return
        if (importing) importer.decline()
        if (done === true && menuable) AppMenu.integrated = addToMenu
        Settings.uiSet("onboardingDone", true)
        visible = false
    }

    function rpcReady() { return typeof sidecar !== "undefined" && sidecar && sidecar.ready }
    function refresh() {
        if (!rpcReady()) return
        sidecar.rpc("settings/locales", {}, (r) => {
            if (!r.ok || !r.result) return
            obw.localeList = r.result.locales || []
            obw.regionList = r.result.regions || []
        })
    }
    Connections {
        target: typeof sidecar !== "undefined" ? sidecar : null
        function onReadyChanged() { if (obw.visible && sidecar.ready) obw.refresh() }
    }

    function createProfile(name, picks) {
        const n = (name || "").trim()
        if (!n.length || !rpcReady()) return
        sidecar.rpc("cookies/create", AccountStore.createParams(n, picks), (r) => {
            if (!r.ok) { obPrompt.promptDialog(String(r.error), n, (m, _, p) => obw.createProfile(m, p),
                                               () => AccountStore.signInServices, picks); return }
            Accounts.applyChoice({ kind: "guest", id: n }, Settings)
        })
    }

    function choiceMenu(head, options, current, pick) {
        const p = head.mapToItem(null, 0, head.height + 2)
        obMenu.openAt(head.Window.window, p.x, p.y, options.map((o) => ({
            label: o.label, check: o.value === current, act: () => pick(o.value),
        })), head)
    }

    function accountRows() {
        return obw.entries.map((e) => ({ label: e.label, check: e.active,
                                         act: () => AccountStore.choose(e, obPrompt) }))
            .concat(AccountStore.signInMenuRows(obPrompt))
    }
    function accountMenu() {
        AccountStore.refresh(true)
        const p = accountHead.mapToItem(null, 0, accountHead.height + 2)
        obMenu.openAt(accountHead.Window.window, p.x, p.y, accountRows(), accountHead)
    }
    onEntriesChanged: if (obMenu.visible && obMenu.owner === accountHead) obMenu.actions = accountRows()
    readonly property var signInRows: AccountStore.signInRows
    onSignInRowsChanged: if (obMenu.visible && obMenu.owner === accountHead) obMenu.actions = accountRows()

    DropMenu { id: obMenu }
    PromptDialog { id: obPrompt }

    Item {
        parent: obw.body
        anchors.fill: parent

        Flickable {
            id: stepFlick
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: footerBar.top
            anchors.bottomMargin: Theme.gap(14)
            anchors.topMargin: Theme.inset("dialog", "top")
            anchors.leftMargin: Theme.inset("dialog", "left") - obw.ringRoom
            anchors.rightMargin: Theme.inset("dialog", "right") - obw.ringRoom
            contentHeight: stepCol.height
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            Item {
                id: stepCol
                x: obw.ringRoom
                width: stepFlick.width - 2 * obw.ringRoom
                height: Math.max(page0.implicitHeight + lookRows.fullHeight - lookRows.implicitHeight,
                                 page1.implicitHeight, page2.implicitHeight)

                Column {
                    id: importPage
                    objectName: "onboardingImport"
                    anchors.top: parent.top
                    visible: obw.importing
                    width: parent.width
                    spacing: Theme.gap(6)

                    Item {
                        readonly property string themeScope: "onboarding.import"
                        readonly property string themeLabel: "Import from melo"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            id: importLabel
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Import from melo"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        InkText {
                            visible: !obw.importBusy
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: Math.min(implicitWidth, parent.width - importLabel.width - Theme.gap(10))
                            elide: Text.ElideMiddle
                            text: obw.importer ? obw.importer.from : ""
                            ink: "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        Surface {
                            objectName: "importProgress"
                            visible: obw.importBusy
                            anchors.right: importPct.left
                            anchors.rightMargin: Theme.gap(8)
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - importLabel.width - importPct.width - Theme.gap(18)
                            height: 6; radius: 3
                            role: "hover"
                            Surface {
                                width: parent.width * (obw.importer ? obw.importer.progress : 0)
                                height: parent.height; radius: 3
                                role: "accent"
                            }
                        }
                        InkText {
                            id: importPct
                            visible: obw.importBusy
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            text: obw.importer ? Math.floor(obw.importer.progress * 100) + "%" : ""
                            ink: "textDim"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                    }

                    InkText {
                        objectName: "importStatus"
                        readonly property string themeScope: "onboarding.importStatus"
                        readonly property string themeLabel: "Import status"
                        readonly property string st: obw.importer ? obw.importer.state : ""
                        visible: text.length > 0
                        width: parent.width
                        wrapMode: Text.Wrap
                        text: st === "done" ? "Restarting…"
                            : st === "running" ? "melo is open. Quit it, then Import."
                            : st === "failed" ? obw.importer.error : ""
                        ink: st === "running" || st === "failed" ? "danger" : "textDim"
                        font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                    }
                }

                Column {
                    id: page0
                    objectName: "onboardingPage0"
                    anchors.top: parent.top
                    visible: obw.step === 0 && !obw.importing
                    width: parent.width
                    spacing: Theme.gap(6)
                    OnboardingLook {
                        id: lookRows
                        width: parent.width
                        menu: obMenu
                        labelW: obw.labelW
                        rowH: obw.rowH
                        spacing: page0.spacing
                    }

                    Item {
                        readonly property string themeScope: "onboarding.player"
                        readonly property string themeLabel: "Player"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Player"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        StylePicker {
                            objectName: "playerPick"
                            width: parent.width - obw.labelW
                            menu: obMenu
                            options: (obw.themeGen, ThemeBackend.activeId, StylePick.options(ThemeBackend, "player"))
                            value: (obw.themeGen, ThemeBackend.settings, ThemeBackend.dirty, StylePick.value(ThemeBackend, "player"))
                            onPicked: (v) => {
                                if (v === "Theme") ThemeBackend.discardPart("player")
                                else ThemeBackend.applyPreset("player", v)
                                obw.themeGen++
                            }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.windowFade"
                        readonly property string themeLabel: "Window fade"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Window fade"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SelectHead {
                            id: fadeHead
                            readonly property var options: [ { value: "off", label: "Off" },
                                                             { value: "hover", label: "When the mouse leaves melo" },
                                                             { value: "focus", label: "When you switch to another window" } ]
                            readonly property string current: String(ThemeBackend.settings["fadeMode"] || "off")
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: (options.find((o) => o.value === current) || options[0]).label
                            menu: obMenu
                            onClicked: obw.choiceMenu(fadeHead, options, current,
                                                      (v) => ThemeBackend.setThemeSetting("fadeMode", v))
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.alwaysOnTop"
                        readonly property string themeLabel: "Always on top"
                        visible: !!(obw.transientParent && obw.transientParent.pinToggles)
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Always on top"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            readonly property bool pinned: !!(obw.transientParent && obw.transientParent.alwaysOnTop)
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: pinned
                            onToggled: (v) => { if (v !== pinned) CommandMap.invoke("togglePin") }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.miniPlayer"
                        readonly property string themeLabel: "Mini player"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Mini player"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SelectHead {
                            id: miniHead
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: CMD.gestureLabel(obw.gestures, "toggleCompact")
                            menu: obMenu
                            onClicked: {
                                const acts = CMD.GESTURES.map((gid) => ({
                                    label: CMD.LABELS[gid],
                                    act: () => obw.setGestures(CMD.applyGesture(obw.gestures, gid, "toggleCompact")) }))
                                acts.push({ label: "None",
                                            act: () => obw.setGestures(CMD.clearOccupants(obw.gestures, "toggleCompact")) })
                                const p = miniHead.mapToItem(null, 0, miniHead.height + 2)
                                obMenu.openAt(miniHead.Window.window, p.x, p.y, acts, miniHead)
                            }
                        }
                    }
                }

                Column {
                    id: page1
                    objectName: "onboardingPage1"
                    anchors.top: parent.top
                    visible: obw.step === 1 && !obw.importing
                    width: parent.width
                    spacing: Theme.gap(6)

                    Item {
                        readonly property string themeScope: "onboarding.accountProfile"
                        readonly property string themeLabel: "Profile"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Profile"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SelectHead {
                            id: accountHead
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: { const a = Accounts.activeOf(obw.entries); return a ? a.label : "No account" }
                            menu: obMenu
                            onClicked: obw.accountMenu()
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.newProfile"
                        readonly property string themeLabel: "New profile"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "New profile"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        Row {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.gap(6)
                            Repeater {
                                model: obw.moods
                                delegate: PushButton {
                                    required property string modelData
                                    label: modelData
                                    onClicked: obw.createProfile(modelData)
                                }
                            }
                            PushButton {
                                glyph: "plus"; label: "New profile"
                                onClicked: AccountStore.withSignInServices(() =>
                                    obPrompt.promptDialog("New profile name", "", (n, _, picks) => obw.createProfile(n, picks),
                                                          () => AccountStore.signInServices))
                            }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.improveRecommendations"
                        readonly property string themeLabel: "Send plays to YouTube"
                        enabled: Settings.cookieSource !== "none"
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Send plays to YouTube"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.sendPlayback
                            onToggled: (v) => Settings.sendPlayback = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.source"
                        readonly property string themeLabel: "Source"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Source"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SelectHead {
                            id: homeHead
                            readonly property var options: [ { value: "youtube", label: "YouTube" },
                                                             { value: "ytmusic", label: "YouTube Music" } ]
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: Settings.homeSource === "ytmusic" ? "YouTube Music" : "YouTube"
                            menu: obMenu
                            onClicked: obw.choiceMenu(homeHead, options, Settings.homeSource,
                                                     (v) => Settings.homeSource = v)
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.language"
                        readonly property string themeLabel: "Language"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Language"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SearchSelect {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            options: Locales.options(obw.localeList)
                            value: Settings.language
                            placeholder: "System"
                            onPicked: (v) => Settings.language = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.region"
                        readonly property string themeLabel: "Region"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Region"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SearchSelect {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            options: Locales.regionOptions(obw.regionList)
                            value: Settings.region
                            placeholder: "System"
                            onPicked: (v) => Settings.region = v
                        }
                    }

                    Item {
                        id: namesRow
                        readonly property string themeScope: "onboarding.names"
                        readonly property string themeLabel: "Names"
                        width: parent.width
                        height: Math.max(obw.rowH, namesChips.height)
                        property var ordered: Settings.names()
                        Connections { target: Settings; function onChanged() { namesRow.ordered = Settings.names() } }
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Names"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        OrderChips {
                            id: namesChips
                            objectName: "onboardingNames"
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            maxWidth: parent.width - obw.labelW
                            ids: namesRow.ordered
                            names: namesRow.ordered.map((id) => Names.entryLabel(id))
                            onMoved: (from, to) => { const next = Names.moved(namesRow.ordered, from, to)
                                                     namesRow.ordered = next; Settings.setNames(next) }
                        }
                    }
                }

                Column {
                    id: page2
                    objectName: "onboardingPage2"
                    anchors.top: parent.top
                    visible: obw.step === 2 && !obw.importing
                    width: parent.width
                    spacing: Theme.gap(6)

                    Item {
                        readonly property string themeScope: "onboarding.crossfade"
                        readonly property string themeLabel: "Crossfade"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            id: cfName
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Crossfade"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        InkText {
                            anchors.left: cfName.right
                            anchors.leftMargin: Theme.gap(8)
                            anchors.baseline: cfName.baseline
                            text: Onboarding.crossfadeLabel(cfSlider.shown)
                            ink: "textDim"
                            font { pixelSize: Theme.fs(11); family: Theme.fontFamily }
                        }
                        MSlider {
                            id: cfSlider
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            from: 0; to: 12; step: 0.5
                            value: Settings.crossfadeSeconds
                            holdFlick: stepFlick
                            onCommitted: (v) => Settings.crossfadeSeconds = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.crossfadeOnSkip"
                        readonly property string themeLabel: "Crossfade on skip"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Crossfade on skip"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: obw.cfOnSkip
                            onToggled: (v) => { obw.cfOnSkip = v; Settings.uiSet("crossfadeOnSkip", v) }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.skipSilence"
                        readonly property string themeLabel: "Skip silence"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Skip silence"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.silenceSkip
                            onToggled: (v) => Settings.silenceSkip = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.sponsorBlock"
                        readonly property string themeLabel: "SponsorBlock"
                        objectName: "obSponsorBlock"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "SponsorBlock"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: obw.sponsorBlock
                            onToggled: (v) => { obw.sponsorBlock = v; Settings.uiSet("sponsorBlock", v) }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.discordRichPresence"
                        readonly property string themeLabel: "Discord Rich Presence"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Discord Rich Presence"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.discordStatus
                            onToggled: (v) => Settings.discordStatus = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.checkForUpdates"
                        readonly property string themeLabel: "Check for updates"
                        objectName: "obCheckUpdates"
                        visible: obw.updatable
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Check for updates automatically"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: obw.checkUpdates
                            onToggled: (v) => { obw.checkUpdates = v; Settings.uiSet("checkUpdates", v) }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.addToApplicationsMenu"
                        readonly property string themeLabel: "Add to applications menu"
                        objectName: "obAppMenu"
                        visible: obw.menuable
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Add to applications menu"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: obw.addToMenu
                            onToggled: (v) => obw.addToMenu = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.lookUpSongsAutomatically"
                        readonly property string themeLabel: "Look up songs automatically"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Look up songs automatically"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.metadataAutoEnrich === "new"
                            onToggled: (v) => Settings.metadataAutoEnrich = v ? "new" : "off"
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.lookUpWithYouTubeMusic"
                        readonly property string themeLabel: "Look up with YouTube Music"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Look up with YouTube Music"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.tagYoutubeMusic
                            onToggled: (v) => Settings.tagYoutubeMusic = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.lookUpWithMusicBrainz"
                        readonly property string themeLabel: "Look up with MusicBrainz"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Look up with MusicBrainz"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.tagMusicBrainz
                            onToggled: (v) => Settings.tagMusicBrainz = v
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.lookUpWithDeezer"
                        readonly property string themeLabel: "Look up with Deezer"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Look up with Deezer"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.tagDeezer
                            onToggled: (v) => Settings.tagDeezer = v
                        }
                    }
                }
            }
        }

        Item {
            id: footerBar
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.leftMargin: Theme.inset("dialog", "left")
            anchors.rightMargin: Theme.inset("dialog", "right")
            anchors.bottomMargin: Theme.inset("dialog", "bottom")
            height: Theme.ctl(26)

            Row {
                visible: !obw.importing
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(5)
                Repeater {
                    model: obw.steps
                    delegate: Rectangle {
                        required property int index
                        width: 6; height: 6; radius: 3
                        color: index === obw.step ? Theme.accent : Theme.border
                    }
                }
            }
            Row {
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(8)
                component StepBtn: PushButton { pad: 24; fontSize: 12 }
                StepBtn {
                    readonly property string themeScope: "onboarding.back"
                    readonly property string themeLabel: "Back"
                    label: obw.importing ? "Start fresh" : obw.step === 0 ? "Skip" : "Back"
                    enabled: !obw.importBusy
                    onClicked: obw.importing ? obw.importer.decline() : obw.step === 0 ? obw.finish() : obw.step--
                }
                StepBtn {
                    readonly property string themeScope: "onboarding.next"
                    readonly property string themeLabel: "Next"
                    label: obw.importing ? "Import" : obw.step === obw.steps - 1 ? "Done" : "Next"
                    accent: true
                    enabled: !obw.importBusy
                    onClicked: obw.importing ? obw.importer.start() : obw.step === obw.steps - 1 ? obw.finish(true) : obw.step++
                }
            }
        }
    }
}
