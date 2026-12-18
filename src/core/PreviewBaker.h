#pragma once
#include <QObject>
#include <QQmlIncubationController>
#include <QPointer>
#include <QQueue>
#include <QSize>
#include <QTimer>
#include <QUrl>
#include <QVariantMap>
#include <QVariantList>

class QQmlEngine;
class QQuickItem;
class QQuickRenderControl;
class QQuickWindow;
class QRhiRenderBuffer;
class QRhiRenderPassDescriptor;
class QRhiTexture;
class QRhiTextureRenderTarget;
class ThemeStore;
class PreviewStore;
class PlayerState;

class PreviewBackend : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap palette READ palette NOTIFY paletteChanged)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap ownSettingKeys READ ownSettingKeys NOTIFY settingsChanged)
    Q_PROPERTY(bool dirty READ dirty CONSTANT)
public:
    explicit PreviewBackend(ThemeStore* themes, QObject* parent = nullptr);
    void show(const QVariantMap& resolved, const QVariantMap& own, const QString& themeId = {});
    QVariantMap palette() const { return palette_; }
    QVariantMap settings() const { return settings_; }
    QVariantMap ownSettingKeys() const { return own_; }
    Q_INVOKABLE QVariant drawnSetting(const QString& key) const { return settings_.value(key); }
    Q_INVOKABLE QString tintColour(const QVariantMap& ref, double alpha = 1) const;
    bool dirty() const { return false; }
    Q_INVOKABLE QVariantList themeSwatches(const QString& = {}) const { return {}; }
    Q_INVOKABLE void setThemeSwatches(const QVariantList&) {}
    Q_INVOKABLE void setPaletteColor(const QString&, const QVariant&) {}
    Q_INVOKABLE bool hasFont(const QString& family) const;
    Q_INVOKABLE QString resolveFont(const QString& family) const;
    Q_INVOKABLE QVariantMap layoutDoc(const QString& id) const;
    Q_INVOKABLE QVariantMap layoutOverride(const QString&) const { return {}; }
    Q_INVOKABLE bool hasLayoutOverride(const QString&) const { return false; }
    Q_INVOKABLE QString inlineKey(const QVariant& v) const;
    Q_INVOKABLE void registerInline(const QVariant&) {}
    Q_INVOKABLE void dropInlinePreviews() {}
signals:
    void applying();
    void paletteChanged();
    void settingsChanged();
    void themesChanged();
private:
    ThemeStore* themes_;
    QString themeId_;
    QVariantMap palette_, settings_, own_;
};

class PreviewBaker : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool available READ available NOTIFY availableChanged)
public:
    PreviewBaker(QQmlEngine* engine, const QUrl& previewQml, ThemeStore* themes, PreviewStore* store,
                 QObject* parent = nullptr);
    ~PreviewBaker() override;
    bool available() const { return available_; }
    bool idle() const { return queue_.isEmpty() && !busy_ && !inc_; }
    Q_INVOKABLE void bake(const QString& themeId, qreal dpr = 1, int w = 0, int h = 0);
    Q_INVOKABLE void bakeAll(const QStringList& ids, qreal dpr = 1, int w = 0, int h = 0, bool now = false);
    Q_INVOKABLE void calm();
    bool eventFilter(QObject* o, QEvent* e) override;
    bool bakeNow(const QString& themeId, qreal dpr, int w, int h);
    int exportTiles(const QString& qmlDir);
    struct Job { QString id; qreal dpr; int w, h; bool urgent = false; QString key = {}; QString slot = {}; };
    static Job job(const QString& id, qreal dpr, int w, int h, bool urgent);

signals:
    void availableChanged();
    void baked(const QString& themeId);

private:
    bool begin(const Job& j, bool now);
    bool place();
    bool finish();
    static constexpr int kSliceMs = 4;
    static constexpr int kSettleMs = 2000;
    bool settled() const;
    qint64 placedAt_ = 0;
    QQmlIncubationController incubation_;
    class QQmlIncubator* inc_ = nullptr;
    int slices_ = 0;
    bool ensureScene();
    bool ensureTarget(const QSize& px, qreal dpr);
    void releaseTarget();
    void next();
    void step();
    void teardown();
    QTimer rest_;
    int baked_ = 0, had_ = 0, failed_ = 0;
    int pace() const;
    QQmlEngine* engine_;
    QQmlEngine* own_ = nullptr;
    PreviewBackend* backend_ = nullptr;
    class QQmlComponent* comp_ = nullptr;
    class QQmlComponent* detail_ = nullptr;
    QUrl qml_;
    ThemeStore* themes_;
    PreviewStore* store_;
    QQuickRenderControl* rc_ = nullptr;
    QQuickWindow* win_ = nullptr;
    QQuickItem* root_ = nullptr;
    QRhiTexture* tex_ = nullptr;
    QRhiRenderBuffer* ds_ = nullptr;
    QRhiTextureRenderTarget* rt_ = nullptr;
    QRhiRenderPassDescriptor* rp_ = nullptr;
    QSize px_;
    qreal dpr_ = 0;
    bool available_ = true, failedInit_ = false;
    QQueue<Job> queue_;
    Job current_;
    bool busy_ = false;
    bool exporting_ = false;
    double buildMs_ = 0;
    QObject* playerState_ = nullptr;
    PlayerState* still_ = nullptr;
    QTimer idle_;
    qint64 lastInput_ = 0;
};
