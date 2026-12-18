#include "AppIdentity_win.h"
#include "Edition.h"

#include <QDir>
#include <QFileInfo>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <objbase.h>
#include <propsys.h>
#include <shellapi.h>
#include <shobjidl.h>
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "propsys.lib")

static QString g_exe;

static bool putString(HKEY key, const wchar_t* name, const QString& value) {
    wchar_t now[1024] = {};
    DWORD size = sizeof(now);
    if (RegGetValueW(key, nullptr, name, RRF_RT_REG_SZ, nullptr, now, &size) == ERROR_SUCCESS
        && value == QString::fromWCharArray(now))
        return false;
    const std::wstring v = value.toStdWString();
    RegSetValueExW(key, name, 0, REG_SZ, reinterpret_cast<const BYTE*>(v.c_str()),
                   DWORD((v.size() + 1) * sizeof(wchar_t)));
    return true;
}

static void removeIdentityKey() {
    const std::wstring path = std::wstring(L"Software\\Classes\\AppUserModelId\\") + kMeloAppId;
    RegDeleteTreeW(HKEY_CURRENT_USER, path.c_str());
}

void meloSetAppIdentity(const QString& icon, const QString& exe, bool portable) {
    g_exe = QDir::toNativeSeparators(exe);
    SetCurrentProcessExplicitAppUserModelID(kMeloAppId);
    HKEY key = nullptr;
    const std::wstring path = std::wstring(L"Software\\Classes\\AppUserModelId\\") + kMeloAppId;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, path.c_str(), 0, nullptr, 0, KEY_READ | KEY_WRITE, nullptr, &key, nullptr)
        != ERROR_SUCCESS)
        return;
    bool wrote = putString(key, L"DisplayName", meloDisplayName());
    if (QFileInfo::exists(icon)) wrote = putString(key, L"IconUri", QDir::toNativeSeparators(icon)) || wrote;
    RegCloseKey(key);
    if (wrote) std::fprintf(stderr, "[melo] app identity %ls registered\n", kMeloAppId);
    if (portable) std::atexit(removeIdentityKey);
}

static PROPERTYKEY appModelKey(DWORD pid) {
    return {{0x9F4C2855, 0x9F79, 0x4B39, {0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3}}, pid};
}
static void putProperty(IPropertyStore* store, DWORD pid, const QString& value) {
    PROPVARIANT v;
    PropVariantInit(&v);
    const std::wstring s = value.toStdWString();
    const size_t bytes = (s.size() + 1) * sizeof(wchar_t);
    v.vt = VT_LPWSTR;
    v.pwszVal = static_cast<wchar_t*>(CoTaskMemAlloc(bytes));
    if (!v.pwszVal) return;
    std::memcpy(v.pwszVal, s.c_str(), bytes);
    const PROPERTYKEY k = appModelKey(pid);
    store->SetValue(k, v);
    PropVariantClear(&v);
}

void meloStampWindowIdentity(void* hwnd) {
    if (!hwnd || g_exe.isEmpty()) return;
    IPropertyStore* store = nullptr;
    static const GUID iid = {0x886D8EEB, 0x8CF2, 0x4446, {0x8D, 0x02, 0xCD, 0xBA, 0x1D, 0xBD, 0xCF, 0x99}};
    if (FAILED(SHGetPropertyStoreForWindow(static_cast<HWND>(hwnd), iid, reinterpret_cast<void**>(&store))) || !store)
        return;
    putProperty(store, 2, QLatin1Char('"') + g_exe + QLatin1Char('"'));
    putProperty(store, 3, g_exe + QStringLiteral(",0"));
    putProperty(store, 4, meloDisplayName());
    putProperty(store, 5, QString::fromWCharArray(kMeloAppId));
    store->Commit();
    store->Release();
}
