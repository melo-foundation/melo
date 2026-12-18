import { describe, it, expect } from "vitest";
import { writeFileSync } from "fs";
import { join } from "path";
import { tempDir } from "../test-temp";
import { searchFilters, filtersFor, filterKeys, shownFilters, manifestFilterKeys } from "./search-filters";
import { loadPluginDir } from "./manifest";
import { validateDefinition } from "./definition/validate";
import { definitionRuntime } from "./definition/roles";
import { pluginTrack } from "./manager";
// @ts-expect-error plain JS, no types
import { trackRows } from "../../../plugins/soundcloud/main.js";

const LICENSE = { key: "license", label: "License", options: [{ value: "share", label: "To share" }, { value: "commercial", label: "To use commercially" }] };

describe("source.search.filters", () => {
  it("reads common filters by value and a source's own", () => {
    const { filters, note } = searchFilters({ filters: [{ key: "type", values: ["song"] }, { key: "duration" }, LICENSE] });
    expect(note).toBeUndefined();
    expect(filters!.common).toEqual({ type: ["song"], duration: ["short", "medium", "long"] });
    expect(filters!.custom).toEqual([LICENSE]);
    expect(filterKeys(filters)).toEqual(["type", "duration", "license"]);
  });

  it("drops a bad filter and names it", () => {
    const { filters, note } = searchFilters({ filters: [{ key: "type", values: ["podcast"] }, { key: "genre" }, { key: "duration" },
                                                         { key: "duration" }, { key: "9bad" }] });
    expect(filters!.common).toEqual({ duration: ["short", "medium", "long"] });
    expect(note).toMatch(/^source\.search\.filters: dropped filters\[0\].*filters\[1\] \(genre: needs label and options\).*duration again.*filters\[4\]/);
    expect(searchFilters({ filters: "type" }).note).toBe("source.search.filters must be a list; dropped");
    expect(searchFilters([]).note).toBe("source.search must be { filters }; dropped");
  });

  it("sends a source only what it declares, mapped where the manifest maps it", () => {
    const { filters } = searchFilters({ filters: [{ key: "uploadDate", send: { week: "last_week", year: "last_year" } }, LICENSE] });
    expect(filters!.common.uploadDate).toEqual(["week", "year"]);
    expect(filtersFor(filters, { uploadDate: "week", duration: "short", license: "share", type: "song" }))
      .toEqual({ uploadDate: "last_week", license: "share" });
    expect(filtersFor(filters, { uploadDate: "today", license: "nope" })).toEqual({});
    expect(filtersFor(undefined, { uploadDate: "week" })).toEqual({});
    expect(shownFilters(filters)).toEqual({ common: { uploadDate: ["week", "year"] }, custom: [LICENSE] });
  });

  it("loads from a manifest, a catalogue's only", () => {
    const dir = tempDir("melo-filters-");
    const manifest = (roles: string[]) => ({ id: "f", name: "F", version: "1", apiVersion: 3, capabilities: ["source"],
                                            entry: { sidecar: "main.js" }, source: { roles, search: { filters: [LICENSE] } } });
    writeFileSync(join(dir, "main.js"), "export default function activate() {}");
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest(["stream", "catalogue"])));
    expect(loadPluginDir(dir).manifest!.source!.search!.custom).toEqual([LICENSE]);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest(["stream"])));
    const p = loadPluginDir(dir);
    expect(p.manifest!.source!.search).toBeUndefined();
    expect(p.notes).toContain("source.search: not a catalogue; dropped");
  });
});

describe("a definition's {filter.<key>}", () => {
  const def = { format: 1, search: { request: { url: "https://api.example.com/s", query: { q: "{query}", license: "{filter.license}", d: "{filter.uploadDate}" } },
                                     rows: { each: "items[]", id: "id", title: "title" }, pages: { type: "none" } } };
  const facts = { file: "source.json", network: ["api.example.com"], settingKeys: [], roles: ["catalogue"], hasCode: false };

  it("names only the filters the manifest declares", () => {
    expect(validateDefinition(def, facts)).toMatch(/unknown placeholder \{filter\.license\}/);
    expect(validateDefinition(def, { ...facts, filterKeys: ["license", "uploadDate"] })).toBeNull();
    expect(manifestFilterKeys({ source: { search: { filters: [LICENSE, { key: "uploadDate" }] } } })).toEqual(["uploadDate", "license"]);
  });

  it("sends the chosen value, and leaves out one not chosen", async () => {
    const hits: URL[] = [];
    const rt = definitionRuntime(def as never, {
      id: "f", name: "F", rows: [], network: ["api.example.com"], settings: { get: () => undefined },
      storage: { get: () => undefined, set: () => {} },
      fetch: (async (u: any) => { hits.push(new URL(String(u))); return new Response(JSON.stringify({ items: [{ id: "1", title: "A" }] }), { headers: { "content-type": "application/json" } }); }) as typeof fetch,
    } as never);
    const search = rt.handlers().search as (q: string, o: unknown) => Promise<{ tracks: unknown[] }>;
    expect((await search("blue", { filters: { license: "cc" } })).tracks).toHaveLength(1);
    expect(hits[0].searchParams.get("license")).toBe("cc");
    expect(hits[0].searchParams.has("d")).toBe(false);
    await search("blue", {});
    expect(hits[1].searchParams.has("license")).toBe(false);
  });
});

describe("rows carry their upload date", () => {
  it("keeps an ISO date and drops anything else", async () => {
    expect((await pluginTrack({ id: "a", title: "A", uploaded: "2024-05-01T10:00:00Z" }, "s")).uploaded).toBe("2024-05-01T10:00:00.000Z");
    expect((await pluginTrack({ id: "a", title: "A", uploaded: "soon" }, "s")).uploaded).toBeUndefined();
    expect((await pluginTrack({ id: "a", title: "A", uploaded: 5 }, "s")).uploaded).toBeUndefined();
  });
});

describe("SoundCloud's filters", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");
  const t = (id: number, license: string, created: string) => ({ kind: "track", id, title: `t${id}`, license, created_at: created });
  const rows = [t(1, "cc-by", "2026-05-30T00:00:00Z"), t(2, "all-rights-reserved", "2026-05-30T00:00:00Z"),
                t(3, "cc-by-nc", "2025-01-01T00:00:00Z"), t(4, "no-rights-reserved", "2026-05-01T00:00:00Z")];
  const ids = (f: object) => trackRows(rows, f, now).map((r: any) => r.id);

  it("keeps the licences each choice takes", () => {
    expect(ids({})).toEqual(["sc:1", "sc:2", "sc:3", "sc:4"]);
    expect(ids({ license: "share" })).toEqual(["sc:1", "sc:3", "sc:4"]);
    expect(ids({ license: "commercial" })).toEqual(["sc:1", "sc:4"]);
  });

  it("keeps the upload dates in range, and gives each row its date", () => {
    expect(ids({ uploadDate: "week" })).toEqual(["sc:1", "sc:2"]);
    expect(ids({ uploadDate: "month" })).toEqual(["sc:1", "sc:2", "sc:4"]);
    expect(trackRows(rows, {}, now)[0].uploaded).toBe("2026-05-30T00:00:00Z");
  });
});
