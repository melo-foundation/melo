import { join } from "path";
import type { BuiltinSource } from "../plugins/manager";
import { probeAudio, readFileTags } from "../file-tags";
import { folderSource } from "./folder";
import { makeShareSource } from "./share";
import { makeRadioSource } from "./radio";
import { makePodcastSource } from "./podcast";
import { makeWebSource } from "./web";

let addedHook: ((sourceId: string) => void) | null = null;
export function onLocalSongsAdded(fn: ((sourceId: string) => void) | null): void { addedHook = fn; }

let web: ReturnType<typeof makeWebSource> | null = null;
export const webSource = () => web;

export function builtinSources(dataDir: string, appVersion = ""): BuiltinSource[] {
  const data = (id: string) => () => join(dataDir, "plugin-data", id);
  web = makeWebSource({ userAgent: `melo/${appVersion}`, dataDir: data("web"), readTags: readFileTags });
  return [
    folderSource({ dataDir: data("folder"), readTags: readFileTags, probe: (f) => probeAudio(f), added: () => addedHook?.("folder") }),
    makeShareSource({ dataDir: data("share"), readTags: readFileTags, probe: (f) => probeAudio(f), added: () => addedHook?.("share") }),
    makeRadioSource({ userAgent: `melo/${appVersion}` }),
    makePodcastSource({ userAgent: `melo/${appVersion}` }),
    web,
  ];
}
