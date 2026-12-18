import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import type { SpawnHelper } from "./mecab";

const EXE = process.platform === "win32" ? ".exe" : "";

export function builtHelper(): { bin: string; dictDir: string } | undefined {
  const env = process.env.MELO_READINGS_BIN;
  const found = env ? { bin: env, dictDir: process.env.MELO_READINGS_DIC ?? "" }
    : ["build-612p", "build"].map((b) => join(__dirname, "../../..", b))
      .map((b) => ({ bin: join(b, `melo-mecab${EXE}`), dictDir: join(b, "readings/ja") }))
      .find((h) => existsSync(h.bin) && existsSync(join(h.dictDir, "sys.dic")));
  if (!found && process.env.MELO_READINGS_REQUIRED) throw new Error("no melo-mecab: build the melo-mecab target");
  return found;
}

export function fakeHelper(words: Record<string, string> = {}) {
  const made: Array<{ bin: string; args: string[]; killed: boolean; proc: ChildProcess }> = [];
  const spawn: SpawnHelper = (bin, args) => {
    const p = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill(): boolean };
    p.stdin = new PassThrough(); p.stdout = new PassThrough(); p.stderr = new PassThrough();
    const rec = { bin, args, killed: false, proc: p as unknown as ChildProcess };
    let buf = "";
    p.stdin.setEncoding("utf8");
    p.stdin.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const run = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        p.stdout.write(`${run}\t名詞\t一般\t${words[run] ?? ""}\n\n`);
      }
    });
    p.kill = () => { rec.killed = true; setImmediate(() => p.emit("exit", null)); return true; };
    made.push(rec);
    return rec.proc;
  };
  return { spawn, made };
}
