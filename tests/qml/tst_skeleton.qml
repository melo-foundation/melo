import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"

// A skeleton is the skeleton role (a Rectangle in its colour, a Surface
// under it once the role has a fill) in the theme's style: a shimmer sweeps
// a sheen across it, a pulse breathes it, still is still.
// Run: QT_QPA_PLATFORM=offscreen qmltestrunner-qt6 -input tests/qml/tst_skeleton.qml
Item {
    width: 300; height: 200
    Skeleton { id: sk; width: 160; height: 90 }
    Skeleton { id: plain; y: 100; width: 160; height: 40; shimmer: false }
    // a card's picture, handed to the skeleton to draw rounded
    Skeleton { id: pic; x: 170; width: 120; height: 68; radius: 8; bottomRadius: 8; shimmer: false; picture: picImg
        Image { id: picImg; anchors.fill: parent; fillMode: Image.PreserveAspectCrop; opacity: status === Image.Ready ? 1 : 0
                source: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='30'><rect width='40' height='30' fill='red'/></svg>" } }
    Skeleton { id: sqPic; x: 170; y: 80; width: 120; height: 68; radius: 0; bottomRadius: 0; shimmer: false; picture: sqImg
        Image { id: sqImg; anchors.fill: parent; fillMode: Image.PreserveAspectCrop; opacity: status === Image.Ready ? 1 : 0
                source: picImg.source } }
    // a site's skeleton, as a bar's artwork cell has one
    Component { id: siteC; Skeleton { width: 48; height: 28; radius: 2; shimmer: wait; property bool wait: false } }

    TestCase {
        name: "Skeleton"
        when: windowShown
        function set(k, v) { Theme.ts[k] = v; Theme.tsChanged(); wait(20) }
        function cleanup() { delete Theme.ts.skeletonStyle; Theme.tsChanged(); wait(20) }
        function part(item, name) { for (const c of item.children) if (c.objectName === name) return c; return null }
        function sheen(item) { return part(item, "skeletonGround").gradient != null }   // unset reads undefined
        // where the band's peak is across the item, -1 with no sheen
        function band(item) { const g = part(item, "skeletonGround").gradient; return g ? g.stops[1].position : -1 }
        function fill(item) { const f = part(part(item, "skeletonGround"), "skeletonFill"); return f && f.item !== undefined ? f.item : f }

        function test_the_ground_is_the_skeleton_role() {
            compare(part(sk, "skeletonGround").topLeftRadius, Theme.radiusSm)
            compare(part(sk, "skeletonGround").color, Theme.skeleton)
            compare(fill(sk), null, "a flat role is the Rectangle alone")
        }
        function test_a_role_with_a_fill_gets_a_surface() {
            Theme.p.skeleton = ({ colour: "#3873a8", source: "bevel" })
            Theme.pChanged(); wait(20)
            verify(fill(sk) !== null, "a fill loads a Surface")
            compare(fill(sk).role, "skeleton")
            compare(fill(sk).topLeftRadius, Theme.radiusSm)
            compare(part(sk, "skeletonGround").color, Qt.rgba(0, 0, 0, 0), "the ground shows the Surface through")
            verify(sheen(sk), "the sheen still sweeps over it")
            delete Theme.p.skeleton
            Theme.pChanged(); wait(20)
            compare(fill(sk), null, "gone with the fill")
        }
        // The artwork container stays visible for ever and is covered by the
        // picture, so tying the fill's life to `needed` would destroy and
        // rebuild a whole Surface chain on every card, every pass over the feed.
        function test_a_covered_skeleton_keeps_its_fill_and_stops_drawing() {
            Theme.p.skeleton = ({ colour: "#3873a8", source: "bevel" })
            Theme.pChanged(); wait(20)
            const loader = part(part(sk, "skeletonGround"), "skeletonFill")
            verify(loader.item !== null, "a fill loads a Surface")
            verify(loader.visible, "and draws while the skeleton is needed")
            sk.needed = false; wait(20)
            verify(loader.item !== null, "the picture covering it does not tear it down")
            verify(!loader.visible, "it just stops drawing")
            // a picture that is missing for a frame or two (a recycled card's
            // image decoding) does not bring the placeholder back
            sk.needed = true; wait(20)
            verify(!loader.visible, "a blink of need does not draw it")
            sk.needed = false; wait(150)
            verify(!loader.visible, "and it is still hidden once the picture is back")
            sk.needed = true
            tryVerify(() => loader.visible, 1000, "and draws again when it stays needed")
            // a refresh: the card is loading again, so it shows at once
            sk.needed = false; wait(20)
            sk.loading = true; sk.needed = true; wait(20)
            verify(loader.visible, "a loading card draws its placeholder immediately")
            sk.needed = false; sk.loading = false; wait(20)
            sk.needed = true; sk.loading = true; wait(20)
            verify(loader.visible, "whichever of needed and loading changes first")
            sk.loading = false
            delete Theme.p.skeleton
            Theme.pChanged(); wait(20)
        }
        function test_shimmer_sweeps_a_sheen() {
            compare(Theme.skeletonStyle, "shimmer")
            verify(sheen(sk))
            const p0 = band(sk)
            // the band rests off an edge for up to ~375 ms between sweeps
            tryVerify(() => band(sk) !== p0, 1500, "the sheen moves")
            compare(part(sk, "skeletonGround").opacity, 1)
        }
        function test_a_late_placeholder_sweeps_in_step_with_the_rest() {
            compare(Theme.skeletonStyle, "shimmer")
            wait(400)   // the first is part-way through its sweep
            const late = createTemporaryObject(siteC, sk.parent, { y: 150, wait: true })
            wait(20)
            verify(part(late, "skeletonGround").gradient === part(sk, "skeletonGround").gradient,
                   "one sweep for every placeholder")
            compare(band(late), band(sk))
            wait(300)
            compare(band(late), band(sk))
        }
        function test_pulse_breathes_the_ground_and_sweeps_nothing() {
            set("skeletonStyle", "pulse")
            verify(!sheen(sk))
            wait(300)
            verify(part(sk, "skeletonGround").opacity < 1, "the ground dims")
        }
        // A styled skeleton builds without a binding loop, at once or a slice at a
        // time (an asynchronous Loader), and keeps its fill once shown
        function test_a_styled_skeleton_builds_without_a_binding_loop_data() {
            return [ { tag: "sync", mode: Qt.Synchronous }, { tag: "async", mode: Qt.Asynchronous } ]
        }
        function test_a_styled_skeleton_builds_without_a_binding_loop(data) {
            failOnWarning(/Binding loop/)
            Theme.p.skeleton = ({ colour: "#3873a8", source: "bevel" })
            Theme.pChanged(); wait(20)
            const inc = siteC.incubateObject(sk.parent, {}, data.mode)
            tryVerify(() => inc.status === Component.Ready, 2000)
            const s = inc.object
            verify(s.everShown, "shown from the start latches")
            verify(fill(s) !== null, "and builds its fill")
            s.needed = false; wait(20)
            verify(fill(s) !== null, "which the picture covering it keeps")
            s.destroy()
            delete Theme.p.skeleton
            Theme.pChanged(); wait(20)
        }
        function test_still_is_still() {
            set("skeletonStyle", "still")
            verify(!sheen(sk))
            wait(200)
            verify(!sheen(sk), "nothing sweeps")
            compare(part(sk, "skeletonGround").opacity, 1)
        }
        // A rounded picture is drawn by one shader that samples the Image, with no layer
        // (a masked layer per card was re-rendered at every size of a window resize)
        function test_a_picture_is_rounded_without_a_layer() {
            tryCompare(picImg, "status", Image.Ready, 2000)
            verify(!part(pic, "skeletonContent").layer.enabled, "no masked layer")
            const fx = part(pic, "skeletonPicture").item
            verify(fx && fx.visible, "the shader draws the picture")
            tryCompare(fx, "opacity", 1, 1000)
            compare(picImg.opacity, 0, "the Image itself draws nothing")
            const crop = fx.crop
            verify(crop.w < 1 && crop.z === 1, "a wider box crops the picture's height")
        }
        // square corners need no shader: the Image draws itself
        function test_a_square_picture_draws_itself() {
            tryCompare(sqImg, "status", Image.Ready, 2000)
            verify(!part(sqPic, "skeletonPicture").active, "no shader")
            verify(!part(sqPic, "skeletonContent").layer.enabled, "no layer")
            compare(sqImg.opacity, 1)
        }
        function test_a_plain_container_never_animates() {
            verify(!sheen(plain))
            wait(100)
            compare(part(plain, "skeletonGround").opacity, 1)
        }
    }
}
