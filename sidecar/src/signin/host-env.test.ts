import { describe, it, expect } from "vitest";
import { hostEnv } from "./host-env";

const mount = "/tmp/.mount_meloAb12";
const appImage = (): NodeJS.ProcessEnv => ({
  APPDIR: mount,
  APPIMAGE: "/home/x/melo-x86_64.AppImage",
  ARGV0: "/home/x/melo-x86_64.AppImage",
  SHARUN_DIR: mount,
  GLIBC_TUNABLES: `glibc.rtld.optional_static_tls=2048:glibc.cpu.hwcaps_dir=${mount}/shared/lib`,
  QT_PLUGIN_PATH: `${mount}/shared/lib/qt6/plugins`,
  XDG_DATA_DIRS: `/home/x/.local/share/flatpak/exports/share:${mount}/usr/share:/usr/local/share:/usr/share`,
  PATH: `${mount}/usr/bin:/usr/local/bin:/usr/bin`,
  LD_LIBRARY_PATH: `${mount}/usr/lib`,
  GST_PLUGIN_SYSTEM_PATH: `${mount}/usr/lib/gstreamer-1.0`,
  HOME: "/home/x",
  WAYLAND_DISPLAY: "wayland-0",
});

describe("hostEnv", () => {
  it("an AppImage's library path leaves the browser", () => {
    const env = hostEnv(appImage());
    expect(env).not.toHaveProperty("LD_LIBRARY_PATH");
    expect(env).not.toHaveProperty("GST_PLUGIN_SYSTEM_PATH");
    expect(env.HOME).toBe("/home/x");
    expect(env.WAYLAND_DISPLAY).toBe("wayland-0");
  });

  it("PATH keeps its host entries", () => {
    expect(hostEnv(appImage()).PATH).toBe("/usr/local/bin:/usr/bin");
  });

  it("outside an AppImage nothing changes", () => {
    const given: NodeJS.ProcessEnv = {
      PATH: "/opt/x/bin:/usr/bin",
      LD_LIBRARY_PATH: "/opt/x/lib",
      GLIBC_TUNABLES: "glibc.rtld.optional_static_tls=2048",
    };
    const env = hostEnv(given);
    expect(env).toEqual(given);
    expect(env).not.toBe(given);
  });

  it("the AppImage's own variables go", () => {
    const env = hostEnv(appImage());
    for (const k of ["APPDIR", "APPIMAGE", "ARGV0", "SHARUN_DIR", "QT_PLUGIN_PATH"])
      expect(env).not.toHaveProperty(k);
  });

  it("XDG_DATA_DIRS keeps its other entries in order", () => {
    expect(hostEnv(appImage()).XDG_DATA_DIRS).toBe(
      "/home/x/.local/share/flatpak/exports/share:/usr/local/share:/usr/share");
  });

  it("a mixed GLIBC_TUNABLES keeps the system's tunable", () => {
    expect(hostEnv(appImage()).GLIBC_TUNABLES).toBe("glibc.rtld.optional_static_tls=2048");
    expect(hostEnv({ GLIBC_TUNABLES: "glibc.rtld.optional_static_tls=2048:glibc.malloc.mmap_threshold=131072" })
      .GLIBC_TUNABLES).toBe("glibc.rtld.optional_static_tls=2048");
  });

  it("melo's own GLIBC_TUNABLES never reaches a browser", () => {
    const melo = "glibc.malloc.mmap_threshold=131072";
    expect(hostEnv({ ...appImage(), GLIBC_TUNABLES: melo })).not.toHaveProperty("GLIBC_TUNABLES");
    expect(hostEnv({ PATH: "/usr/bin", GLIBC_TUNABLES: melo })).not.toHaveProperty("GLIBC_TUNABLES");
  });

  it("leaves the given environment untouched", () => {
    const given = appImage();
    hostEnv(given);
    expect(given).toEqual(appImage());
  });
});
