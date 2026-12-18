#pragma once

#include "ThemeFormat.h"

#include <QHash>
#include <QImage>
#include <QObject>
#include <QString>
#include <QStringList>
#include <QThreadPool>

namespace PictureBake {

struct Recipe {
    ThemeFormat::PictureMove move;
    ThemeFormat::Shift shift;
    Recipe() = default;
    Recipe(const ThemeFormat::Shift& s) : shift(s) {}
    Recipe(const ThemeFormat::PictureMove& m, const ThemeFormat::Shift& s) : move(m), shift(s) {}
    bool none() const { return move.none() && shift.none(); }
};

QString cacheRoot();
QRgb shiftPixel(QRgb argb, const ThemeFormat::Shift& s);
QRgb recolourPixel(QRgb argb, const Recipe& r);
QImage shifted(const QImage& source, const Recipe& r);
QString folder(const QString& root, const QString& path, const Recipe& r);
QString bakedUrl(const QString& root, const QString& src, const Recipe& r);
bool bake(const QString& root, const QString& src, const Recipe& r);
struct Pic { QString src; ThemeFormat::PictureMove move; };
QString showKey(const QString& src, const ThemeFormat::PictureMove& m);
void prune(const QString& root, qint64 budget);
constexpr qint64 kBudget = 256LL << 20;

}

class PictureBaker : public QObject {
    Q_OBJECT
public:
    explicit PictureBaker(QString root, QObject* parent = nullptr);
    ~PictureBaker() override;
    bool want(const QList<PictureBake::Pic>& pics, const ThemeFormat::Shift& s);
    bool want(const QStringList& srcs, const ThemeFormat::Shift& s);
    const QHash<QString, QString>& shown() const { return shown_; }
    bool busy() const { return running_; }
    void waitForIdle();
signals:
    void shownChanged();

private:
    struct Job { QList<PictureBake::Pic> pics; ThemeFormat::Shift shift; int gen = 0; };
    void start(const Job& job);
    void finished(const Job& job, const QHash<QString, QString>& map);
    QString root_;
    QHash<QString, QString> shown_;
    int wantGen_ = 0, shownGen_ = 0;
    bool running_ = false, pending_ = false;
    Job next_;
    QThreadPool pool_;
};
