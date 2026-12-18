import { createHmac, randomBytes } from "crypto";
import { loadSettings, saveSettings } from "../settings";

function salt(): string {
  const s = loadSettings().accountSalt;
  if (typeof s === "string" && /^[0-9a-f]{64}$/.test(s)) return s;
  const made = randomBytes(32).toString("hex");
  saveSettings({ accountSalt: made });
  return made;
}

function epochOf(profile: string): number {
  const n = loadSettings().accountEpochs?.[profile];
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function slotWith(salt: string, epoch: number, pluginId: string, profile: string): string {
  return createHmac("sha256", salt).update(`${pluginId}\n${profile}${epoch ? `\n${epoch}` : ""}`).digest("hex").slice(0, 16);
}

export function accountSlot(pluginId: string, profile: string): string {
  return slotWith(salt(), epochOf(profile), pluginId, profile);
}

export function retireAccountSlots(profile: string): void {
  const epochs = loadSettings().accountEpochs ?? {};
  saveSettings({ accountEpochs: { ...epochs, [profile]: epochOf(profile) + 1 } });
}
