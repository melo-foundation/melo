#pragma once

#include "ThemeFormat.h"

#include <QHash>
#include <QImage>
#include <QObject>
#include <QString>
#include <QStringList>
#include <QThreadPool>

// A theme's pictures recoloured: copies in the cache, one folder per picture
// and recipe, holding `<name>.png` and `<name>@2x.png` as the source has them.
// The theme's own files are never written.
namespace PictureBake {

// what a picture is drawn under: its layer's move, then the All colours shift
struct Recipe {
    ThemeFormat::PictureMove move;
    ThemeFormat::Shift shift;
    Recipe() = default;
    Recipe(const ThemeFormat::Shift& s) : shift(s) {}
    Recipe(const ThemeFormat::PictureMove& m, const ThemeFormat::Shift& s) : move(m), shift(s) {}
    bool none() const { return move.none() && shift.none(); }
};

QString cacheRoot();
// one source pixel under the shift, the colour maths of ThemeFormat::shiftColour
QRgb shiftPixel(QRgb argb, const ThemeFormat::Shift& s);
QRgb recolourPixel(QRgb argb, const Recipe& r);
QImage shifted(const QImage& source, const Recipe& r);
// the folder for `path` (a local 1x name) under `r`; it names the source's size
// and time, so an edited picture bakes again
QString folder(const QString& root, const QString& path, const Recipe& r);
// the URL a layer takes once baked: the copy, or `src` itself for a picture
// that stays as it is (an SVG, an animation, a missing file); empty while unbaked
QString bakedUrl(const QString& root, const QString& src, const Recipe& r);
// writes the folder; false when it could not
bool bake(const QString& root, const QString& src, const Recipe& r);
// a picture to show, with its layer's move
struct Pic { QString src; ThemeFormat::PictureMove move; };
// what shown() is keyed by: the source, and the move when there is one
QString showKey(const QString& src, const ThemeFormat::PictureMove& m);
// oldest folders removed until the rest fit in `budget` bytes
void prune(const QString& root, qint64 budget);
constexpr qint64 kBudget = 256LL << 20;

}   // namespace PictureBake

// Swaps a whole set of pictures at once: what is shown stays until every
// picture of the latest ask is baked; a bake asked for earlier never
// replaces a later one.
class PictureBaker : public QObject {
    Q_OBJECT
public:
    explicit PictureBaker(QString root, QObject* parent = nullptr);
    ~PictureBaker() override;
    // the pictures to show for `pics` under `s`: true when what is shown changed.
    // shown() maps showKey(src, move) to the copy.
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
