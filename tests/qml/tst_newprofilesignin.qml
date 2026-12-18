import QtQuick
import QtTest
import "../../src/qml"
import "../../src/qml/components"
import "../../src/qml/components/accounts.js" as Accounts

Item {
    id: root
    width: 500; height: 400
    PromptDialog { id: prompt }
    QtObject {
        id: fakeSettings
        property string cookieSource: "guest"
        property string cookieProfile: "Default"
        property string browser: ""
        property string legacyLogin: "off"
        property var browserAccess: ({})
    }

    TestCase {
        name: "NewProfileSignIn"
        when: windowShown

        readonly property var ada: ({ signedIn: true, account: { name: "Ada Lovelace", handle: "@ada" } })
        readonly property var bob: ({ signedIn: true, account: { name: "Bob", handle: "@bob" } })
        readonly property var lb: ({ service: "listenbrainz", name: "ListenBrainz",
                                     accounts: [{ label: "Jazz", from: "Jazz" }, { label: "Work", from: "Work" }] })

        function initTestCase() {
            Function("return this")().Settings = fakeSettings
        }

        function list(profiles, status, browsers) {
            return Accounts.entries({ profiles: profiles, browsers: browsers || [], cookieSource: "guest",
                                      cookieProfile: profiles[0], browser: "", status: status,
                                      access: { firefox: true } })
        }

        function test_no_signed_in_profile_offers_only_no_sign_in() {
            const c = Accounts.signInChoices(list(["Default", "Jazz"], { "guest:Jazz": { signedIn: false, account: null } }))
            compare(c, [{ label: "No sign-in", value: "" }])
        }

        function test_one_choice_per_distinct_account() {
            const c = Accounts.signInChoices(list(["Default", "Jazz", "Work", "Zed"],
                { "guest:Default": ada, "guest:Jazz": ada, "guest:Work": bob, "guest:Zed": { signedIn: false } }))
            compare(c.map((x) => x.label), ["No sign-in", "Ada Lovelace", "Bob"])
            compare(c.map((x) => x.value), ["", "Default", "Work"])
        }

        function test_accounts_with_the_same_name_and_no_handle_stay_apart() {
            const c = Accounts.signInChoices(list(["Default", "Jazz", "Work"],
                { "guest:Default": { signedIn: true, account: { name: "Sam" } },
                  "guest:Jazz": { signedIn: true, account: { name: "Sam" } },
                  "guest:Work": { signedIn: true, account: { name: "Sam", handle: "@sam" } } }))
            compare(c.map((x) => x.value), ["", "Default", "Jazz", "Work"])
        }

        function test_a_signed_in_profile_without_a_name_is_offered_by_its_profile() {
            const c = Accounts.signInChoices(list(["Default", "Jazz"],
                { "guest:Default": { signedIn: true, account: null }, "guest:Jazz": { signedIn: true, account: null } }))
            compare(c.map((x) => x.label), ["No sign-in", "Default", "Jazz"])
        }

        function test_a_browser_sign_in_is_not_offered() {
            const c = Accounts.signInChoices(list(["Default"], { "browser:firefox": ada }, ["firefox"]))
            compare(c.map((x) => x.label), ["No sign-in"])
        }

        function test_one_service_row_per_service_with_an_account() {
            const s = Accounts.signInServices(list(["Default", "Work"], { "guest:Work": bob }), [lb])
            compare(s.map((x) => x.service), ["youtube", "listenbrainz"])
            compare(s.map((x) => x.label), ["YouTube", "ListenBrainz"])
            compare(s[0].choices, [{ label: "No sign-in", value: "" }, { label: "Bob", value: "Work" }])
            compare(s[1].choices, [{ label: "No sign-in", value: "" }, { label: "Jazz", value: "Jazz" },
                                   { label: "Work", value: "Work" }])
        }

        function test_a_service_without_a_signed_in_account_gets_no_row() {
            const none = list(["Default"], { "guest:Default": { signedIn: false } })
            compare(Accounts.signInServices(none, []), [])
            compare(Accounts.signInServices(none, [{ service: "x", name: "X", accounts: [] }]), [])
            compare(Accounts.signInServices(none, null), [])
            compare(Accounts.signInServices(none, [lb]).map((x) => x.service), ["listenbrainz"])
            compare(Accounts.signInServices(list(["Default"], { "guest:Default": ada }), []).map((x) => x.service), ["youtube"])
        }

        function test_create_params_carry_one_pick_per_service_and_no_sign_in_none() {
            compare(Accounts.createParams("New", {}), { name: "New" })
            compare(Accounts.createParams("New", undefined), { name: "New" })
            compare(Accounts.createParams("New", { youtube: "", listenbrainz: "" }), { name: "New" })
            compare(Accounts.createParams("New", { youtube: "Work", listenbrainz: "" }),
                    { name: "New", signIns: [{ service: "youtube", from: "Work" }] })
            compare(Accounts.createParams("New", { youtube: "Work", listenbrainz: "Jazz" }),
                    { name: "New", signIns: [{ service: "youtube", from: "Work" }, { service: "listenbrainz", from: "Jazz" }] })
        }

        readonly property var services: [
            { service: "youtube", label: "YouTube",
              choices: [{ label: "No sign-in", value: "" }, { label: "Ada Lovelace", value: "Default" }, { label: "Bob", value: "Work" }] },
            { service: "listenbrainz", label: "ListenBrainz",
              choices: [{ label: "No sign-in", value: "" }, { label: "Jazz", value: "Jazz" }] }]

        function tab(service, label) { return findChild(prompt, "promptChoice:" + service + ":" + label) }
        function shown(service) {
            const out = []
            for (const s of services)
                if (s.service === service)
                    for (const c of s.choices) { const t = tab(service, c.label); if (t && t.visible) out.push(t) }
            return out
        }
        function click(t) {
            const rows = findChild(prompt, "promptChoices")
            tryVerify(() => rows.height > 0)
            waitForItemPolished(rows)
            waitForRendering(root)
            mouseClick(t)
        }

        function test_the_dialog_shows_no_rows_without_services() {
            prompt.promptDialog("New profile name", "", () => {}, [])
            const head = findChild(prompt, "promptChoices")
            verify(head)
            verify(!head.visible)
            prompt.reject()
            prompt.promptDialog("New profile name", "", () => {})
            verify(!head.visible)
            prompt.reject()
            prompt.promptDialog("New profile name", "", () => {},
                                [{ service: "youtube", label: "YouTube", choices: [{ label: "No sign-in", value: "" }] }])
            verify(!findChild(prompt, "promptChoiceRow:youtube").visible)
            prompt.reject()
        }

        function test_the_dialog_shows_one_labelled_row_per_service_on_no_sign_in() {
            let got = null
            prompt.promptDialog("New profile name", "", (name, checked, picks) => { got = [name, picks] }, services)
            verify(findChild(prompt, "promptChoices").visible)
            for (const s of services) {
                const row = findChild(prompt, "promptChoiceRow:" + s.service)
                verify(row && row.visible)
                compare(findChild(row, "promptChoiceLabel").text, s.label)
            }
            compare(shown("youtube").map((x) => x.label), ["No sign-in", "Ada Lovelace", "Bob"])
            compare(shown("listenbrainz").map((x) => x.label), ["No sign-in", "Jazz"])
            verify(tab("youtube", "No sign-in").active && tab("listenbrainz", "No sign-in").active)
            verify(!tab("youtube", "Bob").active && !tab("listenbrainz", "Jazz").active)
            prompt.bodyItem.input.text = "New"
            prompt.accept()
            compare(got, ["New", {}])
        }

        function test_picks_are_independent_per_service() {
            let got = null
            prompt.promptDialog("New profile name", "", (name, checked, picks) => { got = [name, picks] }, services)
            click(tab("listenbrainz", "Jazz"))
            verify(tab("listenbrainz", "Jazz").active)
            verify(tab("youtube", "No sign-in").active)
            click(tab("youtube", "Bob"))
            verify(tab("youtube", "Bob").active && !tab("youtube", "No sign-in").active)
            verify(tab("listenbrainz", "Jazz").active)
            click(tab("youtube", "No sign-in"))
            verify(tab("youtube", "No sign-in").active)
            verify(tab("listenbrainz", "Jazz").active)
            prompt.bodyItem.input.text = "New"
            prompt.accept()
            compare(got, ["New", { listenbrainz: "Jazz" }])
            prompt.promptDialog("New profile name", "", () => {}, services)
            verify(tab("youtube", "No sign-in").active && tab("listenbrainz", "No sign-in").active)
            prompt.reject()
        }

        function test_a_name_asked_again_keeps_the_picks() {
            prompt.promptDialog("A profile named X exists", "X", () => {}, services, { youtube: "Work", listenbrainz: "Jazz" })
            verify(tab("youtube", "Bob").active)
            verify(tab("listenbrainz", "Jazz").active)
            prompt.reject()
        }

        function test_a_status_landing_while_the_dialog_is_open_adds_the_youtube_row() {
            AccountStore.pluginSignIns = []
            AccountStore.profiles = ["Default", "Work"]
            AccountStore.status = ({ "guest:Default": { signedIn: false } })
            let got = null
            prompt.promptDialog("New profile name", "", (name, checked, picks) => { got = picks },
                                () => AccountStore.signInServices)
            verify(!findChild(prompt, "promptChoices").visible)
            AccountStore.status = ({ "guest:Default": { signedIn: false }, "guest:Work": bob })
            tryVerify(() => { const r = findChild(prompt, "promptChoiceRow:youtube"); return r && r.visible })
            verify(findChild(prompt, "promptChoices").visible)
            verify(tab("youtube", "No sign-in").active)
            click(tab("youtube", "Bob"))
            prompt.bodyItem.input.text = "New"
            prompt.accept()
            compare(got, { youtube: "Work" })
            AccountStore.profiles = []
            AccountStore.status = ({})
        }
    }
}
