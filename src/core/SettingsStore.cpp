#include <QJsonArray>
#include "SettingsStore.h"
#include "paths.h"
#include "LogTail.h"
#include "LogFile.h"
#include "jsvalue.h"
#include "SidecarService.h"
#include "RpcClient.h"
#include "../plugins/PluginJsGuard.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QPointer>
#include <QSysInfo>
#include <QUrl>
#include <cstdio>
#include <QJsonDocument>
#include <QJSValue>
#include <QRegularExpression>
#include <QJsonValue>

SettingsStore::SettingsStore(SidecarService* sidecar, QObject* parent)
    : QObject(parent), sidecar_(sidecar) {
    connect(sidecar_, &SidecarService::readyChanged, this, [this] {
        if (sidecar_->ready()) refresh();
    });
}

QString SettingsStore::dataDir() const {
    return meloConfigDir();
}

QVariantMap SettingsStore::writeReport(const QString& kind, const QVariantMap& details) const {
    if (meloRefuseFromPlugin("Settings.writeReport")) return {};
    const QDir dir(dataDir() + QStringLiteral("/reports"));
    if (!dir.mkpath(QStringLiteral("."))) return {};
    QString safe = kind;
    safe.replace(QRegularExpression(QStringLiteral("[^A-Za-z0-9_-]")), QStringLiteral("_"));
    const QString path = dir.filePath(QStringLiteral("%1-%2.txt").arg(safe.isEmpty() ? QStringLiteral("error") : safe,
        QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss"))));
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate | QIODevice::Text)) return {};
    QString out = QStringLiteral("melo %1, Qt %2, %3\nkind: %4\nwritten: %5\n")
        .arg(QCoreApplication::applicationVersion(), QString::fromLatin1(qVersion()),
             QSysInfo::prettyProductName(), kind,
             QDateTime::currentDateTimeUtc().toString(Qt::ISODate));
    if (sidecar_) out += QStringLiteral("fast streams: %1\n").arg(sidecar_->streamStats().isEmpty()
                                                                      ? QStringLiteral("none") : sidecar_->streamStats());
    for (auto it = details.cbegin(); it != details.cend(); ++it) {
        const QVariant v = it.value();
        const QString text = (v.typeId() == QMetaType::QVariantMap || v.typeId() == QMetaType::QVariantList)
            ? QString::fromUtf8(QJsonDocument::fromVariant(v).toJson(QJsonDocument::Compact)) : v.toString();
        out += QString::fromUtf8(LogFile::redact(QStringLiteral("%1: %2").arg(it.key(), text).toUtf8())) + QLatin1Char('\n');
    }
    const QStringList tail = meloLogTail(dataDir() + QStringLiteral("/logs"), 500);
    if (!tail.isEmpty()) out += QStringLiteral("\n--- last %1 lines of melo.log ---\n%2\n").arg(tail.size()).arg(tail.join(QLatin1Char('\n')));
    f.write(out.toUtf8());
    f.close();
    writeReportReadme(dir);
    std::fprintf(stderr, "[melo] %s report written to %s\n", kind.toUtf8().constData(), path.toUtf8().constData());
    return {{"path", path}, {"folder", QUrl::fromLocalFile(dir.absolutePath()).toString()},
            {"version", QCoreApplication::applicationVersion()}, {"system", QSysInfo::prettyProductName()}};
}

const char* const SettingsStore::kReportIssueUrl =
    "https://github.com/melo-foundation/melo/issues/new?template=bug_report.yml";

void SettingsStore::writeReportReadme(const QDir& dir) {
    QFile f(dir.filePath(QStringLiteral("README.txt")));
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate | QIODevice::Text)) return;
    f.write(QStringLiteral(
        "Reporting a problem in melo\n"
        "\n"
        "1. Open the bug form: %1\n"
        "2. Fill in \"Steps to reproduce\".\n"
        "3. Drag the newest .txt file from this folder into the \"Report file\" box.\n"
        "\n"
        "No GitHub account: post the file in melo's Discord instead: %2\n"
        "\n"
        "Cookies, passwords and tokens are removed from these files.\n"
        "They can still name tracks and folders: delete anything you want to keep private.\n")
        .arg(QString::fromLatin1(kReportIssueUrl), QStringLiteral("https://discord.gg/T2jHMX6AcG")).toUtf8());
}

bool SettingsStore::loadLocal() {
    QFile f(dataDir() + QStringLiteral("/settings.v2.json"));
    if (!f.open(QIODevice::ReadOnly)) return false;
    QJsonParseError err;
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &err);
    if (err.error != QJsonParseError::NoError || !doc.isObject()) return false;
    apply(doc.object());
    return true;
}

void SettingsStore::refresh() {
    auto* c = sidecar_->call("settings/get");
    connect(c, &RpcCall::finished, this, [this](const QJsonValue& r) { apply(r.toObject()); });
}

