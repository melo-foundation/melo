#include "ThemeAssets.h"
#include "LocalPath.h"

#include "../plugins/ZipReader.h"
#include "../plugins/ZipWriter.h"

#include <QBuffer>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHash>
#include <QImageReader>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QSaveFile>
#include <QSet>
#include <QUrl>
#include <QXmlStreamReader>

#include <algorithm>

namespace ThemeAssets {

bool isSoundName(const QString& name) {
    static const QStringList s{"ogg", "oga", "opus", "mp3", "flac", "wav"};
    return s.contains(QFileInfo(name).suffix().toLower());
}

namespace {

// `src` and `image`, and a JSON Pointer ending in one (an advanced entry's `set` and `add`)
bool pictureKey(const QString& key) {
    if (key == QLatin1String("src") || key == QLatin1String("image")) return true;
    return key.startsWith(QLatin1Char('/'))
        && (key.endsWith(QLatin1String("/src")) || key.endsWith(QLatin1String("/image")));
}

QJsonValue mapValue(const QJsonValue& v, const std::function<QString(const QString&)>& fn);

QJsonObject mapObject(const QJsonObject& o, const std::function<QString(const QString&)>& fn) {
    QJsonObject out;
    for (auto it = o.constBegin(); it != o.constEnd(); ++it) {
        if (pictureKey(it.key()) && it.value().isString() && !it.value().toString().isEmpty())
            out.insert(it.key(), fn(it.value().toString()));
        else
            out.insert(it.key(), mapValue(it.value(), fn));
    }
    return out;
}

QJsonValue mapValue(const QJsonValue& v, const std::function<QString(const QString&)>& fn) {
    if (v.isObject()) return mapObject(v.toObject(), fn);
    if (v.isArray()) {
        QJsonArray a;
        for (const QJsonValue& x : v.toArray()) a.append(mapValue(x, fn));
        return a;
    }
    return v;
}

bool pictureSuffix(const QString& name) { return !pictureFormat(name).isEmpty(); }

// what to save a picture as, for an error
QString formatLabel(const QByteArray& format) {
    return format == "webp" ? QStringLiteral("WebP") : QString::fromLatin1(format.toUpper());
}

// An SVG names nothing outside itself: no entities, no href or url() but a #fragment.
bool svgSelfContained(const QByteArray& bytes) {
    static const QRegularExpression url(QStringLiteral("url\\(\\s*['\"]?\\s*([^'\"\\s)])"),
                                        QRegularExpression::CaseInsensitiveOption);
    const auto local = [](const QString& text) {
        for (auto it = url.globalMatch(text); it.hasNext();)
            if (it.next().captured(1) != QLatin1String("#")) return false;
        return !text.contains(QLatin1String("@import"), Qt::CaseInsensitive);
    };
    QXmlStreamReader r(bytes);
    while (!r.atEnd()) {
        switch (r.readNext()) {
        case QXmlStreamReader::DTD:
            if (!r.entityDeclarations().isEmpty()) return false;
            break;
        case QXmlStreamReader::EntityReference:
        case QXmlStreamReader::ProcessingInstruction: return false;
        case QXmlStreamReader::StartElement:
            for (const QXmlStreamAttribute& a : r.attributes()) {
                if (a.name() == QLatin1String("href") && !a.value().startsWith(QLatin1Char('#'))) return false;
                if (!local(a.value().toString())) return false;
            }
            break;
        case QXmlStreamReader::Characters:
            if (!local(r.text().toString())) return false;
            break;
        default: break;
        }
    }
    return !r.hasError();
}

// a file a theme carries: a picture, or a sound (the startup sound)
bool assetSuffix(const QString& name) { return pictureSuffix(name) || isSoundName(name); }

// the archive's shared leading folder, when theme.json is not at its root
QString sharedPrefix(const QStringList& names) {
    if (names.contains(themeEntry())) return {};
    QString prefix;
    for (const QString& n : names) {
        const int slash = n.indexOf(QLatin1Char('/'));
        if (slash <= 0) return {};
        const QString head = n.left(slash + 1);
        if (prefix.isEmpty()) prefix = head;
        else if (head != prefix) return {};
    }
    return prefix;
}

}   // namespace

QJsonObject mapPictures(const QJsonObject& theme, const std::function<QString(const QString&)>& fn) {
    return mapObject(theme, fn);
}

QJsonObject withoutLocal(const QJsonObject& theme) {
    return mapObject(theme, [](const QString& s) { return localPath(s).isEmpty() ? s : QString(); });
}

QStringList pictures(const QJsonObject& theme) {
    QStringList out;
    mapObject(theme, [&out](const QString& s) { out.append(s); return s; });
    return out;
}

bool isRelative(const QString& ref) {
    static const QRegularExpression scheme(QStringLiteral("^[A-Za-z][A-Za-z0-9+.-]*:"));
    return !ref.isEmpty() && !ref.startsWith(QLatin1Char('/')) && !ref.startsWith(QLatin1Char('\\'))
        && !scheme.match(ref).hasMatch();
}

QString cleanName(const QString& ref) {
    QString n = ref;
    while (n.startsWith(QLatin1String("./"))) n = n.mid(2);
    if (n.isEmpty() || n.size() > 255 || !isRelative(n)) return {};
    for (const QChar c : n)
        if (c.unicode() < 0x20 || c.unicode() == 0x7f || c == QLatin1Char('\\') || c == QLatin1Char(':'))
            return {};
    for (const QString& part : n.split(QLatin1Char('/')))
        if (part.isEmpty() || part == QLatin1String(".") || part == QLatin1String("..")) return {};
    return n;
}

QString variant2x(const QString& name) {
    const int slash = name.lastIndexOf(QLatin1Char('/'));
    const int dot = name.lastIndexOf(QLatin1Char('.'));
    if (dot <= slash + 1) return name + QStringLiteral("@2x");
    return name.left(dot) + QStringLiteral("@2x") + name.mid(dot);
}

QString localPath(const QString& ref) { return meloLocalPath(ref); }

bool localScheme(const QString& ref) {
    static const QRegularExpression scheme(QStringLiteral("^([A-Za-z][A-Za-z0-9+.-]*):"));
    const QRegularExpressionMatch m = scheme.match(ref);
    if (!m.hasMatch()) return true;
    const QString s = m.captured(1).toLower();
    // one letter is a Windows drive
    return s.size() == 1 || s == QLatin1String("file") || s == QLatin1String("qrc") || s == QLatin1String("image");
}

QString checkDataUrl(const QString& ref) {
    const QString bad = QStringLiteral("A data: picture is not a picture. Save it as a file beside the theme.");
    const int comma = ref.indexOf(QLatin1Char(','));
    if (!ref.startsWith(QLatin1String("data:image/"), Qt::CaseInsensitive) || comma < 0) return bad;
    const QString head = ref.mid(11, comma - 11);
    if (!head.endsWith(QLatin1String(";base64"), Qt::CaseInsensitive)) return bad;
    // base64 is 4 characters per 3 bytes
    if (qint64(ref.size() - comma - 1) / 4 * 3 > kMaxPictureBytes)
        return QStringLiteral("A data: picture is over %1 MB. Save it as a file beside the theme.").arg(kMaxPictureBytes >> 20);
    const QString type = head.section(QLatin1Char(';'), 0, 0).section(QLatin1Char('+'), 0, 0).toLower();
    const QByteArray bytes = QByteArray::fromBase64(ref.mid(comma + 1).toLatin1());
    const QString why = checkPicture(QStringLiteral("picture.") + type, bytes);
    return why.isEmpty() ? QString() : bad;
}

bool plainId(const QString& id) {
    static const QRegularExpression plain(QStringLiteral("^[A-Za-z0-9_-][A-Za-z0-9._-]*$"));
    return plain.match(id).hasMatch();
}

QString assetDir(const QString& themesDir, const QString& id) {
    if (themesDir.isEmpty() || !plainId(id)) return {};
    return themesDir + QLatin1Char('/') + id;
}

QJsonObject resolved(const QJsonObject& theme, const QString& dir) {
    if (dir.isEmpty()) return theme;
    return mapPictures(theme, [&dir](const QString& ref) {
        if (!isRelative(ref)) return ref;
        const QString n = cleanName(ref);
        return n.isEmpty() ? ref : QUrl::fromLocalFile(dir + QLatin1Char('/') + n).toString();
    });
}

QJsonObject relativized(const QJsonObject& theme, const QString& dir) {
    if (dir.isEmpty()) return theme;
    const QString root = dir + QLatin1Char('/');
    return mapPictures(theme, [&root](const QString& ref) {
        const QString p = localPath(ref);
        if (!p.startsWith(root)) return ref;
        const QString n = cleanName(p.mid(root.size()));
        return n.isEmpty() ? ref : n;
    });
}

QString checkSound(const QString& name, const QByteArray& bytes) {
    if (!isSoundName(name)) return QStringLiteral("%1 is not a sound.").arg(name);
    if (bytes.size() > kMaxPictureBytes)
        return QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxPictureBytes >> 20);
    // by content: Ogg, FLAC, WAVE, MP3 with an ID3 tag or a frame sync
    const bool ogg = bytes.startsWith("OggS"), flac = bytes.startsWith("fLaC");
    const bool wav = bytes.startsWith("RIFF") && bytes.mid(8, 4) == "WAVE";
    const bool mp3 = bytes.startsWith("ID3")
        || (bytes.size() > 1 && uchar(bytes[0]) == 0xff && (uchar(bytes[1]) & 0xe0) == 0xe0);
    if (!ogg && !flac && !wav && !mp3) return QStringLiteral("%1 is not a sound.").arg(name);
    return {};
}

