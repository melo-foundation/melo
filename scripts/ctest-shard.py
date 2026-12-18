#!/usr/bin/env python3
"""Runs one of N ctest shards, balanced by measured test times.

  ctest-shard.py <build-dir> <index> <count> [ctest args...]
      runs shard <index> (1-based) of <count> and exits with ctest's code
  ctest-shard.py --plan <build-dir> <count>
      prints every shard's tests and expected seconds; runs nothing
  ctest-shard.py --times-from <ctest log>...
      prints a times file from ctest output (CI job logs work), averaged over the logs

Every shard lists the same build and splits it the same way, so each test runs
in exactly one shard. A test missing from the times file counts as DEFAULT_S.
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TIMES = os.path.join(HERE, "windows-test-times.txt")
DEFAULT_S = 5.0
RESULT = re.compile(r"Test +#\d+: (\S+) .*?(\d+\.\d+) sec")


def list_tests(build):
    out = subprocess.run(["ctest", "--test-dir", build, "-N"], check=True,
                         capture_output=True, text=True).stdout
    names = re.findall(r"^\s*Test +#\d+: (\S+)\s*$", out, re.M)
    if not names:
        sys.exit(f"ctest-shard: no tests in {build}")
    return names


def read_times(path):
    times = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            secs, name = line.split()
            times[name] = float(secs)
    return times


def plan(names, times, count):
    loads = [0.0] * count
    shards = [[] for _ in range(count)]
    for name in sorted(names, key=lambda n: (-times.get(n, DEFAULT_S), n)):
        i = min(range(count), key=lambda k: (loads[k], k))
        shards[i].append(name)
        loads[i] += times.get(name, DEFAULT_S)
    return shards, loads


def regex(names):
    esc = lambda n: re.sub(r"([.^$*+?()\[\]{}|\\])", r"\\\1", n)
    return "^(" + "|".join(esc(n) for n in names) + ")$"


def times_from(logs):
    seen = {}
    for log in logs:
        with open(log, encoding="utf-8", errors="replace") as f:
            for line in f:
                m = RESULT.search(line)
                if m:
                    seen.setdefault(m.group(1), []).append(float(m.group(2)))
    print("# seconds per ctest test on the windows tests job; refresh: scripts/ctest-shard.py --times-from <job logs>")
    for name, secs in sorted(seen.items(), key=lambda kv: (-sum(kv[1]) / len(kv[1]), kv[0])):
        print(f"{sum(secs) / len(secs):.2f} {name}")


def main(argv):
    if argv[:1] == ["--times-from"] and len(argv) > 1:
        times_from(argv[1:])
        return 0
    if argv[:1] == ["--plan"] and len(argv) == 3:
        names, count = list_tests(argv[1]), int(argv[2])
        shards, loads = plan(names, read_times(TIMES), count)
        for i, (s, load) in enumerate(zip(shards, loads), 1):
            print(f"shard {i}/{count}: {len(s)} tests, {load:.0f} s: {' '.join(s)}")
        return 0
    if len(argv) < 3:
        sys.exit(__doc__)
    build, index, count = argv[0], int(argv[1]), int(argv[2])
    if not 1 <= index <= count:
        sys.exit(f"ctest-shard: shard {index} of {count}")
    names = list_tests(build)
    shards, loads = plan(names, read_times(TIMES), count)
    mine = shards[index - 1]
    print(f"shard {index}/{count}: {len(mine)} of {len(names)} tests, {loads[index - 1]:.0f} s expected", flush=True)
    if not mine:
        return 0
    return subprocess.run(["ctest", "--test-dir", build, "-R", regex(mine)] + argv[3:]).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
