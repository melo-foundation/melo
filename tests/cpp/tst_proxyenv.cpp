#include <QtTest>
#include <QNetworkProxyFactory>
#include "../../src/core/ProxyEnv.h"
#include "../../src/core/NetProxy.h"

class TstProxyEnv : public QObject {
    Q_OBJECT
    static QNetworkProxy proxyFor(const char* url) {
        return QNetworkProxyFactory::systemProxyForQuery(QNetworkProxyQuery(QUrl(url))).value(0);
    }
private slots:
    void initTestCase() {
#ifdef Q_OS_WIN
        QSKIP("Qt on Windows takes the WinHTTP proxy");
#endif
    }
    void init() {
        for (const char* k : { "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "ALL_PROXY", "all_proxy" })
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
    void loopbackJoinsNoProxy() {
        qputenv("HTTPS_PROXY", "http://127.0.0.1:9");
        meloMirrorProxyEnv();
        QVERIFY(qgetenv("no_proxy").split(',').contains("127.0.0.1"));
        QVERIFY(qgetenv("NO_PROXY").split(',').contains("localhost"));
    }

    void winInetOneAddressIsEveryScheme() {
        const MeloProxyPlan p = meloParseWinInetProxy(QStringLiteral("127.0.0.1:10809"), QStringLiteral("localhost;127.*;<local>"));
        QCOMPARE(p.http, QStringLiteral("http://127.0.0.1:10809"));
        QCOMPARE(p.https, QStringLiteral("http://127.0.0.1:10809"));
        QVERIFY(p.socks.isEmpty());
        QCOMPARE(meloProxyFor(QUrl("https://i.ytimg.com/vi/x/hq.jpg"), p), QStringLiteral("http://127.0.0.1:10809"));
        QCOMPARE(meloProxyFor(QUrl("http://127.0.0.1:45000/s/1"), p), QString());
        QCOMPARE(meloProxyFor(QUrl("http://nas/"), p), QString());
    }
    void winInetPerScheme() {
        const MeloProxyPlan p = meloParseWinInetProxy(
            QStringLiteral("http=127.0.0.1:10809;https=127.0.0.1:10810;ftp=x:1;socks=127.0.0.1:10808"), QString());
        QCOMPARE(p.http, QStringLiteral("http://127.0.0.1:10809"));
        QCOMPARE(p.https, QStringLiteral("http://127.0.0.1:10810"));
        QCOMPARE(p.socks, QStringLiteral("socks5://127.0.0.1:10808"));
    }
    void winInetSocksOnlyCarriesEverything() {
        const MeloProxyPlan p = meloParseWinInetProxy(QStringLiteral("socks=127.0.0.1:10808"), QString());
        QCOMPARE(meloProxyFor(QUrl("https://www.youtube.com/"), p), QStringLiteral("socks5://127.0.0.1:10808"));
        QCOMPARE(MeloProxyFactory::toQt(p.socks).type(), QNetworkProxy::Socks5Proxy);
        QCOMPARE(MeloProxyFactory::toQt(p.socks).port(), quint16(10808));
    }
    void bypassListAndLocalNetwork() {
        const QStringList list = { "*.corp.example", ".lan.example", "10.20.0.0/16", "intranet.example:8080", "<local>" };
        for (const char* h : { "localhost", "127.0.0.1", "::1", "192.168.1.5", "172.16.0.1", "fe80::1", "printer.local",
                               "a.corp.example", "x.lan.example", "intranet.example", "server" })
            QVERIFY2(meloProxyBypassed(QString::fromLatin1(h), list), h);
        QVERIFY(!meloProxyBypassed(QStringLiteral("www.youtube.com"), list));
        QVERIFY(!meloProxyBypassed(QStringLiteral("8.8.8.8"), list));
    }
    void envPlan() {
        QProcessEnvironment env;
        env.insert("ALL_PROXY", "socks5h://127.0.0.1:1080");
        env.insert("no_proxy", "example.com");
        const MeloProxyPlan p = meloEnvProxyPlan(env);
        QCOMPARE(p.socks, QStringLiteral("socks5://127.0.0.1:1080"));
        QCOMPARE(p.bypass, QStringList{ "example.com" });
    }
    void sidecarEnvironment() {
        QProcessEnvironment env;
        meloPutProxyEnv(env, meloParseWinInetProxy(QStringLiteral("127.0.0.1:10809"), QStringLiteral("<local>")));
        QCOMPARE(env.value("MELO_PROXY_HTTPS"), QStringLiteral("http://127.0.0.1:10809"));
        QCOMPARE(env.value("MELO_PROXY_BYPASS"), QStringLiteral("<local>"));
        QCOMPARE(env.value("MELO_PROXY_FROM"), QStringLiteral("windows"));
        meloPutProxyEnv(env, MeloProxyPlan{});
        QVERIFY(!env.contains("MELO_PROXY_HTTPS"));
    }
    void factoryFollowsTheSetting() {
        MeloProxyFactory f;
        f.setSystem(meloParseWinInetProxy(QStringLiteral("127.0.0.1:10809"), QString()));
        const QNetworkProxyQuery yt(QUrl("https://i.ytimg.com/x.jpg")), relay(QUrl("http://127.0.0.1:4000/s/1"));
        QCOMPARE(f.queryProxy(yt).value(0).port(), quint16(10809));
        QCOMPARE(f.queryProxy(relay).value(0).type(), QNetworkProxy::NoProxy);
        f.setMode(QStringLiteral("none"), QString());
        QCOMPARE(f.queryProxy(yt).value(0).type(), QNetworkProxy::NoProxy);
        f.setMode(QStringLiteral("custom"), QStringLiteral("socks5://127.0.0.1:1080"));
        QCOMPARE(f.queryProxy(yt).value(0).type(), QNetworkProxy::Socks5Proxy);
        QCOMPARE(f.queryProxy(relay).value(0).type(), QNetworkProxy::NoProxy);
    }
    void noProxySetMeansNone() {
        meloMirrorProxyEnv();
        QCOMPARE(proxyFor("https://i.ytimg.com/").type(), QNetworkProxy::NoProxy);
    }
};

QTEST_MAIN(TstProxyEnv)
#include "tst_proxyenv.moc"