QString checkAsset(const QString& name, const QByteArray& bytes) {
    if (isSoundName(name)) return checkSound(name, bytes);
    if (!pictureSuffix(name)) return QStringLiteral("%1 is not a picture or a sound.").arg(name);
    return checkPicture(name, bytes);
}

namespace {
// The format check both callers share: `dev` holds the picture `name`, `svg` its
// bytes when it is an SVG. Leaves `dev` at its start.
QString checkFormat(const QString& name, const QByteArray& want, QIODevice* dev, const QByteArray& svg) {
    // the content names the format, and the name has to agree with it
    QImageReader sniff(dev);
    sniff.setDecideFormatFromContent(true);
    const QByteArray got = sniff.format();
    dev->seek(0);
    if (got.isEmpty()) return QStringLiteral("%1 is not a picture. Save it as %2.").arg(name, formatLabel(want));
    if (got != want)
        return QStringLiteral("%1 is in %2 format. Save it as %3.").arg(name, formatLabel(got), formatLabel(want));
    if (want == "svg" && !svgSelfContained(svg))
        return QStringLiteral("%1 holds links or embedded pictures. Save it with shapes only.").arg(name);
    return {};
}
QString overSide(const QString& name, const QSize& size) {
    if (size.width() > kMaxPictureSide || size.height() > kMaxPictureSide)
        return QStringLiteral("%1 is over %2 pixels a side.").arg(name).arg(kMaxPictureSide);
    return {};
}
}   // namespace

