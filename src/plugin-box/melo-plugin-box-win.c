// melo-plugin-box (Windows): runs a plugin's node.exe in an AppContainer with
// no capabilities, so it has no network, no named pipes and no other process;
// the sidecar's inherited fd 3 is its only way out.
//
//   melo-plugin-box run <plugin-id> [--internet] [--read <path>]... [--write <path>]... -- <node.exe> <args>...
//   melo-plugin-box forget <plugin-id>     revoke every grant run made, delete the profile
//   melo-plugin-box forget-all             the same for every plugin (uninstall)
//   melo-plugin-box prune [<plugin-id>]...  forget every plugin not named (removed while melo was closed)
//   melo-plugin-box probe                  create a test profile, print its SID, delete it
//
// Exit 111: the box could not be applied; the plugin must not start unboxed.
#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <userenv.h>
#include <shlobj.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define BOX_FAIL 111
// grants made by `run`, one key per container, one value per path (DWORD mode)
#define REG_ROOT L"Software\\melo\\plugin-box"
#define READ_MASK (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE)
#define WRITE_MASK (FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE)

static void fail(const wchar_t* what, DWORD err) {
  fwprintf(stderr, L"[plugin-box] %ls failed: %lu\n", what, err);
}

// "melo.plugin.<id>"; ids are [a-z0-9_-] slugs of any length, names stop at 64
static void containerName(const wchar_t* id, wchar_t out[65]) {
  wchar_t lower[512];
  size_t n = wcslen(id);
  if (n >= 511) n = 511;
  for (size_t i = 0; i < n; ++i) lower[i] = towlower(id[i]);
  lower[n] = 0;
  if (n <= 52) { swprintf(out, 65, L"melo.plugin.%ls", lower); return; }
  unsigned long long h = 1469598103934665603ULL;   // FNV-1a
  for (size_t i = 0; i < n; ++i) { h ^= lower[i]; h *= 1099511628211ULL; }
  swprintf(out, 65, L"melo.plugin.%.30ls.%016llx", lower, h);
}

static PSID containerSid(const wchar_t* name, BOOL create) {
  PSID sid = NULL;
  if (create) {
    HRESULT hr = CreateAppContainerProfile(name, name, L"melo plugin", NULL, 0, &sid);
    if (SUCCEEDED(hr)) return sid;
    if (hr != HRESULT_FROM_WIN32(ERROR_ALREADY_EXISTS)) { fail(L"CreateAppContainerProfile", (DWORD)hr); return NULL; }
  }
  if (FAILED(DeriveAppContainerSidFromAppContainerName(name, &sid))) return NULL;
  return sid;
}

static BOOL isDir(const wchar_t* path) {
  DWORD a = GetFileAttributesW(path);
  return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY);
}

// an explicit allow ACE for sid with at least mask, inheriting when a folder;
// ALL APPLICATION PACKAGES counts too (Program Files grants it read)
static BOOL hasAce(PACL dacl, PSID sid, DWORD mask, BOOL dir) {
  if (!dacl) return FALSE;
  BYTE allBuf[SECURITY_MAX_SID_SIZE];
  DWORD allLen = sizeof allBuf;
  PSID all = CreateWellKnownSid(WinBuiltinAnyPackageSid, NULL, allBuf, &allLen) ? (PSID)allBuf : NULL;
  for (DWORD i = 0; i < dacl->AceCount; ++i) {
    ACCESS_ALLOWED_ACE* ace;
    if (!GetAce(dacl, i, (void**)&ace) || ace->Header.AceType != ACCESS_ALLOWED_ACE_TYPE) continue;
    if ((ace->Mask & mask) != mask) continue;
    if (dir && (ace->Header.AceFlags & (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE)) != (OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE)) continue;
    if (EqualSid((PSID)&ace->SidStart, sid) && !(ace->Header.AceFlags & INHERITED_ACE)) return TRUE;
    if (all && EqualSid((PSID)&ace->SidStart, all) && !(ace->Header.AceFlags & INHERIT_ONLY_ACE)) return TRUE;
  }
  return FALSE;
}

