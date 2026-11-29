// node build.mjs [--dev] [--watch]: the three bundles in dist/. --dev builds the test switches in
// (MELO_DEV_SWITCHES); release builds run without it, so their switches are compiled out.
import * as esbuild from "esbuild";

const dev = process.argv.includes("--dev"), watch = process.argv.includes("--watch");
const common = {
  bundle: true, minify: true, platform: "node", format: "esm",
  define: { MELO_DEV_SWITCHES: dev ? "true" : "false" },
};
const bundles = [
  { ...common, entryPoints: ["src/main.ts"], outfile: "dist/melo-sidecar.mjs", external: ["jsdom"],
    banner: { js: "import{createRequire as __meloCreateRequire}from'module';const require=__meloCreateRequire(import.meta.url);" } },
  { ...common, entryPoints: ["src/potoken-worker.ts"], outfile: "dist/melo-potoken.mjs", external: ["jsdom"] },
  { ...common, entryPoints: ["src/plugin-host.ts"], outfile: "dist/melo-plugin-host.mjs" },
];
for (const b of bundles) {
  if (watch) await (await esbuild.context(b)).watch();
  else await esbuild.build(b);
}
