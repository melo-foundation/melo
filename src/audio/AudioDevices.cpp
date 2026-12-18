#include "AudioDevices.h"
#include "../core/LogClock.h"

#include <QVariantMap>
#include <cstdio>

GstDeviceSource::GstDeviceSource(QObject* parent) : DeviceSource(parent) {
#ifdef Q_OS_WIN
    const char* const names[] = {"wasapi2deviceprovider", "wasapideviceprovider"};
#else
    const char* const names[] = {"pulsedeviceprovider"};
#endif
    for (const char* n : names) {
        provider_ = gst_device_provider_factory_get_by_name(n);
        if (!provider_) continue;
        api_ = QString::fromLatin1(n).remove(QStringLiteral("deviceprovider"));
        break;
    }
    if (!provider_) {
        std::fprintf(stderr, "[%9.1f] [audio] no device provider: System default only\n", meloLogMs());
        ready_ = true;
        return;
    }
    GstBus* bus = gst_device_provider_get_bus(provider_);
    gst_bus_set_sync_handler(bus, [](GstBus*, GstMessage* msg, gpointer self) -> GstBusSyncReply {
        switch (GST_MESSAGE_TYPE(msg)) {
        case GST_MESSAGE_DEVICE_ADDED:
        case GST_MESSAGE_DEVICE_REMOVED:
        case GST_MESSAGE_DEVICE_CHANGED: {
            auto* s = static_cast<GstDeviceSource*>(self);
            QMetaObject::invokeMethod(s, [s] { s->refresh(); }, Qt::QueuedConnection);
            break;
        }
        default:
            break;
        }
        return GST_BUS_DROP;
    }, this, nullptr);
    gst_object_unref(bus);
    GstDeviceProvider* p = provider_;
    starter_ = QThread::create([this, p] { started_ = gst_device_provider_start(p); });
    connect(starter_, &QThread::finished, this, [this] {
        ready_ = true;
        if (!started_)
            std::fprintf(stderr, "[%9.1f] [audio] %s device provider did not start\n", meloLogMs(),
                         api_.toUtf8().constData());
        refresh();
        emit devicesChanged();
    });
    starter_->start();
}

GstDeviceSource::~GstDeviceSource() {
    if (starter_) {
        starter_->wait();
        delete starter_;
    }
    if (provider_) {
        if (GstBus* bus = gst_device_provider_get_bus(provider_)) {
            gst_bus_set_sync_handler(bus, nullptr, nullptr, nullptr);
            gst_object_unref(bus);
        }
        if (started_) gst_device_provider_stop(provider_);
        gst_object_unref(provider_);
    }
    for (GstDevice* d : gst_) gst_object_unref(d);
}

bool deviceIsDefault(const GstStructure* props) {
    gboolean on = FALSE;
    return props && ((gst_structure_get_boolean(props, "is-default", &on) && on)
                     || (gst_structure_get_boolean(props, "device.default", &on) && on));
}

static QString sinkDeviceString(GstDevice* d) {
    QString out;
    if (GstElement* e = gst_device_create_element(d, nullptr)) {
        gst_object_ref_sink(e);
        if (g_object_class_find_property(G_OBJECT_GET_CLASS(e), "device")) {
            gchar* v = nullptr;
            g_object_get(e, "device", &v, nullptr);
            out = QString::fromUtf8(v);
            g_free(v);
        }
        gst_object_unref(e);
    }
    return out;
}

void GstDeviceSource::refresh() {
    if (!ready_ || !started_) return;
    QList<OutputDevice> list;
    QList<GstDevice*> gst;
    GList* devs = gst_device_provider_get_devices(provider_);
    for (GList* l = devs; l; l = l->next) {
        auto* d = GST_DEVICE(l->data);
        if (!gst_device_has_classes(d, "Audio/Sink")) { gst_object_unref(d); continue; }
        gchar* name = gst_device_get_display_name(d);
        const QString display = QString::fromUtf8(name);
        g_free(name);
        QString dev = sinkDeviceString(d);
        if (dev.isEmpty()) dev = display;
        GstStructure* props = gst_device_get_properties(d);
        list.append({api_ + QLatin1Char(':') + dev, display, deviceIsDefault(props)});
        if (props) gst_structure_free(props);
        gst.append(d);
    }
    g_list_free(devs);
    if (list == list_) {
        for (GstDevice* d : gst) gst_object_unref(d);
        return;
    }
    for (GstDevice* d : gst_) gst_object_unref(d);
    list_ = list;
    gst_ = gst;
    emit devicesChanged();
}