static BOOL hasExplicit(PACL dacl, PSID sid) {
  for (DWORD i = 0; dacl && i < dacl->AceCount; ++i) {
    ACCESS_ALLOWED_ACE* ace;
    if (GetAce(dacl, i, (void**)&ace) && !(ace->Header.AceFlags & INHERITED_ACE) &&
        ace->Header.AceType == ACCESS_ALLOWED_ACE_TYPE && EqualSid((PSID)&ace->SidStart, sid)) return TRUE;
  }
  return FALSE;
}

// mode 0: revoke; otherwise grant mask. Returns a Win32 error.
static DWORD setAce(const wchar_t* path, PSID sid, DWORD mask) {
  PACL dacl = NULL, out = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  BOOL dir = isDir(path);
  DWORD err = GetNamedSecurityInfoW(path, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, &dacl, NULL, &sd);
  if (err) return err;
  if (mask ? hasAce(dacl, sid, mask, dir) : !hasExplicit(dacl, sid)) { LocalFree(sd); return 0; }
  EXPLICIT_ACCESSW ea = {0};
  ea.grfAccessPermissions = mask;
  ea.grfAccessMode = mask ? GRANT_ACCESS : REVOKE_ACCESS;
  ea.grfInheritance = dir ? SUB_CONTAINERS_AND_OBJECTS_INHERIT : NO_INHERITANCE;
  ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
  ea.Trustee.TrusteeType = TRUSTEE_IS_UNKNOWN;
  ea.Trustee.ptstrName = (LPWSTR)sid;
  err = SetEntriesInAclW(1, &ea, dacl, &out);
  if (!err) err = SetNamedSecurityInfoW((LPWSTR)path, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, out, NULL);
  LocalFree(out);
  LocalFree(sd);
  return err;
}

static void recordGrant(const wchar_t* name, const wchar_t* path, DWORD mask) {
  wchar_t key[160];
  HKEY k;
  swprintf(key, 160, L"%ls\\%ls", REG_ROOT, name);
  if (RegCreateKeyExW(HKEY_CURRENT_USER, key, 0, NULL, 0, KEY_SET_VALUE, NULL, &k, NULL)) return;
  RegSetValueExW(k, path, 0, REG_DWORD, (const BYTE*)&mask, sizeof mask);
  RegCloseKey(k);
}

// revoke every recorded grant of one container, then drop its profile and key
static int forgetName(const wchar_t* name) {
  int rc = 0;
  PSID sid = containerSid(name, FALSE);
  wchar_t key[160];
  HKEY k;
  swprintf(key, 160, L"%ls\\%ls", REG_ROOT, name);
  if (sid && !RegOpenKeyExW(HKEY_CURRENT_USER, key, 0, KEY_QUERY_VALUE, &k)) {
    wchar_t path[32768];
    for (DWORD i = 0;; ++i) {
      DWORD len = 32768;
      if (RegEnumValueW(k, i, path, &len, NULL, NULL, NULL, NULL)) break;
      DWORD err = setAce(path, sid, 0);
      if (err && err != ERROR_FILE_NOT_FOUND && err != ERROR_PATH_NOT_FOUND) {
        fwprintf(stderr, L"[plugin-box] revoke %ls: %lu\n", path, err);
        rc = 1;
      }
    }
    RegCloseKey(k);
  }
  if (!rc) RegDeleteKeyW(HKEY_CURRENT_USER, key);
  DeleteAppContainerProfile(name);
  if (sid) FreeSid(sid);
  return rc;
}

// forget every recorded container whose name is not in keep (NULL: all)
static int forgetExcept(wchar_t keep[][65], int nKeep) {
  HKEY k;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, REG_ROOT, 0, KEY_ENUMERATE_SUB_KEYS, &k)) return 0;
  // collect first: forgetting deletes keys under the enumeration
  static wchar_t names[1024][65];
  DWORD n = 0;
  for (DWORD i = 0; n < 1024; ++i) {
    DWORD len = 65;
    if (RegEnumKeyExW(k, i, names[n], &len, NULL, NULL, NULL, NULL)) break;
    BOOL kept = FALSE;
    for (int j = 0; j < nKeep; ++j) kept |= !_wcsicmp(keep[j], names[n]);
    if (!kept) ++n;
  }
  RegCloseKey(k);
  int rc = 0;
  for (DWORD i = 0; i < n; ++i) rc |= forgetName(names[i]);
  if (!rc && !nKeep) RegDeleteKeyW(HKEY_CURRENT_USER, REG_ROOT);
  return rc;
}