QString checkPicture(const QString& name, const QByteArray& bytes) {
    const QByteArray want = pictureFormat(name);
    if (want.isEmpty()) return QStringLiteral("%1 is not a picture.").arg(name);
    if (bytes.size() > kMaxPictureBytes)
        return QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxPictureBytes >> 20);
    QBuffer buf;
    buf.setData(bytes);
    buf.open(QIODevice::ReadOnly);
    if (const QString why = checkFormat(name, want, &buf, bytes); !why.isEmpty()) return why;
    QImageReader reader(&buf, want);
    pin(reader, name);
    if (const QString why = overSide(name, reader.size()); !why.isEmpty()) return why;
    if (decodedBytes(name, bytes) > kMaxPictureDecoded)
        return QStringLiteral("%1 is over %2 MB decoded. Save it smaller or with fewer frames.").arg(name).arg(kMaxPictureDecoded >> 20);
    if (reader.read().isNull()) return QStringLiteral("%1 is not a picture.").arg(name);
    return {};
}

namespace {
// an APNG's frame count, from its acTL chunk; 1 for any other PNG
int apngFrames(const QByteArray& b) {
    qsizetype at = 8;
    while (at + 12 <= b.size()) {
        const quint32 len = (quint32(uchar(b[at])) << 24) | (quint32(uchar(b[at + 1])) << 16)
                          | (quint32(uchar(b[at + 2])) << 8) | quint32(uchar(b[at + 3]));
        const QByteArray type = b.mid(at + 4, 4);
        if (type == "acTL" && len >= 8 && at + 12 <= b.size())
            return int(std::min<quint32>((quint32(uchar(b[at + 8])) << 24) | (quint32(uchar(b[at + 9])) << 16)
                                         | (quint32(uchar(b[at + 10])) << 8) | quint32(uchar(b[at + 11])), 1u << 20));
        if (type == "IDAT" || type == "IEND") break;
        at += 12 + qsizetype(len);
    }
    return 1;
}
}   // namespace

