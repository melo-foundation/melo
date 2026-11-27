import QtQuick
import QtQuick.Window
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=rhi QSG_RHI_BACKEND=opengl \
//   qmltestrunner-qt6 -input tests/qml/tst_imagefills.qml
Item {
    id: scene
    width: 320; height: 240
    StyledFill { id: fill; width: 120; height: 72; local: true; kind: "image" }
    Component { id: plainFill; StyledFill { width: 120; height: 72; local: true; kind: "gradient"
                                            layers: Theme.layersOf({ colour: "#336699", source: "gradient" }) } }
    Component { id: driveFill; StyledFill { width: 120; height: 72; local: true; kind: "image" } }
    Component {
        id: driveEditor
        ImageFillSettings {
            y: 80; width: 300
            picker: QtObject {
                property var stOwn: ({ fit: 2, angleFrom: "volume" })
                property string stSrc: ""
                property string layerSpace: ""
                property int previews: 0
                function optionOf(name) { return Theme.imageOption(stOwn, name) }
                function setOption(name, value) { const o = Object.assign({}, stOwn); o[name] = value; stOwn = o }
                function livePreview() { ++previews }
            }
        }
    }
    Item {
        width: 0; height: 0; clip: true
        Rectangle { id: rounded; width: fill.width; height: fill.height; radius: 16; color: "white"; layer.enabled: true }
    }
    TestCase {
        name: "ImageFills"; when: windowShown
        readonly property string grid: Qt.resolvedUrl("data/image-grid.svg").toString()
        readonly property string ramp: Qt.resolvedUrl("data/image-ramp.png").toString()
        function initTestCase() { Theme.held = true }
        function cleanupTestCase() { Theme.held = false }
        function init() {
            if (scene.GraphicsInfo.api === GraphicsInfo.Software) skip("image fills require an RHI backend")
            failOnWarning(/Failed to (compile shader|build graphics pipeline)|Unable to assign|ReferenceError|TypeError/)
            fill.x = 0; fill.y = 0; fill.width = 120; fill.height = 72
            fill.local = true; fill.layers = null; fill.mask = null
            fill.rad = Qt.vector4d(-1,-1,-1,-1)
        }
        function entry(own, src, scale) {
            return { colour: "#ffffff", source: "image", params: { src: src || grid, speed: 0,
                scale: scale === undefined ? 1 : scale, angle: 0, own: own || {} } }
        }
        function setImage(own, src, scale) {
            fill.layers = Theme.layersOf(entry(own, src, scale))
            const layer = findChild(fill, "fillLayer_0")
            tryVerify(() => layer.picture !== null && layer.picture.status === Image.Ready)
            wait(50)
            return layer
        }
        // qmltestrunner's window has no alpha, so grab over black and over
        // white: the difference gives the fill's alpha, and the black grab its
        // premultiplied colour.
        function shot(time) {
            Theme.clock = time || 0; wait(40)
            const win = scene.Window.window
            win.color = "black"; const dark = grabImage(fill)
            win.color = "white"; const light = grabImage(fill)
            return {
                width: dark.width, height: dark.height, dark: dark, light: light,
                red: (x, y) => dark.red(x, y),
                green: (x, y) => dark.green(x, y),
                blue: (x, y) => dark.blue(x, y),
                alpha: (x, y) => 255 - Math.max(light.red(x, y) - dark.red(x, y),
                                                light.green(x, y) - dark.green(x, y),
                                                light.blue(x, y) - dark.blue(x, y)),
                equals: other => dark.equals(other.dark) && light.equals(other.light)
            }
        }
        function rgb(image, x, y, values) {
            fuzzyCompare(image.red(x,y), values[0], 3)
            fuzzyCompare(image.green(x,y), values[1], 3)
            fuzzyCompare(image.blue(x,y), values[2], 3)
        }
        function test_native_side_anchors_data() {
            return Theme.imageAnchors.map((name, index) => ({ tag: name, anchor: index }))
        }
        function test_native_side_anchors(data) {
            const layer = setImage({fit:4, anchor:data.anchor})
            compare(layer.picture.implicitWidth, 24, "native source was not resized to 1024")
            compare(layer.picture.implicitHeight, 18)
            for (const size of [[120,72],[176,113]]) {
                fill.width = size[0]; fill.height = size[1]
                const image = shot(), ax = (data.anchor % 3) / 2, ay = Math.floor(data.anchor / 3) / 2
                const x = Math.round((fill.width-24)*ax), y = Math.round((fill.height-18)*ay)
                rgb(image, x+3, y+2, [255,0,0])
                rgb(image, x+20, y+14, [255,128,0])
                if (x > 0) compare(image.alpha(0,y+2), 0)
                if (y > 0) compare(image.alpha(x+3,0), 0)
            }
        }
        function test_cover_and_contain_follow_the_chosen_edge() {
            setImage({fit:1, anchor:0}); const top = shot()
            setImage({fit:1, anchor:8}); const bottom = shot()
            rgb(top,5,20,[255,0,0]); rgb(bottom,5,20,[255,255,0])
            setImage({fit:2, anchor:0}); const left = shot()
            setImage({fit:2, anchor:2}); const right = shot()
            rgb(left,5,5,[255,0,0]); compare(left.alpha(115,5),0)
            compare(right.alpha(5,5),0); rgb(right,29,5,[255,0,0])
        }
        function test_zoom_keeps_the_chosen_source_point_at_the_anchor() {
            let reference = null
            for (const zoom of [0.5,1,2,4]) {
                setImage({fit:4, anchor:4, focusX:0.25, focusY:0.75}, ramp, 1/zoom)
                const image = shot()
                rgb(image,60,36,[60,180,64])
                if (reference) {
                    fuzzyCompare(image.red(60,36),reference.red(60,36),3)
                    fuzzyCompare(image.green(60,36),reference.green(60,36),3)
                }
                reference = image
            }
            fill.width = 180; fill.height = 110
            rgb(shot(),90,55,[60,180,64])
        }
        function test_cover_clamps_focus_at_the_picture_edges() {
            for (const point of [0,1]) {
                setImage({fit:1, anchor:4, focusX:point, focusY:point})
                const image = shot()
                for (const p of [[1,1],[118,1],[1,70],[118,70]]) compare(image.alpha(p[0],p[1]),255)
            }
        }
        readonly property var cuts: ({fit:5, sliceLeft:8, sliceRight:8, sliceTop:6, sliceBottom:6})
        function test_nine_slice_keeps_corners_and_stretches_the_middle() {
            setImage(cuts)
            for (const size of [[120,72],[233,97],[40,120]]) {
                fill.width = size[0]; fill.height = size[1]
                const image = shot(), w = fill.width, h = fill.height
                rgb(image,2,2,[255,0,0]); rgb(image,w-3,2,[0,0,255])
                rgb(image,2,h-3,[255,255,255]); rgb(image,w-3,h-3,[255,128,0])
                rgb(image,11,2,[0,255,0]); rgb(image,2,10,[255,255,0])
                rgb(image,Math.floor(w/2),Math.floor(h/2),[0,255,255])
            }
        }
        function test_nine_slice_zoom_changes_caps_not_the_frame() {
            setImage(cuts); const normal = shot()
            setImage(cuts,grid,0.5); const large = shot()
            rgb(normal,11,2,[0,255,0]); rgb(large,11,2,[255,0,0])
            rgb(large,117,69,[255,128,0]); rgb(large,60,36,[0,255,255])
        }
        // A native picture and a nine-slice frame follow the interface size: at 2 they
        // draw as a picture of half the scale does at 1. A fitted picture does not.
        function test_source_sized_pictures_follow_the_interface_size_data() {
            return [ { tag: "native", own: { fit: 4 }, follows: true },
                     { tag: "nine-slice", own: cuts, follows: true },
                     { tag: "contain", own: { fit: 2 }, follows: false } ]
        }
        function test_source_sized_pictures_follow_the_interface_size(data) {
            const saved = Theme.ts.uiScale
            try {
                setImage(data.own, grid, 0.5); const half = shot()
                setImage(data.own); const one = shot()
                Theme.ts.uiScale = 2; Theme.tsChanged()
                setImage(data.own); const two = shot()
                verify(two.equals(data.follows ? half : one))
                if (data.follows) verify(!two.equals(one))
            } finally {
                Theme.ts.uiScale = saved; Theme.tsChanged()
            }
        }
        function test_nine_slice_tiny_targets_and_oversized_cuts() {
            setImage({fit:5,sliceLeft:255,sliceRight:255,sliceTop:255,sliceBottom:255})
            for (const size of [[9,7],[1,1],[25,9]]) {
                fill.width = size[0]; fill.height = size[1]
                const image = shot()
                for (let y=0; y<image.height; ++y) for (let x=0; x<image.width; ++x) compare(image.alpha(x,y),255)
            }
        }
        function test_nine_slice_ignores_motion_rotation_and_space() {
            fill.local = false
            const e = entry(cuts)
            e.params.speed = 0.8; e.params.angle = 145; e.space = "window"
            fill.layers = Theme.layersOf(e)
            wait(100)
            const layer = findChild(fill,"fillLayer_0")
            tryVerify(() => layer.picture && layer.picture.status === Image.Ready)
            verify(layer.inItem); verify(!layer.animated); verify(!Theme.entryMoves(e))
            verify(shot(0).equals(shot(9)))
            rgb(shot(),2,2,[255,0,0])
        }
        function test_source_transparency_and_shape_coverage_survive() {
            setImage(cuts,ramp)
            fill.mask = rounded
            let image = shot()
            compare(image.alpha(0,0),0)
            compare(image.alpha(60,36),0, "transparent source centre stays a hole")
            compare(image.alpha(60,3),255)
            // The image's band must use the rounded silhouette, not the box.
            const e = entry({fit:3}); e.mask = "edge"; e.maskDist = 3
            fill.layers = Theme.layersOf(e); fill.rad = Qt.vector4d(16,16,16,16)
            image = shot()
            verify(image.alpha(6,6)>240, "rounded corner is inside the edge band")
            compare(image.alpha(12,12),0)
            compare(image.alpha(60,36),0)
        }
        function test_fitted_window_space_uses_the_window_edges() {
            fill.local = false
            fill.x = scene.Window.window.width - fill.width
            fill.y = scene.Window.window.height - fill.height
            fill.updateOrigin()
            setImage({fit:4,anchor:8})
            const layer = findChild(fill,"fillLayer_0")
            compare(layer.imageGeometry.z, scene.Window.window.width)
            rgb(shot(),99,56,[255,0,0])
            fill.x = 0; fill.y = 0; fill.updateOrigin()
            compare(shot().alpha(99,56),0, "image is on the window's edge, not each item's")
        }
        function test_image_options_survive_a_filter_chain() {
            const e = entry(cuts)
            fill.layers = Theme.layersOf({ layers: [e, {source:"invert"}] })
            wait(150)
            const image = shot()
            rgb(image,2,2,[0,255,255]); rgb(image,60,36,[255,0,0])
        }
        readonly property string checker: Qt.resolvedUrl("data/image-checker.png").toString()
        // Sharp: native at 4 screen px a picture px, every pixel one colour up to its edge
        function test_sharp_native_scale_keeps_square_pixels() {
            setImage({fit:4, anchor:0, pixels:1, pixelScale:4}, checker)
            const image = shot()
            for (const x of [0, 3]) for (const y of [0, 3]) rgb(image, x, y, [255,0,0])
            for (const x of [4, 7]) rgb(image, x, 1, [0,0,255])
            rgb(image, 1, 5, [0,0,255]); rgb(image, 5, 5, [255,0,0])
            compare(image.alpha(9, 2), 0, "native ends after 2 picture px")
            // Smooth blends across the same edge
            setImage({fit:4, anchor:0, pixels:0, pixelScale:4}, checker)
            const soft = shot()
            verify(soft.red(3, 1) < 250 || soft.blue(4, 1) < 250, "smooth filters between pixels")
        }
        // Tile at the picture's own size, repeated across only
        function test_tiles_repeat_across_or_down() {
            setImage({fit:0, anchor:0, pixels:1, pixelScale:4, repeat:1}, checker)
            let image = shot()
            rgb(image, 1, 1, [255,0,0]); rgb(image, 9, 1, [255,0,0]); rgb(image, 13, 1, [0,0,255])
            compare(image.alpha(1, 12), 0, "across: one row")
            setImage({fit:0, anchor:0, pixels:1, pixelScale:4, repeat:2}, checker)
            image = shot()
            rgb(image, 1, 9, [255,0,0])
            compare(image.alpha(12, 1), 0, "down: one column")
            setImage({fit:0, anchor:0, pixels:1, pixelScale:4, repeat:0}, checker)
            image = shot()
            rgb(image, 9, 9, [255,0,0])
        }
        // pixels, pixelScale and repeat travel in the entry code
        function test_new_options_round_trip_in_the_code() {
            const e = entry({fit:0, pixels:1, pixelScale:2.5, repeat:2}, checker)
            const back = Theme.codeToEntry(Theme.entryToCode(e))
            const own = Theme.styledOf(back).own || back.params
            compare(Theme.imageOption(Theme.styledOf(back), "pixels"), 1)
            fuzzyCompare(Theme.imageOption(Theme.styledOf(back), "pixelScale"), 2.5, 0.07)
            compare(Theme.imageOption(Theme.styledOf(back), "repeat"), 2)
            // an entry without them reads them as 0
            const plain = entry({fit:4})
            compare(Theme.imageOption(Theme.styledOf(plain), "pixels"), 0)
            compare(Theme.imageOption(Theme.styledOf(plain), "pixelScale"), 0)
            compare(Theme.imageOption(Theme.styledOf(plain), "repeat"), 0)
            // a code that ends before them reads them at their defaults
            const code = Theme.entryToCode(plain), old = code.replace(/k([0-9a-f])/, (m, n) => "k8")
            const cut = old.slice(0, old.indexOf("k8") + 2 + 16)
            const was = Theme.codeToEntry(cut)
            compare(Theme.imageOption(Theme.styledOf(was), "fit"), 4)
            compare(Theme.imageOption(Theme.styledOf(was), "pixels"), 0)
        }
        // a surface that was a colour and becomes a picture finds its picture,
        // and a local file is there in the same frame
        function test_a_colour_that_becomes_a_picture_shows_it_at_once() {
            const f = createTemporaryObject(plainFill, scene)
            wait(20)
            const layer = findChild(f, "fillLayer_0")
            verify(layer !== null)
            f.layers = Theme.layersOf(entry({}, ramp))
            verify(layer.picture !== null, "the picture reaches the layer it already had")
            compare(layer.picture.status, Image.Ready)
            verify(layer.imageGeometry.x > 0)
        }
        // ...and one built as a picture finds it too
        function test_a_fill_built_as_a_picture_shows_it_at_once() {
            const f = createTemporaryObject(plainFill, scene, { layers: Theme.layersOf(entry({}, ramp)) })
            const layer = findChild(f, "fillLayer_0")
            verify(layer.picture !== null)
            compare(layer.picture.status, Image.Ready)
            verify(layer.imageGeometry.x > 0)
        }
        // a picture's colour is its fallback: transparent, it still draws
        function test_a_transparent_colour_does_not_hide_the_picture() {
            const e = entry({}, ramp)
            e.colour = "#00ffffff"; e.opacity = 0.75
            fill.layers = Theme.layersOf(e)
            const layer = findChild(fill, "fillLayer_0")
            fuzzyCompare(layer.opacity, 0.75, 0.001)
            const c = Theme.layersOf({ colour: "#80ff0000", source: "gradient", opacity: 0.5 })
            fuzzyCompare(Theme.layerAlpha(c[0]), 0.25, 0.01)
        }

        function test_empty_source_is_transparent() {
            fill.layers = Theme.layersOf({source:"image",params:{src:"",speed:0}})
            compare(shot().alpha(60,36),0)
        }
        // a picture at the bottom of the stack takes the surface's ground away once drawn
        function test_bottom_picture_drops_ground() {
            setImage({fit:5})
            tryVerify(() => fill.pictureDrawn)
            fill.layers = Theme.layersOf({ layers: ["#202020", entry({fit:5})] })
            tryVerify(() => !fill.pictureDrawn)
            fill.layers = Theme.layersOf({ source: "image", colour: "#ffffff",
                                           params: { src: "", speed: 0 } })
            wait(50)
            verify(!fill.pictureDrawn)
        }
        // ---- drives: a value sets how a picture layer is drawn ----
        // A fresh fill per value: the value is set straight on the layer (pal1), as
        // the binding would from the source.
        function drivenShot(own, v, src) {
            const f = createTemporaryObject(driveFill, scene, { layers: Theme.layersOf(entry(own, src || grid)) })
            const layer = findChild(f, "fillLayer_0")
            tryVerify(() => layer.picture !== null && layer.picture.status === Image.Ready)
            layer.pal1 = Theme.driveNow(layer.lPrm, v)
            wait(50)
            const win = scene.Window.window
            win.color = "black"; const dark = grabImage(f)
            win.color = "white"; const light = grabImage(f)
            f.visible = false
            return { layer: layer, dark: dark,
                     alpha: (x, y) => 255 - Math.max(light.red(x, y) - dark.red(x, y),
                                                     light.green(x, y) - dark.green(x, y),
                                                     light.blue(x, y) - dark.blue(x, y)) }
        }
        function test_turn_rotates_clockwise_about_the_focus() {
            const own = {fit:2, anchor:4, drive:{by:"volume", effect:"turn", from:0, to:180}}
            let s = drivenShot(own, 0)
            verify(String(s.layer.lShader).endsWith("imagedrive.frag.qsb"))
            rgb(s.dark, 20, 6, [255,0,0])
            s = drivenShot(own, 0.5)
            rgb(s.dark, 84, 4, [255,0,0])           // a quarter turn takes the top left to the top right
            s = drivenShot(own, 1)
            rgb(s.dark, 20, 6, [255,128,0])         // half a turn brings the bottom right round
            rgb(s.dark, 60, 36, [0,255,255])
        }
        function test_round_reveals_clockwise_from_the_start() {
            const own = {fit:3, anchor:4, drive:{by:"volume", effect:"round", from:0, to:180}}
            let s = drivenShot(own, 0)
            for (const p of [[100,10],[100,60],[20,10],[20,60]]) compare(s.alpha(p[0], p[1]), 0)
            s = drivenShot(own, 0.5)
            rgb(s.dark, 100, 10, [0,0,255])
            compare(s.alpha(100, 60), 0); compare(s.alpha(20, 10), 0)
            s = drivenShot(own, 1)
            rgb(s.dark, 100, 10, [0,0,255]); rgb(s.dark, 100, 62, [255,128,0])
            compare(s.alpha(20, 10), 0); compare(s.alpha(20, 60), 0)
        }
        function test_across_reveals_by_direction() {
            const own = {fit:3, drive:{by:"volume", effect:"across"}}
            let s = drivenShot(own, 0)
            compare(s.alpha(2, 36), 0); compare(s.alpha(117, 36), 0)
            s = drivenShot(own, 0.5)
            rgb(s.dark, 30, 36, [255,255,0]); compare(s.alpha(90, 36), 0)
            s = drivenShot(own, 1)
            rgb(s.dark, 2, 36, [255,255,0]); rgb(s.dark, 117, 36, [255,0,255])
            s = drivenShot({fit:3, drive:{by:"volume", effect:"across", direction:"up"}}, 0.5)
            rgb(s.dark, 60, 60, [128,128,128]); compare(s.alpha(60, 10), 0)
        }
        // steps: whole segments only, lit once the value reaches them
        function test_steps_light_whole_segments() {
            const own = {fit:3, drive:{by:"volume", effect:"across", steps:3}}
            let s = drivenShot(own, 0.32)
            compare(s.alpha(2, 36), 0, "short of the first step: nothing")
            s = drivenShot(own, 0.5)
            rgb(s.dark, 30, 36, [255,255,0]); compare(s.alpha(50, 36), 0, "mid-segment: the segment stays dark")
            s = drivenShot(own, 0.7)
            rgb(s.dark, 70, 36, [0,255,255]); compare(s.alpha(90, 36), 0)
            const ring = {fit:3, anchor:4, drive:{by:"volume", effect:"round", from:0, to:360, steps:4}}
            s = drivenShot(ring, 0.6)
            rgb(s.dark, 100, 10, [0,0,255]); compare(s.alpha(20, 60), 0)
        }
        function test_move_offsets_by_box_fractions() {
            const own = {fit:4, anchor:0, drive:{by:"volume", effect:"move", from:[0,0], to:[0.5,0.5]}}
            let s = drivenShot(own, 0)
            rgb(s.dark, 3, 2, [255,0,0])
            s = drivenShot(own, 0.5)
            rgb(s.dark, 33, 20, [255,0,0]); compare(s.alpha(3, 2), 0)
            s = drivenShot(own, 1)
            rgb(s.dark, 63, 38, [255,0,0]); compare(s.alpha(33, 20), 0)
        }
        function test_frames_step_through_the_strip() {
            // 24x18 is wider than tall: three frames across, each a column of the grid
            const own = {fit:3, drive:{by:"volume", effect:"frames", frames:3}}
            rgb(drivenShot(own, 0).dark, 60, 10, [255,0,0])
            rgb(drivenShot(own, 0.5).dark, 60, 10, [0,255,0])
            const last = drivenShot(own, 1)
            rgb(last.dark, 60, 10, [0,0,255]); rgb(last.dark, 60, 62, [255,128,0])
            // ...or down, named: each a row
            const rows = {fit:3, drive:{by:"volume", effect:"frames", frames:3, axis:"down"}}
            rgb(drivenShot(rows, 0).dark, 10, 36, [255,0,0])
            rgb(drivenShot(rows, 0.5).dark, 10, 36, [255,255,0])
            rgb(drivenShot(rows, 1).dark, 110, 36, [255,128,0])
        }
        // cells: the caps at the ends, whole cells between, as many as the width holds;
        // below the value full, at it the head, above it empty
        function test_cells_fill_whole_cells_between_the_caps() {
            const cells = Qt.resolvedUrl("data/image-cells.png").toString()
            const own = {fit:5, sliceLeft:4, sliceRight:4, sliceTop:0, sliceBottom:0,
                         drive:{by:"position", effect:"cells", frames:3}}
            let s = drivenShot(own, 0.5, cells)
            // 120 wide: 4 px caps, 14 cells of 8 px; half: six full, the head (the seventh), seven empty
            rgb(s.dark, 1, 36, [255,0,0]); rgb(s.dark, 118, 36, [255,0,255])
            rgb(s.dark, 4 + 3 * 8 + 4, 36, [0,0,255])
            rgb(s.dark, 4 + 6 * 8 + 4, 36, [255,255,0])
            rgb(s.dark, 4 + 10 * 8 + 4, 36, [0,255,0])
            // the cell after the head starts on its edge, not mid-cell
            rgb(s.dark, 4 + 7 * 8 + 1, 36, [0,255,0]); rgb(s.dark, 4 + 6 * 8 + 6, 36, [255,255,0])
            // nothing lit at 0, so an empty meter is reachable; the head from the first share on
            s = drivenShot(own, 0, cells)
            rgb(s.dark, 6, 36, [0,255,0]); rgb(s.dark, 20, 36, [0,255,0])
            s = drivenShot(own, 0.01, cells)
            rgb(s.dark, 6, 36, [255,255,0]); rgb(s.dark, 20, 36, [0,255,0])
            // full: the head in the last cell
            s = drivenShot(own, 1, cells)
            rgb(s.dark, 4 + 12 * 8 + 4, 36, [0,0,255]); rgb(s.dark, 4 + 13 * 8 + 4, 36, [255,255,0])
            rgb(s.dark, 118, 36, [255,0,255])
            compare(Theme.driveShape(Theme.styledOf({ source: "image", params: { drive: own.drive } })).x, 6)
        }
        // a pointer maps back onto the cells as drawn: caps give 0 and 1, a cell the middle of its share
        function test_cells_map_a_pointer_to_its_cell() {
            const cells = Qt.resolvedUrl("data/image-cells.png").toString()
            const own = {fit:5, sliceLeft:4, sliceRight:4, sliceTop:0, sliceBottom:0,
                         drive:{by:"position", effect:"cells", frames:3}}
            const s = drivenShot(own, 0.5, cells)
            compare(Theme.cellsLayer(s.layer.parent), s.layer)
            compare(Theme.cellsAt(s.layer, 2), 0)
            compare(Theme.cellsAt(s.layer, 117), 1)
            fuzzyCompare(Theme.cellsAt(s.layer, 4 + 3 * 8 + 1), 3.5 / 14, 1e-6)
            fuzzyCompare(Theme.cellsAt(s.layer, 4 + 3 * 8 + 7), 3.5 / 14, 1e-6)
            fuzzyCompare(Theme.cellsAt(s.layer, 4 + 13 * 8 + 7), 13.5 / 14, 1e-6)
            // the value drawn from it lights the cell under the pointer as the head
            const at = drivenShot(own, Theme.cellsAt(s.layer, 4 + 9 * 8 + 3), cells)
            rgb(at.dark, 4 + 9 * 8 + 4, 36, [255,255,0]); rgb(at.dark, 4 + 8 * 8 + 4, 36, [0,0,255])
            rgb(at.dark, 4 + 10 * 8 + 4, 36, [0,255,0])
            compare(Theme.cellsAt(null, 10), -1)
        }
        // a narrower item holds fewer cells; the caps stay whole at its ends
        function test_cells_follow_the_width() {
            const cells = Qt.resolvedUrl("data/image-cells.png").toString()
            const own = {fit:5, sliceLeft:4, sliceRight:4, sliceTop:0, sliceBottom:0,
                         drive:{by:"position", effect:"cells", frames:3}}
            const f = createTemporaryObject(driveFill, scene, { width: 60, layers: Theme.layersOf(entry(own, cells)) })
            const layer = findChild(f, "fillLayer_0")
            tryVerify(() => layer.picture !== null && layer.picture.status === Image.Ready)
            layer.pal1 = Theme.driveNow(layer.lPrm, 0.5)
            wait(50)
            scene.Window.window.color = "black"
            const g = grabImage(f)
            // 60 wide: 52 between the caps, 6.5 cells round to 7 of 52/7 px; half: three full, the head
            rgb(g, 1, 36, [255,0,0]); rgb(g, 58, 36, [255,0,255])
            rgb(g, Math.round(4 + 1.5 * 52 / 7), 36, [0,0,255]); rgb(g, Math.round(4 + 3.5 * 52 / 7), 36, [255,255,0])
            rgb(g, Math.round(4 + 5.5 * 52 / 7), 36, [0,255,0])
            f.visible = false
        }
        function test_drive_values_map_the_range() {
            const pr = (d) => Theme.styledOf({ source: "image", params: { drive: d } })
            compare(Theme.driveNow(pr({by:"volume"}), 0.5).x, 0)                 // turn -135 … 135
            compare(Theme.driveNow(pr({by:"level", effect:"round", from:-90, to:90}), 0.25).y, -45)
            compare(Theme.driveNow(pr({by:"position", effect:"round", from:90, to:-90}), 0.25).x, 45)
            compare(Theme.driveNow(pr({by:"volume", effect:"frames", frames:28}), 1).x, 27)
            compare(Theme.driveNow(pr({by:"volume", effect:"frames", frames:5, from:4, to:0}), 0).x, 4)
            compare(Theme.driveShape(pr({by:"volume", effect:"across", direction:"down"})), Qt.vector4d(3, 2, 2, 0))
            verify(Theme.driveOf(pr({by:"nothing"})) === null)
            // steps snap down to whole steps of 1/steps; frames ignore them
            compare(Theme.driveNow(pr({by:"volume", effect:"across", steps:20}), 0.649).x, 0.6)
            compare(Theme.driveNow(pr({by:"volume", effect:"across", steps:10}), 0.3).x, 0.3)
            compare(Theme.driveNow(pr({by:"volume", effect:"round", from:0, to:270, steps:3}), 0.99).y, 180)
            compare(Theme.driveNow(pr({by:"volume", effect:"across", steps:4}), 1).x, 1)
            compare(Theme.driveOf(pr({by:"volume", effect:"frames", frames:5, steps:3})).steps, 0)
            // time loops at `rate` turns a second
            Theme.driveTime = 2.25
            fuzzyCompare(Theme.driveNow(pr({by:"time", effect:"across", rate:2}), undefined).x, 0.5, 0.0001)
            Theme.driveTime = 0
        }
        // angleFrom "volume" reads as a volume turn; no player here, so volume 0
        function test_angleFrom_reads_as_a_volume_turn() {
            const d = Theme.driveOf(Theme.styledOf({ source: "image",
                params: { angleFrom: "volume", angleMin: -120, angleMax: 150 } }))
            compare(d.by, "volume"); compare(d.effect, "turn"); compare(d.from, -120); compare(d.to, 150)
            const layer = setImage({fit:2, angleFrom:"volume", angleMin:-120, angleMax:150})
            compare(layer.pal0.x, 1)
            compare(layer.pal1.x, -120)
            verify(String(layer.lShader).endsWith("imagedrive.frag.qsb"))
        }
        // A picture with no drive: the plain shader, a zero drive, and not one object more
        function test_no_drive_adds_nothing() {
            const count = (o) => { let n = 1; for (const c of o.children || []) n += count(c)
                                   for (const r of o.resources || []) n += count(r); return n }
            const plain = createTemporaryObject(driveFill, scene, { layers: Theme.layersOf(entry({fit:2})) })
            const driven = createTemporaryObject(driveFill, scene, { layers: Theme.layersOf(
                entry({fit:2, drive:{by:"level", effect:"round"}})) })
            const pl = findChild(plain, "fillLayer_0")
            tryVerify(() => pl.picture !== null && pl.picture.status === Image.Ready)
            verify(String(pl.lShader).endsWith("imagefill.frag.qsb"))
            compare(pl.pal0, Qt.vector4d(0, 0, 0, 0)); compare(pl.pal1, Qt.vector4d(0, 0, 0, 0))
            compare(count(driven), count(plain))
        }
        // the editor's rows write `drive`, and only `drive`
        function test_editor_rows_write_the_drive() {
            const ed = createTemporaryObject(driveEditor, scene)
            const pk = ed.picker
            wait(20)
            // an angleFrom layer opens as a volume turn
            verify(findChild(ed, "drive_by_1").on); verify(findChild(ed, "drive_effect_0").on)
            mouseClick(findChild(ed, "drive_by_2"))
            compare(pk.stOwn.drive.by, "position")
            verify(pk.stOwn.angleFrom === undefined)
            compare(pk.previews, 1)
            mouseClick(findChild(ed, "drive_effect_1"))
            compare(pk.stOwn.drive.effect, "round")
            findChild(ed, "drive_from").committed(-90)
            compare(pk.stOwn.drive.from, -90)
            mouseClick(findChild(ed, "drive_effect_4"))
            compare(pk.stOwn.drive.effect, "frames")
            verify(pk.stOwn.drive.from === undefined, "a new effect starts from its own range")
            findChild(ed, "drive_frames").committed(12)
            compare(pk.stOwn.drive.frames, 12)
            mouseClick(findChild(ed, "drive_by_3"))
            compare(pk.stOwn.drive.by, "time")
            findChild(ed, "drive_rate").committed(0.5)
            compare(pk.stOwn.drive.rate, 0.5)
            mouseClick(findChild(ed, "drive_effect_3"))
            findChild(ed, "drive_to_1").committed(0.25)
            compare(JSON.stringify(pk.stOwn.drive.to), JSON.stringify([0.5, 0.25]))
            // steps: a number, or empty for none
            const steps = findChild(ed, "drive_steps")
            steps.forceActiveFocus(); steps.selectAll()
            keyClick(Qt.Key_1); keyClick(Qt.Key_2)
            compare(pk.stOwn.drive.steps, 12)
            keyClick(Qt.Key_Backspace); keyClick(Qt.Key_Backspace)
            verify(pk.stOwn.drive.steps === undefined, "empty is none")
            mouseClick(findChild(ed, "drive_by_0"))
            verify(pk.stOwn.drive === undefined)
            compare(pk.stOwn.fit, 2, "the picture's own options stay")
        }
    }
}
