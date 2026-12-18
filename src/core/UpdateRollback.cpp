#include "UpdateRollback.h"
#include "UpdateChannel.h"

#include <QDateTime>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <QTimeZone>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace {
bool inodeOf(const QString& path, quint64* dev, quint64* ino) {
    struct stat st {};
    if (::stat(QFile::encodeName(path).constData(), &st) != 0) return false;
    *dev = st.st_dev; *ino = st.st_ino;
    return true;
}
void syncDir(const QString& file) {
    const int fd = ::open(QFile::encodeName(QFileInfo(file).absolutePath()).constData(), O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (fd >= 0) { ::fsync(fd); ::close(fd); }
}
QString errnoText() { return QString::fromLocal8Bit(std::strerror(errno)); }
}

UpdateRollback::UpdateRollback(const QString& stateFile, const QString& appImage)
    : file_(stateFile), appImage_(appImage) {
    load();
}

void UpdateRollback::load() {
    QFile f(file_);
    if (!f.open(QIODevice::ReadOnly)) return;
    const QJsonObject o = QJsonDocument::fromJson(f.read(1 << 16)).object();
    app_ = o.value("app").toString();
    key_ = o.value("key").toString();
    label_ = o.value("label").toString();
    previousLabel_ = o.value("previous").toString();
    starts_ = o.value("starts").toInt();
    probation_ = o.value("probation").toBool();
    dev_ = quint64(o.value("dev").toDouble());
    ino_ = quint64(o.value("ino").toDouble());
    for (const QJsonValue& v : o.value("rolledBack").toArray()) bad_ << v.toString();
}

bool UpdateRollback::save() const {
    QJsonObject o { { "app", app_ }, { "key", key_ }, { "label", label_ }, { "previous", previousLabel_ },
                    { "starts", starts_ }, { "probation", probation_ },
                    { "dev", double(dev_) }, { "ino", double(ino_) },
                    { "rolledBack", QJsonArray::fromStringList(bad_) } };
    QSaveFile f(file_);
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(QJsonDocument(o).toJson(QJsonDocument::Compact));
    return f.commit();
}

bool UpdateRollback::ours() const {
    quint64 dev = 0, ino = 0;
    return !appImage_.isEmpty() && app_ == appImage_ && inodeOf(appImage_, &dev, &ino) && dev == dev_ && ino == ino_;
}

QString UpdateRollback::previousLabel() const {
    if (appImage_.isEmpty() || app_ != appImage_ || !QFileInfo(previousPath()).isFile()) return {};
    return previousLabel_;
}

bool UpdateRollback::keepPrevious(QString* error) {
    const QString tmp = QFileInfo(appImage_).absolutePath() + QStringLiteral("/.") + QFileInfo(appImage_).fileName()
                        + QStringLiteral(".previous-new");
    const QByteArray from = QFile::encodeName(appImage_), via = QFile::encodeName(tmp),
                     to = QFile::encodeName(previousPath());
    ::unlink(via.constData());
    if (::link(from.constData(), via.constData()) != 0 && !QFile::copy(appImage_, tmp)) {
        if (error) *error = errnoText();
        ::unlink(via.constData());
        return false;
    }
    if (::rename(via.constData(), to.constData()) != 0) {
        if (error) *error = errnoText();
        ::unlink(via.constData());
        return false;
    }
    syncDir(appImage_);
    return true;
}

void UpdateRollback::installed(const QString& key, const QString& label, const QString& previousLabel) {
    app_ = appImage_;
    key_ = key;
    label_ = label;
    previousLabel_ = QFileInfo(previousPath()).isFile() ? previousLabel : QString();
    starts_ = 0;
    probation_ = inodeOf(appImage_, &dev_, &ino_);
    save();
}

bool UpdateRollback::startFailedTooOften() {
    if (!probation_ || !ours()) return false;
    if (starts_ >= kFailedStarts) return QFileInfo(previousPath()).isFile();
    ++starts_;
    save();
    return false;
}

void UpdateRollback::started() {
    if (!probation_ || !ours()) return;
    probation_ = false;
    starts_ = 0;
    save();
}

bool UpdateRollback::rollBack(QString* error) {
    if (previousLabel().isEmpty()) {
        if (error) *error = QStringLiteral("no previous version is kept");
        return false;
    }
    if (::rename(QFile::encodeName(previousPath()).constData(), QFile::encodeName(appImage_).constData()) != 0) {
        if (error) *error = errnoText();
        return false;
    }
    syncDir(appImage_);
    if (!key_.isEmpty() && !bad_.contains(key_)) bad_ << key_;
    while (bad_.size() > 20) bad_.removeFirst();
    key_.clear();
    label_ = previousLabel_;
    previousLabel_.clear();
    starts_ = 0;
    probation_ = false;
    inodeOf(appImage_, &dev_, &ino_);
    save();
    return true;
}

QString UpdateRollback::buildLabel(const QString& version, qint64 buildEpoch) {
    const updatechannel::SemVer v = updatechannel::parse(version);
    if (!v.valid()) return QStringLiteral("melo ") + version;
    if (!v.pre.isEmpty())
        return QStringLiteral("melo %1 %2").arg(version, QDateTime::fromSecsSinceEpoch(buildEpoch, QTimeZone::UTC)
                                                            .toString(QStringLiteral("yyyy-MM-dd")));
    if (v.core.majorVersion() == 0)
        return QStringLiteral("Alpha %1").arg(v.core.minorVersion())
               + (v.core.microVersion() ? QStringLiteral(".%1").arg(v.core.microVersion()) : QString());
    return QStringLiteral("melo ") + v.core.toString();
}