qint64 decodedBytes(const QString& name, const QByteArray& bytes, int* frames) {
    QBuffer buf;
    buf.setData(bytes);
    buf.open(QIODevice::ReadOnly);
    QImageReader r(&buf);
    if (!pin(r, name)) return 0;
    const QSize s = r.size();
    if (s.isEmpty()) return 0;
    int n = r.format() == "png" ? apngFrames(bytes) : std::max(1, r.imageCount());
    if (frames) *frames = n;
    return qint64(s.width()) * s.height() * 4 * n;
}

QString checkPictureFile(const QString& path) {
    const QString name = QFileInfo(path).fileName();
    const QByteArray want = pictureFormat(name);
    if (want.isEmpty()) return QStringLiteral("%1 is not a picture.").arg(name);
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return QStringLiteral("Could not read %1.").arg(name);
    if (f.size() > kMaxPictureBytes)
        return QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxPictureBytes >> 20);
    const QByteArray svg = want == "svg" ? f.readAll() : QByteArray();
    f.seek(0);
    if (const QString why = checkFormat(name, want, &f, svg); !why.isEmpty()) return why;
    QImageReader reader(&f, want);
    pin(reader, name);
    return overSide(name, reader.size());
}

QString checkStructure(const QJsonObject& theme) {
    int layers = 0, scopes = 0;
    QString why;
    const std::function<void(const QJsonValue&, const QString&)> walk = [&](const QJsonValue& v, const QString& key) {
        if (!why.isEmpty()) return;
        const bool pathKey = key == QLatin1String("path") || key == QLatin1String("paths")
                             || key.endsWith(QLatin1String("/path")) || key.endsWith(QLatin1String("/paths"));
        if (pathKey && v.isString() && v.toString().size() > kMaxPathChars) {
            why = QStringLiteral("A path is over %1 KB. Simplify the shape.").arg(kMaxPathChars >> 10);
            return;
        }
        if (v.isArray()) {
            const QJsonArray a = v.toArray();
            if (key == QLatin1String("layers") || key.endsWith(QLatin1String("/layers"))) {
                if (a.size() > kMaxLayers) { why = QStringLiteral("An entry has over %1 layers. Use fewer layers.").arg(kMaxLayers); return; }
                layers += int(a.size());
                if (layers > kMaxLayersTotal) { why = QStringLiteral("The theme has over %1 layers. Use fewer layers.").arg(kMaxLayersTotal); return; }
            }
            for (const QJsonValue& x : a) walk(x, pathKey ? key : QString());
            return;
        }
        if (!v.isObject()) return;
        const QJsonObject o = v.toObject();
        if (key == QLatin1String("scopes")) {
            scopes += int(o.size());
            if (scopes > kMaxScopes) { why = QStringLiteral("The theme has over %1 scopes. Use fewer scopes.").arg(kMaxScopes); return; }
        }
        for (auto it = o.constBegin(); it != o.constEnd(); ++it) walk(it.value(), it.key());
    };
    walk(theme, QString());
    return why;
}

bool looksLikeArchive(const QByteArray& bytes) {
    return bytes.startsWith(QByteArrayLiteral("PK\x03\x04")) || bytes.startsWith(QByteArrayLiteral("PK\x05\x06"));
}

