import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

Item {
    width: 200; height: 120
    Loader {
        id: loader
        active: false
        asynchronous: true
        sourceComponent: StyledFill {
            width: 120; height: 72; local: true
            layers: Theme.layersOf({ colour: "#ffffff", source: "image",
                                     params: { src: Qt.resolvedUrl("data/image-ramp.png").toString(),
                                               speed: 0, scale: 1, angle: 0, own: { fit: 4 } } })
        }
    }
    TestCase {
        name: "AsyncPictures"; when: windowShown
        function test_layers_get_their_pictures() {
            loader.active = true
            tryVerify(() => loader.status === Loader.Ready)
            const layer = findChild(loader.item, "fillLayer_0")
            verify(layer !== null)
            tryVerify(() => layer.picture !== null && layer.picture.status === Image.Ready)
            tryVerify(() => loader.item.bottomImage !== null)
        }
    }
}
