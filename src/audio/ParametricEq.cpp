#include "ParametricEq.h"

#include <QRegularExpression>
#include <QVariantList>
#include <algorithm>
#include <cmath>

using namespace Qt::StringLiterals;

namespace {

constexpr int kMaxBands = 20;
constexpr double kFreqMin = 10, kFreqMax = 24000;
constexpr double kGainMin = -24, kGainMax = 20;
constexpr double kQMin = 0.1, kQMax = 20;
constexpr double kPreampMin = -60, kPreampMax = 12;

bool inRange(double v, double lo, double hi) { return std::isfinite(v) && v >= lo && v <= hi; }

double qOfSlope(double s, double a) { return 1 / std::sqrt((a + 1 / a) * (1 / s - 1) + 2); }

bool isUnit(const QString& token)
{
    return token.compare(u"Hz", Qt::CaseInsensitive) == 0 || token.compare(u"dB", Qt::CaseInsensitive) == 0;
}

double valueAt(const QStringList& tokens, qsizetype at, QLatin1StringView unit, qsizetype* used)
{
    *used = 1;
    if (at >= tokens.size())
        return NAN;
    QString token = tokens.at(at);
    if (!unit.isEmpty() && token.endsWith(unit, Qt::CaseInsensitive))
        token.chop(unit.size());
    bool ok = false;
    const double v = token.toDouble(&ok);
    if (at + 1 < tokens.size() && isUnit(tokens.at(at + 1))) {
        *used = 2;
        if (unit.isEmpty() || tokens.at(at + 1).compare(unit, Qt::CaseInsensitive) != 0)
            return NAN;
    }
    return ok ? v : NAN;
}

std::optional<PeqType> typeOf(const QString& token)
{
    const QString t = token.toUpper();
    if (t == u"PK")
        return PeqType::Peak;
    if (t == u"LSC" || t == u"LS")
        return PeqType::LowShelf;
    if (t == u"HSC" || t == u"HS")
        return PeqType::HighShelf;
    return std::nullopt;
}

QString typeName(PeqType type)
{
    switch (type) {
    case PeqType::LowShelf: return QStringLiteral("lowshelf");
    case PeqType::HighShelf: return QStringLiteral("highshelf");
    case PeqType::Peak: break;
    }
    return QStringLiteral("peak");
}

std::optional<PeqType> typeFromName(const QString& name)
{
    if (name == u"peak")
        return PeqType::Peak;
    if (name == u"lowshelf")
        return PeqType::LowShelf;
    if (name == u"highshelf")
        return PeqType::HighShelf;
    return std::nullopt;
}

}

