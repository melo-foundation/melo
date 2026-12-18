#include "AutoEqLibrary.h"

#include <QFile>
#include <QHash>
#include <atomic>
#include <cmath>
#include <mutex>

namespace {

const QString kResource = QStringLiteral(":/melo/autoeq/autoeq.tsv");
std::atomic<int> resourceReads{0};

QByteArray readResource()
{
    ++resourceReads;
    QFile f(kResource);
    return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
}

bool isNumber(QStringView s)
{
    bool ok = false;
    const double v = s.toDouble(&ok);
    return ok && std::isfinite(v) && !s.isEmpty() && (s.front().isDigit() || s.front() == u'-');
}

QString apoType(QChar letter)
{
    switch (letter.unicode()) {
    case 'P': return QStringLiteral("PK");
    case 'L': return QStringLiteral("LSC");
    case 'H': return QStringLiteral("HSC");
    default: return {};
    }
}

}

std::optional<PeqPreset> parseAutoEqLine(const QString& line)
{
    const QList<QStringView> fields = QStringView(line).split(u'\t');
    if (fields.size() < 5 || fields.at(0).isEmpty() || fields.at(0).startsWith(u'#') || !isNumber(fields.at(3)))
        return std::nullopt;
    QString text = QStringLiteral("Preamp: %1 dB\n").arg(fields.at(3));
    for (qsizetype i = 4; i < fields.size(); ++i) {
        const QStringView band = fields.at(i);
        const QString type = band.isEmpty() ? QString() : apoType(band.front());
        const QList<QStringView> v = band.mid(1).split(u',');
        if (type.isEmpty() || v.size() != 3 || !isNumber(v[0]) || !isNumber(v[1]) || !isNumber(v[2]))
            return std::nullopt;
        text += QStringLiteral("Filter: ON %1 Fc %2 Hz Gain %3 dB Q %4\n").arg(type, v[0], v[1], v[2]);
    }
    return parseEqualizerApo(text, fields.at(0).toString(), nullptr);
}

namespace AutoEqLibrary {

std::shared_ptr<const QList<AutoEqEntry>> held()
{
    static std::mutex m;
    static std::weak_ptr<const QList<AutoEqEntry>> weak;
    std::lock_guard<std::mutex> lk(m);
    if (auto list = weak.lock())
        return list;
    auto list = std::make_shared<const QList<AutoEqEntry>>([] {
        QList<AutoEqEntry> out;
        const QByteArray all = readResource();
        out.reserve(all.count('\n'));
        QHash<QByteArrayView, QString> shared;
        const auto intern = [&shared](QByteArrayView s) {
            auto it = shared.find(s);
            if (it == shared.end())
                it = shared.insert(s, QString::fromUtf8(s));
            return *it;
        };
        for (QByteArrayView rest(all); !rest.isEmpty();) {
            const qsizetype nl = rest.indexOf('\n');
            const QByteArrayView line = nl < 0 ? rest : rest.first(nl);
            rest = nl < 0 ? QByteArrayView() : rest.sliced(nl + 1);
            if (line.startsWith('#'))
                continue;
            const qsizetype a = line.indexOf('\t');
            const qsizetype b = a < 0 ? -1 : line.indexOf('\t', a + 1);
            const qsizetype c = b < 0 ? -1 : line.indexOf('\t', b + 1);
            if (c < 0)
                continue;
            AutoEqEntry e;
            e.name = QString::fromUtf8(line.first(a));
            e.source = intern(line.sliced(a + 1, b - a - 1));
            e.rig = intern(line.sliced(b + 1, c - b - 1));
            e.key = e.source + u'/' + e.rig + u'/' + e.name;
            out.append(std::move(e));
        }
        return out;
    }());
    weak = list;
    return list;
}

QList<AutoEqEntry> entries() { return *held(); }

std::optional<PeqPreset> preset(const QString& key)
{
    const qsizetype a = key.indexOf(u'/');
    const qsizetype b = a < 0 ? -1 : key.indexOf(u'/', a + 1);
    if (b < 0)
        return std::nullopt;
    const QByteArray head = '\n' + (key.mid(b + 1) + u'\t' + key.left(a) + u'\t' + key.mid(a + 1, b - a - 1) + u'\t').toUtf8();
    const QByteArray all = readResource();
    const qsizetype at = all.indexOf(head);
    if (at < 0)
        return std::nullopt;
    const qsizetype end = all.indexOf('\n', at + 1);
    return parseAutoEqLine(QString::fromUtf8(all.mid(at + 1, end < 0 ? -1 : end - at - 1)));
}

int reads() { return resourceReads; }

QString commit() { return QStringLiteral(MELO_AUTOEQ_COMMIT); }

}
