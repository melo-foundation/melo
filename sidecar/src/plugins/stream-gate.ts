interface Calls { user: Set<Promise<unknown>>; own: Set<Promise<unknown>> }

export class StreamGate {
  private readonly bySource = new Map<string, Calls>();

  private calls(source: string): Calls {
    let c = this.bySource.get(source);
    if (!c) this.bySource.set(source, c = { user: new Set(), own: new Set() });
    return c;
  }

  private track<T>(set: Set<Promise<unknown>>, p: Promise<T>): Promise<T> {
    set.add(p);
    const drop = () => { set.delete(p); };
    p.then(drop, drop);
    return p;
  }

  async run<T>(source: string, user: boolean, call: () => Promise<T>): Promise<T> {
    const c = this.calls(source);
    if (!user) {
      while (c.user.size) await Promise.allSettled([...c.user]);
      return this.track(c.own, call());
    }
    return this.track(c.user, this.userCall(c, call));
  }

  private async userCall<T>(c: Calls, call: () => Promise<T>): Promise<T> {
    const ownAtStart = [...c.own];
    try {
      return await call();
    } catch (e) {
      const own = [...new Set([...ownAtStart, ...c.own])];
      if (!own.length || !refusal(e)) throw e;
      await Promise.allSettled(own);
      return call();
    }
  }
}

function refusal(e: unknown): boolean {
  const err = e as { name?: unknown; message?: unknown } | null;
  if (err?.name === "PluginUnavailableError") return false;
  return !/timed out|^melo: /.test(String(err?.message ?? e));
}