std::optional<PeqPreset> parseEqualizerApo(const QString& text, const QString& name, QString* error)
{
    static const QRegularExpression filterLine(QStringLiteral(R"(^Filter\s*(\d*)\s*:(.*)$)"),
                                               QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression preampLine(QStringLiteral(R"(^Preamp\s*:(.*)$)"),
                                               QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression channelLine(QStringLiteral(R"(^Channel\s*:(.*)$)"),
                                                QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression space(QStringLiteral(R"(\s+)"));

    const auto fail = [error](const QString& message) -> std::optional<PeqPreset> {
        if (error)
            *error = message;
        return std::nullopt;
    };

    PeqPreset preset;
    preset.name = name;
    int filterLines = 0;

    QString lines = text;
    lines.replace(u"\r\n"_s, u"\n"_s).replace(u'\r', u'\n');
    for (QString line : lines.split(u'\n')) {
        if (const qsizetype hash = line.indexOf(u'#'); hash >= 0)
            line.truncate(hash);
        line = line.trimmed();
        if (line.isEmpty())
            continue;

        if (const auto m = preampLine.match(line); m.hasMatch()) {
            const QStringList tokens = m.captured(1).split(space, Qt::SkipEmptyParts);
            qsizetype used = 0;
            const double db = valueAt(tokens, 0, QLatin1StringView("dB"), &used);
            if (!inRange(preset.preampDb + db, kPreampMin, kPreampMax))
                return fail(QStringLiteral("Preamp is out of range"));
            preset.preampDb += db;
            continue;
        }

        if (const auto m = channelLine.match(line); m.hasMatch()) {
            QStringList channels = m.captured(1).toUpper().split(space, Qt::SkipEmptyParts);
            channels.sort();
            if (channels != QStringList{QStringLiteral("ALL")}
                && channels != QStringList{QStringLiteral("L"), QStringLiteral("R")})
                return fail(QStringLiteral("Per-channel filters are not supported"));
            continue;
        }

        const auto m = filterLine.match(line);
        if (!m.hasMatch())
            continue;
        ++filterLines;
        const QString n = m.captured(1).isEmpty() ? QString::number(filterLines) : m.captured(1);
        const QString label = QStringLiteral("Filter %1: ").arg(n);
        const QStringList tokens = m.captured(2).split(space, Qt::SkipEmptyParts);

        if (tokens.isEmpty())
            return fail(label + QStringLiteral("ON or OFF is missing"));
        if (tokens.first().compare(u"OFF", Qt::CaseInsensitive) == 0)
            continue;
        if (tokens.first().compare(u"ON", Qt::CaseInsensitive) != 0)
            return fail(label + tokens.first() + QStringLiteral(" is not supported"));
        if (tokens.size() < 2)
            return fail(label + QStringLiteral("type is missing"));
        const auto type = typeOf(tokens.at(1));
        if (!type)
            return fail(label + tokens.at(1) + QStringLiteral(" is not supported"));

        PeqBand band;
        band.type = *type;
        band.q = M_SQRT1_2;
        const bool fixedSlope = tokens.at(1).compare(u"LS", Qt::CaseInsensitive) == 0
                                || tokens.at(1).compare(u"HS", Qt::CaseInsensitive) == 0;
        qsizetype first = 2;
        bool slopeOne = false;
        if (fixedSlope && first < tokens.size()) {
            const bool joined = tokens.at(first).compare(u"12dB", Qt::CaseInsensitive) == 0;
            const bool apart = first + 1 < tokens.size() && tokens.at(first) == u"12"
                               && tokens.at(first + 1).compare(u"dB", Qt::CaseInsensitive) == 0;
            slopeOne = joined || apart;
            first += joined ? 1 : apart ? 2 : 0;
        }
        struct Field { QLatin1StringView key, unit; double* value; double lo, hi; bool required; bool seen = false; };
        Field fields[] = {
            {QLatin1StringView("Fc"), QLatin1StringView("Hz"), &band.freq, kFreqMin, kFreqMax, true},
            {QLatin1StringView("Gain"), QLatin1StringView("dB"), &band.gainDb, kGainMin, kGainMax, true},
            {QLatin1StringView("Q"), QLatin1StringView(), &band.q, kQMin, kQMax, !fixedSlope}};
        for (qsizetype i = first; i < tokens.size();) {
            Field* field = nullptr;
            for (Field& f : fields)
                if (tokens.at(i).compare(f.key, Qt::CaseInsensitive) == 0)
                    field = &f;
            if (!field)
                return fail(label + tokens.at(i) + QStringLiteral(" is not supported"));
            if (field->seen)
                return fail(label + field->key + QStringLiteral(" is repeated"));
            if (i + 1 == tokens.size())
                return fail(label + field->key + QStringLiteral(" is missing"));
            qsizetype used = 0;
            const double v = valueAt(tokens, i + 1, field->unit, &used);
            if (!inRange(v, field->lo, field->hi))
                return fail(label + field->key + QStringLiteral(" is out of range"));
            *field->value = v;
            field->seen = true;
            i += 1 + used;
        }
        for (const Field& f : fields)
            if (f.required && !f.seen)
                return fail(label + f.key + QStringLiteral(" is missing"));
        if (fixedSlope) {
            const double a = std::pow(10, band.gainDb / 40);
            if (!slopeOne && !fields[2].seen) {
                band.q = qOfSlope(0.9, a);
            } else {
                const double s = slopeOne ? 1 : 1 / ((1 / (band.q * band.q) - 2) / (a + 1 / a) + 1);
                if (slopeOne)
                    band.q = qOfSlope(1, a);
                if (band.gainDb != 0) {
                    const double k = std::pow(10, std::abs(band.gainDb) / 80 / s);
                    const double mid = band.type == PeqType::LowShelf ? band.freq * k : band.freq / k;
                    band.freq = std::clamp(mid, kFreqMin, kFreqMax);
                }
            }
        }
        preset.bands.append(band);
    }

    if (preset.bands.isEmpty())
        return fail(QStringLiteral("No filters"));
    if (preset.bands.size() > kMaxBands)
        return fail(QStringLiteral("More than %1 filters").arg(kMaxBands));
    return preset;
}

QVariantMap toVariant(const PeqPreset& preset)
{
    QVariantList bands;
    bands.reserve(preset.bands.size());
    for (const PeqBand& b : preset.bands)
        bands.append(QVariantMap{{QStringLiteral("type"), typeName(b.type)},
                                 {QStringLiteral("freq"), b.freq},
                                 {QStringLiteral("gainDb"), b.gainDb},
                                 {QStringLiteral("q"), b.q}});
    return {{QStringLiteral("name"), preset.name},
            {QStringLiteral("preampDb"), preset.preampDb},
            {QStringLiteral("bands"), bands}};
}

PeqPreset presetFromVariant(const QVariantMap& map)
{
    PeqPreset preset;
    preset.name = map.value(QStringLiteral("name")).toString();
    const PeqPreset off = preset;

    if (map.contains(QStringLiteral("preampDb"))) {
        bool ok = false;
        preset.preampDb = map.value(QStringLiteral("preampDb")).toDouble(&ok);
        if (!ok || !inRange(preset.preampDb, kPreampMin, kPreampMax))
            return off;
    }
    const QVariantList bands = map.value(QStringLiteral("bands")).toList();
    if (bands.size() > kMaxBands)
        return off;
    for (const QVariant& v : bands) {
        const QVariantMap b = v.toMap();
        const auto type = typeFromName(b.value(QStringLiteral("type")).toString());
        PeqBand band;
        bool okF = false, okG = false, okQ = false;
        band.freq = b.value(QStringLiteral("freq")).toDouble(&okF);
        band.gainDb = b.value(QStringLiteral("gainDb")).toDouble(&okG);
        band.q = b.value(QStringLiteral("q")).toDouble(&okQ);
        if (!type || !okF || !okG || !okQ || !inRange(band.freq, kFreqMin, kFreqMax)
            || !inRange(band.gainDb, kGainMin, kGainMax) || !inRange(band.q, kQMin, kQMax))
            return off;
        band.type = *type;
        preset.bands.append(band);
    }
    return preset;
}
