#include <QtTest>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include "BarButtons.h"

class TstBarButtons : public QObject {
    Q_OBJECT
    static QByteArray read(const QString& rel) {
        QFile f(QStringLiteral(MELO_SOURCE_DIR "/") + rel);
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
    }
    static QStringList builtinGlyphs() {
        const QString qml = QString::fromUtf8(read(QStringLiteral("src/qml/style/Theme.qml")));
        const auto m = QRegularExpression(QStringLiteral("property var buttonIds: \\[([^\\]]*)\\]")).match(qml);
        QStringList out;
        for (const QString& part : m.captured(1).split(',', Qt::SkipEmptyParts)) {
            const QString id = part.trimmed().remove('"');
            if (id == QLatin1String("library")) out << QStringLiteral("plus") << QStringLiteral("check");
            else if (id == QLatin1String("repeat")) out << id << QStringLiteral("repeatOne");
            else if (id == QLatin1String("volume")) out << id << QStringLiteral("volumeMute");
            else out << id;
        }
        return out;
    }
    static QVariantMap btn(const QString& plugin, const QString& id,
                           const QString& bar, const QString& label) {
        return {{QStringLiteral("pluginId"), plugin}, {QStringLiteral("id"), id},
                {QStringLiteral("bar"), bar},        {QStringLiteral("label"), label},
                {QStringLiteral("command"), QStringLiteral("cmd")},
                {QStringLiteral("icon"), QStringLiteral("/plugins/") + plugin + "/i.png"}};
    }
    static QVariantList three() {
        return {btn(QStringLiteral("winamp"), QStringLiteral("group"),
                    QStringLiteral("player"), QStringLiteral("Winamp")),
                btn(QStringLiteral("winamp"), QStringLiteral("eq"),
                    QStringLiteral("player"), QStringLiteral("EQ")),
                btn(QStringLiteral("other"), QStringLiteral("pin"),
                    QStringLiteral("title"), QStringLiteral("Pin"))};
    }
private slots:
    void emptyUntilAPluginOffersOne() {
        BarButtons b;
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 0);
        QCOMPARE(b.all().size(), 0);
    }
    void eachBarGetsItsOwn() {
        BarButtons b;
        b.setButtons(three());
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 2);
        QCOMPARE(b.forBar(QStringLiteral("title")).size(), 1);
        QCOMPARE(b.forBar(QStringLiteral("sidebar")).size(), 0);
    }
    void declarationOrderIsKept() {
        BarButtons b;
        b.setButtons(three());
        const QVariantList player = b.forBar(QStringLiteral("player"));
        QCOMPARE(player.at(0).toMap().value(QStringLiteral("id")).toString(),
                 QStringLiteral("group"));
        QCOMPARE(player.at(1).toMap().value(QStringLiteral("id")).toString(),
                 QStringLiteral("eq"));
    }
    void asManyAsAreOffered() {
        BarButtons b;
        QVariantList many;
        for (int i = 0; i < 20; ++i)
            many << btn(QStringLiteral("winamp"), QStringLiteral("b%1").arg(i),
                        QStringLiteral("player"), QStringLiteral("B"));
        b.setButtons(many);
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 20);
    }
    void hidingTakesItOutOfTheBarAndNotTheList() {
        BarButtons b;
        b.setButtons(three());
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), true);
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 1);
        QCOMPARE(b.all().size(), 3);
        QVERIFY(b.isHidden(QStringLiteral("winamp"), QStringLiteral("eq")));
        QVERIFY(!b.isHidden(QStringLiteral("winamp"), QStringLiteral("group")));
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), false);
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 2);
    }
    void hidingIsPerPlugin() {
        BarButtons b;
        b.setButtons({btn(QStringLiteral("a"), QStringLiteral("x"),
                          QStringLiteral("player"), QStringLiteral("A")),
                      btn(QStringLiteral("b"), QStringLiteral("x"),
                          QStringLiteral("player"), QStringLiteral("B"))});
        b.setHidden(QStringLiteral("a"), QStringLiteral("x"), true);
        const QVariantList left = b.forBar(QStringLiteral("player"));
        QCOMPARE(left.size(), 1);
        QCOMPARE(left.at(0).toMap().value(QStringLiteral("pluginId")).toString(),
                 QStringLiteral("b"));
    }
    void hideSurvivesTheButtonGoingAway() {
        BarButtons b;
        b.setButtons(three());
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), true);
        b.setButtons({});
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 0);
        b.setButtons(three());
        QCOMPARE(b.forBar(QStringLiteral("player")).size(), 1);
    }
    void everyBuiltInButtonHasItsGlyphs() {
        const QStringList ids = builtinGlyphs();
        QVERIFY(ids.contains(QStringLiteral("channel")));
        QVERIFY(ids.contains(QStringLiteral("subscribe")));
        QVERIFY(ids.contains(QStringLiteral("repeatOne")));
        const QString theme = QString::fromUtf8(read(QStringLiteral("src/qml/style/Theme.qml")));
        for (const QString& id : ids)
            QVERIFY2(theme.contains(QRegularExpression(QStringLiteral("\\n\\s*") + id + QStringLiteral(":\\s*\\{"))),
                     qPrintable(id));
        if (!QFile::exists(QStringLiteral(MELO_SOURCE_DIR "/resources/themes/translucent-aqua.json")))
            QSKIP("no resources/themes");
        const QJsonObject aqua = QJsonDocument::fromJson(
            read(QStringLiteral("resources/themes/translucent-aqua.json"))).object();
        const QJsonObject pixel = aqua.value(QStringLiteral("settings")).toObject()
                                      .value(QStringLiteral("glyphs")).toObject();
        QVERIFY(!pixel.isEmpty());
        for (const QString& id : ids) QVERIFY2(pixel.contains(id), qPrintable(id));
    }
    void changedFiresForBothHalves() {
        BarButtons b;
        QSignalSpy spy(&b, &BarButtons::changed);
        b.setButtons(three());
        QCOMPARE(spy.count(), 1);
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), true);
        QCOMPARE(spy.count(), 2);
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), true);
        QCOMPARE(spy.count(), 2);
    }
    void hiddenSetRoundTrips() {
        BarButtons b;
        b.setButtons(three());
        b.setHidden(QStringLiteral("winamp"), QStringLiteral("eq"), true);
        const QStringList saved = b.hiddenKeys();
        BarButtons c;
        c.setButtons(three());
        c.setHiddenKeys(saved);
        QCOMPARE(c.forBar(QStringLiteral("player")).size(), 1);
        QVERIFY(c.isHidden(QStringLiteral("winamp"), QStringLiteral("eq")));
    }
};

QTEST_APPLESS_MAIN(TstBarButtons)
#include "tst_barbuttons.moc"
