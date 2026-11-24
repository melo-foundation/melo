// The OS layer alone: no --permission, no plugin host; argv[2] is the data dir.
import { readFileSync } from "fs";
import { join } from "path";
const dataDir = process.argv[2];
const { runChecks } = await import(new URL("./hostile-plugin/checks.mjs", import.meta.url));
const results = await runChecks(JSON.parse(readFileSync(join(dataDir, "params.json"), "utf8")));
process.stderr.write("RESULT " + JSON.stringify(results) + "\n");
process.exit(0);