// What the kept pictures, and the data: ones, take decoded: within one budget for
// still pictures and one for moving ones.
static void budget(Bundle& b) {
    qint64 still = 0, animated = 0;
    int data = 0;
    const auto count = [&](const QString& name, const QByteArray& bytes) {
        int frames = 1;
        const qint64 n = decodedBytes(name, bytes, &frames);
        (frames > 1 ? animated : still) += n;
    };
    for (const QString& ref : pictures(b.theme)) {
        if (!ref.startsWith(QLatin1String("data:"), Qt::CaseInsensitive)) continue;
        if (++data > kMaxDataPictures) {
            b.error = QStringLiteral("Over %1 data: pictures. Save them as files beside the theme.").arg(kMaxDataPictures);
            return;
        }
        if (const QString why = checkDataUrl(ref); !why.isEmpty()) { b.error = why; return; }
        const int comma = ref.indexOf(QLatin1Char(','));
        const QString type = ref.mid(11, comma - 11).section(QLatin1Char(';'), 0, 0).section(QLatin1Char('+'), 0, 0);
        count(QStringLiteral("picture.") + type, QByteArray::fromBase64(ref.mid(comma + 1).toLatin1()));
    }
    for (auto it = b.pictures.constBegin(); it != b.pictures.constEnd(); ++it)
        if (!isSoundName(it.key())) count(it.key(), it.value());
    if (still > kMaxStillDecoded)
        b.error = QStringLiteral("The pictures are over %1 MB decoded. Use fewer or smaller pictures.").arg(kMaxStillDecoded >> 20);
    else if (animated > kMaxAnimatedDecoded)
        b.error = QStringLiteral("The moving pictures are over %1 MB decoded. Use fewer or shorter ones.").arg(kMaxAnimatedDecoded >> 20);
}

// Every relative picture the theme names, or its @2x, must be in `have`;
// only those are kept. A package names nothing outside itself but qrc: and data:.
static void keepNamed(Bundle& b) {
    QMap<QString, QByteArray> kept;
    for (const QString& ref : pictures(b.theme)) {
        if (ref.startsWith(QLatin1String("qrc:")) || ref.startsWith(QLatin1String("data:"))) continue;
        const QString n = cleanName(ref);
        if (n.isEmpty()) { b.error = QStringLiteral("Unsafe picture path %1.").arg(ref); return; }
        const QString n2 = variant2x(n);
        if (!b.pictures.contains(n) && !b.pictures.contains(n2)) {
            b.error = QStringLiteral("Missing picture %1.").arg(n);
            return;
        }
        if (b.pictures.contains(n)) kept[n] = b.pictures[n];
        if (b.pictures.contains(n2)) kept[n2] = b.pictures[n2];
    }
    b.pictures = kept;
}

Bundle readArchive(const QByteArray& bytes, const Step& step) {
    Bundle b;
    const QString bad = QStringLiteral("Not a melo theme. Pick a %1 or .json exported by melo.").arg(archiveSuffix());
    const ZipReader zip(bytes);
    if (!zip.isValid()) { b.error = bad; return b; }
    const QStringList names = zip.entryNames();
    if (names.size() > kMaxPictures + 1) {
        b.error = QStringLiteral("The archive holds more than %1 pictures.").arg(kMaxPictures);
        return b;
    }
    const QString prefix = sharedPrefix(names);
    // every name and size first, so nothing is inflated from an archive that is refused
    QSet<QString> seen;
    QStringList files;
    qint64 total = 0;
    for (const QString& entry : names) {
        if (entry.endsWith(QLatin1Char('/'))) continue;   // a folder
        const QString name = entry.mid(prefix.size());
        if (cleanName(name) != name) { b.error = QStringLiteral("Unsafe path %1 in the archive.").arg(entry); return b; }
        if (zip.isLink(entry)) { b.error = QStringLiteral("%1 in the archive is a link.").arg(entry); return b; }
        if (seen.contains(name.toLower())) { b.error = QStringLiteral("%1 is in the archive twice.").arg(entry); return b; }
        seen.insert(name.toLower());
        const qint64 size = zip.declaredSize(entry);
        if (name == themeEntry()) {
            if (size > kMaxThemeBytes) { b.error = bad; return b; }
            continue;
        }
        if (!assetSuffix(name)) { b.error = QStringLiteral("%1 is not a picture or a sound.").arg(name); return b; }
        if (size > kMaxPictureBytes) {
            b.error = QStringLiteral("%1 is over %2 MB.").arg(name).arg(kMaxPictureBytes >> 20);
            return b;
        }
        total += size;
        if (total > kMaxTotalBytes) {
            b.error = QStringLiteral("The pictures are over %1 MB together.").arg(kMaxTotalBytes >> 20);
            return b;
        }
        files.append(entry);
    }
    const QByteArray themeBytes = zip.read(prefix + themeEntry());
    int done = 0;
    if (step && !step(0, int(files.size()))) { b.stopped = true; return b; }
    for (const QString& entry : files) {
        const QString name = entry.mid(prefix.size());
        const QByteArray data = zip.read(entry);
        if (data.isEmpty()) { b.error = QStringLiteral("%1 in the archive is damaged.").arg(name); return b; }
        const QString why = checkAsset(name, data);
        if (!why.isEmpty()) { b.error = why; return b; }
        if (name.startsWith(tileFolder(), Qt::CaseInsensitive)) b.tiles[QFileInfo(name).completeBaseName()] = data;
        else b.pictures[name] = data;
        if (step && !step(++done, int(files.size()))) { b.stopped = true; return b; }
    }
    QJsonParseError pe{};
    const QJsonDocument doc = QJsonDocument::fromJson(themeBytes, &pe);
    if (themeBytes.isEmpty() || pe.error != QJsonParseError::NoError || !doc.isObject()) {
        b.error = bad;
        return b;
    }
    b.theme = doc.object();
    if (const QString why = checkStructure(b.theme); !why.isEmpty()) { b.error = why; return b; }
    keepNamed(b);
    if (!b.error.isEmpty()) b.error = b.error.chopped(1) + QStringLiteral(" in the archive.");
    else budget(b);
    return b;
}

