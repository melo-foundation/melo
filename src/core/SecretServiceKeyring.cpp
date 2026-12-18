#include "SecretServiceKeyring.h"

#include <QDBusArgument>
#include <QDBusMetaType>
#include <QDBusPendingCallWatcher>
#include <cstdio>

namespace {

const QString kService = QStringLiteral("org.freedesktop.secrets");
const QString kServicePath = QStringLiteral("/org/freedesktop/secrets");
const QString kServiceIface = QStringLiteral("org.freedesktop.Secret.Service");
const QString kCollectionIface = QStringLiteral("org.freedesktop.Secret.Collection");
const QString kItemIface = QStringLiteral("org.freedesktop.Secret.Item");
const QString kPromptIface = QStringLiteral("org.freedesktop.Secret.Prompt");
const QString kAccount = QStringLiteral("melo-account");
const QDBusObjectPath kNone(QStringLiteral("/"));
constexpr int kPromptMs = 120000;

struct SecretStruct {
    QDBusObjectPath session;
    QByteArray parameters;
    QByteArray value;
    QString contentType;
};

QDBusArgument& operator<<(QDBusArgument& a, const SecretStruct& s) {
    a.beginStructure();
    a << s.session << s.parameters << s.value << s.contentType;
    a.endStructure();
    return a;
}
const QDBusArgument& operator>>(const QDBusArgument& a, SecretStruct& s) {
    a.beginStructure();
    a >> s.session >> s.parameters >> s.value >> s.contentType;
    a.endStructure();
    return a;
}

using StringMap = QMap<QString, QString>;

bool failed(const QDBusMessage& r) { return r.type() != QDBusMessage::ReplyMessage; }
bool none(const QDBusObjectPath& p) { return p == kNone || p.path().isEmpty(); }
QDBusObjectPath pathAt(const QDBusMessage& r, int i) {
    return r.arguments().size() > i ? qdbus_cast<QDBusObjectPath>(r.arguments().at(i)) : kNone;
}

}

Q_DECLARE_METATYPE(SecretStruct)

SecretServiceKeyring::SecretServiceKeyring(QString scope, const QDBusConnection& bus, int callMs, QObject* parent)
    : QObject(parent), scope_(std::move(scope)), bus_(bus), callMs_(callMs) {
    static const bool registered = [] {
        qDBusRegisterMetaType<SecretStruct>();
        qDBusRegisterMetaType<StringMap>();
        qDBusRegisterMetaType<QList<QDBusObjectPath>>();
        return true;
    }();
    Q_UNUSED(registered);
    promptTimer_.setSingleShot(true);
    promptTimer_.setInterval(kPromptMs);
    connect(&promptTimer_, &QTimer::timeout, this, [this] { promptCompleted(true, {}); });
}

QMap<QString, QString> SecretServiceKeyring::attrs(const QString& account) const {
    StringMap a{{QStringLiteral("application"), QStringLiteral("melo")}, {QStringLiteral("melo-config"), scope_}};
    if (!account.isEmpty()) a.insert(kAccount, account);
    return a;
}

void SecretServiceKeyring::enqueue(std::function<void(Next)> job) {
    jobs_.push_back(std::move(job));
    if (!running_) runNext();
}

void SecretServiceKeyring::runNext() {
    if (jobs_.empty()) { running_ = false; return; }
    running_ = true;
    auto job = std::move(jobs_.front());
    jobs_.pop_front();
    job([this] { QMetaObject::invokeMethod(this, [this] { runNext(); }, Qt::QueuedConnection); });
}

void SecretServiceKeyring::call(const QString& path, const QString& iface, const QString& method,
                                const QVariantList& args, std::function<void(const QDBusMessage&)> then) {
    QDBusMessage m = QDBusMessage::createMethodCall(kService, path, iface, method);
    m.setArguments(args);
    auto* w = new QDBusPendingCallWatcher(bus_.asyncCall(m, callMs_), this);
    connect(w, &QDBusPendingCallWatcher::finished, this, [w, then = std::move(then)] {
        w->deleteLater();
        then(w->reply());
    });
}

Keyring::Result SecretServiceKeyring::failure(const char* what, const QDBusMessage& r) const {
    std::fprintf(stderr, "[melo] keyring: %s: %s\n", what, qPrintable(r.errorName()));
    const QString e = r.errorName();
    return e == QLatin1String("org.freedesktop.DBus.Error.ServiceUnknown")
            || e == QLatin1String("org.freedesktop.DBus.Error.NameHasNoOwner")
            || e.startsWith(QLatin1String("org.freedesktop.DBus.Error.Spawn"))
        ? Result::Absent : Result::Failed;
}

