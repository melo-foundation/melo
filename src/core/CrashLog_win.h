#pragma once

// An unhandled exception writes its code, address and the faulting thread's
// stack (module+offset, nearest symbol) to stderr, then goes on to the
// previous filter or to Windows.
void installCrashLog();