Bundle readLoose(const QString& jsonPath, const QByteArray& json, const Step& step) {
    Bundle b;
    if (json.size() > kMaxThemeBytes) {
        b.error = QStringLiteral("The file is over %1 MB. Pick a .json exported by melo.").arg(kMaxThemeBytes >> 20);
        return b;
    }
    const QJsonDocument doc = QJsonDocument::fromJson(json);
    if (!doc.isObject()) { b.error = QStringLiteral("Not a melo theme file. Pick a .json exported by melo."); return b; }
    b.theme = doc.object();
    if (const QString why = checkStructure(b.theme); !why.isEmpty()) { b.error = why; return b; }
    const QString what = b.theme.value(QStringLiteral("kind")).toString() == QLatin1String("layout")
        ? QStringLiteral("layout") : QStringLiteral("theme");
    const QString base = QFileInfo(jsonPath).absoluteDir().canonicalPath();
    qint64 total = 0;
    QSet<QString> wanted;
    for (const QString& ref : pictures(b.theme)) {
        if (!isRelative(ref)) continue;
        const QString n = cleanName(ref);
        if (n.isEmpty()) { b.error = QStringLiteral("Unsafe picture path %1.").arg(ref); return b; }
        wanted.insert(n);
        wanted.insert(variant2x(n));
    }
    if (wanted.size() > 2 * kMaxPictures) {
        b.error = QStringLiteral("The %1 names more than %2 pictures.").arg(what).arg(kMaxPictures);
        return b;
    }
    QStringList present;
    for (const QString& n : wanted) {
        const QFileInfo fi(base + QLatin1Char('/') + n);
        if (fi.exists() || fi.isSymLink()) present.append(n);
    }
    int done = 0;
    if (step && !step(0, int(present.size()))) { b.stopped = true; return b; }
    for (const QString& n : std::as_const(present)) {
        const QFileInfo fi(base + QLatin1Char('/') + n);
        if (fi.isSymLink()) { b.error = QStringLiteral("%1 is a link. Put the picture itself beside the %2 file.").arg(n, what); return b; }
        if (!fi.isFile() || !fi.canonicalFilePath().startsWith(base + QLatin1Char('/'))) {
            b.error = QStringLiteral("%1 is not a picture.").arg(n);
            return b;
        }
        if (fi.size() > kMaxPictureBytes) {
            b.error = QStringLiteral("%1 is over %2 MB.").arg(n).arg(kMaxPictureBytes >> 20);
            return b;
        }
        total += fi.size();
        if (total > kMaxTotalBytes) {
            b.error = QStringLiteral("The pictures are over %1 MB together.").arg(kMaxTotalBytes >> 20);
            return b;
        }
        QFile f(fi.filePath());
        if (!f.open(QIODevice::ReadOnly)) { b.error = QStringLiteral("Could not read %1.").arg(n); return b; }
        const QByteArray data = f.read(kMaxPictureBytes + 1);
        const QString why = checkAsset(n, data);
        if (!why.isEmpty()) { b.error = why; return b; }
        b.pictures[n] = data;
        if (step && !step(++done, int(present.size()))) { b.stopped = true; return b; }
    }
    keepNamed(b);
    if (!b.error.isEmpty()) b.error = b.error.chopped(1) + QStringLiteral(". Put it beside the %1 file.").arg(what);
    else budget(b);
    return b;
}

