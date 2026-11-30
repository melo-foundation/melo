#include <QtTest>
#include <QFile>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include <QTemporaryDir>
#include <gst/gst.h>
#include <memory>

#include "AudioEngine.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"

// YouTube Music's Up next chips: the real PlaybackCoordinator against a fake
// sidecar (tests/cpp/data) that answers suggestions, a chip's list and its
// next page by id. A chip other than All feeds autoplay until a new play.
class TestQueueChips : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QString log_;
    PcmQueue pcm_;
    std::unique_ptr<AudioEngine> engine_;
    std::unique_ptr<SidecarService> sidecar_;
    PlayerState state_;
    QueueModel queue_;
    SuggestionsModel suggestions_;
    std::unique_ptr<SettingsStore> settings_;
    std::unique_ptr<PlaybackCoordinator> coord_;

    QList<QJsonObject> requests(const QString& method) const {
        QList<QJsonObject> out;
        QFile f(log_);
        if (!f.open(QIODevice::ReadOnly)) return out;
        for (const QByteArray& l : f.readAll().split('\n')) {
            const QJsonObject o = QJsonDocument::fromJson(l).object();
            if (o["m"].toString() == method) out << o["p"].toObject();
        }
        return out;
    }
    QString autoplay() const { return suggestions_.autoplayTrack().id; }
    QStringList chipLabels() const {
        QStringList out;
        for (const auto& c : coord_->suggestionChips()) out << c.toMap()["label"].toString();
        return out;
    }
    void play(const QString& id) {
        coord_->playTrackData(QJsonObject{{"id", id}, {"title", id}, {"duration", 100.0}});
    }
    // the autoplay track plays, as at the end of a track
    void skip() { coord_->next(); }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        const QString bundle = QStringLiteral(MELO_FAKE_SIDECAR);
        QVERIFY(QFile::exists(bundle));
        log_ = dir_.filePath("requests.log");
        qputenv("MELO_SIDECAR", bundle.toLocal8Bit());
        qputenv("MELO_FAKE_LOG", log_.toLocal8Bit());
        qputenv("MELO_CONFIG_DIR", dir_.filePath("cfg").toLocal8Bit());
        qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);
        engine_ = std::make_unique<AudioEngine>(pcm_);
        sidecar_ = std::make_unique<SidecarService>();
        settings_ = std::make_unique<SettingsStore>(sidecar_.get());
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), sidecar_.get(), &state_,
                                                       &queue_, &suggestions_, settings_.get());
        sidecar_->start();
        QTRY_VERIFY_WITH_TIMEOUT(sidecar_->ready(), 10000);
        QTRY_VERIFY_WITH_TIMEOUT(settings_->loaded(), 5000);
    }
    void cleanupTestCase() { coord_.reset(); settings_.reset(); sidecar_.reset(); engine_.reset(); }

    void chipsComeWithTheSuggestions() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        QCOMPARE(chipLabels(), (QStringList{"All", "Discover", "Romance"}));
        QCOMPARE(coord_->suggestionChip(), 0);
        QCOMPARE(coord_->suggestionChipLoading(), -1);
    }

    void aChipSwapsTheListWithoutEmptyingIt() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        coord_->pickSuggestionChip(1);
        QCOMPARE(coord_->suggestionChip(), 1);
        QCOMPARE(coord_->suggestionChipLoading(), 1);
        QVERIFY(coord_->suggestionsLoading());
        QCOMPARE(suggestions_.count(), 4);   // the old rows stay while it loads
        QTRY_COMPARE(autoplay(), QString("RDATiXvseed_1"));
        QCOMPARE(coord_->suggestionChipLoading(), -1);
        const QJsonObject asked = requests("yt/getChipNext").last();
        QCOMPARE(asked["videoId"].toString(), QString("seed"));
        QCOMPARE(asked["playlistId"].toString(), QString("RDATiXvseed"));
        QCOMPARE(asked["params"].toString(), QString("P1"));
    }

    void aChosenChipFeedsAutoplayAsTracksAdvance() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        coord_->pickSuggestionChip(1);
        QTRY_COMPARE(autoplay(), QString("RDATiXvseed_1"));
        const int nextAsked = requests("yt/getNext").size();

        skip();
        QCOMPARE(state_.currentTrack().id, QString("RDATiXvseed_1"));
        QCOMPARE(autoplay(), QString("RDATiXvseed_2"));   // the chip's list, minus what played
        // the new track's /next is asked for its info, and its list is not taken
        QTRY_COMPARE(requests("yt/getNext").size(), nextAsked + 1);
        QTRY_COMPARE(state_.trackInfo()["published"].toString(), QString("info RDATiXvseed_1"));
        QCOMPARE(autoplay(), QString("RDATiXvseed_2"));
        QCOMPARE(coord_->suggestionChip(), 1);
        QCOMPARE(chipLabels(), (QStringList{"All", "Discover", "Romance"}));
        // three rows left is short: the list's next page is asked
        QTRY_COMPARE(suggestions_.count(), 6);
        QCOMPARE(requests("yt/nextContinuation").last()["token"].toString(), QString("ytm:RDATiXvseed"));

        skip();
        QCOMPARE(state_.currentTrack().id, QString("RDATiXvseed_2"));
        QCOMPARE(suggestions_.count(), 5);
        QCOMPARE(autoplay(), QString("RDATiXvseed_3"));
        QCOMPARE(suggestions_.at(4).id, QString("RDATiXvseed_7"));
    }

    void allBringsBackThePlayingTracksRadio() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        coord_->pickSuggestionChip(2);
        QTRY_COMPARE(autoplay(), QString("RDATiXrseed_1"));
        skip();
        QCOMPARE(state_.currentTrack().id, QString("RDATiXrseed_1"));
        coord_->pickSuggestionChip(0);
        QCOMPARE(coord_->suggestionChip(), 0);
        QCOMPARE(coord_->suggestionChipLoading(), 0);
        QTRY_COMPARE(autoplay(), QString("RDATiXrseed_1_r1"));
        QCOMPARE(coord_->suggestionChipLoading(), -1);
        // and with it the playing track's own chips
        QCOMPARE(requests("yt/getNext").last()["videoId"].toString(), QString("RDATiXrseed_1"));
        skip();
        QTRY_COMPARE(autoplay(), QString("RDATiXrseed_1_r1_r1"));
    }

    void aNewPlayGoesBackToAll() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        coord_->pickSuggestionChip(1);
        QTRY_COMPARE(autoplay(), QString("RDATiXvseed_1"));
        play("other");
        QCOMPARE(coord_->suggestionChip(), 0);
        QTRY_COMPARE(autoplay(), QString("other_r1"));
        QCOMPARE(coord_->suggestionChip(), 0);
    }

    void aNewPlayDropsAChipStillLoading() {
        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        coord_->pickSuggestionChip(1);
        play("other2");
        QTRY_COMPARE(autoplay(), QString("other2_r1"));
        QTest::qWait(200);
        QCOMPARE(autoplay(), QString("other2_r1"));
        QCOMPARE(coord_->suggestionChip(), 0);
    }

    void noChipsNoRow() {
        play("nochips1");
        QTRY_COMPARE(autoplay(), QString("nochips1_r1"));
        QVERIFY(coord_->suggestionChips().isEmpty());
        QCOMPARE(coord_->suggestionChip(), -1);
        coord_->pickSuggestionChip(0);   // nothing to pick
        QVERIFY(!coord_->suggestionsLoading());
    }

    // QueuePanel's row over the real coordinator: hidden with no chips, the
    // chosen chip active, the rows kept while a chip's list loads
    void theRowFollowsTheCoordinator() {
        QQmlEngine qml;
        qml.rootContext()->setContextProperty("Player", coord_.get());
        qml.rootContext()->setContextProperty("Suggestions", &suggestions_);
        qml.rootContext()->setContextProperty("Queue", &queue_);
        qml.rootContext()->setContextProperty("PlayerState", &state_);
        QQmlComponent c(&qml, QUrl::fromLocalFile(QStringLiteral(MELO_QML_DIR "/components/QueuePanel.qml")));
        // a window, so the Column lays out; declared before the panel so it outlives it
        QQuickWindow win;
        win.resize(320, 600);
        std::unique_ptr<QObject> panel(c.create());
        QVERIFY2(panel, qPrintable(c.errorString()));
        qobject_cast<QQuickItem*>(panel.get())->setParentItem(win.contentItem());
        qobject_cast<QQuickItem*>(panel.get())->setHeight(600);
        win.show();
        QQuickItem* bar = nullptr;
        for (auto* it : panel->findChildren<QQuickItem*>())
            if (it->property("themeScope").toString() == "queue.suggestions.chips") bar = it;
        QVERIFY(bar);
        const auto chips = [bar] {
            QList<QQuickItem*> out;
            // the visual tree: a Repeater's delegates are not the bar's QObject children
            std::function<void(QQuickItem*)> walk = [&](QQuickItem* it) {
                if (it->property("label").isValid() && it->property("loading").isValid()) out << it;
                for (auto* k : it->childItems()) walk(k);
            };
            walk(bar);
            std::sort(out.begin(), out.end(), [](QQuickItem* a, QQuickItem* b) { return a->x() < b->x(); });
            return out;
        };
        QQuickItem* list = nullptr;
        for (auto* it : panel->findChildren<QQuickItem*>())
            if (it->property("model").value<QObject*>() == &suggestions_) list = it;
        QVERIFY(list);

        play("nochips2");
        QTRY_COMPARE(autoplay(), QString("nochips2_r1"));
        QVERIFY(!bar->isVisible());

        play("seed");
        QTRY_COMPARE(autoplay(), QString("seed_r1"));
        QTRY_VERIFY(bar->isVisible());
        QTRY_COMPARE(chips().size(), 3);
        QCOMPARE(chips()[0]->property("label").toString(), QString("All"));
        QCOMPARE(chips()[2]->property("label").toString(), QString("Romance"));
        QVERIFY(chips()[0]->property("active").toBool());
        QTRY_VERIFY(list->y() >= bar->y() + bar->height());

        coord_->pickSuggestionChip(1);
        QVERIFY(chips()[1]->property("active").toBool());
        QVERIFY(chips()[1]->property("loading").toBool());
        QVERIFY(!chips()[0]->property("active").toBool());
        QCOMPARE(list->property("count").toInt(), 4);   // no blank while it loads
        QTRY_COMPARE(autoplay(), QString("RDATiXvseed_1"));
        QVERIFY(!chips()[1]->property("loading").toBool());
        QVERIFY(chips()[1]->property("active").toBool());
    }

    // The popup's queue loads its thumbnails while hidden, so the queue window
    // opens with them drawn; a panel that does not preload fetches none hidden
    void aHiddenPanelPreloadsItsThumbnails() {
        for (const bool preload : {false, true}) {
            QQmlEngine qml;
            SuggestionsModel sugg;
            QueueModel queue;
            qml.rootContext()->setContextProperty("Player", coord_.get());
            qml.rootContext()->setContextProperty("Suggestions", &sugg);
            qml.rootContext()->setContextProperty("Queue", &queue);
            qml.rootContext()->setContextProperty("PlayerState", &state_);
            QQmlComponent c(&qml, QUrl::fromLocalFile(QStringLiteral(MELO_QML_DIR "/components/QueuePanel.qml")));
            std::unique_ptr<QObject> panel(c.create());
            QVERIFY2(panel, qPrintable(c.errorString()));
            panel->setProperty("preload", preload);
            QQuickWindow win;
            win.resize(320, 400);
            QQuickItem hidden(win.contentItem());   // the closed window's, or the popup's when it is down
            hidden.setVisible(false);
            auto* item = qobject_cast<QQuickItem*>(panel.get());
            item->setParentItem(&hidden);
            item->setSize(QSizeF(320, 400));
            win.show();
            QList<Track> rows;
            for (int i = 0; i < 4; ++i) {
                const QString path = dir_.filePath(QStringLiteral("thumb%1.png").arg(i));
                QImage img(64, 36, QImage::Format_RGB32);
                img.fill(QColor::fromHsv(i * 60, 200, 200));
                QVERIFY(img.save(path));
                Track t;
                t.id = QStringLiteral("p%1").arg(i);
                t.title = t.id;
                t.thumbnail = QUrl::fromLocalFile(path).toString();
                rows << t;
            }
            sugg.set(rows.mid(1), rows[0]);
            const auto thumbs = [item] {
                QList<QQuickItem*> out;
                std::function<void(QQuickItem*)> walk = [&](QQuickItem* it) {
                    if (it->inherits("QQuickImage") && it->property("sourceSize").isValid()
                            && qFuzzyCompare(it->width(), 64.0)) out << it;
                    for (auto* k : it->childItems()) walk(k);
                };
                walk(item);
                return out;
            };
            QTRY_COMPARE(thumbs().size(), 4);
            const auto ready = [&] {
                int n = 0;
                for (auto* t : thumbs()) n += t->property("status").toInt() == 1;   // Image.Ready
                return n;
            };
            const auto settled = [&] {
                QVariant r;
                QMetaObject::invokeMethod(panel.get(), "settled", Q_RETURN_ARG(QVariant, r));
                return r.toBool();
            };
            if (!preload) {
                QTest::qWait(500);
                QCOMPARE(ready(), 0);
                continue;
            }
            QTRY_COMPARE(ready(), 4);
            QTRY_VERIFY(settled());   // the fade done too, before anything shows it
            for (auto* t : thumbs()) QCOMPARE(t->opacity(), 1.0);
        }
    }

    void dropThroughPromotesTheNextRow() {
        SuggestionsModel m;
        const auto mk = [](const QString& id) { Track t; t.id = id; return t; };
        m.set({mk("b"), mk("c"), mk("d")}, mk("a"));
        QVERIFY(!m.dropThrough("x"));
        QCOMPARE(m.count(), 4);
        QVERIFY(m.dropThrough("b"));
        QCOMPARE(m.count(), 2);
        QCOMPARE(m.autoplayTrack().id, QString("c"));
        QCOMPARE(m.data(m.index(0), SuggestionsModel::IsAutoplayRole).toBool(), true);
        QVERIFY(m.dropThrough("d"));
        QCOMPARE(m.count(), 0);
        QVERIFY(!m.autoplayTrack().isValid());
        m.append({mk("e"), mk("f")}, /*promote=*/true);
        QCOMPARE(m.autoplayTrack().id, QString("e"));
    }
};

QTEST_MAIN(TestQueueChips)
#include "tst_queuechips.moc"
