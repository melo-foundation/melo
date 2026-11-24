// Fixture plugin: every way out of the box, run inside the real plugin host.
import { readFileSync } from "fs";
import { join } from "path";
import { runChecks } from "./checks.mjs";

export default async function activate() {
  const dataDir = process.argv[3];
  const params = JSON.parse(readFileSync(join(dataDir, "params.json"), "utf8"));
  const results = await runChecks(params);
  process.stderr.write("RESULT " + JSON.stringify(results) + "\n");
}
