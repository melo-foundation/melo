#pragma once

// An unhandled exception writes its code, address and the faulting thread's
// stack (module+offset, nearest symbol) to stderr, then goes on to the
// previous filter or to Windows.
void installCrashLog();
// a crash or abort also writes a minidump into this folder (the log folder)
void setCrashDumpDir(const wchar_t* dir);
