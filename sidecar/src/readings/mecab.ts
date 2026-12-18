import { spawn as spawnProcess, type ChildProcess } from "node:child_process";
import type { JaToken } from "./japanese";

export type SpawnHelper = (bin: string, args: string[]) => ChildProcess;

interface Ask { left: number; out: JaToken[][]; done(out: JaToken[][] | undefined): void }

export class Mecab {
  private proc?: ChildProcess;
  private asks: Ask[] = [];
  private words: JaToken[] = [];
  private buf = "";
  private answered = false;
  private stderr = "";

  constructor(private bin: string, private dictDir: string, private ended: (why: string, first: boolean) => void,
              private spawn: SpawnHelper = (b, a) => spawnProcess(b, a, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true })) {}

  get running(): boolean { return !!this.proc; }
  get busy(): boolean { return this.asks.length > 0; }

  parse(runs: string[]): Promise<JaToken[][] | undefined> {
    if (!runs.length) return Promise.resolve([]);
    let p: ChildProcess;
    try { p = this.proc ?? this.start(); }
    catch (e) { this.stopped(String(e)); return Promise.resolve(undefined); }
    return new Promise((done) => {
      this.asks.push({ left: runs.length, out: [], done });
      p.stdin?.write(runs.map((r) => r.replace(/[\r\n]/g, " ")).join("\n") + "\n");
    });
  }

  stop(): void {
    const p = this.proc;
    if (!p) return;
    this.proc = undefined;
    this.fail();
    p.stdin?.end();
    p.kill();
  }

  private start(): ChildProcess {
    const p = this.spawn(this.bin, [this.dictDir]);
    this.proc = p;
    this.answered = false;
    this.buf = "";
    this.stderr = "";
    this.words = [];
    p.stdout?.setEncoding("utf8");
    p.stdout?.on("data", (chunk: string) => { if (this.proc === p) this.take(chunk); });
    p.stderr?.setEncoding("utf8");
    p.stderr?.on("data", (chunk: string) => { if (this.stderr.length < 4096) this.stderr += chunk; });
    p.stdin?.on("error", () => {});
    p.on("error", (e) => { if (this.proc === p) this.stopped(String(e)); });
    p.on("exit", (code) => {
      if (this.proc !== p) return;
      this.stopped(this.stderr.trim().split("\n")[0] || `exit ${code}`);
    });
    return p;
  }

  private stopped(why: string): void {
    const first = !this.answered;
    this.proc = undefined;
    this.fail();
    this.ended(why, first);
  }

  private fail(): void {
    const asks = this.asks;
    this.asks = [];
    for (const a of asks) a.done(undefined);
  }

  private take(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (line) {
        const [surface = "", pos = "", detail = "", reading = ""] = line.split("\t");
        this.words.push({ surface, pos, detail, reading });
        continue;
      }
      this.answered = true;
      const ask = this.asks[0];
      const words = this.words;
      this.words = [];
      if (!ask) continue;
      ask.out.push(words);
      if (--ask.left === 0) { this.asks.shift(); ask.done(ask.out); }
    }
  }
}
