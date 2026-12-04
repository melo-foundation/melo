#include <QtTest>
#include "OpenSslEnv.h"

// The OpenSSL paths melo sets on Windows: every one inside melo's own folder.
class TestOpenSslEnv : public QObject {
    Q_OBJECT

private slots:
    void namesAndValues() {
        const auto env = meloOpenSslEnv(QStringLiteral("C:/Users/a/melo/app"));
        QCOMPARE(env.size(), 3);
        QCOMPARE(env[0].first, QStringLiteral("OPENSSL_CONF"));
        QCOMPARE(env[0].second, QStringLiteral("C:/Users/a/melo/app/sidecar/openssl.cnf"));
        QCOMPARE(env[1].first, QStringLiteral("OPENSSL_MODULES"));
        QCOMPARE(env[1].second, QStringLiteral("C:/Users/a/melo/app"));
        QCOMPARE(env[2].first, QStringLiteral("OPENSSL_ENGINES"));
        QCOMPARE(env[2].second, QStringLiteral("C:/Users/a/melo/app"));
    }

    void trailingSlashAndNonAscii() {
        const auto env = meloOpenSslEnv(QStringLiteral("D:/Müzik çalar/melo/app/"));
        QCOMPARE(env[0].second, QStringLiteral("D:/Müzik çalar/melo/app/sidecar/openssl.cnf"));
        QCOMPARE(env[1].second, QStringLiteral("D:/Müzik çalar/melo/app"));
    }

    void neverOutsideTheAppFolder() {
        const QString app = QStringLiteral("E:/portable/melo/app");
        for (const auto& [name, value] : meloOpenSslEnv(app)) {
            QVERIFY2(value == app || value.startsWith(app + QLatin1Char('/')), qPrintable(name));
            QVERIFY2(!value.contains(QLatin1String("Program Files")), qPrintable(name));
        }
    }
};

QTEST_GUILESS_MAIN(TestOpenSslEnv)
#include "tst_opensslenv.moc"
