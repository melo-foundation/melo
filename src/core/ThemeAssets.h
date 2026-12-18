#pragma once

#include <QByteArray>
#include <QFileInfo>
#include <QImageReader>
#include <QJsonObject>
#include <QMap>
#include <QString>
#include <QStringList>

#include <functional>

namespace ThemeAssets {

constexpr qint64 kMaxPictureBytes = 16LL << 20;
constexpr qint64 kMaxTotalBytes = 64LL << 20;
constexpr qint64 kMaxThemeBytes = 4LL << 20;
constexpr int kMaxPictures = 256;
constexpr int kMaxPictureSide = 8192;
constexpr qint64 kMaxPictureDecoded = 256LL << 20;
constexpr qint64 kMaxStillDecoded = 512LL << 20;
constexpr qint64 kMaxAnimatedDecoded = 256LL << 20;
constexpr int kMaxDataPictures = 32;

constexpr int kMaxLayers = 16;
constexpr int kMaxLayersTotal = 4096;
constexpr int kMaxScopes = 1024;
constexpr int kMaxPathChars = 64 * 1024;

inline QString archiveSuffix() { return QStringLiteral(".melotheme"); }
inline QString themeEntry() { return QStringLiteral("theme.json"); }
inline QString tileFolder() { return QStringLiteral("preview/"); }

QJsonObject mapPictures(const QJsonObject& theme, const std::function<QString(const QString&)>& fn);
QStringList pictures(const QJsonObject& theme);
QJsonObject withoutLocal(const QJsonObject& theme);

bool isRelative(const QString& ref);
QString cleanName(const QString& ref);
QString variant2x(const QString& name);
bool localScheme(const QString& ref);
QString checkDataUrl(const QString& ref);
QString localPath(const QString& ref);

QString assetDir(const QString& themesDir, const QString& id);
bool plainId(const QString& id);
QJsonObject resolved(const QJsonObject& theme, const QString& dir);
QJsonObject relativized(const QJsonObject& theme, const QString& dir);

inline QByteArray pictureFormat(const QString& name) {
    const QString suf = QFileInfo(name).suffix().toLower();
    if (suf == QLatin1String("jpg") || suf == QLatin1String("jpeg")) return "jpeg";
    for (const char* f : {"png", "gif", "bmp", "ico", "webp", "svg"})
        if (suf == QLatin1String(f)) return f;
    return {};
}
inline bool pin(QImageReader& reader, const QString& name) {
    const QByteArray f = pictureFormat(name);
    if (f.isEmpty()) return false;
    reader.setFormat(f);
    reader.setAutoDetectImageFormat(false);
    reader.setDecideFormatFromContent(false);
    return true;
}
QString checkPicture(const QString& name, const QByteArray& bytes);
qint64 decodedBytes(const QString& name, const QByteArray& bytes, int* frames = nullptr);
QString checkPictureFile(const QString& path);
bool isSoundName(const QString& name);
QString checkSound(const QString& name, const QByteArray& bytes);
QString checkAsset(const QString& name, const QByteArray& bytes);

struct Bundle {
    QJsonObject theme;
    QMap<QString, QByteArray> pictures;
    QMap<QString, QByteArray> tiles;
    QString error;
    bool stopped = false;
};
using Step = std::function<bool(int done, int total)>;
QString checkStructure(const QJsonObject& theme);
bool looksLikeArchive(const QByteArray& bytes);
Bundle readArchive(const QByteArray& bytes, const Step& step = {});
Bundle readLoose(const QString& jsonPath, const QByteArray& json, const Step& step = {});
bool install(const Bundle& bundle, const QString& dir, QString* error);

QByteArray pack(const QJsonObject& theme, const QString& ownDir, int* count,
                const QString& tileKey = {}, const QByteArray& tile = {});

}
