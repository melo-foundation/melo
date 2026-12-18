#include "MeloUiQueueView.h"
#include "QueueModel.h"
#include "SuggestionsModel.h"

#include <QAbstractItemModelTester>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QSignalSpy>
#include <QTest>

class Follower : public QObject {
    Q_OBJECT
public:
    enum Kind {
        Full,
        Structural,
    };

    Follower(QAbstractItemModel* m, Kind kind) : m_(m), kind_(kind) {
        connect(m_, &QAbstractItemModel::rowsInserted, this, &Follower::resync);
        connect(m_, &QAbstractItemModel::rowsRemoved, this, &Follower::resync);
        connect(m_, &QAbstractItemModel::rowsMoved, this, &Follower::resync);
        connect(m_, &QAbstractItemModel::modelReset, this, &Follower::resync);
        connect(m_, &QAbstractItemModel::layoutChanged, this, &Follower::resync);
        if (kind_ == Full)
            connect(m_, &QAbstractItemModel::dataChanged, this, &Follower::resync);
        resync();
    }

    QString joined() const { return snapshot.join(QLatin1Char(',')); }

private:
    void resync() {
        snapshot.clear();
        for (int i = 0; i < m_->rowCount(); ++i) {
            const QModelIndex ix = m_->index(i, 0);
            QString row = m_->data(ix, QueueModel::TitleRole).toString();
            if (kind_ == Full)
                row += (m_->data(ix, QueueModel::ActiveRole).toBool() ? "*" : "")
                       + QString(m_->data(ix, QueueModel::PlayedRole).toBool() ? "." : "");
            snapshot << row;
        }
    }

    QStringList snapshot;
    QAbstractItemModel* m_;
    Kind kind_;
};

class TstQueueView : public QObject {
    Q_OBJECT

private slots:
    void contentFidelity();
    void suggestionsFidelity();
    void unforwardedSignalsStayUnused();
    void writePathsStayClosed();
    void aPageReachesPluginsOnlyAsShared();

private:
    static Track track(int n) {
        Track t;
        t.id = QStringLiteral("id%1").arg(n);
        t.title = QStringLiteral("t%1").arg(n);
        t.channel = QStringLiteral("chan");
        t.duration = 60 + n;
        return t;
    }
    static QString dump(const QAbstractItemModel* m) {
        QStringList rows;
        for (int i = 0; i < m->rowCount(); ++i) {
            const QModelIndex ix = m->index(i, 0);
            rows << m->data(ix, QueueModel::TitleRole).toString()
                        + (m->data(ix, QueueModel::ActiveRole).toBool() ? "*" : "")
                        + (m->data(ix, QueueModel::PlayedRole).toBool() ? "." : "");
        }
        return rows.join(QLatin1Char(','));
    }
};