GstElement* GstDeviceSource::createSink(const QString& id) const {
    for (int i = 0; i < list_.size(); ++i)
        if (list_[i].id == id) return gst_device_create_element(gst_[i], nullptr);
    return nullptr;
}

AudioDevices::AudioDevices(DeviceSource* source, Apply apply, QObject* parent)
    : QObject(parent), source_(source), apply_(std::move(apply)) {
    const auto defaultOf = [this] {
        for (const OutputDevice& d : source_->devices())
            if (d.isDefault) return d.id;
        return QString();
    };
    defaultId_ = defaultOf();
    connect(source_, &DeviceSource::devicesChanged, this, [this, defaultOf] {
        const QString now = defaultOf();
        const bool moved = !defaultId_.isEmpty() && !now.isEmpty() && now != defaultId_;
        if (!now.isEmpty()) defaultId_ = now;
        emit optionsChanged();
        reconcile();
        if (moved) emit defaultChanged();
    });
}

QVariantList AudioDevices::options() const {
    QVariantList out{QVariantMap{{"value", QString()}, {"label", QStringLiteral("System default")}}};
    for (const OutputDevice& d : source_->devices())
        out.append(QVariantMap{{"value", d.id}, {"label", d.name}});
    return out;
}

void AudioDevices::choose(const QString& id) {
    if (id == chosenId_) return;
    chosenId_ = id;
    chosenName_.clear();
    for (const OutputDevice& d : source_->devices())
        if (d.id == id) chosenName_ = d.name;
    emit chosenChanged();
    emit picked();
    reconcile();
}

QVariant AudioDevices::setting() const {
    if (chosenId_.isEmpty()) return QVariantMap{};
    return QVariantMap{{"id", chosenId_}, {"name", chosenName_}};
}

void AudioDevices::restore(const QVariant& setting) {
    const QVariantMap m = setting.toMap();
    const QString id = m.value("id").toString();
    if (id == chosenId_) return;
    chosenId_ = id;
    chosenName_ = m.value("name").toString();
    emit chosenChanged();
    reconcile();
}

void AudioDevices::setMissing(const QString& name) {
    if (name == missing_) return;
    missing_ = name;
    if (!name.isEmpty())
        std::fprintf(stderr, "[%9.1f] [audio] device: %s is not connected\n", meloLogMs(), name.toUtf8().constData());
    emit missingChanged();
}

void AudioDevices::reconcile() {
    if (!source_->ready()) return;
    const OutputDevice* want = nullptr;
    const QList<OutputDevice> list = source_->devices();
    for (const OutputDevice& d : list)
        if (!chosenId_.isEmpty() && d.id == chosenId_) want = &d;
    if (want) chosenName_ = want->name;
    const auto log = [this](const QString& name) {
        std::fprintf(stderr, "[%9.1f] [audio] device: %s (%s)\n", meloLogMs(), name.toUtf8().constData(),
                     source_->api().isEmpty() ? "none" : source_->api().toUtf8().constData());
    };
    bool refused = false;
    if (want && applied_ != chosenId_) {
        GstElement* sink = source_->createSink(chosenId_);
        if (sink && apply_(sink)) {
            applied_ = chosenId_;
            log(want->name);
        } else {
            refused = true;
        }
    }
    if ((!want || refused) && !applied_.isEmpty() && apply_(nullptr)) {
        applied_.clear();
        log(QStringLiteral("System default"));
    }
    const bool gone = !chosenId_.isEmpty() && (!want || refused);
    setMissing(gone ? (chosenName_.isEmpty() ? chosenId_ : chosenName_) : QString());
    nameThePlaying();
}

void AudioDevices::setStreamDevice(const QString& device) {
    if (device == streamDevice_) return;
    streamDevice_ = device;
    nameThePlaying();
}

void AudioDevices::nameThePlaying() {
    if (!source_->ready()) return;
    const QList<OutputDevice> list = source_->devices();
    QString name = applied_.isEmpty() ? QStringLiteral("System default") : QString();
    for (const OutputDevice& d : list)
        if (applied_.isEmpty() ? d.isDefault : d.id == applied_) name = d.name;
    if (!streamDevice_.isEmpty()) {
        const QString id = source_->api() + QLatin1Char(':') + streamDevice_;
        for (const OutputDevice& d : list)
            if (d.id == id) name = d.name;
    }
    if (name != playingName_) {
        playingName_ = name;
        emit playingChanged();
    }
}

GstElement* AudioDevices::createPlayingSink() const {
    return applied_.isEmpty() ? nullptr : source_->createSink(applied_);
}
