#include <QtTest>
#include "NdjsonFramer.h"
#include "RpcClient.h"
#include "SidecarProcess.h"

// The sidecar's stdout: lines framed across reads, and replies matched to calls
// by the integer id each call sent.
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

    // From the fuzzer: an id that is not a whole qint64 converted with a cast,
    // undefined behaviour for 1e300, and 1.5 answered call 1.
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
};

QTEST_GUILESS_MAIN(TestRpcClient)
#include "tst_rpcclient.moc"
