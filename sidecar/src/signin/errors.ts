export type SignInCode =
  | "no-browser" | "sandboxed" | "start-failed" | "crashed" | "timeout" | "refused" | "folder" | "save" | "busy" | "signout" | "reset";

export class SignInError extends Error {
  constructor(readonly code: SignInCode, readonly detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "SignInError";
  }
}
