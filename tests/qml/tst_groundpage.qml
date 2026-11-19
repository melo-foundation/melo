import QtQuick
import QtQuick.Window
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A reader over the page panel samples the panel, and the pictures stack as drawn
// (page, video, art) whatever order they showed in. The pixel cases need an RHI backend:
// QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl \
//     qmltestrunner -input tests/qml/tst_groundpage.qml
Rectangle {
    id: scene
    width: 200; height: 200
    color: "black"

    Item {
        id: mainContent
        anchors.fill: parent
        Item {
            id: ground
            anchors.fill: parent
            layer.enabled: Theme.adaptiveUsers > 0
            readonly property Item readItem: groundRead.texture
            Rectangle { anchors.fill: parent; color: "#202020" }
        }
        GroundPictures { id: groundRead; base: ground }
    }
    Item {
        id: view
        anchors.fill: parent
        // Main's page panel: drawn as it is, the lowest picture
        GroundPicture {
            id: page
            width: 200; height: 100
            groundOrder: 0
            asDrawn: true
            Rectangle { id: pagePlain; anchors.fill: parent; color: "#a0a0a0" }
            // an adaptive page panel reads the ground under it
            HueLum { id: pageAdaptive; anchors.fill: parent; visible: false; backdrop: Theme.backdrop; lum: -1 }
        }
        GroundPicture {
            id: video
            x: 100; width: 100; height: 100
            Rectangle { anchors.fill: parent; color: "#e0e0e0" }
        }
        GroundPicture {
            id: art
            x: 150; width: 50; height: 50
            groundOrder: 2
            Rectangle { anchors.fill: parent; color: "#606060" }
        }
        HueLum { id: pageReader; x: 20; y: 20; width: 40; height: 40; backdrop: Theme.backdrop; lum: -1 }
        HueLum { id: videoReader; x: 110; y: 60; width: 30; height: 30; backdrop: Theme.backdrop; lum: -1 }
        HueLum { id: artReader; x: 160; y: 10; width: 30; height: 30; backdrop: Theme.backdrop; lum: -1 }
        HueLum { id: groundReader; x: 20; y: 140; width: 40; height: 40; backdrop: Theme.backdrop; lum: -1 }
    }

    TestCase {
        name: "GroundPage"
        when: windowShown

        function initTestCase() {
            failOnWarning(/Cannot use same item on different windows/)
            failOnWarning(/Binding loop/)
            Theme.backdrop = ground
        }
        function init() { failOnWarning(/is not assigned a valid texture provider/) }
        function gpu() { return scene.GraphicsInfo.api !== GraphicsInfo.Software }
        function grey(c) { return Math.round(c.r * 255) }
        function copies() { return groundRead.children[0].children.filter(c => c.modelData !== undefined) }
        function stack() {
            // drawn in z order, ties in child order
            return copies().map((c, i) => ({ c: c, i: i }))
                           .sort((a, b) => a.c.z - b.c.z || a.i - b.i).map(e => e.c.modelData)
        }

        function test_a_page_panel_is_copied_as_drawn() {
            tryCompare(ground.layer, "enabled", true)
            verify(Theme.groundPictures.indexOf(page) >= 0)
            verify(!page.layer.enabled, "a layer would change a blend mode inside it")
            compare(pageReader.src, groundRead.texture)
            const c = copies().find(c => c.modelData === page)
            verify(c.mine)
            compare(Qt.rect(c.x, c.y, c.width, c.height), Qt.rect(0, 0, 200, 100))
        }

        function test_pictures_stack_as_drawn_whatever_order_they_show_in() {
            tryCompare(ground.layer, "enabled", true)
            page.visible = false
            video.visible = false
            video.visible = true
            page.visible = true
            compare(Theme.groundPictures.indexOf(art), 0, "the art is registered first")
            compare(stack(), [page, video, art])
            if (!gpu()) return
            waitForRendering(scene)
            const img = grabImage(scene)
            fuzzyCompare(grey(img.pixel(175, 25)), 0xff - 0x60, 2, "over the art, the art")
            fuzzyCompare(grey(img.pixel(125, 75)), 0xff - 0xe0, 2, "over the video, the video")
            fuzzyCompare(grey(img.pixel(40, 40)), 0xff - 0xa0, 2, "over the page, the page")
        }

        function test_a_reader_over_the_page_reads_the_page() {
            if (!gpu()) skip("ShaderEffect needs an RHI backend; use the command above")
            pagePlain.color = "#a0a0a0"
            waitForRendering(scene)
            const img = grabImage(scene)
            fuzzyCompare(grey(img.pixel(40, 40)), 0x5f, 2, "the panel's #a0a0a0 inverted")
            fuzzyCompare(grey(img.pixel(40, 160)), 0xdf, 2, "off the page, the ground")
            fuzzyCompare(grey(img.pixel(80, 40)), 0xa0, 2, "the page as drawn")
        }

        function test_a_reader_follows_the_page_colour() {
            if (!gpu()) skip("ShaderEffect needs an RHI backend; use the command above")
            pagePlain.color = "#404040"
            waitForRendering(scene)
            const img = grabImage(scene)
            pagePlain.color = "#a0a0a0"
            fuzzyCompare(grey(img.pixel(40, 40)), 0xbf, 2)
        }

        function test_an_adaptive_page_reads_the_ground_and_still_draws() {
            pagePlain.visible = false
            pageAdaptive.visible = true
            let img = null
            if (gpu()) {
                waitForRendering(scene)
                img = grabImage(scene)
            }
            pageAdaptive.visible = false
            pagePlain.visible = true
            if (img) {
                fuzzyCompare(grey(img.pixel(80, 40)), 0xdf, 2, "the panel: the ground inverted, not empty")
                fuzzyCompare(grey(img.pixel(40, 40)), 0x20, 2, "a reader over it reads the panel")
            }
            verify(pageAdaptive.inPicture)
            compare(pageAdaptive.src, ground, "the ground's own layer, not the copy that holds it")
            compare(pageReader.src, groundRead.texture)
        }

        function test_readers_outside_pictures_read_the_composite() {
            verify(!pageReader.inPicture)
            verify(!groundReader.inPicture)
            compare(groundReader.src, groundRead.texture)
        }
    }
}
