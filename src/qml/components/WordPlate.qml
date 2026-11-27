import QtQuick
import ".."

// Theme.wordHover "invert": a word under the pointer on a plate of its own ink, the word in its
// ground's colour. A sibling of the word, below it; nothing is built in a theme without it.
Loader {
    id: plate
    property InkText word: null
    property bool on: false
    // the role under the word: its colour is the word's while the plate is up
    property string ground: "window"
    readonly property real padX: 2
    active: Theme.wordInvert && on && word !== null && word.visible
    z: word ? word.z - 1 : 0
    x: word ? word.x - padX : 0
    y: word ? word.y : 0
    sourceComponent: Rectangle {
        width: plate.word.width + 2 * plate.padX
        height: plate.word.height
        color: plate.word.resolved
    }
    // on the Loader, not in the plate: a Binding destroyed with the plate leaves the word in the
    // ground's colour for good; held here it gives the word its own colour back when the plate goes
    Binding {
        target: plate.word; property: "color"; value: Theme.roleColour(plate.ground)
        when: plate.active
        restoreMode: Binding.RestoreBindingOrValue
    }
}