void SecretServiceKeyring::openSession(Then then) {
    if (!none(session_)) { then(Result::Ok); return; }
    call(kServicePath, kServiceIface, QStringLiteral("OpenSession"),
         {QStringLiteral("plain"), QVariant::fromValue(QDBusVariant(QString()))},
         [this, then](const QDBusMessage& r) {
        if (failed(r) || r.arguments().size() < 2) { then(failure("no Secret Service", r)); return; }
        session_ = pathAt(r, 1);
        then(Result::Ok);
    });
}

void SecretServiceKeyring::prompt(const QDBusObjectPath& path, Then then) {
    promptPath_ = path.path();
    promptDone_ = std::move(then);
    bus_.connect(kService, promptPath_, kPromptIface, QStringLiteral("Completed"),
                 this, SLOT(promptCompleted(bool,QDBusVariant)));
    promptTimer_.start();
    call(promptPath_, kPromptIface, QStringLiteral("Prompt"), {QString()}, [this](const QDBusMessage& r) {
        if (failed(r)) promptCompleted(true, {});
    });
}

void SecretServiceKeyring::promptCompleted(bool dismissed, const QDBusVariant&) {
    if (!promptDone_) return;
    promptTimer_.stop();
    bus_.disconnect(kService, promptPath_, kPromptIface, QStringLiteral("Completed"),
                    this, SLOT(promptCompleted(bool,QDBusVariant)));
    auto done = std::move(promptDone_);
    promptDone_ = nullptr;
    if (dismissed) std::fprintf(stderr, "[melo] keyring: the prompt was dismissed or timed out\n");
    done(dismissed ? Result::Failed : Result::Ok);
}

void SecretServiceKeyring::unlock(const Paths& paths, Then then) {
    call(kServicePath, kServiceIface, QStringLiteral("Unlock"), {QVariant::fromValue(paths)},
         [this, then](const QDBusMessage& r) {
        if (failed(r) || r.arguments().size() < 2) { then(failure("unlock", r)); return; }
        const auto p = pathAt(r, 1);
        if (none(p)) then(Result::Ok); else prompt(p, then);
    });
}

void SecretServiceKeyring::search(const QMap<QString, QString>& a, std::function<void(Result, const Paths&)> then) {
    auto ask = std::make_shared<std::function<void(bool)>>();
    std::weak_ptr<std::function<void(bool)>> weak = ask;
    *ask = [this, a, then, weak](bool retried) {
        auto ask = weak.lock();
        call(kServicePath, kServiceIface, QStringLiteral("SearchItems"), {QVariant::fromValue(a)},
             [this, then, ask, retried](const QDBusMessage& r) {
            if (failed(r) || r.arguments().size() < 2) { then(failure("search", r), {}); return; }
            const auto unlocked = qdbus_cast<Paths>(r.arguments().at(0));
            const auto locked = qdbus_cast<Paths>(r.arguments().at(1));
            if (locked.isEmpty()) { then(Result::Ok, unlocked); return; }
            if (retried) { then(Result::Failed, {}); return; }
            unlock(locked, [then, ask](Result u) { if (u == Result::Ok) (*ask)(true); else then(u, {}); });
        });
    };
    (*ask)(false);
}

void SecretServiceKeyring::readItems(Paths items, std::shared_ptr<Values> out, Then then) {
    if (items.isEmpty()) { then(Result::Ok); return; }
    const QDBusObjectPath item = items.takeFirst();
    call(item.path(), QStringLiteral("org.freedesktop.DBus.Properties"), QStringLiteral("Get"),
         {kItemIface, QStringLiteral("Attributes")}, [=, this](const QDBusMessage& r) {
        if (failed(r) || r.arguments().isEmpty()) { then(failure("read", r)); return; }
        const auto a = qdbus_cast<StringMap>(qdbus_cast<QDBusVariant>(r.arguments().at(0)).variant());
        if (!a.contains(kAccount)) { readItems(items, out, then); return; }
        call(item.path(), kItemIface, QStringLiteral("GetSecret"), {QVariant::fromValue(session_)},
             [=, this](const QDBusMessage& g) {
            if (failed(g) || g.arguments().isEmpty()) { then(failure("read", g)); return; }
            const auto s = qdbus_cast<SecretStruct>(g.arguments().at(0));
            if (!s.value.isEmpty()) out->insert(a.value(kAccount), QString::fromUtf8(s.value));
            readItems(items, out, then);
        });
    });
}

