#include <QtTest>
#include <QJSEngine>
#include <QJsonObject>
#include <QJsonValue>
#include <QQmlContext>
#include <QQmlExpression>
#include <QQmlEngine>
#include "jsvalue.h"
#include "Track.h"

class TrackHolder : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariant currentTrack READ currentTrack CONSTANT)
public:
    Track track;
    QVariant currentTrack() const { return QVariant::fromValue(track); }
};
class RpcSink : public QObject {
    Q_OBJECT
public:
    QVariantMap params;
    QVariantMap played;
    Q_INVOKABLE void rpc(const QString&, const QVariantMap& p) { params = p; }
    Q_INVOKABLE void playFrom(const QVariantMap& t, const QString&) { played = t; }
};

class TestJsBoundary : public QObject {
    Q_OBJECT

    QVariant pickerValue() {
        QJSValue o = eng_.newObject();
        o.setProperty("colour", "#123456");
        o.setProperty("blend", "multiply");
        o.setProperty("source", "adaptive");
        QJSValue a = eng_.newObject();
        a.setProperty("hue", 0.25);
        a.setProperty("lum", -0.6);
        a.setProperty("sat", 0.4);
        a.setProperty("opacity", 0.9);
        o.setProperty("amounts", a);
        return QVariant::fromValue(o);
    }
    QJSEngine eng_;

private slots:
    void theTrapIsReal() {
        const QVariant raw = pickerValue();
        QVERIFY2(raw.canConvert<QJSValue>(), "a JS object arrives wrapped");
        QVERIFY2(QJsonValue::fromVariant(raw).isNull(),
                 "fromVariant no longer nulls a QJSValue — unwrapJs may be droppable");
    }

    void unwrappingIsWhatMakesItAnObject() {
        const QJsonValue v = QJsonValue::fromVariant(unwrapJs(pickerValue()));
        QVERIFY2(v.isObject(), "unwrapped, it is an object");
        const QJsonObject o = v.toObject();
        QCOMPARE(o["colour"].toString(), QStringLiteral("#123456"));
        QCOMPARE(o["blend"].toString(), QStringLiteral("multiply"));
        QCOMPARE(o["source"].toString(), QStringLiteral("adaptive"));
        QCOMPARE(o["amounts"].toObject()["lum"].toDouble(), -0.6);
    }

    void aPickerEntrySurvivesTheWholeWrite() {
        const QJsonValue stored = QJsonValue::fromVariant(unwrapJs(pickerValue()));
        QVERIFY(stored.isObject());
        QCOMPARE(stored.toObject()["source"].toString(), QStringLiteral("adaptive"));
        QCOMPARE(stored.toObject()["amounts"].toObject()["opacity"].toDouble(), 0.9);
    }

    void aPlainColourStaysAString() {
        const QJSValue s = eng_.toScriptValue(QStringLiteral("#e0e0e0"));
        const QJsonValue v = QJsonValue::fromVariant(unwrapJs(QVariant::fromValue(s)));
        QVERIFY(v.isString());
        QCOMPARE(v.toString(), QStringLiteral("#e0e0e0"));
    }

    void aPlayingTrackReachesTheSidecar() {
        TrackHolder state;
        state.track = Track::fromJson(QJsonObject{{"id", "H7PR6K7xff0"}, {"title", "T"}, {"channel", "C"},
                                                  {"duration", 175}, {"songId", "song-1"}});
        RpcSink sidecar;
        QQmlEngine qml;
        qml.rootContext()->setContextProperty("PlayerState", &state);
        qml.rootContext()->setContextProperty("sidecar", &sidecar);
        QQmlExpression call(qml.rootContext(), nullptr,
                            QStringLiteral("sidecar.rpc(\"song/copies\", { track: PlayerState.currentTrack })"));
        call.evaluate();
        QVERIFY(!call.hasError());
        const QJsonObject track = rpcParams(sidecar.params).value("track").toObject();
        QCOMPARE(track.value("id").toString(), QStringLiteral("H7PR6K7xff0"));
        QCOMPARE(track.value("title").toString(), QStringLiteral("T"));
        QCOMPARE(track.value("duration").toDouble(), 175.0);
        QCOMPARE(track.value("songId").toString(), QStringLiteral("song-1"));
        QVERIFY(QJsonValue::fromVariant(sidecar.params.value("track")).isNull());

        QQmlExpression play(qml.rootContext(), nullptr,
                            QStringLiteral("sidecar.playFrom(PlayerState.currentTrack, \"youtube:H7PR6K7xff0\")"));
        play.evaluate();
        QVERIFY(!play.hasError());
        QCOMPARE(QJsonObject::fromVariantMap(sidecar.played).value("id").toString(), QStringLiteral("H7PR6K7xff0"));
    }

    void anRpcAnswersListsAreArrays() {
        const QJsonObject result{{"copies", QJsonArray{QJsonObject{{"key", "youtube:a"}, {"artists", QJsonArray{"A"}}}}}};
        QJSEngine e;
        e.globalObject().setProperty("seq", e.toScriptValue(QVariantMap{{"ok", true}, {"result", result.toVariantMap()}}));
        QVERIFY2(!e.evaluate("Array.isArray(seq.result.copies)").toBool(), "the trap: a QVariantList is a sequence");
        e.globalObject().setProperty("r", rpcAnswer(&e, QJsonObject{{"ok", true}, {"result", result}}));
        QVERIFY(e.evaluate("r.ok === true").toBool());
        QVERIFY(e.evaluate("Array.isArray(r.result.copies) && Array.isArray(r.result.copies[0].artists)").toBool());
        QCOMPARE(e.evaluate("r.result.copies[0].key").toString(), QStringLiteral("youtube:a"));
        QCOMPARE(e.evaluate("[].concat(r.result.copies).length").toInt(), 1);
    }

    void aViewTrackReachesTheSidecar() {
        RpcSink sidecar;
        QQmlEngine qml;
        qml.rootContext()->setContextProperty("sidecar", &sidecar);
        QQmlExpression call(qml.rootContext(), nullptr, QStringLiteral(
            "sidecar.rpc(\"song/copies\", { track: { id: \"abc\", artists: [\"A\", \"B\"], duration: 3 }, exclude: [\"x\"] })"));
        call.evaluate();
        QVERIFY(!call.hasError());
        const QJsonObject p = rpcParams(sidecar.params);
        QCOMPARE(p.value("track").toObject().value("id").toString(), QStringLiteral("abc"));
        QCOMPARE(p.value("track").toObject().value("artists").toArray(), QJsonArray({"A", "B"}));
        QCOMPARE(p.value("track").toObject().value("duration").toDouble(), 3.0);
        QCOMPARE(p.value("exclude").toArray(), QJsonArray({"x"}));
    }
};

QTEST_MAIN(TestJsBoundary)
#include "tst_jsboundary.moc"
