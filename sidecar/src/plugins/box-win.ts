// Windows plugin box (src/plugin-box/melo-plugin-box-win.c): the host's node.exe
// runs in an AppContainer that reaches only the folders granted here.
import { execFile } from "child_process";

export interface BoxPaths { node: string; distDir: string; pluginDir: string; dataDir: string }

export function boxedCommand(box: string, id: string, p: BoxPaths, internet: boolean,
                             nodeArgs: string[]): { command: string; args: string[] } {
  return {
    command: box,
    args: ["run", id, ...(internet ? ["--internet"] : []),
           "--read", p.distDir, "--read", p.pluginDir, "--write", p.dataDir,
           // the box cannot lstat a drive root: Node must not walk paths for realpath
           "--", p.node, "--preserve-symlinks", "--preserve-symlinks-main", ...nodeArgs],
  };
}

// Grants and profiles of plugins no longer installed go.
export function pruneBoxes(box: string, keepIds: string[], log: (s: string) => void): void {
  execFile(box, ["prune", ...keepIds], { windowsHide: true }, (e) => {
    if (e) log(`[plugins] plugin box prune failed: ${e.message}`);
  });
}
