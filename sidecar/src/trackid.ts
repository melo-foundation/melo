import { createHash } from "crypto";

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function isSafeIdForPath(id: unknown): id is string {
  if (typeof id !== "string") return false;
  if (!SAFE.test(id)) return false;
  if (id.includes("..")) return false;
  if (RESERVED.test(id)) return false;
  return true;
}

export function storageStemForTrack(id: unknown): string | null {
  if (typeof id !== "string" || !id.trim() || id.length > 256) return null;
  const raw: string = id;
  if (isSafeIdForPath(id)) return raw;
  if (/[\\/\0]/.test(raw) || raw.includes("..")) return null;
  const hash = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  const clean = raw.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return clean ? `p-${clean}-${hash}` : `p-${hash}`;
}

export function assertSafeIdForPath(id: unknown, what: string): string {
  if (!isSafeIdForPath(id))
    throw new Error(`melo: refusing to use ${JSON.stringify(String(id)).slice(0, 80)} as a ${what} filename`);
  return id;
}
