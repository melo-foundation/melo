.pragma library
// A glyph's pixel-grid snapping, shared by every Glyph: each result is kept by what it
// was made from, so a theme switch re-reads the glyphs it has drawn before (gel: 906
// glyphs, 177 ms a switch). Results are shared and read only.

var memo = new Map()
function kept(key, make) {
    var v = memo.get(key)
    if (v !== undefined) return v
    if (memo.size >= 4096) memo.clear()
    v = make()
    memo.set(key, v)
    return v
}

// A fill whose edges all sit on one grid step is pixel art: { unit, base, stepDev }, or null
function grid(fill, paths, k, dpr) {
    if (!fill || paths.length === 0) return null
    return kept("g|" + k + "|" + dpr + "|" + paths.join("\n"), function () {
        if (paths.some(function (s) { return /[.e]/.test(s) })) return null
        var nums = paths.join(" ").match(/-?\d+/g).map(Number)
        var gcd = function (a, b) { return b ? gcd(b, a % b) : a }
        var unit = nums.reduce(function (a, v) { return gcd(a, Math.abs(v - nums[0])) }, 0)
        var step = unit * k * dpr, stepDev = Math.round(step)
        return unit > 0 && stepDev > 0 && Math.abs(stepDev - step) <= 0.2 * step
            ? { unit: unit, base: nums[0], stepDev: stepDev } : null
    })
}

// The paths snapped to the pixel grid, or null when one is not lines along the axes.
// Rounded outward from the glyph's centre, so lines the same distance from it stay the
// same distance apart. A stroke's centre sits mid-pixel for an odd width and on a pixel
// edge otherwise; a fill's edges sit on pixel edges.
function hint(paths, k, t, d, n, size, vb, gr) {
    if (!paths || paths.length === 0) return null
    var key = "h|" + k + "|" + t + "|" + d + "|" + n + "|" + size + "|" + vb + "|"
              + (gr ? gr.unit + "," + gr.base + "," + gr.stepDev : "") + "|" + paths.join("\n")
    return kept(key, function () {
        var c = size / 2 * d
        var c0 = n % 2 ? Math.floor(c) + 0.5 : Math.round(c)
        var o = gr ? Math.round(c + (gr.base - vb / 2) * gr.stepDev / gr.unit) : 0
        var snap = gr ? function (v) { return (o + (v - gr.base) * gr.stepDev / gr.unit) / d } : function (v) {
            var off = (v * k + t) * d - c
            return (c0 + Math.sign(off) * Math.round(Math.abs(off))) / d
        }
        var out = []
        for (var p = 0; p < paths.length; ++p) {
            var tok = paths[p].match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g)
            if (!tok) return null
            var cmd = "", x = 0, y = 0, sx = 0, sy = 0, s = ""
            for (var i = 0; i < tok.length;) {
                if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++]
                if (cmd === "Z") {
                    if (i < tok.length && !/[A-Za-z]/.test(tok[i])) return null
                    s += "Z"; x = sx; y = sy; continue
                }
                var nx = x, ny = y
                if (cmd === "M" || cmd === "L") { nx = +tok[i++]; ny = +tok[i++] }
                else if (cmd === "H") nx = +tok[i++]
                else if (cmd === "V") ny = +tok[i++]
                else return null
                if (isNaN(nx) || isNaN(ny)) return null
                if (cmd === "L" && nx !== x && ny !== y) return null   // diagonal
                s += (cmd === "M" ? "M" : "L") + snap(nx) + " " + snap(ny)
                if (cmd === "M") { sx = nx; sy = ny; cmd = "L" }
                x = nx; y = ny
            }
            out.push(s)
        }
        return out
    })
}
