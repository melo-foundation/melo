#pragma once

#include <QByteArray>
#include <QFileInfo>
#include <QImageReader>
#include <QJsonObject>
#include <QMap>
#include <QString>
#include <QStringList>

#include <functional>

// A theme's pictures and sounds: names relative to the theme, the archive that
// carries a theme with them, and the checks an imported file passes. A file is any
// string under a `src` or `image` key, or a pointer key ending in one, anywhere in
// the theme; a sound is one
// named .ogg .oga .opus .mp3 .flac or .wav.
namespace ThemeAssets {

// Limits on untrusted input, per picture and per theme.
constexpr qint64 kMaxPictureBytes = 16LL << 20;
constexpr qint64 kMaxTotalBytes = 64LL << 20;
constexpr qint64 kMaxThemeBytes = 4LL << 20;
constexpr int kMaxPictures = 256;
constexpr int kMaxPictureSide = 8192;
// decoded, at 4 bytes a pixel and every frame counted: one picture, and a theme's
// still and animated pictures together
constexpr qint64 kMaxPictureDecoded = 256LL << 20;
constexpr qint64 kMaxStillDecoded = 512LL << 20;
constexpr qint64 kMaxAnimatedDecoded = 256LL << 20;
constexpr int kMaxDataPictures = 32;

// Limits on a theme's structure: layers on one entry and in all, scopes, and one
// path's length (a glyph's or the window shape's).
constexpr int kMaxLayers = 16;
constexpr int kMaxLayersTotal = 4096;
constexpr int kMaxScopes = 1024;
constexpr int kMaxPathChars = 64 * 1024;

inline QString archiveSuffix() { return QStringLiteral(".melotheme"); }
inline QString themeEntry() { return QStringLiteral("theme.json"); }
// the theme's preview tile: preview/<key>.png
inline QString tileFolder() { return QStringLiteral("preview/"); }

// A copy of `theme` with every picture reference passed through `fn`.
QJsonObject mapPictures(const QJsonObject& theme, const std::function<QString(const QString&)>& fn);
QStringList pictures(const QJsonObject& theme);
// A copy with every file: or absolute picture reference set to "".
QJsonObject withoutLocal(const QJsonObject& theme);

// No scheme and not absolute: a name relative to the theme.
bool isRelative(const QString& ref);
// The name with any leading "./" taken off; empty when it could leave the
// theme's folder (".." or "." parts, an absolute path, a backslash, a colon).
QString cleanName(const QString& ref);
// "keys/rest.png" -> "keys/rest@2x.png"
QString variant2x(const QString& name);
// No scheme, or file: qrc: image: (a Windows drive letter counts as none).
bool localScheme(const QString& ref);
// Empty when `ref` is a data:image/<format>;base64 URL holding that picture,
// at most 16 MB; otherwise what is wrong.
QString checkDataUrl(const QString& ref);
// The local path a reference names (file:// or absolute); empty otherwise.
QString localPath(const QString& ref);

// The folder holding a theme's pictures, `<themes>/<id>`; empty for an id that
// is not a plain file name.
QString assetDir(const QString& themesDir, const QString& id);
// an id that names one file or folder: no separators, no leading dot
bool plainId(const QString& id);
// Relative references as file:// URLs into `dir`, and back.
QJsonObject resolved(const QJsonObject& theme, const QString& dir);
QJsonObject relativized(const QJsonObject& theme, const QString& dir);

// The image format a picture named `name` must hold: png jpeg gif bmp ico webp svg;
// empty for any other name.
inline QByteArray pictureFormat(const QString& name) {
    const QString suf = QFileInfo(name).suffix().toLower();
    if (suf == QLatin1String("jpg") || suf == QLatin1String("jpeg")) return "jpeg";
    for (const char* f : {"png", "gif", "bmp", "ico", "webp", "svg"})
        if (suf == QLatin1String(f)) return f;
    return {};
}
// `reader` decodes only as the format `name` gives; false when the name is no picture.
inline bool pin(QImageReader& reader, const QString& name) {
    const QByteArray f = pictureFormat(name);
    if (f.isEmpty()) return false;
    reader.setFormat(f);
    reader.setAutoDetectImageFormat(false);
    reader.setDecideFormatFromContent(false);
    return true;
}
// Empty when `bytes` is a picture melo takes under `name`: its content is the format
// its name gives, and an SVG names no other file. Otherwise what is wrong.
QString checkPicture(const QString& name, const QByteArray& bytes);
// What a picture takes once decoded, every frame counted; `*frames` how many it has.
// 0 when it is no picture.
qint64 decodedBytes(const QString& name, const QByteArray& bytes, int* frames = nullptr);
// The same for a file on disk, without decoding it: its format, size and sides.
QString checkPictureFile(const QString& path);
bool isSoundName(const QString& name);
// the same for a sound, and for either by its name
QString checkSound(const QString& name, const QByteArray& bytes);
QString checkAsset(const QString& name, const QByteArray& bytes);

// A theme as read, with its pictures by relative name.
struct Bundle {
    QJsonObject theme;
    QMap<QString, QByteArray> pictures;
    QMap<QString, QByteArray> tiles;   // key -> png
    QString error;
    bool stopped = false;   // `step` said stop; `error` is empty
};
// Called after each file is checked with (checked, of); false stops the read.
using Step = std::function<bool(int done, int total)>;
// Empty when `theme` is within the structure limits; otherwise what is over.
QString checkStructure(const QJsonObject& theme);
bool looksLikeArchive(const QByteArray& bytes);
Bundle readArchive(const QByteArray& bytes, const Step& step = {});
// The theme in `json`, its relative pictures read from beside `jsonPath`.
Bundle readLoose(const QString& jsonPath, const QByteArray& json, const Step& step = {});
// The pictures written under `dir`.
bool install(const Bundle& bundle, const QString& dir, QString* error);

// The theme and every local picture it names, as one archive; `*count` is how
// many pictures went in. Pictures under `ownDir` keep their names, others go
// under pictures/. `tileKey` and `tile`: the theme's preview tile, when it has one.
QByteArray pack(const QJsonObject& theme, const QString& ownDir, int* count,
                const QString& tileKey = {}, const QByteArray& tile = {});

}   // namespace ThemeAssets
