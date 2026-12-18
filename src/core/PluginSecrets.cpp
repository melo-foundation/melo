#include "PluginSecrets.h"

#include <QJsonArray>
#include <cstdio>
#include <utility>

PluginSecrets::PluginSecrets(std::unique_ptr<Keyring> keyring, Send send, QObject* parent)
    : QObject(parent), keyring_(std::move(keyring)), send_(std::move(send)) {}

void PluginSecrets::onNotification(const QString& method, const QJsonObject& params) {
    if (method == QLatin1String("secrets/load")) load(params.value(QStringLiteral("migrate")).toObject());
    else if (method == QLatin1String("secrets/set"))
        set(params.value(QStringLiteral("account")).toString(), params.value(QStringLiteral("value")).toString());
}

void PluginSecrets::load(const QJsonObject& migrate) {
    if (state_ == State::Reading) { waiting_ << migrate; return; }
    if (state_ != State::Unread) { finishLoad(migrate); return; }
    state_ = State::Reading;
    keyring_->readAll([this, migrate](Keyring::Result r, const Keyring::Values& values) {
        for (auto it = values.cbegin(); it != values.cend(); ++it)
            if (!unsaved_.contains(it.key())) session_.insert(it.key(), it.value());
        state_ = r == Keyring::Result::Ok ? State::Ok : r == Keyring::Result::Absent ? State::None : State::Unread;
        if (state_ == State::None) std::fprintf(stderr, "[melo] keyring: none; plugin secrets last until melo quits\n");
        if (state_ == State::Ok)
            for (const QString& account : std::exchange(unsaved_, {})) set(account, session_.value(account));
        finishLoad(migrate);
        for (const QJsonObject& m : std::exchange(waiting_, {})) finishLoad(m);
        for (auto& [values, done] : std::exchange(adopting_, {})) {
            if (state_ == State::Unread) done(-1); else adoptNow(values, done);
        }
    });
}

void PluginSecrets::adoptMissing(const Keyring::Values& values, std::function<void(int)> done) {
    if (state_ == State::Ok || state_ == State::None) { adoptNow(values, done); return; }
    adopting_.append({values, std::move(done)});
    if (state_ == State::Unread) load({});
}

void PluginSecrets::adoptNow(const Keyring::Values& values, const std::function<void(int)>& done) {
    QJsonObject add;
    for (auto it = values.cbegin(); it != values.cend(); ++it)
        if (!it.value().isEmpty() && !session_.contains(it.key())) add.insert(it.key(), it.value());
    finishLoad(add);
    done(int(add.size()));
}

Keyring::Values PluginSecrets::reslotted(const Keyring::Values& values, const QHash<QString, QString>& bySlot) {
    Keyring::Values out;
    for (auto it = values.cbegin(); it != values.cend(); ++it) {
        QString account = it.key();
        const qsizetype slash = account.indexOf(u'/'), at = account.lastIndexOf(u'@');
        if (slash > 0 && at > slash) {
            const QString to = bySlot.value(account.left(slash) + u'@' + account.mid(at + 1));
            if (!to.isEmpty()) account = account.left(at + 1) + to;
        }
        out.insert(account, it.value());
    }
    return out;
}

void PluginSecrets::finishLoad(const QJsonObject& migrate) {
    QStringList accounts;
    for (auto it = migrate.begin(); it != migrate.end(); ++it) {
        const QString v = it.value().toString();
        if (v.isEmpty() || unsaved_.contains(it.key())) continue;
        session_.insert(it.key(), v);
        accounts << it.key();
    }
    if (state_ != State::Ok || accounts.isEmpty()) {
        if (state_ == State::Unread) for (const QString& a : accounts) unsaved_.insert(a);
        answer({});
        return;
    }
    auto saved = std::make_shared<QStringList>();
    auto left = std::make_shared<int>(int(accounts.size()));
    for (const QString& account : accounts)
        keyring_->write(account, session_.value(account), [this, account, saved, left](Keyring::Result r) {
            if (r == Keyring::Result::Ok) *saved << account;
            else failed(r, account);
            if (--*left == 0) answer(*saved);
        });
}

void PluginSecrets::set(const QString& account, const QString& value) {
    if (account.isEmpty()) return;
    if (value.isEmpty()) session_.remove(account); else session_.insert(account, value);
    if (state_ == State::Unread || state_ == State::Reading) {
        unsaved_.insert(account);
        if (state_ == State::Unread) load({});
        return;
    }
    if (state_ != State::Ok) return;
    keyring_->write(account, value, [this, account](Keyring::Result r) {
        if (r == Keyring::Result::Ok) return;
        failed(r, account);
        answer({});
    });
}

void PluginSecrets::failed(Keyring::Result r, const QString& account) {
    std::fprintf(stderr, "[melo] keyring: %s was not saved\n", qPrintable(account));
    if (r == Keyring::Result::Absent) { state_ = State::None; return; }
    if (state_ == State::Ok) state_ = State::Unread;
    unsaved_.insert(account);
}

void PluginSecrets::answer(const QStringList& saved) {
    QJsonObject values;
    for (auto it = session_.cbegin(); it != session_.cend(); ++it) values.insert(it.key(), it.value());
    const char* keyring = state_ == State::Ok ? "ok" : state_ != State::None ? "retry" : keyring_->off() ? "off" : "none";
    send_(QStringLiteral("plugins/secrets"),
          {{"values", values}, {"keyring", keyring}, {"saved", QJsonArray::fromStringList(saved)}});
}
