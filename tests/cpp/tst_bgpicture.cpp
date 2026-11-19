#include <QtTest>
#include <QImage>
#include <QPainter>
#include <QQmlComponent>
#include <QQmlEngine>
#include "BackgroundItem.h"
#include "MeloEngineOnly.h"

// A visualizer background in the preview baker's engine draws a held stand-in
// for the audio, so its picture shows it; in melo's own engine it draws the
// live spectrum, and nothing without one.
class TestBgPicture : public QObject {
    Q_OBJECT
    QQmlEngine melo_, baker_;

    static int drawn(BackgroundItem* item) {
        QImage img(150, 84, QImage::Format_ARGB32_Premultiplied);
        img.fill(Qt::transparent);
        QPainter p(&img);
        item->paint(&p);
        p.end();
        int n = 0;
        for (int y = 0; y < img.height(); ++y)
            for (int x = 0; x < img.width(); ++x) if (qAlpha(img.pixel(x, y)) > 0) ++n;
        return n;
    }
    BackgroundItem* make(QQmlEngine* engine, const QString& type) {
        QQmlComponent c(engine);
        c.setData(QStringLiteral("import Melo 1.0\nBackgroundItem { width: 150; height: 84; config: ({ type: \"%1\" }) }").arg(type).toUtf8(), QUrl());
        auto* item = qobject_cast<BackgroundItem*>(c.create());
        if (!item) qWarning() << c.errorString();
        return item;
    }

private slots:
    void initTestCase() {
        qmlRegisterType<BackgroundItem>("Melo", 1, 0, "BackgroundItem");
        meloOwnEngine() = &melo_;
        meloSceneEngines().insert(&baker_);
    }
    void cleanupTestCase() {
        meloSceneEngines().remove(&baker_);
        meloOwnEngine() = nullptr;
    }

    void aVisualizerPictureShowsIt_data() {
        QTest::addColumn<QString>("type");
        QTest::newRow("bars") << "vis-bars";
        QTest::newRow("radial") << "vis-radial";
        QTest::newRow("oscilloscope") << "vis-oscilloscope";
    }
    void aVisualizerPictureShowsIt() {
        QFETCH(QString, type);
        std::unique_ptr<BackgroundItem> inBaker(make(&baker_, type));
        QVERIFY(inBaker);
        QVERIFY2(drawn(inBaker.get()) > 150, "the picture is empty");
        std::unique_ptr<BackgroundItem> inMelo(make(&melo_, type));
        QVERIFY(inMelo);
        QCOMPARE(drawn(inMelo.get()), 0);   // no spectrum here: the live path draws nothing
    }
};

int main(int argc, char** argv) {
    if (qEnvironmentVariableIsEmpty("QT_QPA_PLATFORM")) qputenv("QT_QPA_PLATFORM", "offscreen");
    QGuiApplication app(argc, argv);
    TestBgPicture t;
    return QTest::qExec(&t, argc, argv);
}
#include "tst_bgpicture.moc"
