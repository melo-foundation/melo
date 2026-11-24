#pragma once
#include <QCryptographicHash>
#include <functional>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QImageReader>
#include <QJsonDocument>
#include <QJsonObject>
#include "LocalPath.h"
#include <QSaveFile>
#include <QSize>
#include <QSizeF>
#include <QtGlobal>
#include <QStandardPaths>
#include <QString>
#include <QUrl>
#include <QVariantMap>
#include "ThemeAssets.h"

// Which splash a launch shows. melo writes <config>/splash.json whenever the
// worn theme's splash or the Splash setting changes; the splash process reads
// that file alone and never loads the theme engine.
//
// The record: {"show": "melo" | "off" | "theme", "image": <path>,
// "look": <a name in looks.json> | <a look object>, "still": <path>}.
namespace SplashChoice {

// ui keys: "theme" (default), "melo", "off"; the sound's is "theme" or "melo"
// beside the startupSound switch
inline constexpr const char* kSettingKey = "splashSource";
inline constexpr const char* kSoundKey = "startupSoundSource";

inline QString file(const QString& configDir) { return configDir + QStringLiteral("/splash.json"); }

// where the stills of theme looks are rendered, one per look
inline QString stillsDir() {
    const QString cache = qEnvironmentVariable("MELO_CACHE_DIR");
    if (!cache.isEmpty()) return cache + QStringLiteral("/splash");
    const QString cfg = qEnvironmentVariable("MELO_CONFIG_DIR");
    if (!cfg.isEmpty()) return cfg + QStringLiteral("/cache/splash");
    return QStandardPaths::writableLocation(QStandardPaths::CacheLocation) + QStringLiteral("/splash");
}

inline QString localFile(const QString& ref) { return meloLocalPath(ref); }

// keyed by what it draws
inline QString stillFor(const QJsonObject& look, const QString& dir) {
    const QByteArray key = QCryptographicHash::hash(QJsonDocument(look).toJson(QJsonDocument::Compact),
                                                    QCryptographicHash::Sha1).toHex().left(32);
    return dir + QLatin1Char('/') + QString::fromLatin1(key) + QStringLiteral(".png");
}

// `splash.scale`: 1 is the picture at half its pixels, a look at 560x200; 0.25 to 4
inline double scaleOf(const QJsonValue& v) {
    const double s = v.toDouble(1.0);
    return s > 0 ? qBound(0.25, s, 4.0) : 1.0;
}

// `splash.size`: { w, h } in logical px, before the display scale (560 x 200 covers
// 1120 x 400 device px at scale 2), or with "unit": "device" in device px; 16 to 8192 a
// side, else none. "actual": a picture one picture px to a device px. It takes the place of scale.
inline QSize sizeOf(const QJsonValue& v) {
    const QJsonObject o = v.toObject();
    const int w = o.value(QLatin1String("w")).toInt(), h = o.value(QLatin1String("h")).toInt();
    return w >= 16 && h >= 16 && w <= 8192 && h <= 8192 ? QSize(w, h) : QSize();
}
inline bool deviceUnit(const QJsonValue& v) { return v.toObject().value(QLatin1String("unit")).toString() == QLatin1String("device"); }
inline bool actualSize(const QJsonValue& v) { return v.toString() == QLatin1String("actual"); }

// A look's part may name a palette role, { "role": "<role>" }, as a window frame band
// does: written out as that role's entry, so the splash process needs no palette.
inline QJsonObject withRoles(const QJsonObject& splash, const std::function<QJsonValue(const QString&)>& entryOf) {
    const QJsonValue look = splash.value(QLatin1String("look"));
    if (!look.isObject()) return splash;
    QJsonObject l = look.toObject();
    QJsonObject parts = l.value(QLatin1String("parts")).toObject();
    bool any = false;
    for (auto it = parts.begin(); it != parts.end(); ++it) {
        const QString role = it.value().toObject().value(QLatin1String("role")).toString();
        if (role.isEmpty()) continue;
        const QJsonValue e = entryOf(role);
        it.value() = e.isUndefined() || e.isNull() ? QJsonValue(QStringLiteral("#ffffff")) : e;
        any = true;
    }
    if (!any) return splash;
    l[QLatin1String("parts")] = parts;
    QJsonObject out = splash;
    out[QLatin1String("look")] = l;
    return out;
}

// The record for the worn theme's `splash` setting under the Splash choice.
inline QJsonObject record(const QJsonObject& splash, const QString& choice, const QString& stills) {
    if (choice == QLatin1String("off")) return {{"show", "off"}};
    const QString image = localFile(splash.value(QLatin1String("image")).toString());
    const QJsonValue look = splash.value(QLatin1String("look"));
    const bool hasLook = (look.isString() && !look.toString().isEmpty()) || look.isObject();
    if (choice == QLatin1String("melo") || (image.isEmpty() && !hasLook)) return {{"show", "melo"}};
    QJsonObject r{{"show", "theme"}};
    const QJsonValue given = splash.value(QLatin1String("size"));
    const QSize size = sizeOf(given);
    const bool actual = actualSize(given) && !image.isEmpty();
    const double scale = size.isValid() || actual ? 1.0 : scaleOf(splash.value(QLatin1String("scale")));
    if (size.isValid()) {
        QJsonObject o{{"w", size.width()}, {"h", size.height()}};
        if (deviceUnit(given)) o["unit"] = "device";
        r["size"] = o;
    }
    if (actual) r["size"] = "actual";
    if (scale != 1.0) r["scale"] = scale;
    if (!image.isEmpty()) r["image"] = image;
    if (hasLook) r["look"] = look;
    // a look of its own, or one of melo's at another size, gets a first frame of its own
    if (hasLook && image.isEmpty() && (look.isObject() || scale != 1.0 || size.isValid())) {
        QJsonObject key = look.isObject() ? look.toObject() : QJsonObject{{"name", look.toString()}};
        if (scale != 1.0) key["scale"] = scale;
        if (size.isValid()) key["size"] = r["size"];
        r["still"] = stillFor(key, stills);
    }
    return r;
}

inline QJsonObject read(const QString& configDir) {
    QFile f(file(configDir));
    if (!f.open(QIODevice::ReadOnly) || f.size() > (1 << 20)) return {{"show", "melo"}};
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    return o.isEmpty() ? QJsonObject{{"show", "melo"}} : o;
}

// true when the file changed
inline bool write(const QString& configDir, const QJsonObject& r) {
    const QByteArray bytes = QJsonDocument(r).toJson(QJsonDocument::Compact);
    QFile old(file(configDir));
    if (old.open(QIODevice::ReadOnly) && old.readAll() == bytes) return false;
    old.close();
    QDir().mkpath(configDir);
    QSaveFile f(file(configDir));
    return f.open(QIODevice::WriteOnly) && f.write(bytes) == bytes.size() && f.commit();
}

// The splash window in logical px: a size given, else the natural one (a picture's
// half pixels, a look's 560x200) times scale; never over 80% of the screen, aspect kept.
inline QSize windowSize(const QSizeF& natural, const QSize& screen, double scale, const QSize& given) {
    QSize s = given.isValid() ? given : (natural * scale).toSize();
    if (s.isEmpty()) return QSize(560, 200);
    if (!screen.isEmpty()) {
        const QSize room = screen * 0.8;
        if (s.width() > room.width() || s.height() > room.height()) s.scale(room, Qt::KeepAspectRatio);
    }
    return s;
}

// A theme picture's window at a scale: half its pixels times scale, as melo's 1120x400 stills draw at 560x200
inline QSize pictureSize(const QSize& px, const QSize& screen, double scale = 1.0) {
    return windowSize(QSizeF(px) / 2, screen, scale, QSize());
}

// The size the plan gives, in logical px at the screen's device pixel ratio; none for a scale.
// pictureSize: the picture's own pixels.
inline QSize givenSize(bool actual, const QSize& size, bool device, const QSize& pictureSize, qreal dpr) {
    if (dpr <= 0) dpr = 1;
    if (actual && !pictureSize.isEmpty()) return (QSizeF(pictureSize) / dpr).toSize();
    if (size.isValid()) return device ? (QSizeF(size) / dpr).toSize() : size;
    return {};
}

// What the splash process draws: melo's looks, one look, or a picture.
struct Plan {
    enum Kind { Melo, Off, Picture, Look } kind = Melo;
    QString image;        // Picture: the picture; Look: its still, when it has one
    QString lookName;     // Look: one of melo's, by name
    QJsonObject look;     // Look: the theme's own
    double scale = 1.0;
    QSize size;           // in place of scale: logical px, or device px with sizeDevice
    bool sizeDevice = false;
    bool actual = false;  // a picture one picture px to a device px
};

inline Plan plan(const QJsonObject& r) {
    Plan p;
    const QString show = r.value(QLatin1String("show")).toString();
    if (show == QLatin1String("off")) { p.kind = Plan::Off; return p; }
    if (show != QLatin1String("theme")) return p;
    p.scale = scaleOf(r.value(QLatin1String("scale")));
    p.size = sizeOf(r.value(QLatin1String("size")));
    p.sizeDevice = deviceUnit(r.value(QLatin1String("size")));
    p.actual = actualSize(r.value(QLatin1String("size")));
    const QString image = r.value(QLatin1String("image")).toString();
    const QJsonValue look = r.value(QLatin1String("look"));
    const bool imageOk = !image.isEmpty() && QFileInfo(image).isFile();
    if (look.isString() || look.isObject()) {
        p.kind = Plan::Look;
        p.lookName = look.toString();
        p.look = look.toObject();
        // a theme look's still: its picture, else the one melo rendered for it
        const QString still = imageOk ? image : r.value(QLatin1String("still")).toString();
        if (!still.isEmpty() && QFileInfo(still).isFile()) p.image = still;
        return p;
    }
    // a theme picture that is gone: melo's
    QImageReader reader(image);
    if (!imageOk || !ThemeAssets::pin(reader, image) || reader.size().isEmpty()) return p;
    p.kind = Plan::Picture;
    p.image = image;
    return p;
}

}   // namespace SplashChoice
