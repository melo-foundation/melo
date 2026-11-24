// Fixture plugin: an allowlisted fetch, which the host tunnels over fd 3.
import { readFileSync } from "fs";
import { join } from "path";

export default async function activate() {
  const params = JSON.parse(readFileSync(join(process.argv[3], "params.json"), "utf8"));
  let fetched;
  try {
    const r = await fetch(`http://127.0.0.1:${params.httpPort}/`);
    fetched = `${r.status} ${await r.text()}`;
  } catch (e) { fetched = e.cause?.code ?? e.message; }
  process.stderr.write("RESULT " + JSON.stringify({ fetchViaChannel: fetched }) + "\n");
}
