// SPDX-License-Identifier: GPL-3.0-or-later
// melo.exe: runs app\melo.dll (melo.dll beside it in a build tree) in this process.
// Static CRT and Win32 only, so melo.exe itself needs nothing from app\.
#include <windows.h>
#include <string>

using MeloMain = int (*)(const wchar_t* appDir);

static std::wstring modulePath() {
    std::wstring buf(MAX_PATH, L'\0');
    for (;;) {
        const DWORD n = GetModuleFileNameW(nullptr, buf.data(), DWORD(buf.size()));
        if (n == 0) return {};
        if (n < buf.size()) { buf.resize(n); return buf; }
        buf.resize(buf.size() * 2);
    }
}

// winget starts melo through a symbolic link: app\ sits beside the link's target
static std::wstring finalPath(const std::wstring& path) {
    const HANDLE h = CreateFileW(path.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                                 nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (h == INVALID_HANDLE_VALUE) return path;
    std::wstring out;
    const DWORD need = GetFinalPathNameByHandleW(h, nullptr, 0, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (need) {
        out.resize(need);
        const DWORD n = GetFinalPathNameByHandleW(h, out.data(), need, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        out.resize(n < need ? n : 0);
    }
    CloseHandle(h);
    if (out.empty()) return path;
    if (out.rfind(L"\\\\?\\UNC\\", 0) == 0) return L"\\\\" + out.substr(8);
    if (out.rfind(L"\\\\?\\", 0) == 0) return out.substr(4);
    return out;
}

static bool exists(const std::wstring& path) {
    return GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES;
}

static int fail(const std::wstring& msg) {
    const HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
    if (err && err != INVALID_HANDLE_VALUE) {
        const std::wstring line = L"[melo] " + msg + L"\n";
        const int len = WideCharToMultiByte(CP_UTF8, 0, line.c_str(), int(line.size()), nullptr, 0, nullptr, nullptr);
        std::string u8(len > 0 ? len : 0, '\0');
        WideCharToMultiByte(CP_UTF8, 0, line.c_str(), int(line.size()), u8.data(), len, nullptr, nullptr);
        DWORD written = 0;
        WriteFile(err, u8.data(), DWORD(u8.size()), &written, nullptr);
    }
    // CI runs these unattended: a modal box would hang it
    const std::wstring cmd = GetCommandLineW();
    if (cmd.find(L"--smoke") == std::wstring::npos && cmd.find(L"--check-gst") == std::wstring::npos)
        MessageBoxW(nullptr, msg.c_str(), L"melo", MB_ICONERROR);
    return 1;
}

int WINAPI WinMain(HINSTANCE, HINSTANCE, LPSTR, int) {
    const std::wstring exe = finalPath(modulePath());
    const std::wstring dir = exe.substr(0, exe.find_last_of(L"\\/"));
    std::wstring appDir = dir + L"\\app";
    HMODULE dll = nullptr;
    if (exists(appDir + L"\\melo.dll")) {
        // app\ is searched for every library melo and GStreamer load, PATH is not
        SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
        AddDllDirectory(appDir.c_str());
        dll = LoadLibraryExW((appDir + L"\\melo.dll").c_str(), nullptr,
                             LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    } else {
        // a build tree: Qt and GStreamer come from PATH
        appDir = dir;
        dll = LoadLibraryW((appDir + L"\\melo.dll").c_str());
    }
    if (!dll) {
        return fail(L"melo can't start: " + appDir + L"\\melo.dll did not load (error " +
                    std::to_wstring(GetLastError()) + L"). Unzip or install melo again.");
    }
    const auto run = reinterpret_cast<MeloMain>(reinterpret_cast<void*>(GetProcAddress(dll, "meloMain")));
    if (!run) return fail(L"melo can't start: " + appDir + L"\\melo.dll has no meloMain. Unzip or install melo again.");
    return run(appDir.c_str());
}
