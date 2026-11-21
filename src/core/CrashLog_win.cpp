#include "CrashLog_win.h"

#include <windows.h>
#include <dbghelp.h>   // types only: dbghelp.dll is loaded when a crash happens
#include <atomic>
#include <cstdarg>
#include <cstdio>

namespace {

LPTOP_LEVEL_EXCEPTION_FILTER g_prev = nullptr;
std::atomic<bool> g_inCrash{false};

void out(const char* fmt, ...) {
    char buf[768];
    va_list ap;
    va_start(ap, fmt);
    int n = std::vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    if (n <= 0) return;
    if (n >= int(sizeof buf)) n = int(sizeof buf) - 1;
    DWORD written = 0;
    WriteFile(GetStdHandle(STD_ERROR_HANDLE), buf, DWORD(n), &written, nullptr);
}

const char* exceptionName(DWORD code) {
    switch (code) {
    case EXCEPTION_ACCESS_VIOLATION: return "access violation";
    case EXCEPTION_STACK_OVERFLOW: return "stack overflow";
    case EXCEPTION_ILLEGAL_INSTRUCTION: return "illegal instruction";
    case EXCEPTION_INT_DIVIDE_BY_ZERO: return "integer divide by zero";
    case EXCEPTION_IN_PAGE_ERROR: return "in-page error";
    case 0xE06D7363: return "uncaught C++ exception";
    default: return "exception";
    }
}

struct DbgHelp {
    using InitFn = BOOL(WINAPI*)(HANDLE, PCSTR, BOOL);
    using OptFn = DWORD(WINAPI*)(DWORD);
    using FromAddrFn = BOOL(WINAPI*)(HANDLE, DWORD64, PDWORD64, PSYMBOL_INFO);
    using ModInfoFn = BOOL(WINAPI*)(HANDLE, DWORD64, PIMAGEHLP_MODULE64);
    FromAddrFn fromAddr = nullptr;
    ModInfoFn modInfo = nullptr;

    DbgHelp() {
        HMODULE dll = LoadLibraryExW(L"dbghelp.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!dll) return;
        auto init = reinterpret_cast<InitFn>(reinterpret_cast<void*>(GetProcAddress(dll, "SymInitialize")));
        auto opts = reinterpret_cast<OptFn>(reinterpret_cast<void*>(GetProcAddress(dll, "SymSetOptions")));
        auto from = reinterpret_cast<FromAddrFn>(reinterpret_cast<void*>(GetProcAddress(dll, "SymFromAddr")));
        auto mod = reinterpret_cast<ModInfoFn>(reinterpret_cast<void*>(GetProcAddress(dll, "SymGetModuleInfo64")));
        if (!init || !opts || !from) return;
        opts(SYMOPT_UNDNAME | SYMOPT_DEFERRED_LOADS | SYMOPT_FAIL_CRITICAL_ERRORS | SYMOPT_NO_PROMPTS);
        if (!init(GetCurrentProcess(), nullptr, TRUE)) return;
        fromAddr = from;
        modInfo = mod;
    }
};

// "<module>+0x<offset> <symbol>+0x<disp>" for one code address
void frame(int i, DWORD64 pc, const DbgHelp& dbg) {
    if (!pc) {
        out("[crash]  #%d 0x0 (a call through a null pointer)\n", i);
        return;
    }
    char mod[MAX_PATH] = "?";
    DWORD64 off = pc;
    HMODULE h = nullptr;
    if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           reinterpret_cast<LPCWSTR>(pc), &h) && h) {
        wchar_t path[MAX_PATH];
        const DWORD n = GetModuleFileNameW(h, path, MAX_PATH);
        const wchar_t* name = path;
        for (DWORD k = 0; k < n; ++k)
            if (path[k] == L'\\' || path[k] == L'/') name = path + k + 1;
        if (n) WideCharToMultiByte(CP_UTF8, 0, name, -1, mod, sizeof mod, nullptr, nullptr);
        off = pc - reinterpret_cast<DWORD64>(h);
    }
    char sym[160] = "";
    if (dbg.fromAddr) {
        alignas(SYMBOL_INFO) char raw[sizeof(SYMBOL_INFO) + 256] = {};
        auto* s = reinterpret_cast<SYMBOL_INFO*>(raw);
        s->SizeOfStruct = sizeof(SYMBOL_INFO);
        s->MaxNameLen = 255;
        DWORD64 disp = 0;
        if (dbg.fromAddr(GetCurrentProcess(), pc, &disp, s)) {
            // without a PDB the name is only the nearest export
            bool exportOnly = false;
            IMAGEHLP_MODULE64 mi = {};
            mi.SizeOfStruct = sizeof mi;
            if (dbg.modInfo && dbg.modInfo(GetCurrentProcess(), pc, &mi)) exportOnly = mi.SymType == SymExport;
            std::snprintf(sym, sizeof sym, " %s+0x%llx%s", s->Name, static_cast<unsigned long long>(disp),
                          exportOnly ? " (nearest export)" : "");
        }
    }
    out("[crash]  #%d 0x%016llx %s+0x%llx%s\n", i, static_cast<unsigned long long>(pc), mod,
        static_cast<unsigned long long>(off), sym);
}

