import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/closejobs.js" as CloseJobs

Item {
    id: root
    width: 500; height: 400
    PromptDialog { id: prompt }

    TestCase {
        name: "CloseJobs"
        when: windowShown

        function test_a_close_with_nothing_running_closes() {
            for (const pick of ["ask", "background", "stop"]) compare(CloseJobs.onClose(pick, false), "close")
        }
        function test_a_close_during_a_job_follows_the_setting() {
            compare(CloseJobs.onClose("ask", true), "ask")
            compare(CloseJobs.onClose("background", true), "background")
            compare(CloseJobs.onClose("stop", true), "stop")
            compare(CloseJobs.onClose("", true), "ask")
        }
        function test_the_question_names_what_runs() {
            compare(CloseJobs.closeText(true, false), "Your library scan is still running")
            compare(CloseJobs.closeText(false, true), "Download all is still running")
            compare(CloseJobs.closeText(true, true), "Your library scan and Download all are still running")
        }
        function test_answers_and_dont_ask_again() {
            compare(CloseJobs.answer("ok", false), { act: "background", keep: "" })
            compare(CloseJobs.answer("ok", true), { act: "background", keep: "background" })
            compare(CloseJobs.answer("alt", true), { act: "stop", keep: "stop" })
            compare(CloseJobs.answer("cancel", true), { act: "cancel", keep: "" })
        }
        function test_the_start_up_prompt_only_for_what_did_not_finish() {
            compare(CloseJobs.unfinishedAsks({ scan: false, downloadAll: false }).length, 0)
            compare(CloseJobs.unfinishedAsks(null).length, 0)
            const both = CloseJobs.unfinishedAsks({ scan: true, downloadAll: true })
            compare(both.map((a) => a.job), ["scan", "downloadAll"])
            compare(both[0].text, "Your library scan didn't finish")
            compare(both[1].text, "Download all didn't finish")
        }

        function test_start_up_follows_the_setting() {
            compare(CloseJobs.onStart("ask"), "ask")
            compare(CloseJobs.onStart("resume"), "resume")
            compare(CloseJobs.onStart("forget"), "forget")
            compare(CloseJobs.onStart(""), "ask")
            compare(CloseJobs.onStart("undefined"), "ask")
        }
        function test_resume_answers_and_dont_ask_again() {
            compare(CloseJobs.resumeAnswer(false, false), { act: "", keep: "" })
            compare(CloseJobs.resumeAnswer(false, true), { act: "forget", keep: "forget" })
            compare(CloseJobs.resumeAnswer(true, false), { act: "resume", keep: "" })
            compare(CloseJobs.resumeAnswer(true, true), { act: "resume", keep: "resume" })
        }
        function offerRun(u, pick, answers) {
            const r = { asked: [], sent: [], kept: [] }
            CloseJobs.offer(u, pick, (text, cb) => { r.asked.push(text); cb(...answers.shift()) },
                            (act, job) => r.sent.push(act + ":" + job), (p) => r.kept.push(p), (f) => f())
            return r
        }
        function test_not_now_asks_again_next_start() {
            const both = { scan: true, downloadAll: true }
            let r = offerRun(both, "ask", [[false, false], [false, false]])
            compare(r.asked.length, 2)
            compare(r.sent, [])
            compare(r.kept, [])
        }
        function test_not_now_with_dont_ask_again_forgets_and_stops_asking() {
            const r = offerRun({ scan: true, downloadAll: true }, "ask", [[false, true]])
            compare(r.asked, ["Your library scan didn't finish"])
            compare(r.sent, ["forget:scan", "forget:downloadAll"])
            compare(r.kept, ["forget"])
            const next = offerRun({ scan: true, downloadAll: false }, "forget", [])
            compare(next.asked, [])
            compare(next.sent, ["forget:scan"])
        }
        function test_resume_with_dont_ask_again_always_resumes() {
            const r = offerRun({ scan: true, downloadAll: true }, "ask", [[true, true]])
            compare(r.asked.length, 1)
            compare(r.sent, ["resume:scan", "resume:downloadAll"])
            compare(r.kept, ["resume"])
            const next = offerRun({ scan: false, downloadAll: true }, "resume", [])
            compare(next.asked, [])
            compare(next.sent, ["resume:downloadAll"])
        }
        function test_resume_alone_asks_the_next_job() {
            const r = offerRun({ scan: true, downloadAll: true }, "ask", [[true, false], [false, false]])
            compare(r.asked.length, 2)
            compare(r.sent, ["resume:scan"])
            compare(r.kept, [])
        }
        function test_the_resume_prompt_has_dont_ask_again_left_of_its_buttons() {
            let got = null
            prompt.askDialog("Your library scan didn't finish", "Resume", "Not now", "Don't ask again", (ok, keep) => { got = [ok, keep] })
            verify(prompt.visible)
            const check = findChild(prompt, "promptCheck"), ok = findChild(prompt, "promptOk"), cancel = findChild(prompt, "promptCancel")
            verify(check.visible)
            verify(!findChild(prompt, "promptAlt").visible)
            compare(ok.label, "Resume")
            compare(cancel.label, "Not now")
            waitForRendering(prompt)
            const c = check.mapToItem(prompt, 0, 0), n = cancel.mapToItem(prompt, 0, 0), o = ok.mapToItem(prompt, 0, 0)
            verify(c.x + check.width < n.x, "the checkbox sits left of the buttons")
            verify(n.x < o.x, "Resume is last")
            compare(Math.round(c.y + check.height / 2), Math.round(n.y + cancel.height / 2))
            mouseClick(check)
            verify(prompt.checkValue)
            mouseClick(cancel)
            compare(got, [false, true])
            prompt.askDialog("Download all didn't finish", "Resume", "Not now", "Don't ask again", (ok, keep) => { got = [ok, keep] })
            verify(!prompt.checkValue)
            mouseClick(findChild(prompt, "promptCancel"))
            compare(got, [false, false])
        }
        function test_the_close_prompt_has_three_buttons_and_dont_ask_again() {
            let got = null
            prompt.chooseDialog("Your library scan is still running", "Finish in background", "Stop", "Cancel",
                                "Don't ask again", (b, keep) => { got = [b, keep] })
            verify(prompt.visible)
            const ok = findChild(prompt, "promptOk"), alt = findChild(prompt, "promptAlt"), cancel = findChild(prompt, "promptCancel")
            compare(ok.label, "Finish in background")
            compare(alt.label, "Stop")
            compare(cancel.label, "Cancel")
            verify(alt.visible)
            prompt.checkValue = true
            wait(50)
            mouseClick(alt)
            compare(got, ["alt", true])
            verify(!prompt.visible)
            prompt.chooseDialog("q", "A", "B", "C", "", (b) => { got = [b] })
            prompt.reject()
            compare(got, ["cancel"])
            prompt.askDialog("Your library scan didn't finish", "Resume", "Not now", "", (yes) => { got = [yes] })
            verify(!findChild(prompt, "promptAlt").visible)
            prompt.reject()
            compare(got, [false])
        }
    }
}
