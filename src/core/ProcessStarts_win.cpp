#include "ProcessStarts.h"

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <tlhelp32.h>

QString processCreationTime(qint64 pid) {
    if (pid <= 0 || pid > qint64(MAXDWORD)) return {};
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, DWORD(pid));
    if (!h) return {};
    FILETIME created{}, exited{}, kernel{}, user{};
    const BOOL ok = GetProcessTimes(h, &created, &exited, &kernel, &user);
    CloseHandle(h);
    if (!ok) return {};
    const quint64 ticks = (quint64(created.dwHighDateTime) << 32) | created.dwLowDateTime;
    return ticks ? QString::number(ticks) : QString();
}

QVariantMap processStartsSnapshot() {
    QVariantMap out;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return out;
    PROCESSENTRY32W e{};
    e.dwSize = sizeof(e);
    for (BOOL more = Process32FirstW(snap, &e); more; more = Process32NextW(snap, &e)) {
        const QString start = processCreationTime(e.th32ProcessID);
        if (!start.isEmpty()) out.insert(QString::number(e.th32ProcessID), start);
    }
    CloseHandle(snap);
    return out;
}
