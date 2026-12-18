#include "BrowserRegistry.h"

#include <QStringList>
#include <string>
#include <vector>
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shlwapi.h>
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "shlwapi.lib")

static const wchar_t* const kExes[] = {
    L"msedge.exe", L"chrome.exe", L"brave.exe", L"vivaldi.exe", L"opera.exe",
    L"firefox.exe", L"librewolf.exe", L"floorp.exe", L"zen.exe", L"waterfox.exe",
};

static QString expanded(const std::wstring& s) {
    const DWORD n = ExpandEnvironmentStringsW(s.c_str(), nullptr, 0);
    if (n == 0) return QString::fromStdWString(s);
    std::vector<wchar_t> out(n);
    if (ExpandEnvironmentStringsW(s.c_str(), out.data(), n) == 0) return QString::fromStdWString(s);
    return QString::fromWCharArray(out.data());
}

static QString readString(HKEY root, const std::wstring& sub, const wchar_t* value, DWORD view = 0) {
    const DWORD flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND | view;
    for (int attempt = 0; attempt < 3; ++attempt) {
        DWORD type = 0, size = 0;
        if (RegGetValueW(root, sub.c_str(), value, flags, &type, nullptr, &size) != ERROR_SUCCESS) return {};
        std::vector<wchar_t> buf(size / sizeof(wchar_t) + 1, L'\0');
        DWORD got = DWORD(buf.size() * sizeof(wchar_t));
        const LSTATUS r = RegGetValueW(root, sub.c_str(), value, flags, &type, buf.data(), &got);
        if (r == ERROR_MORE_DATA) continue;
        if (r != ERROR_SUCCESS) return {};
        const std::wstring s(buf.data());
        return type == REG_EXPAND_SZ ? expanded(s) : QString::fromStdWString(s);
    }
    return {};
}

static void put(QVariantMap& m, const QString& key, const QString& value, const QString& data) {
    if (!data.isNull()) m.insert(key + QLatin1Char('|') + value, data);
}

QVariantMap browserRegistrySnapshot() {
    QVariantMap m;
    const std::wstring appPaths = L"Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\";
    const QString appPathsQ = QStringLiteral("\\Microsoft\\Windows\\CurrentVersion\\App Paths\\");
    for (const wchar_t* exe : kExes) {
        const std::wstring sub = appPaths + exe;
        const QString name = QString::fromWCharArray(exe);
        put(m, "HKCU\\Software" + appPathsQ + name, {}, readString(HKEY_CURRENT_USER, sub, nullptr));
        put(m, "HKLM\\Software" + appPathsQ + name, {},
            readString(HKEY_LOCAL_MACHINE, sub, nullptr, RRF_SUBKEY_WOW6464KEY));
        put(m, "HKLM\\SOFTWARE\\WOW6432Node" + appPathsQ + name, {},
            readString(HKEY_LOCAL_MACHINE, sub, nullptr, RRF_SUBKEY_WOW6432KEY));
    }

    const std::wstring assoc = L"Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\";
    QStringList progIds;
    for (const wchar_t* choice : {L"UserChoiceLatest", L"UserChoice"}) {
        const QString progId = readString(HKEY_CURRENT_USER, assoc + choice, L"ProgId");
        put(m, "HKCU\\" + QString::fromStdWString(assoc) + QString::fromWCharArray(choice), QStringLiteral("ProgId"), progId);
        if (!progId.isEmpty() && !progIds.contains(progId)) progIds << progId;
    }
    for (const QString& progId : progIds) {
        const std::wstring sub = L"Software\\Classes\\" + progId.toStdWString() + L"\\shell\\open\\command";
        const QString subQ = QString::fromStdWString(sub);
        put(m, "HKCU\\" + subQ, {}, readString(HKEY_CURRENT_USER, sub, nullptr));
        put(m, "HKLM\\" + subQ, {}, readString(HKEY_LOCAL_MACHINE, sub, nullptr));
    }

    const ASSOCF flags = ASSOCF_IS_PROTOCOL | ASSOCF_NOTRUNCATE;
    DWORD len = MAX_PATH;
    std::vector<wchar_t> exe(len);
    HRESULT hr = AssocQueryStringW(flags, ASSOCSTR_EXECUTABLE, L"https", L"open", exe.data(), &len);
    if (hr == E_POINTER) {
        exe.resize(len);
        hr = AssocQueryStringW(flags, ASSOCSTR_EXECUTABLE, L"https", L"open", exe.data(), &len);
    }
    if (SUCCEEDED(hr) && hr != S_FALSE)
        put(m, QStringLiteral("AssocQueryString\\https"), QStringLiteral("Executable"), QString::fromWCharArray(exe.data()));
    return m;
}