void SettingsStore::patch(const QJsonObject& p, const QStringList& holdUi, const QStringList& removeUi,
                          const QStringList& holdTop) {
    if (meloRefuseFromPlugin("a Settings write")) return;
    for (auto it = p.begin(); it != p.end(); ++it) {
        if (it.key() == QLatin1String("ui") && it.value().isObject()) {
            QJsonObject ui = s_["ui"].toObject();
            const QJsonObject delta = it.value().toObject();
            for (auto u = delta.begin(); u != delta.end(); ++u) ui[u.key()] = u.value();
            s_["ui"] = ui;
        } else {
            s_[it.key()] = it.value();
        }
    }
    if (!removeUi.isEmpty()) {
        QJsonObject ui = s_["ui"].toObject();
        for (const QString& k : removeUi) ui.remove(k);
        s_["ui"] = ui;
    }
    const QJsonObject ui = s_["ui"].toObject();
    const quint64 n = ++writeSeq_;
    for (const QString& k : holdUi) { pendingUi_[k] = ui.value(k); pendingSeq_[k] = n; }
    for (const QString& k : holdTop) { pendingTop_[k] = s_.value(k); pendingTopSeq_[k] = n; }
    QPointer<SettingsStore> self(this);
    const auto release = [self, holdUi, holdTop, n]() {
        for (const QString& k : holdUi)
            if (self->pendingSeq_.value(k) == n) { self->pendingUi_.remove(k); self->pendingSeq_.remove(k); }
        for (const QString& k : holdTop)
            if (self->pendingTopSeq_.value(k) == n) { self->pendingTop_.remove(k); self->pendingTopSeq_.remove(k); }
    };
    const auto onReply = [self, release](const QJsonObject& r) {
        if (!self) return;
        release();
        self->apply(r);
    };
    const auto onFail = [self, release]() {
        if (!self) return;
        release();
        self->refresh();
    };
    if (patchTransport_) {
        patchTransport_(p, removeUi, onReply, onFail);
    } else {
        auto* c = sidecar_->call("settings/set", {{"patch", p}, {"removeUi", QJsonArray::fromStringList(removeUi)}});
        connect(c, &RpcCall::finished, this, [onReply](const QJsonValue& r) { onReply(r.toObject()); });
        connect(c, &RpcCall::failed, this, [onFail](int, const QString&) { onFail(); });
    }
    emit changed();
}

void SettingsStore::apply(const QJsonObject& fresh) {
    s_ = fresh;
    for (auto it = pendingTop_.begin(); it != pendingTop_.end(); ++it) {
        if (it.value().isUndefined()) s_.remove(it.key()); else s_[it.key()] = it.value();
    }
    if (!pendingUi_.isEmpty()) {
        QJsonObject ui = s_["ui"].toObject();
        for (auto it = pendingUi_.begin(); it != pendingUi_.end(); ++it) {
            if (it.value().isUndefined()) ui.remove(it.key()); else ui[it.key()] = it.value();
        }
        s_["ui"] = ui;
    }
    if (!loaded_) { loaded_ = true; emit loadedChanged(); }
    emit changed();
}

namespace {
const QStringList kNameEntries{QStringLiteral("original"), QStringLiteral("app"), QStringLiteral("latin")};

QStringList namesListOf(const QStringList& stored) {
    QStringList out;
    for (const QString& e : stored)
        if (kNameEntries.contains(e) && !out.contains(e)) out << e;
    for (const QString& e : kNameEntries)
        if (!out.contains(e)) out << e;
    return out;
}
}

QVariant SettingsStore::names() const {
    const QJsonObject ui = s_["ui"].toObject();
    const QJsonValue stored = s_["names"];
    if (!stored.isArray() || ui.value("nameScript") != ui.value("nameScriptSeen")) {
        return ui.value("nameScript").toString() == QLatin1String("app")
            ? QStringList{QStringLiteral("app"), QStringLiteral("original"), QStringLiteral("latin")}
            : kNameEntries;
    }
    QStringList list;
    for (const QJsonValue& v : stored.toArray()) list << v.toString();
    return namesListOf(list);
}

void SettingsStore::setNames(const QStringList& list) {
    const QStringList all = namesListOf(list);
    const QString script = all.first() == QLatin1String("app") ? QStringLiteral("app") : QStringLiteral("original");
    patch({{"names", QJsonArray::fromStringList(all)},
           {"ui", QJsonObject{{"nameScript", script}, {"nameScriptSeen", script}}}},
          {QStringLiteral("nameScript"), QStringLiteral("nameScriptSeen")}, {}, {QStringLiteral("names")});
}

QVariant SettingsStore::uiGet(const QString& key, const QVariant& fallback) const {
    const QJsonObject ui = s_["ui"].toObject();
    return ui.contains(key) ? ui[key].toVariant() : fallback;
}

void SettingsStore::uiSet(const QString& key, const QVariant& value) {
    QJsonObject delta;
    delta[key] = QJsonValue::fromVariant(unwrapJs(value));
    patch({{"ui", delta}}, {key});
}

void SettingsStore::uiSetMany(const QVariantMap& values) {
    QJsonObject delta;
    for (auto it = values.begin(); it != values.end(); ++it)
        delta[it.key()] = QJsonValue::fromVariant(unwrapJs(it.value()));
    patch({{"ui", delta}}, QStringList(values.keys()));
}

void SettingsStore::uiApply(const QVariantMap& values, const QStringList& remove) {
    QJsonObject delta;
    for (auto it = values.begin(); it != values.end(); ++it)
        delta[it.key()] = QJsonValue::fromVariant(unwrapJs(it.value()));
    QStringList hold = QStringList(values.keys());
    hold += remove;
    patch(delta.isEmpty() ? QJsonObject{} : QJsonObject{{"ui", delta}}, hold, remove);
}

bool SettingsStore::uiHas(const QString& key) const {
    return s_["ui"].toObject().contains(key);
}
