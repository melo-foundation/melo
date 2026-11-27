#include <QtTest>
#include <QNetworkProxyFactory>
#include "../../src/core/ProxyEnv.h"

// Thumbnails and other Qt-side fetches go through a proxy set in either case.
class TstProxyEnv : public QObject {
    Q_OBJECT
    static QNetworkProxy proxyFor(const char* url) {
        return QNetworkProxyFactory::systemProxyForQuery(QNetworkProxyQuery(QUrl(url))).value(0);
    }
private slots:
    void initTestCase() {
#ifdef Q_OS_WIN
        // Qt on Windows takes WinHTTP's proxy, not the environment's
        QSKIP("Qt on Windows takes the WinHTTP proxy");
#endif
    }
    void init() {
        for (const char* k : { "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy" })
            qunsetenv(k);
    }
    void anUppercaseProxyReachesQt() {
#ifdef Q_OS_WIN
        QSKIP("Qt takes the proxy from Windows' settings there, not from the environment");
#endif
        qputenv("HTTPS_PROXY", "http://127.0.0.1:9");
        meloMirrorProxyEnv();
        const QNetworkProxy p = proxyFor("https://i.ytimg.com/vi/x/hqdefault.jpg");
        QCOMPARE(p.type(), QNetworkProxy::HttpProxy);
        QCOMPARE(p.port(), quint16(9));
    }
    void aLowercaseProxyWins() {
#ifdef Q_OS_WIN
        QSKIP("Qt takes the proxy from Windows' settings there, not from the environment");
#endif
        qputenv("HTTPS_PROXY", "http://127.0.0.1:9");
        qputenv("https_proxy", "http://127.0.0.1:10");
        meloMirrorProxyEnv();
        QCOMPARE(proxyFor("https://i.ytimg.com/").port(), quint16(10));
    }
    void noProxyIsMirroredToo() {
        qputenv("HTTPS_PROXY", "http://127.0.0.1:9");
        qputenv("NO_PROXY", "i.ytimg.com");
        meloMirrorProxyEnv();
        QCOMPARE(proxyFor("https://i.ytimg.com/").type(), QNetworkProxy::NoProxy);
    }
    void noProxySetMeansNone() {
        meloMirrorProxyEnv();
        QCOMPARE(proxyFor("https://i.ytimg.com/").type(), QNetworkProxy::NoProxy);
    }
};

QTEST_MAIN(TstProxyEnv)
#include "tst_proxyenv.moc"
