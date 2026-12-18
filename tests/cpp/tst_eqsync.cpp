#include <QtTest>
#include <QJSValue>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QVariantMap>
#include <gst/gst.h>
#include <memory>

#include "AudioEngine.h"
#include "MeloUi.h"
#include "PcmQueue.h"
#include "PlaybackCoordinator.h"
#include "PlayerState.h"
#include "QueueModel.h"
#include "SettingsStore.h"
#include "SidecarService.h"
#include "SuggestionsModel.h"

class SettingsSpy : public QObject {
    Q_OBJECT
public:
    Q_INVOKABLE QVariant uiGet(const QString& key, const QVariant& def) const {
        return store_.value(key, def);
    }
    Q_INVOKABLE void uiSet(const QString& key, const QVariant& value) {
        store_.insert(key, value.canConvert<QJSValue>()
                               ? value.value<QJSValue>().toVariant() : value);
        ++writes;
    }
    int writes = 0;
    QVariantMap store_;
};

class ThemeBackendStub : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap palette READ palette NOTIFY themeChanged)
    Q_PROPERTY(QVariantMap settings READ settings NOTIFY themeChanged)
public:
    QVariantMap palette() const { return {}; }
    QVariantMap settings() const { return {}; }
signals:
    void themeChanged();
};

class WindowCtlStub : public QObject {
    Q_OBJECT
public:
    Q_INVOKABLE void setBlurRadius(int) {}
    Q_INVOKABLE void setBlurBehind(QObject*, bool) {}
};

class TestEqSync : public QObject {
    Q_OBJECT

    PcmQueue queue_;
    std::unique_ptr<AudioEngine> engine_;
    SidecarService sidecar_;
    PlayerState state_;
    QueueModel qmodel_;
    SuggestionsModel suggestions_;
    std::unique_ptr<SettingsStore> settings_;
    std::unique_ptr<PlaybackCoordinator> coord_;
    std::unique_ptr<MeloUiEq> pluginEq_;

    QQmlEngine qml_;
    SettingsSpy settingsSpy_;
    WindowCtlStub windowCtl_;
    ThemeBackendStub themeBackend_;
    std::unique_ptr<QQmlComponent> comp_;
    QObject* win_ = nullptr;

    QVariantList windowBands() const { return win_->property("bands").toList(); }

private slots:
    void initTestCase() {
        qputenv("MELO_FAKE_SINK", "1");
        gst_init(nullptr, nullptr);

        engine_ = std::make_unique<AudioEngine>(queue_);
        settings_ = std::make_unique<SettingsStore>(&sidecar_);
        coord_ = std::make_unique<PlaybackCoordinator>(engine_.get(), &sidecar_, &state_,
                                                       &qmodel_, &suggestions_, settings_.get());
        pluginEq_ = std::make_unique<MeloUiEq>(coord_.get());

        qml_.rootContext()->setContextProperty("Player", coord_.get());
        qml_.rootContext()->setContextProperty("Settings", &settingsSpy_);
        qml_.rootContext()->setContextProperty("WindowCtl", &windowCtl_);
        qml_.rootContext()->setContextProperty("ThemeBackend", &themeBackend_);

        comp_ = std::make_unique<QQmlComponent>(
            &qml_, QUrl::fromLocalFile(QStringLiteral(MELO_QML_DIR "/components/EqWindow.qml")));
        QVERIFY2(!comp_->isError(), qPrintable(comp_->errorString()));
        win_ = comp_->create();
        QVERIFY2(win_, qPrintable(comp_->errorString()));
    }

    void cleanupTestCase() {
        delete win_;
        pluginEq_.reset();
        coord_.reset();
        settings_.reset();
        engine_.reset();
    }

    void userEditPersistsAndReachesTheEngine() {
        win_->setProperty("eqEnabled", true);
        win_->setProperty("preset", QStringLiteral("bass-boost"));
        win_->setProperty("bands", QVariantList{ 6, 5, 4, 2, 0, 0, 0, 0, 0, 0 });
        QVERIFY(QMetaObject::invokeMethod(win_, "commit"));

        QCOMPARE(settingsSpy_.writes, 1);
        QCOMPARE(engine_->eqBands()[0], 6.0);
        QCOMPARE(engine_->eqBands()[3], 2.0);
        QCOMPARE(win_->property("preset").toString(), QStringLiteral("bass-boost"));
    }

    void aPluginWriteReachesMelosEqWindowWithoutRepersisting() {
        const int writesBefore = settingsSpy_.writes;
        const QVariant savedBefore = settingsSpy_.store_.value("eqConfig");
        QVERIFY(savedBefore.isValid());

        pluginEq_->setBand(3, -9.0);

        QCOMPARE(engine_->eqBands()[3], -9.0);
        QCOMPARE(windowBands().at(3).toDouble(), -9.0);
        QCOMPARE(windowBands().at(0).toDouble(), 6.0);
        QCOMPARE(win_->property("preset").toString(), QStringLiteral("custom"));

        QCOMPARE(settingsSpy_.writes, writesBefore);
        QCOMPARE(settingsSpy_.store_.value("eqConfig"), savedBefore);
        const QVariantList saved = savedBefore.toMap().value("bands").toList();
        QCOMPARE(saved.at(3).toDouble(), 2.0);
    }

    void melosEqWindowIsVisibleToAPlugin() {
        QVERIFY(QMetaObject::invokeMethod(win_, "setBand", Q_ARG(QVariant, 7),
                                          Q_ARG(QVariant, 4.5)));
        QCOMPARE(pluginEq_->bands().at(7).toDouble(), 4.5);
        pluginEq_->setPreamp(-3.0);
        QCOMPARE(pluginEq_->preamp(), -3.0);
        QCOMPARE(coord_->preamp(), -3.0);
    }

    void refreshDoesNotFlattenTheCurveWhileTheEqIsOff() {
        win_->setProperty("eqEnabled", false);
        win_->setProperty("bands", QVariantList{ 6, 5, 4, 2, 0, 0, 0, 0, 0, 0 });
        QVERIFY(QMetaObject::invokeMethod(win_, "commit"));

        for (double db : engine_->eqBands()) QCOMPARE(db, 0.0);
        QCOMPARE(windowBands().at(0).toDouble(), 6.0);

        pluginEq_->setBand(1, 11.0);
        QCOMPARE(windowBands().at(0).toDouble(), 6.0);
        QCOMPARE(engine_->eqBands()[1], 11.0);
    }

    void presetSurvivesAnOutOfRangeStoredBand() {
        QVariantMap cfg;
        cfg.insert("bands", QVariantList{ 30, 0, 0, 0, 0, 0, 0, 0, 0, 0 });
        cfg.insert("enabled", true);
        cfg.insert("preset", QStringLiteral("rock"));
        settingsSpy_.store_.insert("eqConfig", cfg);
        const int writesBefore = settingsSpy_.writes;

        coord_->applyEqConfig(cfg);
        QCOMPARE(engine_->eqBands()[0], 12.0);

        QVERIFY(QMetaObject::invokeMethod(win_, "open"));

        QCOMPARE(win_->property("preset").toString(), QStringLiteral("rock"));
        QCOMPARE(settingsSpy_.writes, writesBefore);
    }
};
QTEST_MAIN(TestEqSync)
#include "tst_eqsync.moc"
