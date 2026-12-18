#include "Keyring.h"

#include <QDir>
#include <QtGlobal>

#if defined(MELO_SECRET_SERVICE)
#include "SecretServiceKeyring.h"
#elif defined(Q_OS_WIN)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <wincred.h>
#endif

namespace {

class NoKeyring : public Keyring {
public:
    explicit NoKeyring(bool off = false) : off_(off) {}
    bool off() const override { return off_; }
    void readAll(std::function<void(Result, const Values&)> done) override { done(Result::Absent, {}); }
    void write(const QString&, const QString&, std::function<void(Result)> done) override { done(Result::Absent); }
private:
    bool off_;
};

#if defined(Q_OS_WIN)
class WinCredKeyring : public Keyring {
public:
    explicit WinCredKeyring(const QString& scope)
        : prefix_(QStringLiteral("melo|") + QDir::toNativeSeparators(scope) + QLatin1Char('|')) {}

    void readAll(std::function<void(Result, const Values&)> done) override {
        DWORD count = 0;
        PCREDENTIALW* creds = nullptr;
        const std::wstring filter = (prefix_ + QLatin1Char('*')).toStdWString();
        if (!CredEnumerateW(filter.c_str(), 0, &count, &creds)) {
            done(GetLastError() == ERROR_NOT_FOUND ? Result::Ok : Result::Failed, {});
            return;
        }
        Values out;
        for (DWORD i = 0; i < count; ++i) {
            const QString target = QString::fromWCharArray(creds[i]->TargetName);
            if (!target.startsWith(prefix_) || creds[i]->Type != CRED_TYPE_GENERIC) continue;
            out.insert(target.mid(prefix_.size()),
                       QString::fromUtf8(reinterpret_cast<const char*>(creds[i]->CredentialBlob),
                                         int(creds[i]->CredentialBlobSize)));
        }
        CredFree(creds);
        done(Result::Ok, out);
    }

    void write(const QString& account, const QString& value, std::function<void(Result)> done) override {
        const std::wstring target = (prefix_ + account).toStdWString();
        if (value.isEmpty()) {
            const bool ok = CredDeleteW(target.c_str(), CRED_TYPE_GENERIC, 0) || GetLastError() == ERROR_NOT_FOUND;
            done(ok ? Result::Ok : Result::Failed);
            return;
        }
        QByteArray blob = value.toUtf8();
        if (blob.size() > CRED_MAX_CREDENTIAL_BLOB_SIZE) { done(Result::Failed); return; }
        std::wstring user = L"melo";
        CREDENTIALW c{};
        c.Type = CRED_TYPE_GENERIC;
        c.TargetName = const_cast<LPWSTR>(target.c_str());
        c.CredentialBlobSize = DWORD(blob.size());
        c.CredentialBlob = reinterpret_cast<LPBYTE>(blob.data());
        c.Persist = CRED_PERSIST_LOCAL_MACHINE;
        c.UserName = user.data();
        const bool ok = CredWriteW(&c, 0);
        SecureZeroMemory(blob.data(), size_t(blob.size()));
        done(ok ? Result::Ok : Result::Failed);
    }

private:
    QString prefix_;
};
#endif

}

std::unique_ptr<Keyring> makeNoKeyring() { return std::make_unique<NoKeyring>(); }

std::unique_ptr<Keyring> makeSystemKeyring(const QString& scope) {
    if (qEnvironmentVariable("MELO_KEYRING") == QLatin1String("off")) return std::make_unique<NoKeyring>(true);
    const QString abs = QDir(scope).absolutePath();
#if defined(MELO_SECRET_SERVICE)
    return std::make_unique<SecretServiceKeyring>(abs);
#elif defined(Q_OS_WIN)
    return std::make_unique<WinCredKeyring>(abs);
#else
    Q_UNUSED(abs);
    return makeNoKeyring();
#endif
}
