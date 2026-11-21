#pragma once
#include <gst/gst.h>
#include <QList>
#include <QObject>
#include <QString>
#include <QThread>
#include <QVariant>
#include <functional>
#include <memory>

// An output device: id is "<api>:<the sink's device string>", stable across
// restarts and replugs; name is what the system calls it.
struct OutputDevice {
    QString id, name;
    bool operator==(const OutputDevice& o) const { return id == o.id && name == o.name; }
};

// Where the output devices come from: GStreamer's device provider, or a test's list.
class DeviceSource : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    virtual bool ready() const = 0;                     // the first list is in
    virtual QList<OutputDevice> devices() const = 0;
    virtual GstElement* createSink(const QString& id) const = 0;   // floating; null when gone
    virtual QString api() const = 0;                     // "pulse", "wasapi2"
signals:
    void devicesChanged();
};

// The provider melo's own sink belongs to: PulseAudio (PipeWire's included) on
// Linux, WASAPI on Windows. Started off the UI thread; changes arrive from its bus.
class GstDeviceSource : public DeviceSource {
    Q_OBJECT
public:
    explicit GstDeviceSource(QObject* parent = nullptr);
    ~GstDeviceSource() override;
    bool ready() const override { return ready_; }
    QList<OutputDevice> devices() const override { return list_; }
    GstElement* createSink(const QString& id) const override;
    QString api() const override { return api_; }
private:
    void refresh();
    GstDeviceProvider* provider_ = nullptr;
    QString api_;
    QThread* starter_ = nullptr;
    bool started_ = false, ready_ = false;
    QList<OutputDevice> list_;
    QList<GstDevice*> gst_;   // parallel to list_, one ref each
};

// The Playback device setting. The chosen device plays while it is connected;
// otherwise the system default plays and `missing` names the chosen one.
class AudioDevices : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantList options READ options NOTIFY optionsChanged)
    Q_PROPERTY(QString chosen READ chosen NOTIFY chosenChanged)
    Q_PROPERTY(QString missing READ missing NOTIFY missingChanged)
public:
    // the sink to play on, null for the system default; false when it will not open
    using Apply = std::function<bool(GstElement*)>;
    AudioDevices(DeviceSource* source, Apply apply, QObject* parent = nullptr);

    QVariantList options() const;   // [{value, label}], System default first
    QString chosen() const { return chosenId_; }
    QString missing() const { return missing_; }
    QString playing() const { return applied_; }   // "" = the system default
    GstElement* createPlayingSink() const;          // floating; null = the system default
    Q_INVOKABLE void choose(const QString& id);
    // ui key audioDevice: {id, name}; absent or empty id = the system default
    static constexpr const char* kSettingKey = "audioDevice";
    QVariant setting() const;
    void restore(const QVariant& setting);

signals:
    void optionsChanged();
    void chosenChanged();
    void missingChanged();
    void picked();   // the user chose: setting() is to be saved

private:
    void reconcile();
    void setMissing(const QString& name);
    DeviceSource* source_;
    Apply apply_;
    QString chosenId_, chosenName_;
    QString applied_;   // what plays: "" = the system default
    QString missing_;
};
