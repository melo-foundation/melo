#include "NetworkMetered.h"
#include "SidecarService.h"

#include <QJsonObject>
#include <QNetworkInformation>

NetworkMetered::NetworkMetered(SidecarService* sidecar, QObject* parent)
    : QObject(parent), sidecar_(sidecar) {
    if (QNetworkInformation::loadBackendByFeatures(QNetworkInformation::Feature::Metered))
        connect(QNetworkInformation::instance(), &QNetworkInformation::isMeteredChanged, this, &NetworkMetered::send);
    connect(sidecar_, &SidecarService::readyChanged, this, &NetworkMetered::send);
    send();
}

bool NetworkMetered::metered() {
    const auto* n = QNetworkInformation::instance();
    return n && n->supports(QNetworkInformation::Feature::Metered) && n->isMetered();
}

void NetworkMetered::send() {
    if (sidecar_->ready()) sidecar_->call(QStringLiteral("net/metered"), QJsonObject{{"metered", metered()}}, 5000);
}
