#include <QtTest>
#include "NdjsonFramer.h"
#include "RpcClient.h"
#include "SidecarProcess.h"

class TestRpcClient : public QObject {
    Q_OBJECT

    static QList<QByteArray> frame(const QList<QByteArray>& reads) {
        NdjsonFramer f;
        QList<QByteArray> out;
        for (const QByteArray& r : reads) f.feed(r, [&](const QByteArray& l) { out << l; });
        return out;
    }

private slots:
    void linesSplitAcrossReadsArriveWhole() {
        QCOMPARE(frame({"{\"a\":", "1}\n{\"b\"", ":2}\n{\"c\""}),
                 (QList<QByteArray>{"{\"a\":1}", "{\"b\":2}"}));
    }
    void blankLinesAreDropped() {
        QCOMPARE(frame({"\n\n  \r\n{}\n\n"}), (QList<QByteArray>{"{}"}));
    }

    void anIdThatIsNotAnIntegerAnswersNoCall_data() {
        QTest::addColumn<QByteArray>("id");
        for (const char* id : {"1.5", "1e300", "-1e300", "9.3e18", "\"1\"", "true", "null", "[1]"})
            QTest::newRow(id) << QByteArray(id);
    }
    void anIdThatIsNotAnIntegerAnswersNoCall() {
        QFETCH(QByteArray, id);
        SidecarProcess proc;
        RpcClient rpc(&proc);
        RpcCall* c = rpc.call("x");
        int answered = 0;
        connect(c, &RpcCall::finished, this, [&] { ++answered; });
        connect(c, &RpcCall::failed, this, [&] { ++answered; });
        emit proc.lineReceived("{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":1}");
        QCOMPARE(answered, 0);
        QCOMPARE(rpc.inFlight(), 1);
        emit proc.lineReceived("{\"jsonrpc\":\"2.0\",\"id\":1.0,\"result\":1}");
        QCOMPARE(answered, 1);
        QCOMPARE(rpc.inFlight(), 0);
    }

    void anErrorsDataReachesFailed() {
        SidecarProcess proc;
        RpcClient rpc(&proc);
        RpcCall* c = rpc.call("x");
        QJsonValue got;
        connect(c, &RpcCall::failed, this, [&](int, const QString&, const QJsonValue& data) { got = data; });
        emit proc.lineReceived(R"({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"busy","data":{"code":"busy","browser":"","detail":""}}})");
        QCOMPARE(got.toObject().value("code").toString(), QString("busy"));
    }
    void aPreparedCallsErrorDataReachesFailed() {
        SidecarProcess proc;
        RpcClient rpc(&proc);
        RpcCall* c = rpc.callPrepared("x", {}, [](const QJsonValue&) { return std::shared_ptr<void>(); });
        QJsonValue got;
        bool failed = false;
        connect(c, &RpcCall::failed, this, [&](int, const QString&, const QJsonValue& data) { got = data; failed = true; });
        emit proc.lineReceived(R"({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"m","data":{"code":"save"}}})");
        QTRY_VERIFY(failed);
        QCOMPARE(got.toObject().value("code").toString(), QString("save"));
    }
    void anErrorWithoutDataHasNone() {
        SidecarProcess proc;
        RpcClient rpc(&proc);
        RpcCall* c = rpc.call("x");
        QJsonValue got = QJsonValue(1);
        connect(c, &RpcCall::failed, this, [&](int, const QString&, const QJsonValue& data) { got = data; });
        emit proc.lineReceived(R"({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"m"}})");
        QVERIFY(!got.isObject());
    }
};

QTEST_GUILESS_MAIN(TestRpcClient)
#include "tst_rpcclient.moc"
