export interface SidecarEnv {
  dataDir: string;
  musicDir: string;
  ytdlpPath: string;
  ffmpegPath?: string;
  readingsPath?: string;
  readingsDicPath?: string;
  smbPath?: string;
  osPrefersDark: boolean;
  appVersion: string;
  appName?: string;
}

let env: SidecarEnv | null = null;

export function setEnv(e: SidecarEnv): void {
  env = e;
}

export const envSet = (): boolean => env !== null;

export function getEnv(): SidecarEnv {
  if (!env) throw new Error("sidecar not initialized");
  return env;
}

export const dataDir = (): string => getEnv().dataDir;
export const appName = (): string => env?.appName || "melo";
export const musicDir = (): string => getEnv().musicDir;
export const ytdlpPath = (): string => getEnv().ytdlpPath;
