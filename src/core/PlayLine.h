#pragma once
#include <QJsonObject>
#include <QString>
#include <QStringList>
#include <QUrl>
#include <cmath>

namespace PlayLine {
inline QString codecName(const QString& codec) {
    static const std::pair<const char*, const char*> whole[] = {
        {"opus", "Opus"}, {"aac", "AAC"}, {"vorbis", "Vorbis"}, {"mp3", "MP3"}, {"flac", "FLAC"}, {"alac", "ALAC"},
        {"wav", "WAV"}, {"pcm", "PCM"}, {"aiff", "PCM"}, {"w64", "PCM"}};
    static const std::pair<QStringList, const char*> parts[] = {
        {{"opus"}, "Opus"}, {{"aac", "mp4a", "m4a", "mpeg4-generic"}, "AAC"}, {{"vorbis"}, "Vorbis"},
        {{"mp3", "mpeg"}, "MP3"}, {{"flac"}, "FLAC"}, {{"alac"}, "ALAC"}, {{"pcm", "wav"}, "WAV"}};
    const QString c = codec.toLower();
    for (const auto& [name, label] : whole)
        if (c == QLatin1String(name)) return QString::fromLatin1(label);
    if (c.contains(QLatin1String("adpcm"))) return {};
    for (const auto& [names, label] : parts)
        for (const QString& p : names)
            if (c.contains(p)) return QString::fromLatin1(label);
    return {};
}
inline bool losslessName(const QString& name) {
    return name == QLatin1String("FLAC") || name == QLatin1String("ALAC") || name == QLatin1String("WAV")
        || name == QLatin1String("PCM");
}

inline QString quality(const QJsonObject& q) {
    QString name = codecName(q.value(QStringLiteral("codec")).toString());
    const QString est = q.value(QStringLiteral("estimated")).toBool() ? QStringLiteral("~") : QString();
    const QJsonValue l = q.value(QStringLiteral("lossless"));
    const bool lossless = l.isUndefined() ? losslessName(name) : l.toBool();
    if (name.isEmpty() && lossless) name = QStringLiteral("Lossless");
    const double rate = q.value(QStringLiteral("sampleRate")).toDouble();
    const double kbps = q.value(QStringLiteral("bitrate")).toDouble();
    const int depth = q.value(QStringLiteral("bitDepth")).toInt();
    const int channels = q.value(QStringLiteral("channels")).toInt();
    const QString kHz = rate > 0 ? est + QString::number(std::floor(rate / 100 + 0.5) / 10) + QStringLiteral(" kHz") : QString();
    const QString figure = lossless || kbps <= 0 ? kHz : est + QString::number(std::floor(kbps + 0.5)) + QStringLiteral(" kbps");
    QStringList parts{figure.isEmpty() && !name.isEmpty() ? est + name : name};
    if (lossless) parts << (depth > 0 ? QString::number(depth) + QStringLiteral("-bit") : QString());
    parts << figure;
    parts << (channels == 1 ? QStringLiteral("mono") : channels > 2 ? QString::number(channels) + QStringLiteral(" ch") : QString());
    parts.removeAll(QString());
    return parts.join(u' ');
}

inline QJsonObject measured(QJsonObject stated, const QString& codec, int rate, int channels, int depth, bool isFloat,
                            int kbps = 0, bool kbpsAverage = false) {
    const QString name = codecName(codec);
    const QString was = codecName(stated.value(QStringLiteral("codec")).toString());
    const bool guess = stated.value(QStringLiteral("guess")).toBool();
    bool estimated = stated.value(QStringLiteral("estimated")).toBool();
    if (kbps > 0) {
        stated.insert(QStringLiteral("bitrate"), kbps);
        estimated = kbpsAverage;
    } else if (guess || (!name.isEmpty() && name != was)) {
        stated.remove(QStringLiteral("bitrate"));
    }
    if (!name.isEmpty()) {
        stated.insert(QStringLiteral("codec"), codec);
        stated.insert(QStringLiteral("lossless"), losslessName(name));
    }
    const QJsonValue l = stated.value(QStringLiteral("lossless"));
    const bool lossless = l.isUndefined() ? losslessName(was) : l.toBool();
    if (rate > 0) stated.insert(QStringLiteral("sampleRate"), rate);
    if (channels > 0) stated.insert(QStringLiteral("channels"), channels);
    if (depth > 0 && !isFloat) stated.insert(QStringLiteral("bitDepth"), depth);
    else stated.remove(QStringLiteral("bitDepth"));
    if (lossless || stated.value(QStringLiteral("bitrate")).toDouble() <= 0) estimated = false;
    stated.insert(QStringLiteral("estimated"), estimated);
    stated.remove(QStringLiteral("guess"));
    return stated;
}

inline QString line(const QString& id, const QString& title, const QString& source,
                    const QJsonObject& res, bool prefetched, const QStringList& failed = {}) {
    const QString url = res.value(QStringLiteral("url")).toString();
    QString from, how;
    if (url.startsWith(QLatin1String("file:"))) {
        from = QStringLiteral("file");
        how = QUrl(url).toLocalFile();
    } else {
        from = res.value(QStringLiteral("from")).toString();
        if (from.isEmpty())
            from = source.isEmpty() || source == QLatin1String("youtube") ? QStringLiteral("YouTube") : source;
        how = res.value(QStringLiteral("via")).toString();
        if (how.isEmpty()) how = QStringLiteral("stream");
    }
    const QString q = quality(res.value(QStringLiteral("quality")).toObject());
    if (!q.isEmpty()) how += QStringLiteral(", ") + q;
    if (prefetched) how += QStringLiteral(", prefetched");
    const QString key = res.value(QStringLiteral("copy")).toObject().value(QStringLiteral("key")).toString();
    QString out = key.isEmpty()
        ? QStringLiteral("%1 \"%2\" from %3: %4").arg(id, title, from, how)
        : QStringLiteral("%1 \"%2\" copy %3 (%4: %5)").arg(id, title, key, from, how);
    if (!failed.isEmpty()) out += QStringLiteral(" after ") + failed.join(QStringLiteral(", ")) + QStringLiteral(" failed");
    return out;
}
}
