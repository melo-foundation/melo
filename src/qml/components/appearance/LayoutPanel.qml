import QtQuick
import ".."
import "../.."
import "../stackedit.js" as S

// The pick's place on the bar: the bar's slot and layout (nothing picked too), a stack's flow, an item's size; the rest behind More; the shelf last.
Flickable {
    id: yp
    property var ed: null
    property var arranger: yp.ed ? yp.ed.arranger : null
    objectName: "panel:layout"
    visible: ThemeEdit.panel === "layout"
    contentHeight: body.implicitHeight + Theme.gap(12)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    readonly property var item: arranger ? arranger.pickedItem : null
    readonly property var path: item !== null ? arranger.pickedPath : null
    readonly property bool isRoot: path !== null && path.length === 0
    // the bar's own rows: the bar picked, or nothing
    readonly property bool barRows: isRoot || item === null
    readonly property bool box: item !== null && !!arranger.pickedIsBox
    readonly property bool look: box && !isRoot
    readonly property string dir: box && item.dir === "down" ? "down" : "across"
    readonly property string type: item !== null && !box ? item.type || "spacer" : ""
    readonly property bool key: type === "prev" || type === "play" || type === "playdisc" || type === "next"
    readonly property bool disc: key && (item.disc === true || type === "playdisc")
    readonly property string parentDir: arranger ? arranger.parentDir : ""
    // the item's size along its container's direction, and across it
    readonly property string sizeKey: parentDir === "down" ? "height" : "width"
    readonly property string crossKey: parentDir === "down" ? "width" : "height"
    // the gap before it, its container's when it has none of its own
    readonly property real parentGap: { const b = path && path.length ? S.boxAt(arranger.root, path.slice(0, -1)) : null; return b && typeof b.gap === "number" ? b.gap : 0 }
    readonly property var onOff: [ { v: true, l: "On" }, { v: false, l: "Off" } ]
    function px(k, d) { return item && typeof item[k] === "number" ? Number(item[k]) : d }
    // a size that may name a step: the step's base
    function sz(k, d) { return (item ? Theme.sizeBase(item[k]) : 0) || d }
    // the size steps a `size` may name; None takes the key away
    readonly property var steps: [ { v: undefined, l: "None" }, { v: "caption", l: "Caption" }, { v: "small", l: "Small" },
                                   { v: "body", l: "Body" }, { v: "bodyLarge", l: "Body large" }, { v: "subtitle", l: "Subtitle" },
                                   { v: "title", l: "Title" }, { v: "display", l: "Display" } ]
    readonly property bool sized: type === "title" || type === "artist" || key || type === "button"
                                  || ["elapsed", "total", "countdown", "time"].indexOf(type) >= 0
    function stepOf(k) { return item && typeof item[k] === "string" ? item[k] : undefined }
    function layoutMenu(from) {
        const a = yp.arranger
        yp.ed.openAt(from, [ { label: "Theme's own", act: () => a.reset() } ]
            .concat(a.layoutList.map((l, i) => ({ label: l.name, act: () => a.pickLayout(l.id), rule: i === 0 })))
            .concat([ { label: "Export…", rule: true, act: () => { const sfx = ThemeBackend.layoutSuffix(a.doc)
                          Portal.saveFile("layout-export", "Export layout", (a.doc.name || "layout") + sfx, "Layout", ["*" + sfx]) } },
                      { label: "Import…", act: () => Portal.openFile("layout-import", "Import layout", "Layout", ["*.json", "*.melolayout"], false) } ]))
    }

    Column {
        id: body
        width: yp.width

        InkText {
            objectName: "pickLabel"
            visible: yp.item !== null
            x: Theme.gap(10)
            width: parent.width - x - Theme.gap(6)
            height: Theme.sp(30); verticalAlignment: Text.AlignVCenter
            text: yp.item === null ? "" : (yp.isRoot ? "Bar" : yp.arranger.labelOf(yp.item)) + (yp.arranger.tabCount ? "  " + yp.arranger.tabCount : "")
            ink: "text"
            elide: Text.ElideRight
            font { pixelSize: Theme.fs(12); weight: Theme.weightBold; family: Theme.fontFamily }
        }

        // the bar's own
        KnobChoice {
            visible: yp.barRows; arranger: yp.arranger; label: "Slot"; key: "slot"; current: Theme.arrangeSlot
            options: [ { v: "barMain", l: "Main" }, { v: "barNp", l: "Now playing" }, { v: "barMini", l: "Mini player" } ]
            write: (k, v) => Theme.arrangeSlot = v
        }
        ARow {
            visible: yp.barRows
            label: "Layout"
            value: ""
            valueShown: false
            controlWidth: Math.max(Theme.sp(150), body.width - Theme.sp(80))
            Row {
                anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(4)
                PushButton { objectName: "resetButton"; label: "Reset"; height: Theme.sp(24); visible: !!yp.arranger && yp.arranger.slotDirty
                             anchors.verticalCenter: parent.verticalCenter; onClicked: yp.arranger.reset() }
                SelectHead {
                    id: lpHead
                    objectName: "layoutPicker"
                    anchors.verticalCenter: parent.verticalCenter
                    width: Theme.sp(150); height: Theme.sp(24)
                    label: yp.arranger ? yp.arranger.layoutName + (yp.arranger.narrow ? "  ·  narrow" : "") : ""
                    menu: yp.ed ? yp.ed.menu : null
                    onClicked: yp.layoutMenu(lpHead)
                }
            }
        }
        KnobNum { visible: yp.barRows; arranger: yp.arranger; label: "Bar height"; key: "height"; lo: 24; hi: 160
                  value: yp.arranger ? yp.arranger.docHeight() : 0
                  write: (k, v) => yp.arranger.setBarHeight(v) }
        KnobChoice { visible: yp.barRows && !!yp.arranger && (yp.arranger.storedDoc.variants || []).length > 0
                     arranger: yp.arranger; label: "Centre scrub"; key: "centreScrub"; current: yp.arranger ? yp.arranger.storedDoc.centreScrub : ""
                     options: [ { v: "auto", l: "Auto" }, { v: "under", l: "Under" }, { v: "edge", l: "Window edge" } ]
                     write: (k, v) => yp.arranger.setCentreScrub(v) }

        // a stack's own, the bar's too
        KnobChoice { visible: yp.box; arranger: yp.arranger; label: "Direction"; key: "dir"; current: yp.dir
                     options: [ { v: "across", l: "Across" }, { v: "down", l: "Down" } ]
                     write: (k, v) => yp.arranger.setDir(v) }
        KnobNum { visible: yp.box; arranger: yp.arranger; label: "Gap"; key: "gap"; lo: 0; hi: 32; value: yp.px("gap", 0) }
        KnobChoice { visible: yp.box; arranger: yp.arranger; label: "Align"; key: "align"
                     current: yp.item && ["start", "centre", "end", "stretch"].indexOf(yp.item.align) >= 0
                              ? yp.item.align : (yp.dir === "down" ? "stretch" : "centre")
                     options: [ { v: "start", l: "Start" }, { v: "centre", l: "Centre" }, { v: "end", l: "End" }, { v: "stretch", l: "Stretch" } ] }
        KnobChoice { visible: yp.box; arranger: yp.arranger; label: "Justify"; key: "justify"
                     current: yp.item && (yp.item.justify === "centre" || yp.item.justify === "end") ? yp.item.justify : "start"
                     options: [ { v: "start", l: "Start" }, { v: "centre", l: "Centre" }, { v: "end", l: "End" } ]
                     map: (v) => v === "start" ? undefined : v }
        KnobChoice { visible: yp.box; arranger: yp.arranger; label: "Fold"; key: "fold"
                     current: yp.item && yp.item.fold === "clip" ? "clip" : "squeeze"
                     options: [ { v: "squeeze", l: "Squeeze" }, { v: "clip", l: "Clip" } ]
                     map: (v) => v === "squeeze" ? undefined : v }
        KnobNum { visible: yp.box && !!yp.item && yp.item.justify === "centre"; arranger: yp.arranger; label: "Offset"; key: "offset"; lo: -16; hi: 16
                  value: yp.px("offset", 0); write: (k, v) => yp.arranger.setKnob(k, v === 0 ? undefined : v) }
        KnobNum { visible: yp.box; arranger: yp.arranger; label: "Padding"; key: "pad"; lo: 0; hi: 32; value: yp.px("pad", 0)
                  write: (k, v) => yp.arranger.setKnobs({ pad: v === 0 ? undefined : v, padTop: undefined, padRight: undefined,
                                                          padBottom: undefined, padLeft: undefined }) }
        Item {
            visible: yp.item !== null
            width: parent.width; height: Theme.sp(30)
            Row {
                x: Theme.gap(10); anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.gap(6)
                PushButton { objectName: "wrapButton"; height: Theme.sp(24); label: "Wrap" + (yp.arranger ? yp.arranger.keyLabel("editWrap") : "")
                             enabled: !yp.isRoot; opacity: enabled ? 1 : 0.5; onClicked: yp.arranger.wrapPick() }
                PushButton { objectName: "unwrapButton"; height: Theme.sp(24); label: "Unwrap" + (yp.arranger ? yp.arranger.keyLabel("editUnwrap") : "")
                             visible: yp.look; onClicked: yp.arranger.unwrapPick() }
            }
        }

        // an item's own, a stack's included: its size, then what its type has
        KnobSize { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Size"; key: yp.sizeKey; tag: "size" }
        KnobNum { visible: yp.type === "thumb"; arranger: yp.arranger; label: "Art"; key: "width"; tag: "art"; lo: 16; hi: 96; value: yp.px("width", 48)
                  write: (k, v) => yp.arranger.setKnobs({ width: v, height: Math.round(v * 28 / 48) }) }
        KnobNum { visible: yp.type === "thumb"; arranger: yp.arranger; label: "Art height"; key: "height"; tag: "artHeight"; lo: 12; hi: 96; value: yp.px("height", 28) }
        KnobNum { visible: yp.type === "thumb"; arranger: yp.arranger; label: "Corners"; key: "corners"; lo: 0; hi: 48; value: yp.px("corners", 2) }
        KnobNum { visible: yp.type === "title"; arranger: yp.arranger; label: "Text size"; key: "size"; lo: 9; hi: 18
                  value: yp.sz("size", yp.item && yp.item.lines === 1 ? 12 : 13) }
        // the artist's place is the title's line count: below is 2, inline is 1
        KnobChoice { visible: yp.type === "title"; arranger: yp.arranger; label: "Artist"; key: "artist"
                     current: !yp.item ? "below" : yp.item.artist === "none" ? "none" : yp.item.lines === 1 ? "inline" : "below"
                     options: [ { v: "below", l: "Below" }, { v: "inline", l: "Inline" }, { v: "none", l: "None" } ]
                     write: (k, v) => yp.arranger.setTitleArtist(v) }
        KnobNum { visible: yp.type === "title" || yp.type === "artist"; arranger: yp.arranger; label: "Max width"; key: "maxW"; lo: 0; hi: 800; step: 10
                  value: yp.px("maxW", 0); write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
        KnobNum { visible: yp.key; arranger: yp.arranger; label: "Key size"; key: "size"; lo: 18; hi: 40; value: yp.sz("size", 28) }
        KnobNum { visible: yp.key; arranger: yp.arranger; label: "Glyph size"; key: "glyph"; lo: 8; hi: 32
                  value: yp.px("glyph", Math.round(0.62 * yp.sz("size", 28))) }
        KnobChoice { visible: yp.key || (yp.type === "button" && !!yp.item && !String(yp.item.id || "").startsWith("plugin:"))
                     arranger: yp.arranger; label: "Show"; key: "show"
                     current: yp.item && yp.item.show === "word" ? "word" : "glyph"
                     options: [ { v: "glyph", l: "Glyph" }, { v: "word", l: "Word" } ]; map: (v) => v === "word" ? "word" : undefined }
        KnobChoice { visible: yp.key && yp.type !== "playdisc"; arranger: yp.arranger; label: "Disc"; key: "disc"
                     current: yp.item ? yp.item.disc === true : false; options: yp.onOff; map: (v) => v ? true : undefined }
        KnobNum { visible: yp.disc; arranger: yp.arranger; label: "Disc width"; key: "discW"; lo: 0; hi: 96; value: yp.px("discW", 0)
                  write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
        KnobNum { visible: yp.disc; arranger: yp.arranger; label: "Disc height"; key: "discH"; lo: 0; hi: 64; value: yp.px("discH", 0)
                  write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Track"; key: "track"; lo: 2; hi: 16; value: yp.px("track", 6) }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Height"; key: "height"; tag: "scrubHeight"; lo: 4; hi: 40; value: yp.px("height", 24) }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Hover"; key: "hover"; lo: 0; hi: 24; value: yp.px("hover", yp.px("track", 6) + 2) }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Corners"; key: "corners"; tag: "scrubCorners"; lo: 0; hi: 12
                  value: yp.px("corners", Math.round(yp.px("track", 6) / 2)) }
        KnobChoice { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Bubble"; key: "bubble"
                     current: yp.item ? yp.item.bubble !== false : true; options: yp.onOff; map: (v) => v ? undefined : false }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Own width"; key: "width"; tag: "scrubWidth"; lo: 80; hi: 600; step: 10; value: yp.px("width", 200) }
        KnobNum { visible: yp.type === "scrub"; arranger: yp.arranger; label: "Knob"; key: "knob"; lo: -1; hi: 24; value: yp.px("knob", -1)
                  write: (k, v) => yp.arranger.setKnob(k, v >= 0 ? v : undefined) }
        KnobChoice { visible: yp.type === "time"; arranger: yp.arranger; label: "After the elapsed"; key: "second"
                     current: yp.item ? (yp.item.second || "total") : "total"
                     options: [ { v: "total", l: "Total" }, { v: "countdown", l: "Countdown" } ]
                     map: (v) => v === "total" ? undefined : v }
        KnobNum { visible: yp.type === "button"; arranger: yp.arranger; label: "Button size"; key: "size"; lo: 16; hi: 32; value: yp.sz("size", 22) }
        KnobNum { visible: ["elapsed", "total", "countdown", "time", "artist"].indexOf(yp.type) >= 0; arranger: yp.arranger
                  label: "Text size"; key: "size"; lo: 9; hi: 16; value: yp.sz("size", 11) }
        KnobMenu { visible: yp.sized; arranger: yp.arranger; ed: yp.ed; label: "Size step"; key: "size"; tag: "sizeStep"
                   options: yp.steps; current: yp.stepOf("size") }
        KnobNum { visible: yp.type === "spacer"; arranger: yp.arranger; label: "Spacer"; key: "width"; tag: "spacer"; lo: 0; hi: 240; step: 2; value: yp.px("width", 16) }
        KnobNum { visible: yp.type === "volume"; arranger: yp.arranger; label: "Length"; key: "width"; tag: "length"; lo: 40; hi: 240; step: 2; value: yp.px("width", 90) }
        KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Gap before"; key: "gapBefore"; lo: 0; hi: 40
                  value: yp.px("gapBefore", yp.parentGap) }
        KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Gap after"; key: "gapAfter"; lo: 0; hi: 40
                  value: yp.px("gapAfter", 0); write: (k, v) => yp.arranger.setKnob(k, v === 0 ? undefined : v) }
        KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Hide under"; key: "hideUnder"; lo: 0; hi: 1200
                  value: yp.px("hideUnder", 0); write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
        KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Drop order"; key: "dropOrder"; lo: 0; hi: 9
                  value: yp.px("dropOrder", 0); write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
        KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Replaces order"; key: "replaces"; lo: 0; hi: 9
                  value: yp.px("replaces", 0); write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }

        // More: a stack's sides, an item's place in its stack
        Item {
            visible: yp.item !== null
            width: parent.width; height: Theme.sp(30)
            SelectTab {
                objectName: "moreChip"
                x: Theme.gap(10); anchors.verticalCenter: parent.verticalCenter
                style: Theme.chips
                label: "More"
                active: !!yp.arranger && yp.arranger.more
                hover: moreMa.containsMouse; pressed: moreMa.pressed
                fontSize: 11
                width: implicitWidth; height: Theme.ctl(22)
                MouseArea { id: moreMa; anchors.fill: parent; hoverEnabled: true; onClicked: yp.arranger.more = !yp.arranger.more }
            }
        }
        Column {
            width: parent.width
            visible: yp.item !== null && yp.arranger.more
            Repeater {
                model: [ { k: "padTop", l: "Pad top" }, { k: "padRight", l: "Pad right" }, { k: "padBottom", l: "Pad bottom" }, { k: "padLeft", l: "Pad left" } ]
                KnobNum { required property var modelData; visible: yp.box; arranger: yp.arranger; label: modelData.l; key: modelData.k
                          lo: 0; hi: 32; value: yp.px(modelData.k, yp.px("pad", 0)) }
            }
            KnobSize { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Cross"; key: yp.crossKey; tag: "cross" }
            KnobChoice { visible: yp.item !== null && !yp.isRoot && yp.item[yp.sizeKey] !== "fill"; arranger: yp.arranger; label: "Shrink"; key: "shrink"
                         current: yp.item ? yp.item.shrink === true : false; options: yp.onOff; map: (v) => v ? true : undefined }
            KnobNum { visible: yp.item !== null && !yp.isRoot && yp.item.shrink === true; arranger: yp.arranger
                      label: "Shrink order"; key: "shrinkOrder"; lo: 0; hi: 9
                      value: yp.px("shrinkOrder", 0); write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
            KnobNum { visible: yp.item !== null && !yp.isRoot && (typeof yp.item[yp.sizeKey] !== "number" || yp.item.shrink === true); arranger: yp.arranger
                      label: yp.parentDir === "down" ? "Min height" : "Min width"; key: yp.parentDir === "down" ? "minH" : "minW"; tag: "minLength"
                      lo: 0; hi: 400; step: 2; value: yp.px(yp.parentDir === "down" ? "minH" : "minW", 0)
                      write: (k, v) => yp.arranger.setKnob(k, v > 0 ? v : undefined) }
            // a child of the bar: Sides runs it to the bar's sides, only down a down bar
            KnobChoice { visible: yp.path !== null && yp.path.length === 1; arranger: yp.arranger; label: "Edge"; key: "reach"
                         current: yp.item && (yp.item.reach === "sides" || yp.item.reach === "bottom") ? yp.item.reach : ""
                         options: yp.arranger && yp.arranger.root && yp.arranger.root.dir === "down"
                                  ? [ { v: "", l: "Off" }, { v: "sides", l: "Sides" }, { v: "bottom", l: "On" } ]
                                  : [ { v: "", l: "Off" }, { v: "bottom", l: "On" } ]
                         map: (v) => v === "" ? undefined : v }
            KnobChoice { visible: yp.item !== null && !yp.isRoot && yp.parentDir === "across"; arranger: yp.arranger; label: "Centre"; key: "centre"
                         current: yp.item ? yp.item.centre === true : false; options: yp.onOff; map: (v) => v ? true : undefined }
            KnobNum { visible: yp.item !== null && !yp.isRoot; arranger: yp.arranger; label: "Vertical offset"; key: "dy"; lo: -12; hi: 12; value: yp.px("dy", 0)
                      write: (k, v) => yp.arranger.setKnob(k, v === 0 ? undefined : v) }
            KnobChoice { visible: yp.type === "title"; arranger: yp.arranger; label: "Skeleton"; key: "skeleton"
                         current: yp.item ? yp.item.skeleton !== false : true; options: yp.onOff; map: (v) => v ? undefined : false }
            KnobChoice { visible: yp.type === "title"; arranger: yp.arranger; label: "Hug text"; key: "hug"
                         current: yp.item ? yp.item.hug === true : false; options: yp.onOff; map: (v) => v ? true : undefined }
            Repeater {
                model: [ { k: "insetTop", l: "Inset top" }, { k: "insetRight", l: "Inset right" }, { k: "insetBottom", l: "Inset bottom" }, { k: "insetLeft", l: "Inset left" } ]
                KnobNum { required property var modelData; visible: yp.look; arranger: yp.arranger; label: modelData.l; key: modelData.k
                          lo: -24; hi: 24; value: yp.px(modelData.k, yp.px("inset", 0)) }
            }
        }

        // the shelf: always the editor's own arranger
        Item { width: parent.width; height: Theme.gap(10) }
        Rule { role: "divider"; x: Theme.gap(10); width: parent.width - Theme.gap(16); height: Theme.hairline }
        LayoutShelf {
            x: Theme.gap(6); width: parent.width - Theme.gap(12)
            topPadding: Theme.gap(8)
            arranger: yp.ed ? yp.ed.arranger : null
        }
    }
}