void TstQueueView::contentFidelity() {
    QueueModel src;
    MeloUiQueueView view(&src);
    QAbstractItemModelTester tester(&view, QAbstractItemModelTester::FailureReportingMode::Fatal);

    QCOMPARE(view.roleNames(), src.roleNames());
    QCOMPARE(view.rowCount(), 0);

    Follower follower(&view, Follower::Full);
    Follower structural(&view, Follower::Structural);
    auto titles = [](const QAbstractItemModel* m) {
        QStringList rows;
        for (int i = 0; i < m->rowCount(); ++i)
            rows << m->data(m->index(i, 0), QueueModel::TitleRole).toString();
        return rows.join(QLatin1Char(','));
    };
    auto same = [&](const char* what) {
        QVERIFY2(view.rowCount() == src.rowCount() && dump(&view) == dump(&src),
                 qPrintable(QStringLiteral("%1: mirror [%2] != source [%3]")
                                .arg(QString::fromUtf8(what), dump(&view), dump(&src))));
        QVERIFY2(follower.joined() == dump(&view),
                 qPrintable(QStringLiteral("%1: change not announced — follower [%2] != mirror [%3]")
                                .arg(QString::fromUtf8(what), follower.joined(), dump(&view))));
        QVERIFY2(structural.joined() == titles(&view),
                 qPrintable(QStringLiteral("%1: structural change not announced — [%2] != [%3]")
                                .arg(QString::fromUtf8(what), structural.joined(), titles(&view))));
    };

    for (int i = 0; i < 5; ++i) { src.append(track(i)); same("append"); }
    QCOMPARE(dump(&view), QStringLiteral("t0,t1,t2,t3,t4"));

    src.setCurrentIndex(2);          same("setCurrentIndex forward");
    QCOMPARE(dump(&view), QStringLiteral("t0.,t1.,t2*,t3,t4"));
    src.setCurrentIndex(0);          same("setCurrentIndex backward");
    QCOMPARE(dump(&view), QStringLiteral("t0*,t1,t2,t3,t4"));

    src.setCurrentIndex(2);
    src.insertNext(track(9));        same("insertNext");
    QCOMPARE(dump(&view), QStringLiteral("t0.,t1.,t2*,t9,t3,t4"));

    src.move(0, 3);                  same("move forward");
    src.move(3, 0);                  same("move backward");
    src.move(5, 1);                  same("move backward across current");

    src.removeAt(0);                 same("removeAt before current");
    src.removeAt(src.count() - 1);   same("removeAt after current");
    src.removeAt(src.currentIndex()); same("removeAt at current");

    src.setQueue({track(40), track(41), track(42), track(43), track(44), track(45)}, 1);
    same("setQueue before shuffle");
    QVERIFY2(src.currentIndex() + 1 < src.count() - 1,
             "shuffleUpcoming would bail out on this state — the case covers nothing");
    const QStringList beforeShuffle = titles(&view).split(QLatin1Char(','));
    src.shuffleUpcoming();           same("shuffleUpcoming");
    QCOMPARE(titles(&view).split(QLatin1Char(',')).mid(0, 2), beforeShuffle.mid(0, 2));
    QStringList shuffled = titles(&view).split(QLatin1Char(',')), original = beforeShuffle;
    shuffled.sort();
    original.sort();
    QCOMPARE(shuffled, original);

    src.setQueue({track(20), track(21), track(22)}, 1);
    same("setQueue");
    QCOMPARE(dump(&view), QStringLiteral("t20.,t21*,t22"));

    src.clear();                     same("clear");
    QCOMPARE(view.rowCount(), 0);

    for (int i = 0; i < 3; ++i) src.append(track(30 + i));
    same("refill after clear");
    QCOMPARE(dump(&view), QStringLiteral("t30,t31,t32"));

    src.setCurrentIndex(0);
    QSignalSpy srcData(&src, &QAbstractItemModel::dataChanged);
    QSignalSpy srcCurrent(&src, &QueueModel::currentIndexChanged);
    QSignalSpy viewData(&view, &QAbstractItemModel::dataChanged);
    src.setCurrentIndex(2);
    QVERIFY2(srcData.count() > srcCurrent.count(),
             qPrintable(QStringLiteral("source emitted %1 dataChanged for %2 currentIndexChanged — "
                                       "the mirror's own re-announcement now covers them all, so "
                                       "this case can no longer detect a dropped forward")
                            .arg(srcData.count())
                            .arg(srcCurrent.count())));
    QVERIFY2(viewData.count() >= srcData.count(),
             qPrintable(QStringLiteral("source emitted %1 dataChanged, mirror forwarded only %2")
                            .arg(srcData.count())
                            .arg(viewData.count())));
    same("dataChanged forward");
}

