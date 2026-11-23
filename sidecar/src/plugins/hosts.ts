// Kept apart from permissions.ts so the plugin host bundle does not carry the
// Public Suffix List.

/** True when `network` lets a plugin reach `host`; `*.x.com` covers x.com and its subdomains. */
export function networkHostAllowed(network: string[], host: string): boolean {
  const h = host.toLowerCase();
  return network.some((raw) => {
    const pat = raw.toLowerCase();
    return pat.startsWith("*.") ? h === pat.slice(2) || h.endsWith(pat.slice(1)) : h === pat;
  });
}
