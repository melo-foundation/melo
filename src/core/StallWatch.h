#pragma once
#include <QCoreApplication>
#include <QDateTime>
#include <QMetaObject>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <thread>

// Logs each time the GUI thread stops answering for a second or more ("Not Responding"
// starts at 5 s): when it began and how long it lasted.
class StallWatch {
public:
    StallWatch() {
        pong_ = now();
        thread_ = std::thread([this] {
            qint64 stalledSince = 0;
            while (!stop_) {
                std::this_thread::sleep_for(std::chrono::milliseconds(100));
                QMetaObject::invokeMethod(qApp, [this] { pong_ = now(); }, Qt::QueuedConnection);
                const qint64 t = now(), last = pong_;
                if (t - last >= 1000 && !stalledSince) stalledSince = last;
                if (stalledSince && t - last < 300) {
                    std::fprintf(stderr, "[stall] %lld the GUI thread did not answer for %lld ms\n",
                                 static_cast<long long>(stalledSince), static_cast<long long>(last - stalledSince));
                    stalledSince = 0;
                }
            }
        });
    }
    ~StallWatch() { stop_ = true; if (thread_.joinable()) thread_.join(); }
private:
    static qint64 now() { return QDateTime::currentMSecsSinceEpoch(); }
    std::atomic<qint64> pong_{0};
    std::atomic<bool> stop_{false};
    std::thread thread_;
};
