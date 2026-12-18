import pkg from "../package.json";

declare const __MELO_VERSION__: string | undefined;
export const SIDECAR_VERSION: string =
  typeof __MELO_VERSION__ === "string" && __MELO_VERSION__ ? __MELO_VERSION__ : pkg.version;
