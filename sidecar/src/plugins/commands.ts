import { show } from "../show";

export const GESTURE_IDS = [
  "playerBar.doubleClick",
  "titleBar.doubleClick",
] as const;
export type GestureId = typeof GESTURE_IDS[number];

export interface CommandDecl {
  id: string;
  label: string;
}

export function validateCommands(raw: unknown):
    { commands: CommandDecl[]; error: string | null; notes: string[] } {
  if (raw === undefined || raw === null) return { commands: [], error: null, notes: [] };
  if (!Array.isArray(raw))
    return { commands: [], error: "commands must be an array", notes: [] };

  const commands: CommandDecl[] = [];
  const notes: string[] = [];
  const ids = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return { commands: [], error: "commands entries must be objects", notes: [] };
    const command = value as Record<string, unknown>;
    if (typeof command.id !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(command.id))
      return { commands: [], error: `command id must be a slug: ${show(command.id)}`, notes: [] };
    if (ids.has(command.id))
      return { commands: [], error: `duplicate command id: ${command.id}`, notes: [] };
    if (typeof command.label !== "string" || command.label.length === 0)
      return { commands: [], error: `command ${command.id}: label must be a non-empty string`, notes: [] };
    if (command.default !== undefined && command.default !== "") notes.push(`command ${command.id}: default is not used`);
    commands.push({ id: command.id, label: command.label });
    ids.add(command.id);
  }
  return { commands, error: null, notes };
}
