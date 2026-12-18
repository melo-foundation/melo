#pragma once
#include <gst/gst.h>
#include <QList>
#include <QObject>
#include <QString>
#include <QThread>
#include <QVariant>
#include <functional>
#include <memory>

struct OutputDevice {
    QString id, name;
    bool isDefault = false;
    bool operator==(const OutputDevice& o) const { return id == o.id && name == o.name && isDefault == o.isDefault; }
};

bool deviceIsDefault(const GstStructure* props);

class DeviceSource : public QObject {
    Q_OBJECT
public:
    using QObject::QObject;
    virtual bool ready() const = 0;
    virtual QList<OutputDevice> devices() const = 0;
    virtual GstElement* createSink(const QString& id) const = 0;
    virtual QString api() const = 0;
signals:
    void devicesChanged();
};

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
    QList<GstDevice*> gst_;
};

class AudioDevices : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantList options READ options NOTIFY optionsChanged)
    Q_PROPERTY(QString chosen READ chosen NOTIFY chosenChanged)
    Q_PROPERTY(QString missing READ missing NOTIFY missingChanged)
public:
    using Apply = std::function<bool(GstElement*)>;
    AudioDevices(DeviceSource* source, Apply apply, QObject* parent = nullptr);

    QVariantList options() const;
    QString chosen() const { return chosenId_; }
    QString missing() const { return missing_; }
    QString playing() const { return applied_; }
    QString playingName() const { return playingName_; }
    GstElement* createPlayingSink() const;
    void setStreamDevice(const QString& device);
    Q_INVOKABLE void choose(const QString& id);
    static constexpr const char* kSettingKey = "audioDevice";
    QVariant setting() const;
    void restore(const QVariant& setting);

signals:
    void optionsChanged();
    void chosenChanged();
    void missingChanged();
    void picked();
    void playingChanged();
    void defaultChanged();

private:
    void reconcile();
    void nameThePlaying();
    void setMissing(const QString& name);
    DeviceSource* source_;
    Apply apply_;
    QString chosenId_, chosenName_;
    QString applied_;
    QString playingName_ = QStringLiteral("System default");
    QString streamDevice_;
    QString missing_;
    QString defaultId_;
};