// CreateProcess fails with 203 for an AppContainer when these are unset; the
// sidecar's minimal plugin environment leaves them out
static void ensureProfileEnv(void) {
  static const struct { const wchar_t* name; const KNOWNFOLDERID* id; } vars[] = {
    { L"USERPROFILE", &FOLDERID_Profile }, { L"LOCALAPPDATA", &FOLDERID_LocalAppData },
    { L"APPDATA", &FOLDERID_RoamingAppData },
  };
  for (size_t i = 0; i < sizeof vars / sizeof vars[0]; ++i) {
    if (GetEnvironmentVariableW(vars[i].name, NULL, 0)) continue;
    wchar_t* path = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(vars[i].id, 0, NULL, &path))) SetEnvironmentVariableW(vars[i].name, path);
    CoTaskMemFree(path);
  }
  wchar_t tmp[MAX_PATH + 1];
  if (!GetEnvironmentVariableW(L"TEMP", NULL, 0) && GetTempPathW(MAX_PATH + 1, tmp)) {
    SetEnvironmentVariableW(L"TEMP", tmp);
    SetEnvironmentVariableW(L"TMP", tmp);
  }
}

// Quote one argument the way CommandLineToArgvW and the MSVC CRT read it.
static void appendArg(wchar_t* cmd, size_t cap, const wchar_t* a) {
  size_t n = wcslen(cmd);
  if (n) cmd[n++] = L' ';
  BOOL quote = !*a || wcspbrk(a, L" \t\n\v\"");
  if (quote) cmd[n++] = L'"';
  for (const wchar_t* p = a;; ++p) {
    size_t bs = 0;
    while (*p == L'\\') { ++p; ++bs; }
    if (!*p) { if (quote) bs *= 2; while (bs-- && n < cap - 2) cmd[n++] = L'\\'; break; }
    if (*p == L'"') bs = bs * 2 + 1;
    while (bs-- && n < cap - 2) cmd[n++] = L'\\';
    if (n < cap - 2) cmd[n++] = *p;
  }
  if (quote) cmd[n++] = L'"';
  cmd[n] = 0;
}

// The CRT fd block (STARTUPINFO lpReserved2) libuv hands its child: int count,
// count flag bytes, count HANDLEs. node.exe reads fd 3 from it.
typedef struct { int count; unsigned char flags[16]; HANDLE handles[16]; } FdBlock;

static void readFdBlock(FdBlock* b) {
  STARTUPINFOW si = { sizeof si };
  GetStartupInfoW(&si);
  b->count = 0;
  if (!si.lpReserved2 || si.cbReserved2 < sizeof(int)) return;
  int count;
  memcpy(&count, si.lpReserved2, sizeof count);
  if (count < 0) return;
  if (count > 16) count = 16;
  if ((size_t)si.cbReserved2 < sizeof(int) + count * (1 + sizeof(HANDLE))) return;
  b->count = count;
  memcpy(b->flags, si.lpReserved2 + sizeof(int), count);
  memcpy(b->handles, si.lpReserved2 + sizeof(int) + count, count * sizeof(HANDLE));
}

