#pragma once
#include <QByteArray>
#include <QtGlobal>

// Qt's own network requests read only the lowercase proxy variables; a proxy
// set as HTTPS_PROXY, HTTP_PROXY or NO_PROXY is copied to the lowercase name
// when that is unset. Call before the first network request.
inline void meloMirrorProxyEnv() {
    for (const auto& [upper, lower] : { std::pair{"HTTPS_PROXY", "https_proxy"},
                                        std::pair{"HTTP_PROXY", "http_proxy"},
                                        std::pair{"NO_PROXY", "no_proxy"} }) {
        const QByteArray v = qgetenv(upper);
        if (!v.isEmpty() && qgetenv(lower).isEmpty()) qputenv(lower, v);
    }
}