void SecretServiceKeyring::store(const QString& account, const QString& value, Then then) {
    search(attrs(account), [this, account, value, then](Result r, const Paths& found) {
        if (r != Result::Ok) { then(r); return; }
        if (found.isEmpty()) { create(account, value, then); return; }
        const SecretStruct secret{session_, {}, value.toUtf8(), QStringLiteral("text/plain; charset=utf8")};
        call(found.first().path(), kItemIface, QStringLiteral("SetSecret"), {QVariant::fromValue(secret)},
             [this, found, then](const QDBusMessage& w) {
            if (failed(w)) { then(failure("write", w)); return; }
            deleteItems(found.mid(1), then);
        });
    });
}

void SecretServiceKeyring::create(const QString& account, const QString& value, Then then) {
    call(kServicePath, kServiceIface, QStringLiteral("ReadAlias"), {QStringLiteral("default")},
         [this, account, value, then](const QDBusMessage& r) {
        const auto collection = failed(r) ? kNone : pathAt(r, 0);
        if (none(collection)) {
            std::fprintf(stderr, "[melo] keyring: no default collection\n");
            then(failed(r) ? failure("collection", r) : Result::Absent);
            return;
        }
        unlock({collection}, [this, account, value, then, collection](Result u) {
            if (u != Result::Ok) { then(u); return; }
            const QVariantMap props{
                {QStringLiteral("org.freedesktop.Secret.Item.Label"), QStringLiteral("melo: %1").arg(account)},
                {QStringLiteral("org.freedesktop.Secret.Item.Attributes"), QVariant::fromValue(attrs(account))}};
            const SecretStruct secret{session_, {}, value.toUtf8(), QStringLiteral("text/plain; charset=utf8")};
            call(collection.path(), kCollectionIface, QStringLiteral("CreateItem"),
                 {props, QVariant::fromValue(secret), true}, [this, then](const QDBusMessage& c) {
                if (failed(c) || c.arguments().size() < 2) { then(failure("write", c)); return; }
                const auto p = pathAt(c, 1);
                if (none(p)) then(Result::Ok); else prompt(p, then);
            });
        });
    });
}

void SecretServiceKeyring::deleteItems(Paths items, Then then) {
    if (items.isEmpty()) { then(Result::Ok); return; }
    const QDBusObjectPath item = items.takeFirst();
    call(item.path(), kItemIface, QStringLiteral("Delete"), {}, [this, items, then](const QDBusMessage& r) {
        if (failed(r)) { then(failure("delete", r)); return; }
        const auto next = [this, items, then](Result d) { if (d == Result::Ok) deleteItems(items, then); else then(d); };
        const auto p = pathAt(r, 0);
        if (none(p)) next(Result::Ok); else prompt(p, next);
    });
}

void SecretServiceKeyring::remove(const QString& account, Then then) {
    search(attrs(account), [this, then](Result r, const Paths& items) {
        if (r != Result::Ok) then(r); else deleteItems(items, then);
    });
}

void SecretServiceKeyring::readAll(std::function<void(Result, const Values&)> done) {
    enqueue([this, done](Next finish) {
        openSession([this, done, finish](Result o) {
            if (o != Result::Ok) { done(o, {}); finish(); return; }
            search(attrs(), [this, done, finish](Result r, const Paths& items) {
                if (r != Result::Ok) { done(r, {}); finish(); return; }
                auto out = std::make_shared<Values>();
                readItems(items, out, [done, finish, out](Result g) {
                    done(g, g == Result::Ok ? *out : Values{});
                    finish();
                });
            });
        });
    });
}

void SecretServiceKeyring::write(const QString& account, const QString& value, std::function<void(Result)> done) {
    enqueue([this, account, value, done](Next finish) {
        openSession([this, account, value, done, finish](Result o) {
            if (o != Result::Ok) { done(o); finish(); return; }
            const Then end = [done, finish](Result r) { done(r); finish(); };
            if (value.isEmpty()) remove(account, end); else store(account, value, end);
        });
    });
}
