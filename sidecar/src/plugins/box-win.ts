import { execFile } from "child_process";

export interface BoxPaths { node: string; distDir: string; pluginDir: string; dataDir: string }

export function boxedCommand(box: string, id: string, p: BoxPaths, internet: boolean,
                             nodeArgs: string[]): { command: string; args: string[] } {
  return {
    command: box,
    args: ["run", id, ...(internet ? ["--internet"] : []),
           "--read", p.distDir, "--read", p.pluginDir, "--write", p.dataDir,
           "--", p.node, "--preserve-symlinks", "--preserve-symlinks-main", ...nodeArgs],
  };
}

export function pruneBoxes(box: string, keepIds: string[], log: (s: string) => void): void {
  execFile(box, ["prune", ...keepIds], { windowsHide: true }, (e) => {
    if (e) log(`[plugins] plugin box prune failed: ${e.message}`);
  });
}
