import QtQuick
import QtQuick.Window
import ".."
import "accounts.js" as Accounts
import "onboarding.js" as Onboarding
import "locales.js" as Locales
import "commands.js" as CMD
import "appearance/stylepick.js" as StylePick
import "sponsorblock.js" as SB

// First run, in its own window: the look, the account, playback. Shown until
// Settings.ui.onboardingDone, which Skip and Done both set. Every pick applies as
// it is made, so the look previews on the real window and Skip keeps it; the
// applications-menu entry is written on Done only.
// The look rows are OnboardingLook's theme picks and the settings window's
// player presets; the account list is accounts.js, shared with the title bar
// and settings.
MeloWindow {
    id: obw
    heading: "Set up melo"
    themeScope: "onboarding"
    // without one, X11 captions it "melo" and the KWin scripts take it for the
    // main window
    title: "melo setup"
    flags: Qt.Dialog | Qt.FramelessWindowHint   // a child of main: above it, no taskbar entry
    // As tall as the tallest page, and no page changes height: accounts are a
    // dropdown, and a row that depends on another setting is disabled in
    // place rather than hidden. So the window never resizes and no page
    // scrolls. The cap to most of the screen is for very small screens only.
    width: 420
    readonly property real fitH: Math.min(Screen.desktopAvailableHeight * 0.85,
                     obw.body.y + Theme.inset("dialog", "top") + stepCol.height
                     + Theme.gap(14) + Theme.ctl(26) + Theme.inset("dialog", "bottom") + obw.frB)
    height: fitH
    minimumWidth: 380
    minimumHeight: 160
    // first run holds the app: the look step previews on the main window
    // behind it, but nothing there is for pressing until this is done
    modality: Qt.ApplicationModal
    // the title bar's close and Escape end first run as Skip does
    onCloseRequested: obw.finish()

    readonly property real labelW: Theme.ctl(96)
    readonly property real rowH: Theme.ctl(30)
    property int step: 0
    readonly property int steps: 3

    property var localeList: []
    property var regionList: []
    property int themeGen: 0   // bumped when a look pick lands, so the rows re-read what is on
    property bool cfOnSkip: false
    property bool checkUpdates: true
    property bool sponsorBlock: false
    readonly property bool updatable: typeof Updater !== "undefined" && Updater !== null && Updater.supported
    readonly property bool menuable: typeof AppMenu !== "undefined" && AppMenu !== null && AppMenu.available
    property bool addToMenu: true
    // the services are auto-tag's; with it off they are disabled, not rewritten
    readonly property bool autoTagOn: Settings.metadataAutoEnrich === "new"

    // the accounts come from AccountStore, shared with the title bar and the
    // settings window, so a sign-in shows in all three at once
    readonly property var entries: AccountStore.entries
    readonly property var moods: Onboarding.moodSuggestions(AccountStore.profiles)

    // gesture bindings, read and written as the settings window does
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
    // Last.fm is asked only with a key. Done with it on and none entered asks:
    // turning it off is the explicit button, and dismissing the question takes
    // you to the key — Escape must not switch a service off.
    function tryFinish() {
        if (autoTagOn && Settings.tagLastfm && !Settings.lastfmApiKey.trim().length) {
            obPrompt.askDialog("Last.fm needs an API key", "Turn Last.fm off", "Add key", "", (off) => {
                if (off) { Settings.tagLastfm = false; obw.finish(true) }
                else { obw.step = 2; keyInput.forceActiveFocus() }
            })
            return
        }
        finish(true)
    }
    function finish(done) {
        if (done === true && menuable) AppMenu.integrated = addToMenu
        Settings.uiSet("onboardingDone", true)
        visible = false
    }

    function rpcReady() { return typeof sidecar !== "undefined" && sidecar && sidecar.ready }
    function refresh() {
        if (!rpcReady()) return
        // browsers are read when the account menu opens, not before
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

    // a new profile is one to use: made, then switched to — and the switch is
    // what brings it into AccountStore's lists
    function createProfile(name) {
        const n = (name || "").trim()
        if (!n.length || !rpcReady()) return
        sidecar.rpc("cookies/create", { name: n }, (r) => {
            // a refused name: asked again with what was wrong
            if (!r.ok) { obPrompt.promptDialog(String(r.error), n, (m) => obw.createProfile(m)); return }
            Accounts.applyChoice({ kind: "guest", id: n }, Settings)
        })
    }

    // re-read on a theme switch too: a whole theme brings its own player
    function presetName(kind) {
        const dep = [obw.themeGen, ThemeBackend.activeId, ThemeBackend.settings, ThemeBackend.dirty]
        return StylePick.label(ThemeBackend, kind)
    }
    // the theme's own first, then the presets, as Appearance offers them
    function presetRows(kind) {
        const cur = StylePick.value(ThemeBackend, kind)
        const own = StylePick.isApp(kind) ? [] : [{ label: "Theme's own", check: cur === "Theme",
            act: () => { ThemeBackend.discardPart(kind); obw.themeGen++ } }]
        return own.concat(ThemeBackend.presets(kind).map((x) => ({
            label: x.name, check: x.id === cur,
            act: () => { ThemeBackend.applyPreset(kind, x.id); obw.themeGen++ },
        })))
    }
    function presetMenu(head, kind) {
        const p = head.mapToItem(null, 0, head.height + 2)
        obMenu.openAt(head.Window.window, p.x, p.y, obw.presetRows(kind), head)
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
    }
    function accountMenu() {
        AccountStore.refresh(true)
        const p = accountHead.mapToItem(null, 0, accountHead.height + 2)
        obMenu.openAt(accountHead.Window.window, p.x, p.y, accountRows(), accountHead)
    }
    onEntriesChanged: if (obMenu.visible && obMenu.owner === accountHead) obMenu.actions = accountRows()

    DropMenu { id: obMenu }
    // its own prompt: Main's would open behind this window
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
            anchors.leftMargin: Theme.inset("dialog", "left")
            anchors.rightMargin: Theme.inset("dialog", "right")
            contentHeight: stepCol.height
            clip: true
            boundsBehavior: Flickable.StopAtBounds

            // The stack is as tall as its tallest page, so Next and Back never resize the
            // window. Hidden pages use opacity, not visible (which zeroes their height), and
            // take no input.
            Item {
                id: stepCol
                width: stepFlick.width
                // the look page as tall as with every theme row shown
                height: Math.max(page0.implicitHeight + lookRows.fullHeight - lookRows.implicitHeight,
                                 page1.implicitHeight, page2.implicitHeight)

                // ---------- 1 · look ----------
                Column {
                    id: page0
                    anchors.top: parent.top
                    opacity: obw.step === 0 ? 1 : 0
                    enabled: obw.step === 0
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
                        SelectHead {
                            id: playerHead
                            objectName: "playerPick"
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: obw.presetName("player")
                            menu: obMenu
                            onClicked: obw.presetMenu(playerHead, "player")
                        }
                    }

                    // Window fade and pin: how the window sits on the desktop, read and
                    // written exactly as the settings window and the title bar do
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
                        // only where melo can set it: a window menu is the user's to open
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
                            // the title bar's own command, so a plugin that intercepts
                            // togglePin sees this one too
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

                // ---------- 2 · account ----------
                Column {
                    id: page1
                    anchors.top: parent.top
                    opacity: obw.step === 1 ? 1 : 0
                    enabled: obw.step === 1
                    width: parent.width
                    spacing: Theme.gap(6)

                    // A dropdown: a list would grow with every profile made here, and
                    // the pages share one height, so every page would scroll
                    Item {
                        readonly property string themeScope: "onboarding.accountProfile"
                        readonly property string themeLabel: "Account/Profile"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Account/Profile"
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
                                label: "+"
                                onClicked: obPrompt.promptDialog("New profile name", "",
                                                                                 (n) => obw.createProfile(n))
                            }
                        }
                    }

                    Item {
                        readonly property string themeScope: "onboarding.improveRecommendations"
                        readonly property string themeLabel: "Improve recommendations"
                        enabled: Settings.cookieSource !== "none"
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Improve recommendations"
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
                        readonly property string themeScope: "onboarding.names"
                        readonly property string themeLabel: "Names"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Names"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        SelectHead {
                            id: namesHead
                            readonly property var options: [ { value: "original", label: "Original script" },
                                                             { value: "app", label: "App language" } ]
                            property string current: Settings.uiGet("nameScript", "original") === "app" ? "app" : "original"
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW
                            label: current === "app" ? "App language" : "Original script"
                            menu: obMenu
                            onClicked: obw.choiceMenu(namesHead, options, current,
                                                     (v) => { namesHead.current = v; Settings.uiSet("nameScript", v) })
                        }
                    }
                }

                // ---------- 3 · playback ----------
                Column {
                    id: page2
                    anchors.top: parent.top
                    opacity: obw.step === 2 ? 1 : 0
                    enabled: obw.step === 2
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
                            // stored as the settings window stores it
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
                        readonly property string themeScope: "onboarding.autoTagNewTracks"
                        readonly property string themeLabel: "Auto-tag new tracks"
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Auto-tag new tracks"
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
                        readonly property string themeScope: "onboarding.tagWithYouTubeMusic"
                        readonly property string themeLabel: "Tag with YouTube Music"
                        enabled: obw.autoTagOn
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Tag with YouTube Music"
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
                        readonly property string themeScope: "onboarding.tagWithMusicBrainz"
                        readonly property string themeLabel: "Tag with MusicBrainz"
                        enabled: obw.autoTagOn
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Tag with MusicBrainz"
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
                        readonly property string themeScope: "onboarding.tagWithDeezer"
                        readonly property string themeLabel: "Tag with Deezer"
                        enabled: obw.autoTagOn
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Tag with Deezer"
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

                    Item {
                        readonly property string themeScope: "onboarding.tagWithLastFm"
                        readonly property string themeLabel: "Tag with Last.fm"
                        enabled: obw.autoTagOn
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Tag with Last.fm"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        MToggle {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            checked: Settings.tagLastfm
                            onToggled: (v) => Settings.tagLastfm = v
                        }
                    }

                    // Last.fm is asked only with a key, so the key sits under its switch
                    Item {
                        readonly property string themeScope: "onboarding.lastFmAPIKey"
                        readonly property string themeLabel: "Last.fm API key"
                        enabled: obw.autoTagOn && Settings.tagLastfm
                        opacity: enabled ? 1 : 0.4
                        width: parent.width
                        height: obw.rowH
                        InkText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "Last.fm API key"
                            ink: "text"
                            font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                        }
                        Surface {
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - obw.labelW - Theme.ctl(40)
                            height: Theme.ctl(24)
                            radius: Theme.radiusMd
                            role: keyInput.activeFocus ? "inputFocus" : "input"
                            borderWidth: 1
                            borderRole: keyInput.activeFocus ? "borderStrong" : "border"
                            TextInput {
                                id: keyInput
                                anchors.fill: parent
                                anchors.leftMargin: Theme.gap(8); anchors.rightMargin: Theme.gap(8)
                                verticalAlignment: TextInput.AlignVCenter
                                color: Theme.text
                                clip: true
                                text: Settings.lastfmApiKey
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                                onEditingFinished: if (text.trim() !== Settings.lastfmApiKey) Settings.lastfmApiKey = text.trim()
                            }
                            InkText {
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.left: parent.left
                                anchors.leftMargin: Theme.gap(8)
                                visible: obw.autoTagOn && Settings.tagLastfm
                                         && keyInput.text.length === 0 && !keyInput.activeFocus
                                text: "Required"
                                ink: "danger"
                                font { pixelSize: Theme.fs(12); family: Theme.fontFamily }
                            }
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
                    label: obw.step === 0 ? "Skip" : "Back"
                    onClicked: obw.step === 0 ? obw.finish() : obw.step--
                }
                StepBtn {
                    readonly property string themeScope: "onboarding.next"
                    readonly property string themeLabel: "Next"
                    label: obw.step === obw.steps - 1 ? "Done" : "Next"
                    accent: true
                    onClicked: obw.step === obw.steps - 1 ? obw.tryFinish() : obw.step++
                }
            }
        }
    }
}