void TstQueueView::suggestionsFidelity() {
    SuggestionsModel src;
    MeloUiSuggestionsView view(&src);
    QAbstractItemModelTester tester(&view, QAbstractItemModelTester::FailureReportingMode::Fatal);
    Follower follower(&view, Follower::Full);

    Track autoplay = track(9);
    src.set({track(1), track(2)}, autoplay);
    QCOMPARE(view.rowCount(), 3);
    QCOMPARE(follower.joined(), QStringLiteral("t9,t1,t2"));
    QCOMPARE(view.data(view.index(0, 0), MeloUiSuggestionsView::TitleRole).toString(),
             QStringLiteral("t9"));
    QCOMPARE(view.data(view.index(1, 0), MeloUiSuggestionsView::ChannelRole).toString(),
             QStringLiteral("chan"));
    QVERIFY(view.data(view.index(0, 0), MeloUiSuggestionsView::IsAutoplayRole).toBool());
    QVERIFY(!view.data(view.index(1, 0), MeloUiSuggestionsView::IsAutoplayRole).toBool());
    QVERIFY(!view.data(view.index(0, 0), MeloUiSuggestionsView::ActiveRole).toBool());
    QVERIFY(!view.data(view.index(0, 0), MeloUiSuggestionsView::PlayedRole).toBool());
    QCOMPARE(view.roleNames().value(MeloUiSuggestionsView::ActiveRole), QByteArray("active"));
    QCOMPARE(view.roleNames().value(MeloUiSuggestionsView::PlayedRole), QByteArray("played"));

    src.set({track(4)}, Track{});
    QCOMPARE(view.rowCount(), 1);
    QCOMPARE(follower.joined(), QStringLiteral("t4"));
    src.clear();
    QCOMPARE(view.rowCount(), 0);
    QCOMPARE(follower.joined(), QString());
}

void TstQueueView::unforwardedSignalsStayUnused() {
    QueueModel src;
    MeloUiQueueView view(&src);

    QSignalSpy layout(&src, &QAbstractItemModel::layoutChanged);
    QSignalSpy layoutAbout(&src, &QAbstractItemModel::layoutAboutToBeChanged);
    QSignalSpy header(&src, &QAbstractItemModel::headerDataChanged);
    QSignalSpy colsIns(&src, &QAbstractItemModel::columnsInserted);
    QSignalSpy colsRem(&src, &QAbstractItemModel::columnsRemoved);
    QSignalSpy colsMoved(&src, &QAbstractItemModel::columnsMoved);

    for (int i = 0; i < 5; ++i) src.append(track(i));
    src.insertNext(track(9));
    src.setCurrentIndex(2);
    src.move(0, 3);
    src.move(3, 0);
    src.removeAt(0);
    src.shuffleUpcoming();
    src.setQueue({track(20), track(21)}, 0);
    src.clear();

    const char* msg = "QueueModel grew a signal MeloUiQueueView does not forward — "
                      "add the forward (and a fidelity case) before relaxing this";
    QVERIFY2(layout.isEmpty(), msg);
    QVERIFY2(layoutAbout.isEmpty(), msg);
    QVERIFY2(header.isEmpty(), msg);
    QVERIFY2(colsIns.isEmpty(), msg);
    QVERIFY2(colsRem.isEmpty(), msg);
    QVERIFY2(colsMoved.isEmpty(), msg);

    QCOMPARE(view.rowCount(), src.rowCount());
}

