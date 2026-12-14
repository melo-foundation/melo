#pragma once
#include <QByteArray>
#include <QFile>
#include <QRegularExpression>
#include <QString>
#include <QStringList>
#include <QtEndian>
#include <cstring>

// What an AppImage says about itself: its ELF sections, and the update
// information appimagetool -u writes into `.upd_info`.
namespace appimage {

// The named section's bytes, or empty. Reads ELF32 and ELF64 of either byte order.
inline QByteArray elfSection(const QString& path, const QByteArray& name) {
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return {};
    const QByteArray id = f.read(64);
    if (id.size() < 52 || !id.startsWith("\x7f" "ELF")) return {};
    const bool is64 = id[4] == 2;
    const bool le = id[5] == 1;
    const uchar* h = reinterpret_cast<const uchar*>(id.constData());
    auto u16 = [le](const uchar* p) { return le ? qFromLittleEndian<quint16>(p) : qFromBigEndian<quint16>(p); };
    auto u32 = [le](const uchar* p) { return le ? qFromLittleEndian<quint32>(p) : qFromBigEndian<quint32>(p); };
    auto u64 = [le](const uchar* p) { return le ? qFromLittleEndian<quint64>(p) : qFromBigEndian<quint64>(p); };
    if (is64 && id.size() < 64) return {};
    const quint64 shoff = is64 ? u64(h + 0x28) : u32(h + 0x20);
    const quint16 shentsize = u16(h + (is64 ? 0x3A : 0x2E));
    const quint16 shnum = u16(h + (is64 ? 0x3C : 0x30));
    const quint16 shstrndx = u16(h + (is64 ? 0x3E : 0x32));
    if (!shoff || shnum == 0 || shstrndx >= shnum || shentsize < (is64 ? 64 : 40) || shnum > 4096) return {};
    if (!f.seek(qint64(shoff))) return {};
    const QByteArray table = f.read(qint64(shentsize) * shnum);
    if (table.size() != qint64(shentsize) * shnum) return {};
    struct Sec { quint32 name; quint64 off, size; };
    auto sec = [&](int i) {
        const uchar* s = reinterpret_cast<const uchar*>(table.constData()) + qsizetype(i) * shentsize;
        return is64 ? Sec { u32(s), u64(s + 0x18), u64(s + 0x20) }
                    : Sec { u32(s), u32(s + 0x10), u32(s + 0x14) };
    };
    auto readAt = [&f](quint64 off, quint64 size) -> QByteArray {
        if (size > (1u << 24) || off + size > quint64(f.size()) || !f.seek(qint64(off))) return {};
        return f.read(qint64(size));
    };
    const Sec strs = sec(shstrndx);
    const QByteArray names = readAt(strs.off, strs.size);
    for (int i = 0; i < shnum; ++i) {
        const Sec s = sec(i);
        if (s.name >= quint64(names.size())) continue;
        if (std::strcmp(names.constData() + s.name, name.constData()) == 0) return readAt(s.off, s.size);
    }
    return {};
}

// `gh-releases-zsync|owner|repo|channel|file`: channel is `latest` or a tag;
// the file name may hold `*`.
struct UpdateInfo {
    QString owner, repo, channel, zsyncName;
    bool valid() const { return !owner.isEmpty() && !repo.isEmpty() && !channel.isEmpty() && !zsyncName.isEmpty(); }
    QString releasesUrl() const {
        return QStringLiteral("https://api.github.com/repos/%1/%2/releases?per_page=100").arg(owner, repo);
    }
    QString apiUrl() const {
        const QString base = QStringLiteral("https://api.github.com/repos/%1/%2/releases/").arg(owner, repo);
        return channel == QLatin1String("latest") ? base + QStringLiteral("latest")
                                                  : base + QStringLiteral("tags/") + channel;
    }
    // the commit a tag names, read for a rolling tag's date; the caller appends the tag
    QString commitsUrl() const {
        return QStringLiteral("https://api.github.com/repos/%1/%2/commits/").arg(owner, repo);
    }
    bool matchesAsset(const QString& asset) const {
        return QRegularExpression(QRegularExpression::wildcardToRegularExpression(zsyncName))
                   .match(asset).hasMatch();
    }
};

inline UpdateInfo parseUpdateInfo(const QByteArray& raw) {
    const qsizetype nul = raw.indexOf('\0');
    const QString s = QString::fromUtf8(nul < 0 ? raw : raw.left(nul)).trimmed();
    const QStringList p = s.split(u'|');
    if (p.size() != 5 || p[0] != QLatin1String("gh-releases-zsync")) return {};
    return { p[1], p[2], p[3], p[4] };
}

// "Alpha N" / "Alpha N.P" from an alpha-N(.P) tag, as the releases are named;
// "melo X.Y.Z" from a v-number; any other tag by its release's name
inline QString versionLabel(const QString& tag, const QString& name) {
    static const QRegularExpression alpha(QStringLiteral("^alpha-(\\d+)(?:\\.(\\d+))?$"));
    const auto m = alpha.match(tag);
    if (m.hasMatch())
        return QStringLiteral("Alpha ") + m.captured(1) + (m.captured(2).isEmpty() ? QString() : QStringLiteral(".") + m.captured(2));
    static const QRegularExpression semver(QStringLiteral("^v?(\\d+\\.\\d+(?:\\.\\d+)?)$"));
    const auto v = semver.match(tag);
    if (v.hasMatch()) return QStringLiteral("melo ") + v.captured(1);
    return QStringLiteral("melo ") + (name.trimmed().isEmpty() ? tag : name.trimmed());
}

// A release's notes as Markdown that loads nothing: images become their alt
// text, raw HTML goes, autolinks become plain links.
inline QString safeMarkdown(QString md) {
    md.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
    static const QRegularExpression autolink(QStringLiteral("<(https?://[^>\\s]+)>"));
    static const QRegularExpression image(QStringLiteral("!\\[([^\\]]*)\\]\\([^)]*\\)"));
    static const QRegularExpression refImage(QStringLiteral("!\\[([^\\]]*)\\]\\[[^\\]]*\\]"));
    static const QRegularExpression html(QStringLiteral("<[^>\\n]*>"));
    md.replace(autolink, QStringLiteral("[\\1](\\1)"));
    md.replace(image, QStringLiteral("\\1"));
    md.replace(refImage, QStringLiteral("\\1"));
    md.replace(html, QString());
    return md.trimmed();
}

// A security release's notes carry a "**Security update.**" line
inline const QRegularExpression& securityLine() {
    static const QRegularExpression line(QStringLiteral("^[ \\t>]*[*_]*[ \\t]*security update\\.?[ \\t]*[*_]*[ \\t\\r]*$\\n?"),
                                         QRegularExpression::CaseInsensitiveOption | QRegularExpression::MultilineOption);
    return line;
}
inline bool securityNotes(const QString& md) { return securityLine().match(md).hasMatch(); }
// the notes as shown: the window's tag replaces the line
inline QString withoutSecurityLine(QString md) { return md.remove(securityLine()); }

}   // namespace appimage
