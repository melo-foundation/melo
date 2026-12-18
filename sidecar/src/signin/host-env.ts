export const MELO_GLIBC_TUNABLE = "glibc.malloc.mmap_threshold=131072";

export function hostEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  const mount = env.APPDIR;
  if (mount) {
    for (const [k, v] of Object.entries(out)) {
      if (v === undefined || !v.includes(mount)) continue;
      const keep = v.split(":").filter((e) => !e.includes(mount));
      if (keep.length === 0) delete out[k];
      else out[k] = keep.join(":");
    }
    for (const k of ["APPDIR", "APPIMAGE", "ARGV0"]) delete out[k];
  }
  if (out.GLIBC_TUNABLES !== undefined) {
    const keep = out.GLIBC_TUNABLES.split(":").filter((e) => e !== MELO_GLIBC_TUNABLE);
    if (keep.length === 0) delete out.GLIBC_TUNABLES;
    else out.GLIBC_TUNABLES = keep.join(":");
  }
  return out;
}