void TstQueueView::writePathsStayClosed() {
    QueueModel src;
    for (int i = 0; i < 5; ++i) src.append(track(i));
    MeloUiQueueView view(&src);

    QQmlEngine engine;
    engine.rootContext()->setContextProperty(QStringLiteral("M"), &view);

    QQmlComponent component(&engine);
    component.setData(R"(
import QtQml
QtObject {
    // Routes back to the source, and QueueModel's own mutators. All must be
    // absent: a proxy would expose sourceModel and mapToSource, and the raw
    // model would expose the mutators.
    property string absent: {
        var names = ['sourceModel', 'mapToSource', 'mapFromSource', 'mapSelectionToSource',
                     'mapSelectionFromSource', 'clear', 'removeAt', 'move', 'append',
                     'insertNext', 'shuffleUpcoming', 'setQueue', 'setCurrentIndex', 'tracks'];
        var out = [];
        for (var i = 0; i < names.length; ++i)
            if (typeof M[names[i]] !== 'undefined') out.push(names[i]);
        return out.join(',');
    }
    // An index must belong to the mirror, never to QueueModel: the QML value
    // type for QModelIndex exposes the model that created it.
    property bool indexIsOurs: M.index(0, 0).model === M
    property string indexModelMutator: typeof M.index(0, 0).model.clear
    property var rootParentModel: M.index(0, 0).parent.model
    // Inherited QAbstractItemModel invokables. Reachable, and that is fine as
    // long as none of them writes.
    property string writeAttempts: [
        'setData=' + M.setData(M.index(0, 0), 'x', 258),
        'removeRows=' + M.removeRows(0, 1),
        'insertRows=' + M.insertRows(0, 1),
        'removeColumns=' + M.removeColumns(0, 1),
        'insertColumns=' + M.insertColumns(0, 1),
        'moveRows=' + M.moveRows(M.index(0, 0).parent, 0, 1, M.index(0, 0).parent, 3)
    ].join(' ')
    property string noOps: {
        M.sort(0); M.revert(); M.fetchMore(M.index(0, 0).parent);
        return 'submit=' + M.submit();
    }
    // Reads keep working.
    property int rows: M.rowCount()
    property int cols: M.columnCount()
    property string title2: M.data(M.index(2, 0), 258)
    property bool hasRow4: M.hasIndex(4, 0)
}
)", QUrl(QStringLiteral("qrc:/tst_queueview.qml")));

    QScopedPointer<QObject> root(component.create());
    QVERIFY2(!root.isNull(), qPrintable(component.errorString()));

    QCOMPARE(root->property("absent").toString(), QString());
    QVERIFY2(root->property("indexIsOurs").toBool(), "an index escaped belonging to QueueModel");
    QCOMPARE(root->property("indexModelMutator").toString(), QStringLiteral("undefined"));
    QVERIFY2(root->property("rootParentModel").isNull(), "the root parent index named a model");
    QCOMPARE(root->property("writeAttempts").toString(),
             QStringLiteral("setData=false removeRows=false insertRows=false "
                            "removeColumns=false insertColumns=false moveRows=false"));
    QCOMPARE(root->property("noOps").toString(), QStringLiteral("submit=true"));

    QCOMPARE(root->property("rows").toInt(), 5);
    QCOMPARE(root->property("cols").toInt(), 1);
    QCOMPARE(root->property("title2").toString(), QStringLiteral("t2"));
    QVERIFY(root->property("hasRow4").toBool());

    QCOMPARE(src.count(), 5);
    QCOMPARE(dump(&view), QStringLiteral("t0,t1,t2,t3,t4"));
    QCOMPARE(dump(&view), dump(&src));
}

void TstQueueView::aPageReachesPluginsOnlyAsShared() {
    QueueModel src;
    MeloUiQueueView view(&src);
    view.setOnServer([](const QString& url) { return url.startsWith(QLatin1String("https://music.example.com/")); });
    const auto page = [](const QString& url, bool priv = false) {
        Track t; t.id = url; t.source = QStringLiteral("srv"); t.pageUrl = url; t.privateLink = priv;
        return t;
    };
    src.setQueue({page("https://soundcloud.com/a/b?in=x#t=1"), page("https://soundcloud.com/a/b", true),
                  page("https://soundcloud.com/a/b/s-Tok_3n"), page("https://music.example.com/s/1"),
                  page("https://me:pw@cdn.example.com/x"), page("")}, 0);
    QStringList got;
    for (int i = 0; i < view.rowCount(); ++i) got << view.data(view.index(i), QueueModel::PageUrlRole).toString();
    QCOMPARE(got, QStringList({"https://soundcloud.com/a/b", "", "", "", "https://cdn.example.com/x", ""}));
    QCOMPARE(src.data(src.index(0), QueueModel::PageUrlRole).toString(), QString("https://soundcloud.com/a/b?in=x#t=1"));
}

QTEST_GUILESS_MAIN(TstQueueView)
#include "tst_queueview.moc"
