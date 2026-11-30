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
    // Read by `word`'s own `color` binding while `active`, so `word.color` keeps its
    // declarative binding and is never hijacked by a Binding object.
    readonly property color wordColor: active ? Theme.roleColour(ground) : "transparent"
    z: word ? word.z - 1 : 0
    x: word ? word.x - padX : 0
    y: word ? word.y : 0
    sourceComponent: Rectangle {
        width: plate.word ? plate.word.width + 2 * plate.padX : 0
        height: plate.word ? plate.word.height : 0
        color: plate.word ? plate.word.baseColor : "transparent"
    }
    property InkText boundWord: null
    function syncWord() {
        if (boundWord === word) return
        if (boundWord && boundWord.plate === plate) boundWord.plate = null
        boundWord = word
        if (boundWord) boundWord.plate = plate
    }
    onWordChanged: syncWord()
    Component.onCompleted: syncWord()
    Component.onDestruction: {
        if (boundWord && boundWord.plate === plate) boundWord.plate = null
        boundWord = null
    }
}
