export function parsePartialJson(text: string): unknown {
  let i = 0;
  const n = text.length;
  const CUT = Symbol("cut");
  const ws = () => { while (i < n && /\s/.test(text[i])) i++; };
  const value = (): unknown => {
    ws();
    if (i >= n) return CUT;
    const c = text[i];
    if (c === "{") {
      i++;
      const o: Record<string, unknown> = {};
      for (;;) {
        ws();
        if (i >= n) return o;
        if (text[i] === "}") { i++; return o; }
        if (text[i] === ",") { i++; continue; }
        const k = value();
        if (k === CUT || typeof k !== "string") return o;
        ws();
        if (text[i] !== ":") return o;
        i++;
        const v = value();
        if (v === CUT) return o;
        o[k] = v;
      }
    }
    if (c === "[") {
      i++;
      const a: unknown[] = [];
      for (;;) {
        ws();
        if (i >= n) return a;
        if (text[i] === "]") { i++; return a; }
        if (text[i] === ",") { i++; continue; }
        const v = value();
        if (v === CUT) return a;
        a.push(v);
      }
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      if (j >= n) { i = n; return CUT; }
      const s = JSON.parse(text.slice(i, j + 1));
      i = j + 1;
      return s;
    }
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
    if (!m) { i = n; return CUT; }
    if (i + m[0].length >= n && /\d$/.test(m[0])) { i = n; return CUT; }
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const v = value();
  return v === CUT ? undefined : v;
}