static int run(int argc, wchar_t** argv) {
  // run <id> [--read p]... [--write p]... -- node args...
  if (argc < 5) return BOX_FAIL;
  wchar_t name[65];
  containerName(argv[2], name);
  int i = 3;
  PSID sid = containerSid(name, TRUE);
  if (!sid) return BOX_FAIL;
  BOOL internet = FALSE;
  for (; i < argc && wcscmp(argv[i], L"--"); i += 2) {
    if (!wcscmp(argv[i], L"--internet")) { internet = TRUE; --i; continue; }
    if (i + 1 >= argc) return BOX_FAIL;
    DWORD mask = !wcscmp(argv[i], L"--write") ? WRITE_MASK : !wcscmp(argv[i], L"--read") ? READ_MASK : 0;
    if (!mask) { fwprintf(stderr, L"[plugin-box] unknown option %ls\n", argv[i]); return BOX_FAIL; }
    wchar_t full[MAX_PATH * 4];
    if (!GetFullPathNameW(argv[i + 1], MAX_PATH * 4, full, NULL)) return BOX_FAIL;
    recordGrant(name, full, mask);   // before the change, so forget finds a half-made grant
    DWORD err = setAce(full, sid, mask);
    if (err) { fwprintf(stderr, L"[plugin-box] grant %ls: %lu\n", full, err); return BOX_FAIL; }
  }
  if (++i >= argc) return BOX_FAIL;

  static wchar_t cmd[32768];
  cmd[0] = 0;
  for (int a = i; a < argc; ++a) appendArg(cmd, 32768, argv[a]);

  FdBlock fds;
  readFdBlock(&fds);
  HANDLE inherit[16];
  DWORD nInherit = 0;
  for (int f = 0; f < fds.count; ++f) {
    HANDLE h = fds.handles[f];
    if (!(fds.flags[f] & 0x01) || h == INVALID_HANDLE_VALUE || h == NULL) continue;
    BOOL dup = FALSE;
    for (DWORD j = 0; j < nInherit; ++j) dup |= inherit[j] == h;
    if (dup || nInherit >= 13) continue;
    if (!SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) continue;   // console pseudo-handle
    inherit[nInherit++] = h;
  }
  HANDLE std[3] = { GetStdHandle(STD_INPUT_HANDLE), GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE) };
  for (int f = 0; f < 3; ++f) {
    BOOL listed = FALSE;
    for (DWORD j = 0; j < nInherit; ++j) listed |= inherit[j] == std[f];
    if (listed || std[f] == NULL || std[f] == INVALID_HANDLE_VALUE) continue;
    if (nInherit < 16 && SetHandleInformation(std[f], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) inherit[nInherit++] = std[f];
    else std[f] = NULL;
  }
  // the block goes to node.exe unchanged: inherited handles keep their values
  BYTE block[sizeof(int) + 16 * (1 + sizeof(HANDLE))];
  DWORD blockLen = 0;
  if (fds.count) {
    memcpy(block, &fds.count, sizeof(int));
    memcpy(block + sizeof(int), fds.flags, fds.count);
    memcpy(block + sizeof(int) + fds.count, fds.handles, fds.count * sizeof(HANDLE));
    blockLen = sizeof(int) + fds.count * (1 + sizeof(HANDLE));
  }

  SECURITY_CAPABILITIES caps = {0};
  caps.AppContainerSid = sid;   // no capabilities: no network of any kind
  // rawNetwork: internetClient reaches the internet, never loopback or the LAN
  BYTE netBuf[SECURITY_MAX_SID_SIZE];
  DWORD netLen = sizeof netBuf;
  SID_AND_ATTRIBUTES netCap = { netBuf, SE_GROUP_ENABLED };
  if (internet) {
    if (!CreateWellKnownSid(WinCapabilityInternetClientSid, NULL, netBuf, &netLen)) { fail(L"internetClient", GetLastError()); return BOX_FAIL; }
    caps.Capabilities = &netCap;
    caps.CapabilityCount = 1;
  }
  DWORD childPolicy = PROCESS_CREATION_CHILD_PROCESS_RESTRICTED;
  SIZE_T attrSize = 0;
  InitializeProcThreadAttributeList(NULL, 3, 0, &attrSize);
  LPPROC_THREAD_ATTRIBUTE_LIST attrs = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attrSize);
  if (!attrs || !InitializeProcThreadAttributeList(attrs, 3, 0, &attrSize)) { fail(L"attribute list", GetLastError()); return BOX_FAIL; }
  if (!UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &caps, sizeof caps, NULL, NULL)) {
    fail(L"security capabilities", GetLastError()); return BOX_FAIL;
  }
  if (!UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_CHILD_PROCESS_POLICY, &childPolicy, sizeof childPolicy, NULL, NULL)) {
    fail(L"child process policy", GetLastError()); return BOX_FAIL;
  }
  // only the stdio and channel handles cross; an empty list would mean "all"
  if (nInherit && !UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, nInherit * sizeof(HANDLE), NULL, NULL)) {
    fail(L"handle list", GetLastError()); return BOX_FAIL;
  }

  STARTUPINFOEXW si = {0};
  si.StartupInfo.cb = sizeof si;
  si.lpAttributeList = attrs;
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  si.StartupInfo.hStdInput = std[0];
  si.StartupInfo.hStdOutput = std[1];
  si.StartupInfo.hStdError = std[2];
  si.StartupInfo.cbReserved2 = (WORD)blockLen;
  si.StartupInfo.lpReserved2 = blockLen ? block : NULL;

  // kill on close: the sidecar killing this launcher takes node with it
  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim = {0};
  lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
                                         JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
  lim.BasicLimitInformation.ActiveProcessLimit = 1;
  if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof lim)) {
    fail(L"job object", GetLastError()); return BOX_FAIL;
  }

  ensureProfileEnv();
  PROCESS_INFORMATION pi;
  // no console at all: node in an AppContainer cannot share the box's, and CREATE_NO_WINDOW fails its start (0xC0000142)
  if (!CreateProcessW(NULL, cmd, NULL, NULL, nInherit > 0, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | DETACHED_PROCESS,
                      NULL, NULL, &si.StartupInfo, &pi)) {
    fail(L"CreateProcess", GetLastError()); return BOX_FAIL;
  }
  if (!AssignProcessToJobObject(job, pi.hProcess)) {
    fail(L"AssignProcessToJobObject", GetLastError());
    TerminateProcess(pi.hProcess, BOX_FAIL);
    return BOX_FAIL;
  }
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  // the parent sees EOF on the channel when node exits, not when this does
  for (DWORD j = 0; j < nInherit; ++j) CloseHandle(inherit[j]);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = BOX_FAIL;
  GetExitCodeProcess(pi.hProcess, &code);
  return (int)code;
}

