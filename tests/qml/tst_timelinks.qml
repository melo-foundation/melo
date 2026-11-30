import QtQuick
import QtTest
import "../../src/qml/components/nowplaying/timelinks.js" as TL

// A description's timestamps become seek links; the rest stays plain, escaped text.
TestCase {
    name: "TimeLinks"

    function test_linksTimestampsWithinTheTrack() {
        const out = TL.linkTimes("0:00 Intro\n1:23 Verse\n1:02:03 Outro", 4000)
        compare(out, '<a href="t:0">0:00</a> Intro<br><a href="t:83">1:23</a> Verse<br><a href="t:3723">1:02:03</a> Outro')
    }
    function test_pastTheEndStaysPlain() {
        compare(TL.linkTimes("at 5:00", 120), "at 5:00")
    }
    function test_unknownDurationLinksEveryTime() {
        compare(TL.linkTimes("at 5:00", 0), 'at <a href="t:300">5:00</a>')
    }
    function test_notTimes() {
        // a ratio, a version, a four-part run and seconds past 59 are not timestamps
        compare(TL.linkTimes("16:9 v1.2:3 12:30:45:10 3:75", 0), "16:9 v1.2:3 12:30:45:10 3:75")
    }
    function test_escapesMarkup() {
        compare(TL.linkTimes("<b>a & b</b>", 0), "&lt;b&gt;a &amp; b&lt;/b&gt;")
    }
    function test_seconds() {
        compare(TL.seconds("t:83"), 83)
        compare(TL.seconds("https://x"), -1)
    }
}
