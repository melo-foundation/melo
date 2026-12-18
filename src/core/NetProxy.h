#pragma once
#include <QHostAddress>
#include <QMutex>
#include <QNetworkProxyFactory>
#include <QObject>
#include <QProcessEnvironment>
#include <QRegularExpression>
#include <QStringList>
#include <QTimer>
#include <QUrl>

struct MeloProxyPlan {
    QString http, https, socks;
    QStringList bypass;
    QString from;
    bool isEmpty() const { return http.isEmpty() && https.isEmpty() && socks.isEmpty(); }
    bool operator==(const MeloProxyPlan& o) const {
        return http == o.http && https == o.https && socks == o.socks && bypass == o.bypass && from == o.from;
    }
    bool operator!=(const MeloProxyPlan& o) const { return !(*this == o); }
};

inline QString meloProxyUrl(QString s, const QString& scheme = QStringLiteral("http")) {
    s = s.trimmed();
    if (s.isEmpty()) return {};
    if (!s.contains(QLatin1String("://"))) s = scheme + QStringLiteral("://") + s;
    QUrl u(s);
    QString sc = u.scheme().toLower();
    if (sc == QLatin1String("socks5h") || sc == QLatin1String("socks") || sc == QLatin1String("socks4")
        || sc == QLatin1String("socks4a"))
        sc = QStringLiteral("socks5");
    if (!u.isValid() || u.host().isEmpty()
        || (sc != QLatin1String("http") && sc != QLatin1String("https") && sc != QLatin1String("socks5")))
        return {};
    u.setScheme(sc);
    u.setPath({});
    return u.toString(QUrl::StripTrailingSlash);
}

inline MeloProxyPlan meloParseWinInetProxy(const QString& server, const QString& override_) {
    MeloProxyPlan p;
    p.from = QStringLiteral("windows");
    const QStringList parts = server.split(QRegularExpression(QStringLiteral("[;\\s]+")), Qt::SkipEmptyParts);
    for (const QString& part : parts) {
        const int eq = part.indexOf(u'=');
        if (eq < 0) {
            const QString u = meloProxyUrl(part);
            if (u.startsWith(QLatin1String("socks5:"))) p.socks = u;
            else if (!u.isEmpty()) { p.http = u; p.https = u; }
            continue;
        }
        const QString key = part.left(eq).trimmed().toLower(), value = part.mid(eq + 1);
        if (key == QLatin1String("http")) p.http = meloProxyUrl(value);
        else if (key == QLatin1String("https")) p.https = meloProxyUrl(value);
        else if (key == QLatin1String("socks")) p.socks = meloProxyUrl(value, QStringLiteral("socks5"));
    }
    p.bypass = override_.split(QRegularExpression(QStringLiteral("[;,\\s]+")), Qt::SkipEmptyParts);
    return p;
}

inline MeloProxyPlan meloEnvProxyPlan(const QProcessEnvironment& env) {
    auto get = [&](const char* upper) {
        const QString v = env.value(QString::fromLatin1(upper));
        return v.isEmpty() ? env.value(QString::fromLatin1(upper).toLower()) : v;
    };
    MeloProxyPlan p;
    const QString http = meloProxyUrl(get("HTTP_PROXY")), https = meloProxyUrl(get("HTTPS_PROXY"));
    const QString all = meloProxyUrl(get("ALL_PROXY"));
    if (http.isEmpty() && https.isEmpty() && all.isEmpty()) return p;
    p.from = QStringLiteral("env");
    const auto socks = [](const QString& u) { return u.startsWith(QLatin1String("socks5:")); };
    if (socks(all)) p.socks = all;
    const QString plain = socks(all) ? QString() : all;
    p.http = !http.isEmpty() && !socks(http) ? http : plain;
    p.https = !https.isEmpty() && !socks(https) ? https : (p.http.isEmpty() ? plain : p.http);
    if (p.socks.isEmpty()) p.socks = socks(http) ? http : socks(https) ? https : QString();
    p.bypass = get("NO_PROXY").split(QRegularExpression(QStringLiteral("[,;\\s]+")), Qt::SkipEmptyParts);
    return p;
}

