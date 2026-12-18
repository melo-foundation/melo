import { legacyEvidence } from "./browser-access";
import { jarSignedIn, listProfiles } from "./guest-cookies";
import { loadSettings, saveSettings } from "./settings";

export function decideLegacyLogin(): "used" | "off" | null {
  const s = loadSettings();
  if (s.legacyLogin !== undefined) return null;
  const signedInJars = listProfiles().some(jarSignedIn);
  const value = legacyEvidence(s, signedInJars) ? "used" : "off";
  saveSettings({ legacyLogin: value });
  return value;
}
