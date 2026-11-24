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

    // Segments asked ahead of a play: a row or card the pointer rests on or presses,
    // and the first rows of a list as it opens. A play then finds them in the cache.
    property var warmed: ({})   // id -> when it was asked
    // upcoming: queue rows asked by themselves, not by the user pointing at them
    function warm(ids, upcoming) {
        if (!enabled || typeof sidecar === "undefined" || !sidecar || !sidecar.ready) return
        const now = Date.now(), out = []
        for (let i = 0; i < ids.length; i++) {
            const id = String(ids[i] || "")
            if (!/^[A-Za-z0-9_-]{11}$/.test(id) || warmed[id] > now - 300000) continue
            warmed[id] = now
            out.push(id)
        }
        if (!out.length) return
        if (Object.keys(warmed).length > 500) warmed = ({})
        sidecar.rpc("sponsorblock/warm", { videoIds: out, upcoming: upcoming === true }, () => {})
    }
    // a pointer passing over a grid asks only where it rests: 120 ms
    property string hoverId: ""
    function hover(id) { hoverId = id || ""; _hover.restart() }
    function press(id) { _hover.stop(); warm([id]) }
    property Timer _hover: Timer { interval: 120; onTriggered: sb.warm([sb.hoverId]) }
    // the next three in the queue, in order; shuffle's next is the prefetch's
    function warmUpcoming() {
        if (!enabled || PlayerState.shuffle) return
        const ids = []
        for (let i = Queue.currentIndex + 1; i < Math.min(Queue.count, Queue.currentIndex + 4); i++)
            ids.push(Queue.data(Queue.index(i, 0), Qt.UserRole + 1))   // QueueModel's IdRole
        warm(ids, true)
    }
    property Connections _queue: Connections {
        target: Queue
        function onCurrentIndexChanged() { Qt.callLater(sb.warmUpcoming) }
        function onCountChanged() { Qt.callLater(sb.warmUpcoming) }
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
