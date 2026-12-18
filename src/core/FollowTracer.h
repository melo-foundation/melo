#pragma once
#include <csignal>
#include <cstdio>
#include <sys/prctl.h>
#include <unistd.h>

inline bool followTracingParent() {
    FILE* f = std::fopen("/proc/self/status", "re");
    if (!f) return false;
    char line[256];
    long tracer = 0;
    while (std::fgets(line, sizeof line, f))
        if (std::sscanf(line, "TracerPid: %ld", &tracer) == 1) break;
    std::fclose(f);
    if (tracer <= 0 || tracer != long(::getppid())) return false;
    ::prctl(PR_SET_PDEATHSIG, SIGTERM);
    if (long(::getppid()) != tracer) ::raise(SIGTERM);
    return true;
}
