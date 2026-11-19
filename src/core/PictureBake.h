#pragma once

#include "ThemeFormat.h"

#include <QHash>
#include <QImage>
#include <QObject>
#include <QString>
#include <QStringList>
#include <QThreadPool>

// A theme's pictures under the All colours shift: copies in the cache, one
// folder per picture and shift, holding `<name>.png` and `<name>@2x.png` as
// the source has them. The theme's own files are never written.
namespace PictureBake {

QString cacheRoot();
// one source pixel under the shift, the colour maths of ThemeFormat::shiftColour
QRgb shiftPixel(QRgb argb, const ThemeFormat::Shift& s);
QImage shifted(const QImage& source, const ThemeFormat::Shift& s);
// the folder for `path` (a local 1x name) under `s`; it names the source's size
// and time, so an edited picture bakes again
QString folder(const QString& root, const QString& path, const ThemeFormat::Shift& s);
// the URL a layer takes once baked: the copy, or `src` itself for a picture
// that stays as it is (an SVG, an animation, a missing file); empty while unbaked
QString bakedUrl(const QString& root, const QString& src, const ThemeFormat::Shift& s);
// writes the folder; false when it could not
bool bake(const QString& root, const QString& src, const ThemeFormat::Shift& s);
// oldest folders removed until the rest fit in `budget` bytes
void prune(const QString& root, qint64 budget);
constexpr qint64 kBudget = 256LL << 20;

}   // namespace PictureBake

// Swaps a whole set of pictures at once: what is shown stays until every
// picture of the latest shift is baked; a bake asked for earlier never
// replaces a later one.
class PictureBaker : public QObject {
    Q_OBJECT
public:
    explicit PictureBaker(QString root, QObject* parent = nullptr);
    ~PictureBaker() override;
    // the pictures to show for `srcs` under `s`: true when what is shown changed
    bool want(const QStringList& srcs, const ThemeFormat::Shift& s);
    const QHash<QString, QString>& shown() const { return shown_; }
    bool busy() const { return running_; }
    void waitForIdle();
signals:
    void shownChanged();

private:
    struct Job { QStringList srcs; ThemeFormat::Shift shift; int gen = 0; };
    void start(const Job& job);
    void finished(const Job& job, const QHash<QString, QString>& map);
    QString root_;
    QHash<QString, QString> shown_;
    int wantGen_ = 0, shownGen_ = 0;
    bool running_ = false, pending_ = false;
    Job next_;
    QThreadPool pool_;
};
