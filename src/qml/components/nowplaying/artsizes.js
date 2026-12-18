.pragma library

function sizes(thumb, hasLarge) {
    const t = String(thumb || "")
    const dl = /^(file:\/\/.*\/thumbs\/)([A-Za-z0-9_-]{11})\.[a-z]+$/.exec(t)
    if (dl)
        return (hasLarge && hasLarge(dl[2]) ? [dl[1] + dl[2] + "-large.jpg"] : [])
            .concat(["https://i.ytimg.com/vi/" + dl[2] + "/maxresdefault.jpg",
                     "https://i.ytimg.com/vi/" + dl[2] + "/hq720.jpg", t])
    const vi = /ytimg\.com\/vi(?:_webp)?\/([^\/]+)\//.exec(t)
    if (vi)
        return ["https://i.ytimg.com/vi/" + vi[1] + "/maxresdefault.jpg",
                "https://i.ytimg.com/vi/" + vi[1] + "/hq720.jpg", t]
    const gu = /^(https:\/\/[a-z0-9-]+\.(?:googleusercontent|ggpht)\.com\/[^=]+)=([^?#]*)$/.exec(t)
    if (gu) {
        const flags = gu[2].split("-").filter(p => !/^[whs]\d+$/.test(p))
        return [gu[1] + "=" + ["w1200", "h1200"].concat(flags).join("-"), t]
    }
    return [t]
}