bool install(const Bundle& bundle, const QString& dir, QString* error) {
    if (bundle.pictures.isEmpty()) return true;
    const auto fail = [error](const QString& why) { if (error) *error = why; return false; };
    if (dir.isEmpty() || !QDir().mkpath(dir)) return fail(QStringLiteral("Could not write the theme's pictures."));
    const QString root = QDir(dir).canonicalPath() + QLatin1Char('/');
    for (auto it = bundle.pictures.constBegin(); it != bundle.pictures.constEnd(); ++it) {
        const QString n = cleanName(it.key());
        if (n.isEmpty()) return fail(QStringLiteral("Unsafe picture path %1.").arg(it.key()));
        const QString target = root + n;
        const QString parent = QFileInfo(target).absolutePath();
        if (!QDir().mkpath(parent) || !(QDir(parent).canonicalPath() + QLatin1Char('/')).startsWith(root))
            return fail(QStringLiteral("Could not write %1.").arg(n));
        if (QFileInfo(target).isSymLink()) return fail(QStringLiteral("Could not write %1.").arg(n));
        QSaveFile f(target);
        if (!f.open(QIODevice::WriteOnly) || f.write(it.value()) != it.value().size() || !f.commit())
            return fail(QStringLiteral("Could not write %1.").arg(n));
    }
    return true;
}

QByteArray pack(const QJsonObject& theme, const QString& ownDir, int* count, const QString& tileKey, const QByteArray& tile) {
    const QString root = ownDir.isEmpty() ? QString() : ownDir + QLatin1Char('/');
    QHash<QString, QString> named;      // local path -> name in the archive
    QSet<QString> taken;
    QMap<QString, QByteArray> files;
    const auto readPicture = [](const QString& path, QByteArray* out) {
        QFileInfo fi(path);
        if (!fi.isFile() || fi.size() > kMaxPictureBytes) return false;
        QFile f(path);
        if (!f.open(QIODevice::ReadOnly)) return false;
        *out = f.readAll();
        return true;
    };
    const QJsonObject out = mapPictures(theme, [&](const QString& ref) {
        const QString path = localPath(ref);
        if (path.isEmpty()) return ref;
        if (!assetSuffix(path)) return QString();
        if (named.contains(path)) return named[path];
        QByteArray data, data2;
        const bool has1 = readPicture(path, &data);
        const bool has2 = readPicture(variant2x(path), &data2);
        if (!has1 && !has2) return QString();   // a package names nothing outside itself
        QString name = !root.isEmpty() && path.startsWith(root) ? cleanName(path.mid(root.size())) : QString();
        if (name.startsWith(tileFolder(), Qt::CaseInsensitive)) name.clear();   // the tile's folder
        if (name.isEmpty()) {
            const QFileInfo fi(path);
            const QString stem = (isSoundName(path) ? QStringLiteral("sounds/") : QStringLiteral("pictures/"))
                                 + fi.completeBaseName();
            const QString ext = fi.suffix().isEmpty() ? QString() : QLatin1Char('.') + fi.suffix();
            name = stem + ext;
            for (int i = 2; taken.contains(name.toLower()) || taken.contains(variant2x(name).toLower()); ++i)
                name = stem + QLatin1Char('-') + QString::number(i) + ext;
        }
        taken.insert(name.toLower());
        taken.insert(variant2x(name).toLower());
        if (has1) files[name] = data;
        if (has2) files[variant2x(name)] = data2;
        named[path] = name;
        return name;
    });
    if (count) *count = named.size();
    ZipWriter zip;
    zip.add(themeEntry(), QJsonDocument(out).toJson(QJsonDocument::Indented));
    for (auto it = files.constBegin(); it != files.constEnd(); ++it) zip.add(it.key(), it.value());
    if (!tileKey.isEmpty() && !tile.isEmpty()) zip.add(tileFolder() + tileKey + QStringLiteral(".png"), tile);
    return zip.finish();
}

}   // namespace ThemeAssets
