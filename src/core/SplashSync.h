#pragma once
#include <QDir>
#include <QFileInfo>
#include <QJsonObject>
#include <QObject>
#include <cstdio>
#include <functional>
#include <memory>

#include "SettingsStore.h"
#include "SplashChoice.h"
#include "ThemeStore.h"

// Keeps <config>/splash.json on the worn theme's splash and the Splash setting.
// A theme look with no still gets one rendered by `bake(still)`, for the next start.
class SplashSync {
public:
    using Bake = std::function<void(const QString& still, std::function<void(bool)> done)>;
    SplashSync(ThemeStore* themes, SettingsStore* settings, QString configDir, Bake bake = {})
        : themes_(themes), settings_(settings), dir_(std::move(configDir)), bake_(std::move(bake)) {
        QObject::connect(themes_, &ThemeStore::settingsChanged, &ctx_, [this] { sync(); });
        QObject::connect(settings_, &SettingsStore::changed, &ctx_, [this] { sync(); });
    }
    QJsonObject sync() {
        QJsonObject r = SplashChoice::record(
            QJsonObject::fromVariantMap(themes_->settings().value(QStringLiteral("splash")).toMap()),
            settings_->uiGet(QString::fromLatin1(SplashChoice::kSettingKey)).toString(), SplashChoice::stillsDir());
        // the theme's startup sound, for the next start to ready before the theme engine loads
        r[QStringLiteral("sound")] = SplashChoice::localFile(
            themes_->settings().value(QStringLiteral("startSound")).toMap().value(QStringLiteral("src")).toString());
        if (r == written_ && !written_.isEmpty()) return r;
        written_ = r;
        if (SplashChoice::write(dir_, r))
            std::fprintf(stderr, "[splash] next start: %s\n", qPrintable(r.value(QLatin1String("show")).toString()));
        const QString still = r.value(QLatin1String("still")).toString();
        if (still.isEmpty() || QFileInfo::exists(still) || baking_ || !bake_) return r;
        QDir().mkpath(QFileInfo(still).absolutePath());
        baking_ = true;
        bake_(still, [this, still, alive = std::weak_ptr<bool>(alive_)](bool ok) {
            if (alive.expired()) return;   // a bake that ends as melo quits
            std::fprintf(stderr, "[splash] theme still %s\n", ok && QFileInfo::exists(still) ? "rendered" : "failed");
            baking_ = false;
            // the theme may have moved on meanwhile
            if (ok) { written_ = {}; sync(); }
        });
        return r;
    }

private:
    ThemeStore* themes_;
    SettingsStore* settings_;
    QString dir_;
    Bake bake_;
    QObject ctx_;
    QJsonObject written_;
    bool baking_ = false;
    std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};
