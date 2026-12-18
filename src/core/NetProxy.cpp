#include "NetProxy.h"
#include <QElapsedTimer>
#include <QMutexLocker>
#include <cstdio>
#ifdef Q_OS_WIN
#include <windows.h>
#include <winhttp.h>
#endif

QString meloDescribeProxy(const MeloProxyPlan& p) {
    if (p.isEmpty()) return QStringLiteral("direct");
    auto hide = [](QString u) { return u.replace(QRegularExpression(QStringLiteral("//[^@/]*@")), QStringLiteral("//***@")); };
    QStringList parts;
    if (!p.http.isEmpty()) parts << QStringLiteral("http ") + hide(p.http);
    if (!p.https.isEmpty()) parts << QStringLiteral("https ") + hide(p.https);
    if (!p.socks.isEmpty()) parts << QStringLiteral("socks ") + hide(p.socks);
    return p.from + QStringLiteral(": ") + parts.join(QStringLiteral(", "));
}

#ifdef Q_OS_WIN
namespace {
QString takeW(LPWSTR s) {
    if (!s) return {};
    const QString v = QString::fromWCharArray(s);
    GlobalFree(s);
    return v;
}

QString pacProxy(const QString& pacUrl) {
    static QString askedUrl, answer;
    static QElapsedTimer asked;
    if (pacUrl == askedUrl && asked.isValid() && asked.elapsed() < 60000) return answer;
    askedUrl = pacUrl;
    asked.start();
    answer.clear();
    HINTERNET s = WinHttpOpen(L"melo", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!s) return answer;
    WinHttpSetTimeouts(s, 3000, 3000, 3000, 3000);
    const std::wstring url = pacUrl.toStdWString();
    WINHTTP_AUTOPROXY_OPTIONS o{};
    o.dwFlags = WINHTTP_AUTOPROXY_CONFIG_URL;
    o.lpszAutoConfigUrl = url.c_str();
    o.fAutoLogonIfChallenged = TRUE;
    WINHTTP_PROXY_INFO info{};
    if (WinHttpGetProxyForUrl(s, L"https://www.youtube.com/", &o, &info)) {
        const QString list = takeW(info.lpszProxy);
        takeW(info.lpszProxyBypass);
        if (info.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY)
            answer = list.split(QRegularExpression(QStringLiteral("[;\\s]+")), Qt::SkipEmptyParts).value(0);
    } else {
        std::fprintf(stderr, "[proxy] PAC %s: no answer (WinHTTP error %lu)\n", qPrintable(pacUrl), GetLastError());
    }
    WinHttpCloseHandle(s);
    return answer;
}
}
#endif

MeloProxyPlan meloSystemProxyPlan() {
    MeloProxyPlan p = meloEnvProxyPlan(QProcessEnvironment::systemEnvironment());
    if (!p.isEmpty()) return p;
#ifdef Q_OS_WIN
    WINHTTP_CURRENT_USER_IE_PROXY_CONFIG ie{};
    if (!WinHttpGetIEProxyConfigForCurrentUser(&ie)) return p;
    const QString pac = takeW(ie.lpszAutoConfigUrl), server = takeW(ie.lpszProxy), bypass = takeW(ie.lpszProxyBypass);
    if (!pac.isEmpty()) {
        const QString first = pacProxy(pac);
        if (!first.isEmpty()) {
            p = meloParseWinInetProxy(first, bypass);
            p.from = QStringLiteral("windows PAC ") + pac;
            return p;
        }
    }
    if (!server.isEmpty()) return meloParseWinInetProxy(server, bypass);
#endif
    return p;
}

QNetworkProxy MeloProxyFactory::toQt(const QString& url) {
    if (url.isEmpty()) return QNetworkProxy(QNetworkProxy::NoProxy);
    const QUrl u(url);
    const auto type = u.scheme() == QLatin1String("socks5") ? QNetworkProxy::Socks5Proxy : QNetworkProxy::HttpProxy;
    return QNetworkProxy(type, u.host(), quint16(u.port(type == QNetworkProxy::Socks5Proxy ? 1080 : 8080)),
                         u.userName(), u.password());
}

void MeloProxyFactory::setMode(const QString& mode, const QString& customUrl) {
    QMutexLocker l(&lock_);
    mode_ = mode;
    custom_ = {};
    const QString u = meloProxyUrl(customUrl);
    if (u.startsWith(QLatin1String("socks5:"))) custom_.socks = u;
    else { custom_.http = u; custom_.https = u; }
    custom_.from = QStringLiteral("custom");
}

void MeloProxyFactory::setSystem(const MeloProxyPlan& plan) {
    QMutexLocker l(&lock_);
    system_ = plan;
}

QList<QNetworkProxy> MeloProxyFactory::queryProxy(const QNetworkProxyQuery& query) {
    QUrl url = query.url();
    if (!url.isValid() || url.host().isEmpty()) {
        url = QUrl();
        url.setScheme(query.protocolTag().isEmpty() ? QStringLiteral("https") : query.protocolTag());
        url.setHost(query.peerHostName());
    }
    QMutexLocker l(&lock_);
    if (mode_ == QLatin1String("none")) return { QNetworkProxy(QNetworkProxy::NoProxy) };
    return { toQt(meloProxyFor(url, mode_ == QLatin1String("custom") ? custom_ : system_)) };
}

SystemProxyWatch::SystemProxyWatch(QObject* parent) : QObject(parent), plan_(meloSystemProxyPlan()) {
#ifdef Q_OS_WIN
    timer_.setInterval(10000);
    connect(&timer_, &QTimer::timeout, this, [this] {
        const MeloProxyPlan now = meloSystemProxyPlan();
        if (now == plan_) return;
        plan_ = now;
        std::fprintf(stderr, "[proxy] system proxy now %s\n", qPrintable(meloDescribeProxy(plan_)));
        emit changed(plan_);
    });
    timer_.start();
#endif
}
