#pragma once
#include <QHash>
#include <QString>
#include <functional>
#include <memory>

class Keyring {
public:
    enum class Result { Ok, Absent, Failed };
    using Values = QHash<QString, QString>;
    virtual ~Keyring() = default;
    virtual void readAll(std::function<void(Result, const Values&)> done) = 0;
    virtual void write(const QString& account, const QString& value, std::function<void(Result)> done) = 0;
    virtual bool off() const { return false; }
};

std::unique_ptr<Keyring> makeSystemKeyring(const QString& scope);
std::unique_ptr<Keyring> makeNoKeyring();
