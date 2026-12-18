#pragma once
#include "MeloEngineOnly.h"
#include "VideoFrameSource.h"
#include "MediaFilter.h"
#include <QDeadlineTimer>
#include <QList>
#include <QQuickItem>
#include <QTimer>

class VideoSurface : public QQuickItem {
    Q_OBJECT
    Q_PROPERTY(bool running READ running WRITE setRunning NOTIFY runningChanged)
    Q_PROPERTY(bool frozen READ frozen WRITE setFrozen NOTIFY frozenChanged)
    Q_PROPERTY(bool hasFrame READ hasFrame NOTIFY hasFrameChanged)
    Q_PROPERTY(QString fit READ fit WRITE setFit NOTIFY fitChanged)
    Q_PROPERTY(qreal fillMix READ fillMix WRITE setFillMix NOTIFY fillMixChanged)
    Q_PROPERTY(QRectF contentRect READ contentRect NOTIFY contentRectChanged)
    Q_PROPERTY(QString filter READ filter WRITE setFilter NOTIFY filterChanged)
public:
    VideoSurface();
    ~VideoSurface() override;
    void componentComplete() override {
        QQuickItem::componentComplete();
        meloEngineOwns(this, "VideoSurface");
    }
    static void setSource(VideoFrameSource* s) { s_source = s; }
    static void notifyTrackChange();
    static void notifySeek();
    double shownPts() const { return view_.main ? view_.main->pts : -1; }
#ifdef MELO_VIDEOSURFACE_TEST
    static int paintCount;
#endif

    bool running() const { return running_; }
    void setRunning(bool on);
    bool frozen() const { return frozen_; }
    void setFrozen(bool on);
    bool hasFrame() const { return hasFrame_; }
    QString fit() const { return fit_; }
    void setFit(const QString& fit);
    qreal fillMix() const { return fillMix_; }
    void setFillMix(qreal mix);
    QRectF contentRect() const { return contentRect_; }
    QString filter() const { return filter_; }
    void setFilter(const QString& code);
    Q_INVOKABLE QString snapshot(const QString& name) const;

signals:
    void runningChanged();
    void frozenChanged();
    void hasFrameChanged();
    void fitChanged();
    void fillMixChanged();
    void contentRectChanged();
    void filterChanged();

protected:
    QSGNode* updatePaintNode(QSGNode* old, UpdatePaintNodeData*) override;
    void itemChange(ItemChange change, const ItemChangeData& value) override;
    void geometryChange(const QRectF& newGeometry, const QRectF& oldGeometry) override;

private:
    void retick();
    void fetch();
    void dropPicture();
    static VideoFrameSource* s_source;
    static QList<VideoSurface*> s_live;
    QTimer tick_;
    bool running_ = false;
    bool frozen_ = false;
    QDeadlineTimer thaw_;
    bool thawed() const { return frozen_ && !thaw_.hasExpired(); }
    bool hasFrame_ = false;
    bool dropNode_ = false;
    QString fit_ = QStringLiteral("fill");
    qreal fillMix_ = 0;
    QRectF contentRect_;
    QString filter_;
    std::vector<mediafilter::Layer> filterLayers_;
    void setContentRect(const QRectF& r);
    VideoView view_;
    VideoView pending_;
    bool planar_ = false;
    QQuickWindow* planarWindow_ = nullptr;
};
