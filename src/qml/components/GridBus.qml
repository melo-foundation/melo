pragma Singleton
import QtQuick

// The StyledFills with a pixelate or dither layer, re-measured every frame
// before sync so their cells follow an animated scale in the same frame.
// Only those fills are held; every other fill never touches this.
QtObject {
    id: bus

    property var fills: []
    readonly property bool hooked: typeof FrameClock !== "undefined" && FrameClock !== null

    function track(fill, on) {
        const i = bus.fills.indexOf(fill)
        if (on && i < 0) bus.fills.push(fill)
        else if (!on && i >= 0) bus.fills.splice(i, 1)
    }

    function flush() {
        const f = bus.fills
        for (let i = 0; i < f.length; ++i) f[i].updateGrid()
    }

    Component.onCompleted: if (bus.hooked) FrameClock.syncing.connect(bus.flush)
}