LONG WINAPI onCrash(EXCEPTION_POINTERS* ep) {
    if (g_inCrash.exchange(true)) return EXCEPTION_CONTINUE_SEARCH;
    const EXCEPTION_RECORD* er = ep->ExceptionRecord;
    if (er->ExceptionCode == EXCEPTION_ACCESS_VIOLATION && er->NumberParameters >= 2) {
        const ULONG_PTR op = er->ExceptionInformation[0];
        out("[crash] 0x%08lx %s: %s 0x%llx at 0x%llx, thread %lu\n", er->ExceptionCode,
            exceptionName(er->ExceptionCode), op == 0 ? "read of" : op == 1 ? "write to" : "execute of",
            static_cast<unsigned long long>(er->ExceptionInformation[1]),
            static_cast<unsigned long long>(reinterpret_cast<ULONG_PTR>(er->ExceptionAddress)),
            GetCurrentThreadId());
    } else {
        out("[crash] 0x%08lx %s at 0x%llx, thread %lu\n", er->ExceptionCode, exceptionName(er->ExceptionCode),
            static_cast<unsigned long long>(reinterpret_cast<ULONG_PTR>(er->ExceptionAddress)),
            GetCurrentThreadId());
    }
#if defined(_M_X64) || defined(__x86_64__)
    if (er->ExceptionCode != EXCEPTION_STACK_OVERFLOW) {
        const DbgHelp dbg;
        CONTEXT ctx = *ep->ContextRecord;
        ULONG_PTR lo = 0, hi = 0;
        GetCurrentThreadStackLimits(&lo, &hi);
        for (int i = 0; i < 24; ++i) {
            frame(i, ctx.Rip, dbg);
            DWORD64 base = 0;
            PRUNTIME_FUNCTION fn = ctx.Rip ? RtlLookupFunctionEntry(ctx.Rip, &base, nullptr) : nullptr;
            if (fn) {
                PVOID handlerData = nullptr;
                DWORD64 establisher = 0;
                RtlVirtualUnwind(UNW_FLAG_NHANDLER, base, ctx.Rip, fn, &ctx, &handlerData, &establisher, nullptr);
            } else {
                // a leaf, or a call to a bad address: the return address is on top of the stack
                if (ctx.Rsp < lo || ctx.Rsp + 8 > hi) break;
                ctx.Rip = *reinterpret_cast<const DWORD64*>(ctx.Rsp);
                ctx.Rsp += 8;
            }
            if (!ctx.Rip || ctx.Rsp < lo || ctx.Rsp >= hi) break;
        }
    }
#endif
    return g_prev ? g_prev(ep) : EXCEPTION_CONTINUE_SEARCH;
}

} // namespace

void installCrashLog() {
    g_prev = SetUnhandledExceptionFilter(&onCrash);
}
