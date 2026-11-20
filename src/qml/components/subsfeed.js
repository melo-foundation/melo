.pragma library
.import "creatorpage.js" as CP

// The Subscriptions page's words and menus, kept out of the view so tests can
// read them: a row's age and marks, and the left pane's channel and group menus.

// "5m", "3h", "2d", "4w", "6mo", "1y"; "" for no time
function age(ms, now) {
    if (!ms) return ""
    const d = Math.max(0, (now || Date.now()) - ms)
    const m = Math.floor(d / 60000)
    if (m < 60) return Math.max(1, m) + "m"
    const h = Math.floor(m / 60)
    if (h < 24) return h + "h"
    const days = Math.floor(h / 24)
    if (days < 7) return days + "d"
    if (days < 30) return Math.floor(days / 7) + "w"
    if (days < 365) return Math.floor(days / 30) + "mo"
    return Math.floor(days / 365) + "y"
}

function duration(s) {
    if (!s) return ""
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
    const ss = (sec < 10 ? "0" : "") + sec
    return h > 0 ? h + ":" + (m < 10 ? "0" : "") + m + ":" + ss : m + ":" + ss
}

// the badges a row carries, in order
function marks(r) {
    const out = []
    if (r.upcoming) out.push("Upcoming")
    else if (r.live) out.push("Live")
    if (r.short) out.push("Short")
    if (r.membersOnly) out.push("Members")
    return out
}

function playable(r) { return !r.upcoming && !r.membersOnly }

// "Updated 5m ago" style live state for the header
function updated(at, now) {
    return at ? "Updated " + age(at, now) + " ago" : ""
}

// The menu of one channel row. ctx: { reader, subs, nav, signedIn, rpc(method, params),
// newGroup(channelId), play(tracks) }
function channelActs(row, ctx) {
    const acts = []
    const key = "c:" + row.channelId
    const ch = { id: row.channelId, name: row.label, avatar: row.avatar || "" }
    acts.push({ label: "Play all", act: () => ctx.play(ctx.reader.playAllTracks(key)) },
        { label: "Shuffle all", act: () => ctx.play(ctx.reader.playAllTracks(key), true) })
    if (row.count > 0) {
        acts.push({ label: "Play all new", act: () => ctx.play(ctx.reader.newTracks(key)) })
        acts.push({ label: "Mark all seen", act: () => ctx.reader.markSeenIn(key) })
    }
    if (ctx.nav && ctx.nav.available)
        acts.push({ label: "Go to channel", rule: acts.length > 0, act: () => ctx.nav.openCreator(ch) })
    if (ctx.copy && ctx.openUrl) {
        const links = CP.linkActs(ch, ctx.copy, ctx.openUrl)
        if (links.length) links[0] = Object.assign({ rule: acts.length > 0 }, links[0])
        for (const l of links) acts.push(l)
    }
    const groups = ctx.reader.groups
    const inGroups = ctx.reader.groupsOf(row.channelId)
    for (let i = 0; i < groups.length; i++) {
        const g = groups[i]
        const on = inGroups.indexOf(g.id) >= 0
        acts.push({ label: g.name, check: on, rule: i === 0,
                    act: () => on ? ctx.reader.removeFromGroup(g.id, row.channelId) : ctx.reader.addToGroup(g.id, row.channelId) })
    }
    acts.push({ label: "New group…", rule: groups.length === 0, act: () => ctx.newGroup(row.channelId) })
    if (row.origin === "melo")
        acts.push({ label: "Move to every account", rule: true, act: () => moveList(ctx, ch, "every") })
    else if (row.origin === "every")
        acts.push({ label: "Move to this account", rule: true, act: () => moveList(ctx, ch, "") })
    if (row.origin === "youtube" && ctx.signedIn) {
        if (row.hidden) acts.push({ label: "Unhide", rule: true, act: () => ctx.rpc("subs/unhide", { ids: [row.channelId] }) })
        else acts.push({ label: "Hide", rule: true, act: () => ctx.rpc("subs/hide", { id: row.channelId }) })
    }
    acts.push({ label: "Unsubscribe", rule: row.origin !== "youtube" || !ctx.signedIn,
                act: () => ctx.subs.unsubscribe(ch) })
    return acts
}

// The menu of the All row
function allActs(row, ctx) {
    const acts = [{ label: "Play all", act: () => ctx.play(ctx.reader.playAllTracks("all")) },
        { label: "Shuffle all", act: () => ctx.play(ctx.reader.playAllTracks("all"), true) }]
    if (row.count > 0) {
        acts.push({ label: "Play all new", act: () => ctx.play(ctx.reader.newTracks("all")) })
        acts.push({ label: "Mark all seen", act: () => ctx.reader.markSeenIn("all") })
    }
    return acts
}

// a local subscription from this identity's list to every account's, or back
function moveList(ctx, ch, to) {
    const from = to === "every" ? "" : "every"
    ctx.rpc("subs/add", { channel: { id: ch.id, name: ch.name, avatar: ch.avatar }, scope: to })
    ctx.rpc("subs/remove", { id: ch.id, scope: from })
}

// The menu of one group row. ctx as above, plus rename(groupId), count of groups.
function groupActs(row, index, ctx) {
    const acts = []
    const key = "g:" + row.groupId
    acts.push({ label: "Play all", act: () => ctx.play(ctx.reader.playAllTracks(key)) },
        { label: "Shuffle all", act: () => ctx.play(ctx.reader.playAllTracks(key), true) })
    if (row.count > 0) {
        acts.push({ label: "Play all new", act: () => ctx.play(ctx.reader.newTracks(key)) })
        acts.push({ label: "Mark all seen", act: () => ctx.reader.markSeenIn(key) })
    }
    acts.push({ label: row.expanded ? "Hide channels" : "Show channels", rule: true,
                act: () => ctx.reader.setGroupOpen(row.groupId, !row.expanded) })
    acts.push({ label: "Rename…", act: () => ctx.rename(row.groupId, row.label) })
    const n = ctx.reader.groups.length
    if (index > 0) acts.push({ label: "Move up", act: () => ctx.reader.moveGroup(row.groupId, index - 1) })
    if (index < n - 1) acts.push({ label: "Move down", act: () => ctx.reader.moveGroup(row.groupId, index + 1) })
    acts.push({ label: "Delete", rule: true, act: () => ctx.reader.deleteGroup(row.groupId) })
    return acts
}