static int probe(void) {
  const wchar_t* name = L"melo.plugin-box.probe";
  PSID sid = containerSid(name, TRUE);
  if (!sid) return BOX_FAIL;
  wchar_t* s = NULL;
  ConvertSidToStringSidW(sid, &s);
  wprintf(L"appcontainer %ls\n", s ? s : L"?");
  LocalFree(s);
  FreeSid(sid);
  DeleteAppContainerProfile(name);
  return 0;
}

int wmain(int argc, wchar_t** argv) {
  if (argc >= 2 && !wcscmp(argv[1], L"run")) return run(argc, argv);
  if (argc == 3 && !wcscmp(argv[1], L"forget")) {
    wchar_t name[65];
    containerName(argv[2], name);
    return forgetName(name);
  }
  if (argc == 2 && !wcscmp(argv[1], L"forget-all")) return forgetExcept(NULL, 0);
  if (argc >= 2 && !wcscmp(argv[1], L"prune")) {
    static wchar_t keep[1024][65];
    int n = 0;
    for (int i = 2; i < argc && n < 1024; ++i) containerName(argv[i], keep[n++]);
    return forgetExcept(keep, n);
  }
  if (argc == 2 && !wcscmp(argv[1], L"probe")) return probe();
  if (argc == 3 && !wcscmp(argv[1], L"sddl")) {   // a path's DACL, for the tests
    PSECURITY_DESCRIPTOR sd = NULL;
    wchar_t* s = NULL;
    if (GetNamedSecurityInfoW(argv[2], SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, NULL, NULL, NULL, NULL, &sd) ||
        !ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, SDDL_REVISION_1, DACL_SECURITY_INFORMATION, &s, NULL)) return 1;
    wprintf(L"%ls\n", s);
    return 0;
  }
  if (argc == 3 && !wcscmp(argv[1], L"sid")) {   // the SID a plugin id runs as
    wchar_t name[65];
    containerName(argv[2], name);
    PSID sid = containerSid(name, FALSE);
    wchar_t* s = NULL;
    if (!sid || !ConvertSidToStringSidW(sid, &s)) return 1;
    wprintf(L"%ls %ls\n", name, s);
    return 0;
  }
  fwprintf(stderr, L"usage: melo-plugin-box run <id> [--read p]... [--write p]... -- <node> <args>... | forget <id> | forget-all | prune [<id>]... | probe | sid <id>\n");
  return 2;
}