inline bool meloLocalHost(const QString& hostIn) {
    QString host = hostIn.toLower();
    if (host.startsWith(u'[')) host = host.mid(1, host.size() - 2);
    if (host.endsWith(u'.')) host.chop(1);
    if (host.isEmpty() || host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost"))
        || host.endsWith(QLatin1String(".local")))
        return true;
    QHostAddress a;
    if (!a.setAddress(host)) return !host.contains(u'.');
    if (a.isLoopback() || a.isLinkLocal() || a.isUniqueLocalUnicast() || a.isSiteLocal() || a.isNull()
        || a.isMulticast() || a == QHostAddress::AnyIPv4 || a == QHostAddress::AnyIPv6)
        return true;
    bool v4 = false;
    const quint32 ip = a.toIPv4Address(&v4);
    if (!v4) return false;
    const quint32 b0 = ip >> 24, b1 = (ip >> 16) & 0xff;
    return b0 == 10 || (b0 == 172 && b1 >= 16 && b1 <= 31) || (b0 == 192 && b1 == 168) || (b0 == 100 && b1 >= 64 && b1 <= 127);
}

inline bool meloProxyBypassed(const QString& hostIn, const QStringList& bypass) {
    if (meloLocalHost(hostIn)) return true;
    const QString host = hostIn.toLower();
    for (QString e : bypass) {
        e = e.trimmed().toLower();
        e.remove(QRegularExpression(QStringLiteral("^[a-z]+://")));
        if (e.isEmpty()) continue;
        if (e == QLatin1String("*")) return true;
        if (e.startsWith(u'<')) continue;
        if (e.contains(u'/')) {
            const auto subnet = QHostAddress::parseSubnet(e);
            QHostAddress a;
            if (subnet.first.isNull() || !a.setAddress(host)) continue;
            if (a.isInSubnet(subnet)) return true;
            continue;
        }
        if (e.count(u':') == 1) e = e.section(u':', 0, 0);
        if (e.contains(u'*')) {
            if (QRegularExpression(QRegularExpression::wildcardToRegularExpression(e, QRegularExpression::NonPathWildcardConversion))
                    .match(host).hasMatch())
                return true;
            continue;
        }
        if (e.startsWith(u'.') ? (host.endsWith(e) || host == e.mid(1)) : (host == e || host.endsWith(u'.' + e)))
            return true;
    }
    return false;
}

inline QString meloProxyFor(const QUrl& url, const MeloProxyPlan& p) {
    if (meloProxyBypassed(url.host(), p.bypass)) return {};
    const QString scheme = url.scheme().toLower();
    const QString& own = scheme == QLatin1String("https") || scheme == QLatin1String("wss") ? p.https : p.http;
    return own.isEmpty() ? p.socks : own;
}

inline void meloPutProxyEnv(QProcessEnvironment& env, const MeloProxyPlan& p) {
    for (const char* k : { "MELO_PROXY_HTTP", "MELO_PROXY_HTTPS", "MELO_PROXY_SOCKS", "MELO_PROXY_BYPASS", "MELO_PROXY_FROM" })
        env.remove(QString::fromLatin1(k));
    if (p.isEmpty()) return;
    if (!p.http.isEmpty()) env.insert(QStringLiteral("MELO_PROXY_HTTP"), p.http);
    if (!p.https.isEmpty()) env.insert(QStringLiteral("MELO_PROXY_HTTPS"), p.https);
    if (!p.socks.isEmpty()) env.insert(QStringLiteral("MELO_PROXY_SOCKS"), p.socks);
    if (!p.bypass.isEmpty()) env.insert(QStringLiteral("MELO_PROXY_BYPASS"), p.bypass.join(u';'));
    env.insert(QStringLiteral("MELO_PROXY_FROM"), p.from);
}

QString meloDescribeProxy(const MeloProxyPlan& p);

MeloProxyPlan meloSystemProxyPlan();

class MeloProxyFactory : public QNetworkProxyFactory {
public:
    void setMode(const QString& mode, const QString& customUrl);
    void setSystem(const MeloProxyPlan& plan);
    QList<QNetworkProxy> queryProxy(const QNetworkProxyQuery& query) override;
    static QNetworkProxy toQt(const QString& url);
private:
    QMutex lock_;
    QString mode_ = QStringLiteral("system");
    MeloProxyPlan system_, custom_;
};

class SystemProxyWatch : public QObject {
    Q_OBJECT
public:
    explicit SystemProxyWatch(QObject* parent = nullptr);
    const MeloProxyPlan& plan() const { return plan_; }
signals:
    void changed(const MeloProxyPlan& plan);
private:
    MeloProxyPlan plan_;
    QTimer timer_;
};
