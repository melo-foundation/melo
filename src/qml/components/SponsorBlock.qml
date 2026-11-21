pragma Singleton
import QtQuick
import "sponsorblock.js" as SB
import "likes.js" as L

// SponsorBlock for the playing track: the ranges inside it, skipped as
// playback runs into them.
QtObject {
    id: sb

    property bool enabled: false
    property var skip: []
    // set only on a real change: Settings changes with every pick and drag
    function readSettings() {
        const on = Settings.uiGet(SB.ENABLED_KEY, SB.DEFAULT_ON) !== false
        const list = SB.skipList(Settings.uiGet(SB.SKIP_KEY, null))
        if (on !== enabled) enabled = on
        if (list.join() !== skip.join()) skip = list
    }
    property string vid: ""
    // the ranges inside the track, while on; Player moves the track's start and end past the rest
    readonly property var ranges: enabled ? Player.sponsorRanges : []
    property bool arrived: false

    property real prev: SB.START
    property real prevAt: 0
    property bool scrubbed: false
    property bool selfSeek: false

    function check(pos) {
        const now = Date.now()
        const target = ranges.length ? SB.skipTarget(ranges, pos, prev, (now - prevAt) / 1000, PlayerState.duration) : -1
        prev = target >= 0 ? target : pos
        prevAt = now
        if (target < 0) return
        console.info("[sponsorblock] skip " + pos.toFixed(1) + " -> " + target.toFixed(1))
        selfSeek = true
        Player.skipTo(target)
        selfSeek = false
    }

    // ranges that first arrive mid-play skip from where playback is, unless the listener scrubbed
    onRangesChanged: {
        if (arrived || !ranges.length) return
        arrived = true
        if (PlayerState.isPlaying && PlayerState.position > 0) {
            if (!scrubbed) prev = SB.LATE
            check(PlayerState.position)
        }
    }

    function trackMoved() {
        const id = PlayerState.hasTrack ? L.videoIdOf(PlayerState.currentTrack) : ""
        if (id === vid) return   // a metadata edit to the same track
        vid = id
        arrived = false
        prev = SB.START
        scrubbed = false
    }

    property Connections _settings: Connections {
        target: Settings
        function onChanged() { sb.readSettings() }
    }
    property Connections _state: Connections {
        target: PlayerState
        function onTrackChanged() { sb.trackMoved() }
        function onPositionChanged() { if (PlayerState.isPlaying) sb.check(PlayerState.position) }
    }
    property Connections _player: Connections {
        target: Player
        function onSeeked() { if (!sb.selfSeek) { sb.scrubbed = true; sb.prev = PlayerState.position > 0 ? PlayerState.position : SB.START; sb.prevAt = Date.now() } }
    }
    Component.onCompleted: { readSettings(); trackMoved() }
}
