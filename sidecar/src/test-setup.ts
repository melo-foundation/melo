import { afterAll, afterEach } from "vitest";
import { readdirSync, readlinkSync } from "fs";
import { tripRealProfiles, realProfileTrips } from "./test-tripwire";
import { readFirefoxDirectForTest } from "./guest-cookies";
import { setBrowserAccessForTest } from "./browser-access";
import { removeTempDirs } from "./test-temp";
import { setLiveProbeForTest } from "./live-stream";

tripRealProfiles();
readFirefoxDirectForTest(false);
setBrowserAccessForTest(() => true);
process.env.MELO_MB_SHARED = "off";
setLiveProbeForTest(async () => ({ live: false }));

const deletedOpenDbs = (): string[] => {
  if (process.platform !== "linux") return [];
  const out: string[] = [];
  for (const fd of readdirSync("/proc/self/fd")) {
    try {
      const target = readlinkSync(`/proc/self/fd/${fd}`);
      if (/\.(db|sqlite)(-wal|-shm)? \(deleted\)$/.test(target)) out.push(target);
    } catch { }
  }
  return out;
};
const reported = new Set<string>();
const checkHeld = () => {
  const held = deletedOpenDbs().filter((t) => !reported.has(t));
  held.forEach((t) => reported.add(t));
  if (held.length) throw new Error(`deleted while open (EBUSY on Windows): ${held.join(", ")}`);
};
afterEach(checkHeld);
afterAll(checkHeld);
afterAll(removeTempDirs);
afterAll(() => {
  const hit = realProfileTrips();
  if (hit.length) throw new Error(`opened a real browser profile, keyring or melo config: ${hit.join(", ")}`);
});
