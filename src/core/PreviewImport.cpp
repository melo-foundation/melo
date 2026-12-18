#include "PreviewImport.h"

#include "PluginSecrets.h"
#include "../rpc/RpcClient.h"
#include "../rpc/SidecarService.h"

#include <QDir>
#include <QJsonObject>
#include <QPointer>
#include <cstdio>

namespace {
constexpr int kImportTimeoutMs = 30 * 60 * 1000;
}

PreviewImport::PreviewImport(const QString& from, const QString& to, bool enabled, SidecarService* sidecar,
                             PluginSecrets* secrets, ConfigImport::Keyrings keyrings, QObject* parent)
    : QObject(parent), from_(from), sidecar_(sidecar), secrets_(secrets), keyrings_(std::move(keyrings)) {
    available_ = enabled && sidecar_ && !from_.isEmpty()
        && QDir(from_).absolutePath() != QDir(to).absolutePath() && ConfigImport::hasData(from_);
    if (!sidecar_) return;
    connect(sidecar_, &SidecarService::notified, this, [this](const QString& method, const QJsonObject& p) {
        if (method != QLatin1String("preview/importStep") || state_ != QLatin1String("importing")) return;
        const int of = p.value(QStringLiteral("of")).toInt();
        progress_ = of > 0 ? 0.9 * p.value(QStringLiteral("done")).toInt() / of : 0;
        emit changed();
    });
}

PreviewImport::~PreviewImport() = default;

void PreviewImport::start() {
    if (!available_ || state_ == QLatin1String("importing")) return;
    if (ConfigImport::sourceRunning(from_)) {
        state_ = QStringLiteral("running");
        error_.clear();
        emit changed();
        return;
    }
    state_ = QStringLiteral("importing");
    error_.clear();
    progress_ = 0;
    songs_ = playlists_ = profiles_ = 0;
    emit changed();
    RpcCall* call = sidecar_->call(QStringLiteral("preview/importFrom"),
                                   {{QStringLiteral("dir"), QDir::toNativeSeparators(from_)}}, kImportTimeoutMs);
    QPointer<PreviewImport> self(this);
    connect(call, &RpcCall::finished, this, [self](const QJsonValue& r) { if (self) self->merged(r.toObject()); });
    connect(call, &RpcCall::failed, this, [self](int, const QString& message, const QJsonValue&) {
        if (self) self->finish(message.isEmpty() ? QStringLiteral("Import failed") : message);
    });
}

void PreviewImport::merged(const QJsonObject& r) {
    songs_ = r.value(QStringLiteral("songs")).toInt();
    playlists_ = r.value(QStringLiteral("playlists")).toInt();
    profiles_ = r.value(QStringLiteral("profiles")).toInt();
    progress_ = 0.9;
    emit changed();
    fromKeys_ = keyrings_ ? keyrings_(from_) : nullptr;
    if (!fromKeys_ || !secrets_) { finish(); return; }
    QHash<QString, QString> bySlot;
    const QJsonObject s = r.value(QStringLiteral("slots")).toObject();
    for (auto it = s.begin(); it != s.end(); ++it) bySlot.insert(it.key(), it.value().toString());
    QPointer<PreviewImport> self(this);
    fromKeys_->readAll([self, bySlot](Keyring::Result res, const Keyring::Values& values) {
        if (!self) return;
        if (res != Keyring::Result::Ok || values.isEmpty()) {
            if (res == Keyring::Result::Failed)
                std::fprintf(stderr, "[melo] import: melo's keyring did not answer; plugin secrets not copied\n");
            QMetaObject::invokeMethod(self, [self] { if (self) self->finish(); }, Qt::QueuedConnection);
            return;
        }
        self->secrets_->adoptMissing(PluginSecrets::reslotted(values, bySlot), [self](int added) {
            if (added < 0) std::fprintf(stderr, "[melo] import: the keyring did not answer; plugin secrets not copied\n");
            else std::fprintf(stderr, "[melo] import: %d keyring entries added\n", added);
            QMetaObject::invokeMethod(self, [self] { if (self) self->finish(); }, Qt::QueuedConnection);
        });
    });
}

void PreviewImport::finish(const QString& error) {
    fromKeys_.reset();
    state_ = error.isEmpty() ? QStringLiteral("done") : QStringLiteral("failed");
    error_ = error;
    progress_ = error.isEmpty() ? 1 : progress_;
    if (!error.isEmpty()) std::fprintf(stderr, "[melo] import from melo failed: %s\n", qPrintable(error));
    emit changed();
}
