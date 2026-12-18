export const ROLES: string[];
export const ASKED: string[];
export const UIS: string[];
export const LOGINS: string[];
export const DEFINITION_MIN_MELO: string;
export interface ScaffoldOptions {
  name: string; id?: string; roles?: string[] | string; ui?: string; network?: string[] | string;
  server?: string | boolean; local?: string | boolean; login?: string; author?: string; address?: string;
  /** A source.json; its blocks give the roles when `roles` is empty, and a role without its block is stubbed in main.js. */
  definition?: Record<string, unknown>;
  /** The test kit's files by name, written into melo-kit/. */
  kit?: Record<string, string>;
  /** source.timeouts: a call's limit in milliseconds, 1000 to 60000. */
  timeouts?: Record<string, number>;
}
export const KIT_FILES: string[];
export function idFromName(name: string): string;
export function newId(options: ScaffoldOptions, o?: { taken?: (id: string) => boolean; at?: number }): string;
export function idProblem(id: string, taken?: string[]): string;
export function addressProblem(text: string): string;
export function scaffold(options: ScaffoldOptions): Record<string, string>;
export function definitionHosts(def: unknown): string[];
export function definitionMain(name: string): string;
