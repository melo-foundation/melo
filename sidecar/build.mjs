import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "fs";

const dev = process.argv.includes("--dev"), watch = process.argv.includes("--watch");
const common = {
  bundle: true, minify: true, platform: "node", format: "esm",
  define: { MELO_DEV_SWITCHES: dev ? "true" : "false",
            __MELO_VERSION__: JSON.stringify(process.env.MELO_VERSION || JSON.parse(readFileSync("package.json", "utf8")).version) },
};
const sibling = (filter, file) => ({ name: file, setup(b) { b.onResolve({ filter }, () => ({ path: `./${file}`, external: true })); } });
const bundles = [
  { ...common, entryPoints: ["src/main.ts"], outfile: "dist/melo-sidecar.mjs", external: ["jsdom"],
    banner: { js: "import{createRequire as __meloCreateRequire}from'module';const require=__meloCreateRequire(import.meta.url);" } },
  { ...common, entryPoints: ["src/potoken-worker.ts"], outfile: "dist/melo-potoken.mjs", external: ["jsdom"] },
  { ...common, entryPoints: ["src/plugin-host.ts"], outfile: "dist/melo-plugin-host.mjs",
    plugins: [sibling(/^\.\/plugins\/definition\/host$/, "melo-plugin-definition.mjs")] },
  { ...common, entryPoints: ["src/plugins/definition/host.ts"], outfile: "dist/melo-plugin-definition.mjs",
    plugins: [sibling(/^\.\/markup$/, "melo-plugin-markup.mjs")] },
  { ...common, entryPoints: ["src/plugins/definition/markup.ts"], outfile: "dist/melo-plugin-markup.mjs" },
  { ...common, entryPoints: ["../scripts/plugin-kit/plugin-test/src/index.ts"], outfile: "dist/melo-kit.mjs",
    banner: { js: "import{createRequire as __meloCreateRequire}from'module';const require=__meloCreateRequire(import.meta.url);" } },
  { ...common, entryPoints: ["src/readings/other.ts"], outfile: "dist/melo-readings.cjs", format: "cjs" },
];
for (const b of bundles) {
  if (watch) await (await esbuild.context(b)).watch();
  else await esbuild.build(b);
}

const BUNDLED_PLUGINS = ["soundcloud", "listenbrainz", "lastfm", "vocadb", "jellyfin", "plex", "opensubsonic"];
rmSync("dist/plugins", { recursive: true, force: true });
mkdirSync("dist/plugins", { recursive: true });
for (const id of BUNDLED_PLUGINS) cpSync(`../plugins/${id}`, `dist/plugins/${id}`, { recursive: true });
