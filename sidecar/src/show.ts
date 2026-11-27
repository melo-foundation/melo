/** A JSON value as text for a message. Never throws: JSON can hold an
 *  object whose own `toString` is not a function, which String() and template
 *  literals throw on. */
export function show(v: unknown): string {
  if (typeof v === "string") return v;
  try { return JSON.stringify(v) ?? String(v); } catch { return "?"; }
}
