import { describe, it, expect, vi } from "vitest";
import { isLocalAddress, localHosts, nearByLatency } from "./local-host";

describe("isLocalAddress", () => {
  it("counts loopback, private and link-local ranges as the local network", () => {
    for (const ip of ["127.0.0.1", "127.255.0.9", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.254",
                      "192.168.0.254", "169.254.1.1", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1",
                      "::ffff:192.168.1.2"])
      expect(isLocalAddress(ip), ip).toBe(true);
  });

  it("counts CGNAT, public and malformed addresses as the internet", () => {
    for (const ip of ["100.64.0.1", "100.127.255.254", "172.15.255.255", "172.32.0.1", "192.169.0.1", "11.0.0.1",
                      "8.8.8.8", "169.255.0.1", "2001:4860::8888", "fec0::1", "::ffff:8.8.8.8", "nonsense", ""])
      expect(isLocalAddress(ip), ip).toBe(false);
  });
});

describe("localHosts", () => {
  const answers: Record<string, string[]> = {
    "nas.lan": ["192.168.0.20"], "both.example": ["192.168.0.20", "93.184.216.34"], "far.example": ["93.184.216.34"],
    "tail.net": ["100.101.102.103"], "v6.lan": ["fd00::5", "fe80::5"],
  };
  const make = () => {
    const lookup = vi.fn(async (host: string) => {
      if (!(host in answers)) throw new Error("ENOTFOUND");
      return answers[host];
    });
    return { lookup, local: localHosts(lookup) };
  };

  it("a host is local when every address it resolves to is", async () => {
    const { local } = make();
    expect(await local.url("http://nas.lan:8096/Audio/1")).toBe(true);
    expect(await local.url("https://v6.lan/x")).toBe(true);
    expect(await local.url("http://both.example/x")).toBe(false);
    expect(await local.url("http://far.example/x")).toBe(false);
    expect(await local.url("http://tail.net/x")).toBe(false);
  });

  it("an address in the URL is judged as it is, and a file is on this computer", async () => {
    const { local, lookup } = make();
    expect(await local.url("http://127.0.0.1:37015/Audio/1")).toBe(true);
    expect(await local.url("http://[fe80::1]/x")).toBe(true);
    expect(await local.url("http://8.8.8.8/x")).toBe(false);
    expect(await local.url("file:///music/a.flac")).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("a share follows its server's address", async () => {
    const { local } = make();
    expect(await local.url("smb://nas.lan/music/a.flac")).toBe(true);
    expect(await local.url("smb://far.example/music/a.flac")).toBe(false);
  });

  it("an unresolvable host or an unreadable URL is the internet", async () => {
    const { local } = make();
    expect(await local.url("http://nowhere.invalid/x")).toBe(false);
    expect(await local.url("not a url")).toBe(false);
  });

  it("resolves each host once a session", async () => {
    const { local, lookup } = make();
    await local.url("http://nas.lan/a");
    await local.url("http://nas.lan/b");
    await local.url("http://nowhere.invalid/x");
    await local.url("http://nowhere.invalid/y");
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe("nearByLatency", () => {
  it("needs three connects, the median of the last five at most 5 ms", () => {
    expect(nearByLatency([])).toBe(false);
    expect(nearByLatency([1, 2])).toBe(false);
    expect(nearByLatency([1, 2, 3])).toBe(true);
    expect(nearByLatency([1, 2, 40])).toBe(true);
    expect(nearByLatency([5, 5, 5])).toBe(true);
    expect(nearByLatency([1, 6, 9])).toBe(false);
    expect(nearByLatency([4, 30, 30, 2])).toBe(false);
    expect(nearByLatency([90, 90, 90, 1, 1, 1, 1, 1])).toBe(true);
    expect(nearByLatency([1, 1, 1, 1, 1, 90, 90, 90])).toBe(false);
  });
});

describe("a host near by its connect times", () => {
  const far = async () => ["100.101.102.103"];
  it("a host outside the local ranges is local once its connects are consistently fast", async () => {
    const local = localHosts(far);
    expect(await local.url("http://tail.net/x")).toBe(false);
    local.noteConnect("tail.net", 2);
    local.noteConnect("TAIL.net", 3);
    expect(await local.url("http://tail.net/x")).toBe(false);
    local.noteConnect("tail.net", 1.5);
    expect(await local.url("http://tail.net/x")).toBe(true);
    for (const ms of [40, 38, 45]) local.noteConnect("tail.net", ms);
    expect(await local.url("http://tail.net/x")).toBe(false);
  });

  it("a private address reached slowly is the internet once its connects say so", async () => {
    const local = localHosts(async () => ["10.8.0.5"]);
    expect(await local.url("http://office.vpn/x")).toBe(true);
    local.noteConnect("office.vpn", 30);
    local.noteConnect("office.vpn", 28);
    expect(await local.url("http://office.vpn/x")).toBe(true);
    local.noteConnect("office.vpn", 33);
    expect(await local.url("http://office.vpn/x")).toBe(false);
    for (const ms of [40, 40, 40]) local.noteConnect("192.168.1.9", ms);
    expect(await local.url("smb://192.168.1.9/music")).toBe(false);
  });

  it("an address host is judged by its own connects too", async () => {
    const local = localHosts(far);
    for (const ms of [1, 1, 1]) local.noteConnect("100.101.102.103", ms);
    expect(await local.url("http://100.101.102.103:8096/x")).toBe(true);
    for (const ms of [1, 1, 1]) local.noteConnect("[2001:4860::8888]", ms);
    expect(await local.url("http://[2001:4860::8888]/x")).toBe(true);
  });
});
