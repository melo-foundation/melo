#pragma once
#include <QObject>

class SidecarService;

class NetworkMetered : public QObject {
    Q_OBJECT
public:
    explicit NetworkMetered(SidecarService* sidecar, QObject* parent = nullptr);
    static bool metered();
    void send();

private:
    SidecarService* sidecar_;
};
