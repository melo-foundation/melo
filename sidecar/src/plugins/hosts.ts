export function networkHostAllowed(network: string[], host: string): boolean {
  const h = host.toLowerCase();
  return network.some((raw) => {
    const pat = raw.toLowerCase();
    return pat.startsWith("*.") ? h === pat.slice(2) || h.endsWith(pat.slice(1)) : h === pat;
  });
}

export interface ServerReach { host: string; port: number }

export function serverReach(raw: unknown): ServerReach | null {
  if (typeof raw !== "string" || !raw) return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  return { host: bare(u.hostname), port: portOf(u) };
}

export function onServer(server: ServerReach | null, host: string, port: number): boolean {
  return server !== null && server.host === bare(host) && server.port === port;
}

export function urlOnServer(server: ServerReach | null, url: URL): boolean {
  return (url.protocol === "http:" || url.protocol === "https:") && onServer(server, url.hostname, portOf(url));
}

const bare = (host: string): string => host.replace(/^\[|\]$/g, "").toLowerCase();
const portOf = (u: URL): number => (u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80);
