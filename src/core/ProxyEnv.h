#pragma once
#include <QByteArray>
#include <QtGlobal>

inline void meloMirrorProxyEnv() {
    for (const auto& [upper, lower] : { std::pair{"HTTPS_PROXY", "https_proxy"},
                                        std::pair{"HTTP_PROXY", "http_proxy"},
                                        std::pair{"NO_PROXY", "no_proxy"} }) {
        const QByteArray v = qgetenv(upper);
        if (!v.isEmpty() && qgetenv(lower).isEmpty()) qputenv(lower, v);
    }
    if (qEnvironmentVariableIsEmpty("http_proxy") && qEnvironmentVariableIsEmpty("https_proxy")
        && qEnvironmentVariableIsEmpty("all_proxy") && qEnvironmentVariableIsEmpty("ALL_PROXY"))
        return;
    for (const char* name : { "no_proxy", "NO_PROXY" }) {
        QByteArray v = qgetenv(name);
        for (const char* local : { "localhost", "127.0.0.1", "::1" })
            if (!v.split(',').contains(local)) v += (v.isEmpty() ? "" : ",") + QByteArray(local);
        qputenv(name, v);
    }
}
