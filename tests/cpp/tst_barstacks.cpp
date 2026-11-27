#include <QtTest>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QGuiApplication>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPalette>
#include <QScopeGuard>
#include <QTemporaryDir>
#include "SettingsStore.h"
#include "SidecarService.h"
#include "ThemeAssets.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"

// Format 13: layouts, edits and themes are written as stacks, where an older
// build looks for none of them. A real ThemeStore over a temp MELO_CONFIG_DIR.
class TestBarStacks : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    QByteArray configWas_;
    bool configWasSet_ = false;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    static QJsonObject readJson(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    static QByteArray bytesOf(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? f.readAll() : QByteArray();
    }
    static void writeJson(const QString& path, const QJsonObject& o) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QFile f(path);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(o).toJson());
    }
    static void writePng(const QString& path) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QImage img(4, 4, QImage::Format_ARGB32);
        img.fill(QColor("#c08040"));
        QVERIFY(img.save(path, "PNG"));
    }
    // a theme archive's theme.json, or a loose file's object
    static QJsonObject exportedTheme(const QString& path) {
        const QByteArray b = bytesOf(path);
        return ThemeAssets::looksLikeArchive(b) ? ThemeAssets::readArchive(b).theme : QJsonDocument::fromJson(b).object();
    }
    static QJsonObject fixture(const QString& name) {
        return readJson(QStringLiteral(MELO_SOURCE_DIR "/tests/cpp/data/bar-v12/") + name);
    }
    static bool stacked(const QVariantMap& doc) { return stacked(QJsonObject::fromVariantMap(doc)); }
    static bool stacked(const QJsonObject& doc) {
        return !doc["items"].toArray().isEmpty() && !doc.contains("rows");
    }
    // a rows bar of one panel whose look is a picture
    static QJsonObject pictureBar(const QString& src) {
        const QJsonObject look{{"layers", QJsonArray{QJsonObject{{"source", "image"}, {"params", QJsonObject{{"src", src}}}}}}};
        const QJsonObject panel{{"type", "panel"}, {"look", look},
                                {"rows", QJsonArray{QJsonObject{{"height", 20}, {"cells", QJsonArray{QJsonObject{{"type", "spacer"}, {"w", 20}}}}}}}};
        return QJsonObject{{"height", 40}, {"rows", QJsonArray{QJsonObject{{"height", 40}, {"cells", QJsonArray{panel}}}}}};
    }
    // every picture src in a document
    static QStringList srcs(const QVariantMap& doc) { return ThemeAssets::pictures(QJsonObject::fromVariantMap(doc)); }
    QString path(const QString& rel) const { return dir_.path() + u'/' + rel; }
    QStringList filesUnder(const QString& rel) const {
        QStringList out;
        QDirIterator it(path(rel), QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) out << it.next();
        return out;
    }
    ThemeStore* reloaded(SettingsStore* settings) {
        auto* s = new ThemeStore(settings, this);
        s->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        return s;
    }
    // a slot's stored values: {barEdits entry or absent, layoutOverrides entry or absent}
    QVariant uiSlot(SettingsStore* s, const char* key, const QString& slot) {
        const QVariantMap m = s->uiGet(QLatin1String(key), QVariantMap{}).toMap();
        return m.contains(slot) ? m.value(slot) : QVariant();
    }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        configWasSet_ = qEnvironmentVariableIsSet("MELO_CONFIG_DIR");
        configWas_ = qgetenv("MELO_CONFIG_DIR");
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QPalette p;
        p.setColor(QPalette::Highlight, QColor("#3daee9"));
        QGuiApplication::setPalette(p);
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        store_->setActive(QStringLiteral("modern"));
    }
    void cleanupTestCase() {
        if (configWasSet_) qputenv("MELO_CONFIG_DIR", configWas_); else qunsetenv("MELO_CONFIG_DIR");
    }
    void cleanup() {
        for (const char* slot : {"barMain", "barNp", "barMini"}) store_->clearLayoutOverride(QLatin1String(slot));
    }

    void aSavedLayoutIsFormat13() {
        const QString id = store_->saveLayoutDoc(store_->layoutDoc(QStringLiteral("rows")), QStringLiteral("Saved"));
        QVERIFY(!id.isEmpty());
        const QJsonObject file = readJson(path(QStringLiteral("presets/bar/%1.json").arg(id)));
        QCOMPARE(file["format"].toInt(), 13);
        QCOMPARE(file["kind"].toString(), QStringLiteral("bar"));
        QCOMPARE(file["id"].toString(), id);
        QCOMPARE(file["name"].toString(), QStringLiteral("Saved"));
        QVERIFY(stacked(file["doc"].toObject()));
        QVERIFY(!file["doc"].toObject().contains("id"));
        QVERIFY(!file["doc"].toObject().contains("name"));
        QCOMPARE(store_->layoutName(id), QStringLiteral("Saved"));
        QCOMPARE(store_->layoutName(QStringLiteral("centre")), QStringLiteral("Centre"));
        QVERIFY(!file.contains("body"));
        QCOMPARE(filesUnder(QStringLiteral("presets/layout")), QStringList{});
        QVERIFY(stacked(store_->layoutDoc(id)));
    }
    // a layout file newer than this build draws; a save keeps its format and what the build does not know
    void aNewerLayoutKeepsWhatItDoesNotKnow() {
        const int newer = ThemeFormat::kLayoutFormat + 1;
        QJsonObject doc = QJsonObject::fromVariantMap(store_->layoutDoc(QStringLiteral("strip")));
        doc["futureKey"] = QJsonObject{{"a", 1}};
        QJsonArray items = doc["items"].toArray();
        QJsonObject first = items[0].toObject();
        first["futureItemKey"] = 7;
        items[0] = first;
        doc["items"] = items;
        const QString file = path(QStringLiteral("presets/bar/next.json"));
        writeJson(file, QJsonObject{{"id", "next"}, {"name", "Next"}, {"kind", "layout"}, {"format", newer}, {"doc", doc}});
        ThemeStore* again = reloaded(settings_);
        QVariantMap shown = again->layoutDoc(QStringLiteral("next"));
        QCOMPARE(shown.value("futureKey").toMap().value("a").toInt(), 1);
        shown["height"] = 66;
        again->setLayoutDoc(QStringLiteral("next"), shown);
        const QJsonObject written = readJson(file);
        QCOMPARE(written["format"].toInt(), newer);
        QCOMPARE(written["doc"].toObject()["height"].toInt(), 66);
        QCOMPARE(written["doc"].toObject()["futureKey"].toObject()["a"].toInt(), 1);
        QCOMPARE(written["doc"].toObject()["items"].toArray()[0].toObject()["futureItemKey"].toInt(), 7);
        // import takes it, and keeps its format
        QTemporaryDir out;
        const QString loose = out.path() + QStringLiteral("/next.json");
        writeJson(loose, written);
        const QString id = again->importPreset(loose);
        QVERIFY2(!id.isEmpty(), qPrintable(again->lastError()));
        QCOMPARE(readJson(path(QStringLiteral("presets/bar/%1.json").arg(id)))["format"].toInt(), newer);
        again->deletePreset(QStringLiteral("layout"), id);
        again->deletePreset(QStringLiteral("layout"), QStringLiteral("next"));
        delete again;
    }
    // format 13: centreScrub is the bar document's
    void centreCarriesItsCentreScrub() {
        QCOMPARE(store_->layoutDoc(QStringLiteral("centre")).value("centreScrub").toString(), QStringLiteral("auto"));
        const QJsonObject oldEdit{{"id", "centre"}, {"items", QJsonArray{}}};
        QCOMPARE(ThemeFormat::stackLayout(oldEdit)["centreScrub"].toString(), QStringLiteral("auto"));
        const QJsonObject other{{"items", QJsonArray{}}};
        QCOMPARE(ThemeFormat::stackLayout(other), other);
        QCOMPARE(ThemeFormat::stackLayout(QJsonObject{{"id", "mine"}, {"items", QJsonArray{}}}), other);
    }
    // an id is unique in its tree: on load a later copy takes <id>#<n>; a variant is a tree of its own
    void aDuplicateIdTakesAFreshOne() {
        const QJsonObject eq{{"type", "button"}, {"id", "eq"}};
        const QJsonObject doc{{"items", QJsonArray{eq, QJsonObject{{"type", "panel"}, {"items", QJsonArray{eq, eq}}}}},
                              {"variants", QJsonArray{QJsonObject{{"maxWidth", 400}, {"items", QJsonArray{eq}}}}}};
        const QJsonObject now = ThemeFormat::stackLayout(doc);
        const QJsonArray items = now["items"].toArray();
        QCOMPARE(items[0].toObject()["id"].toString(), QStringLiteral("eq"));
        const QJsonArray inner = items[1].toObject()["items"].toArray();
        QCOMPARE(inner[0].toObject()["id"].toString(), QStringLiteral("eq#2"));
        QCOMPARE(inner[1].toObject()["id"].toString(), QStringLiteral("eq#3"));
        QCOMPARE(now["variants"].toArray()[0].toObject()["items"].toArray()[0].toObject()["id"].toString(), QStringLiteral("eq"));
        QCOMPARE(ThemeFormat::stackLayout(now), now);
    }
    // each built-in player preset keeps its centreScrub, and gives it to every slot drawing Centre
    void playerPresetsKeepTheirCentreScrub() {
        const QHash<QString, QString> want{{"bi-ply-classic", "auto"}, {"bi-ply-centre", "auto"}, {"bi-ply-rows", "auto"},
                                           {"bi-ply-floating", "under"}, {"bi-ply-strip", "auto"}, {"bi-ply-ministrip", "auto"}};
        store_->setActive(QStringLiteral("modern"));
        int seen = 0;
        for (const QVariant& v : store_->presets(QStringLiteral("player"))) {
            const QVariantMap p = v.toMap();
            const QString id = p.value("id").toString();
            if (!want.contains(id)) continue;
            ++seen;
            store_->applyPreset(QStringLiteral("player"), id);
            int centres = 0;
            for (const char* s : {"barMain", "barNp", "barMini"}) {
                const QString slot = QLatin1String(s);
                if (store_->settings().value(slot).toString() != QLatin1String("centre")) continue;
                ++centres;
                const QVariantMap doc = store_->hasLayoutOverride(slot) ? store_->layoutOverride(slot) : store_->layoutDoc(QStringLiteral("centre"));
                QVERIFY2(doc.value("centreScrub").toString() == want.value(id), qPrintable(id + " " + slot));
            }
            if (id != QLatin1String("bi-ply-rows") && id != QLatin1String("bi-ply-strip")) QVERIFY2(centres > 0, qPrintable(id));
            QCOMPARE(store_->matchingPreset(QStringLiteral("player")), id);
            store_->discard();
        }
        QCOMPARE(seen, 6);
        // an older saved player preset keeps its own
        writeJson(path(QStringLiteral("presets/player/old-floating.json")),
                  QJsonObject{{"id", "old-floating"}, {"name", "Old"}, {"kind", "player"},
                              {"body", QJsonObject{{"barNp", "centre"}, {"centreScrub", "edge"}}}});
        ThemeStore* again = reloaded(settings_);
        again->setActive(QStringLiteral("modern"));
        again->applyPreset(QStringLiteral("player"), QStringLiteral("old-floating"));
        QCOMPARE(again->layoutOverride(QStringLiteral("barNp")).value("centreScrub").toString(), QStringLiteral("edge"));
        again->discard();
        delete again;
        QFile::remove(path(QStringLiteral("presets/player/old-floating.json")));
    }
    void aThemesCentreScrubMovesOntoACopy() {
        writeJson(path(QStringLiteral("themes/scrub12.json")),
                  QJsonObject{{"version", 12}, {"id", "scrub12"}, {"name", "Scrub"},
                              {"palette", QJsonObject{{"accent", "#3daee9"}}},
                              {"settings", QJsonObject{{"barMain", "rows"}, {"barNp", "centre"}, {"centreScrub", "edge"}}}});
        writeJson(path(QStringLiteral("themes/scrubauto.json")),
                  QJsonObject{{"version", 12}, {"id", "scrubauto"}, {"name", "Scrub auto"},
                              {"palette", QJsonObject{{"accent", "#3daee9"}}},
                              {"settings", QJsonObject{{"barNp", "centre"}, {"centreScrub", "auto"}}}});
        ThemeStore* again = reloaded(settings_);
        const QJsonObject file = readJson(path(QStringLiteral("themes/scrub12.json")));
        QCOMPARE(file["version"].toInt(), 12);
        const QJsonObject ts = file["settings"].toObject();
        QVERIFY(!ts.contains("centreScrub"));
        QCOMPARE(ts["barMain"].toString(), QStringLiteral("rows"));
        const QString lid = ts["barNp"].toString();
        QVERIFY(lid != QLatin1String("centre"));
        const QVariantMap doc = again->layoutDoc(lid);
        QCOMPARE(doc.value("centreScrub").toString(), QStringLiteral("edge"));
        QVERIFY(!doc.value("variants").toList().isEmpty());
        const QJsonObject autoFile = readJson(path(QStringLiteral("themes/scrubauto.json")));
        QVERIFY(!autoFile["settings"].toObject().contains("centreScrub"));
        QCOMPARE(autoFile["settings"].toObject()["barNp"].toString(), QStringLiteral("centre"));
        delete again;
        QFile::remove(path(QStringLiteral("themes/scrub12.json")));
        QFile::remove(path(QStringLiteral("themes/scrubauto.json")));
    }
    void aStoredCentreScrubMovesOntoTheEdit() {
        store_->setActive(QStringLiteral("modern"));
        // Modern draws no slot with Centre: the key goes and nothing is edited
        settings_->uiSet(QStringLiteral("centreScrub"), QStringLiteral("under"));
        QVERIFY(!settings_->uiHas(QStringLiteral("centreScrub")));
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barNp")));
        // Now playing chosen as Centre: its edit takes the mode
        settings_->uiSet(QStringLiteral("barNp"), QStringLiteral("centre"));
        settings_->uiSet(QStringLiteral("centreScrub"), QStringLiteral("under"));
        QVERIFY(!settings_->uiHas(QStringLiteral("centreScrub")));
        QCOMPARE(store_->layoutOverride(QStringLiteral("barNp")).value("centreScrub").toString(), QStringLiteral("under"));
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barMain")));
        settings_->uiSet(QStringLiteral("centreScrub"), QStringLiteral("auto"));
        QVERIFY(!settings_->uiHas(QStringLiteral("centreScrub")));
        settings_->uiApply({}, {QStringLiteral("barNp")});
    }
    // a format-13 file from before kind "bar": its kind "layout", its document holding id and name
    void anEarlierFormat13FileLoads() {
        QJsonObject doc = QJsonObject::fromVariantMap(store_->layoutDoc(QStringLiteral("strip")));
        doc["id"] = QStringLiteral("early");
        doc["name"] = QStringLiteral("Early");
        const QString file = path(QStringLiteral("presets/bar/early.json"));
        writeJson(file, QJsonObject{{"id", "early"}, {"name", "Early"}, {"kind", "layout"}, {"format", 13}, {"doc", doc}});
        ThemeStore* again = reloaded(settings_);
        const QVariantMap shown = again->layoutDoc(QStringLiteral("early"));
        QVERIFY(!shown.contains("id"));
        QVERIFY(!shown.contains("name"));
        QCOMPARE(again->layoutName(QStringLiteral("early")), QStringLiteral("Early"));
        QTemporaryDir out;
        const QString loose = out.path() + QStringLiteral("/early.json");
        writeJson(loose, readJson(file));
        const QString id = again->importPreset(loose);
        QVERIFY2(!id.isEmpty(), qPrintable(again->lastError()));
        const QJsonObject stored = readJson(path(QStringLiteral("presets/bar/%1.json").arg(id)));
        QCOMPARE(stored["kind"].toString(), QStringLiteral("bar"));
        QVERIFY(!stored["doc"].toObject().contains("id"));
        // a theme whose bars entry is the document itself
        const QString tfile = out.path() + QStringLiteral("/early-theme.json");
        writeJson(tfile, QJsonObject{{"version", 13}, {"id", "early-theme"}, {"name", "Early theme"},
                                     {"palette", QJsonObject{{"accent", "#3daee9"}}},
                                     {"settings", QJsonObject{{"barMain", "early"}}}, {"bars", QJsonObject{{"early", doc}}}});
        const QString tid = again->importTheme(tfile);
        QVERIFY2(!tid.isEmpty(), qPrintable(again->lastError()));
        const QString lid = readJson(path(QStringLiteral("themes/%1.json").arg(tid)))["settings"].toObject()["barMain"].toString();
        QCOMPARE(again->layoutName(lid), QStringLiteral("Early"));
        QCOMPARE(again->layoutDoc(lid).value("height").toInt(), doc["height"].toInt());
        again->deletePreset(QStringLiteral("layout"), id);
        again->deletePreset(QStringLiteral("layout"), lid);
        again->deletePreset(QStringLiteral("layout"), QStringLiteral("early"));
        again->deleteTheme(tid);
        delete again;
    }
    void anOldSavedLayoutLoadsConverted() {
        const QString file = path(QStringLiteral("presets/layout/x.json"));
        writeJson(file, QJsonObject{{"id", "x"}, {"name", "Old"}, {"kind", "layout"}, {"body", fixture("rows.json")}});
        const QByteArray before = bytesOf(file);
        ThemeStore* again = reloaded(settings_);
        const QVariantMap doc = again->layoutDoc(QStringLiteral("x"));
        QVERIFY(stacked(doc));
        QCOMPARE(QJsonObject::fromVariantMap(doc), ThemeFormat::stackLayout(fixture("rows.json")));
        QCOMPARE(bytesOf(file), before);
        QVERIFY(!QFileInfo::exists(path(QStringLiteral("presets/bar/x.json"))));
        delete again;
    }
    void savingAnOldLayoutWritesTheNewFile() {
        const QString file = path(QStringLiteral("presets/layout/x2.json"));
        writePng(path(QStringLiteral("presets/layout/x2/pictures/p.png")));
        QJsonObject body = pictureBar(QStringLiteral("pictures/p.png"));
        body["name"] = QStringLiteral("Old pictured");
        writeJson(file, QJsonObject{{"id", "x2"}, {"name", "Old pictured"}, {"kind", "layout"}, {"body", body}});
        const QByteArray before = bytesOf(file);
        ThemeStore* again = reloaded(settings_);
        QVariantMap doc = again->layoutDoc(QStringLiteral("x2"));
        QVERIFY(stacked(doc));
        doc["height"] = 61;
        again->setLayoutDoc(QStringLiteral("x2"), doc);
        const QJsonObject written = readJson(path(QStringLiteral("presets/bar/x2.json")));
        QCOMPARE(written["format"].toInt(), 13);
        QVERIFY(stacked(written["doc"].toObject()));
        QCOMPARE(written["doc"].toObject()["height"].toInt(), 61);
        QVERIFY(!written.contains("body"));
        const QString pic = path(QStringLiteral("presets/bar/x2/pictures/p.png"));
        QVERIFY2(QFileInfo::exists(pic), qPrintable(pic));
        QCOMPARE(srcs(written["doc"].toObject().toVariantMap()), QStringList{QStringLiteral("pictures/p.png")});
        QCOMPARE(bytesOf(file), before);
        delete again;
        // the new file is the one read
        again = reloaded(settings_);
        const QVariantMap back = again->layoutDoc(QStringLiteral("x2"));
        QCOMPARE(back.value("height").toInt(), 61);
        QCOMPARE(srcs(back), QStringList{QUrl::fromLocalFile(pic).toString()});
        delete again;
    }
    void deletingALayoutTakesBothFiles() {
        writePng(path(QStringLiteral("presets/layout/y/pictures/p.png")));
        QJsonObject body = pictureBar(QStringLiteral("pictures/p.png"));
        writeJson(path(QStringLiteral("presets/layout/y.json")), QJsonObject{{"id", "y"}, {"name", "Y"}, {"kind", "layout"}, {"body", body}});
        ThemeStore* again = reloaded(settings_);
        again->setLayoutDoc(QStringLiteral("y"), again->layoutDoc(QStringLiteral("y")));
        for (const char* p : {"presets/layout/y.json", "presets/layout/y", "presets/bar/y.json", "presets/bar/y"})
            QVERIFY2(QFileInfo::exists(path(QLatin1String(p))), p);
        again->deletePreset(QStringLiteral("layout"), QStringLiteral("y"));
        for (const char* p : {"presets/layout/y.json", "presets/layout/y", "presets/bar/y.json", "presets/bar/y"})
            QVERIFY2(!QFileInfo::exists(path(QLatin1String(p))), p);
        delete again;
        again = reloaded(settings_);
        for (const QVariant& v : again->presets(QStringLiteral("layout")))
            QVERIFY(v.toMap().value("id").toString() != QLatin1String("y"));
        delete again;
    }
    // an id read from a file is a file name: one holding a path, or naming another file, is not loaded
    void aLayoutIdWithAPathIsNotLoaded() {
        const QString id = store_->saveLayoutDoc(store_->layoutDoc(QStringLiteral("rows")), QStringLiteral("Bad"));
        const QString file = path(QStringLiteral("presets/bar/%1.json").arg(id));
        for (const QString& bad : {QStringLiteral("../../escaped"), QStringLiteral("other")}) {
            QJsonObject o = readJson(file);
            o["id"] = bad;
            writeJson(file, o);
            ThemeStore* again = reloaded(settings_);
            for (const QVariant& v : again->presets(QStringLiteral("layout"))) {
                QVERIFY(v.toMap().value("id").toString() != bad);
                QVERIFY(v.toMap().value("id").toString() != id);
            }
            delete again;
        }
        QFile::remove(file);
    }
    void anEditGoesToBarEdits() {
        QVariantMap doc = store_->layoutDoc(QStringLiteral("rows"));
        doc["height"] = 88;
        settings_->uiSet(QStringLiteral("layoutOverrides"), QVariantMap{{"barMain", QVariantMap{{"height", 1}}}});
        store_->setLayoutOverride(QStringLiteral("barMain"), doc);
        QCOMPARE(uiSlot(settings_, "barEdits", QStringLiteral("barMain")).toMap().value("height").toInt(), 88);
        const QVariant old = uiSlot(settings_, "layoutOverrides", QStringLiteral("barMain"));
        QVERIFY(old.isValid());
        QCOMPARE(old.toMap(), QVariantMap{});
        QVERIFY(store_->hasLayoutOverride(QStringLiteral("barMain")));
        QCOMPARE(store_->layoutOverride(QStringLiteral("barMain")).value("height").toInt(), 88);
        store_->clearLayoutOverride(QStringLiteral("barMain"));
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barMain")));
        QCOMPARE(uiSlot(settings_, "barEdits", QStringLiteral("barMain")).toMap(), QVariantMap{});
        QCOMPARE(uiSlot(settings_, "layoutOverrides", QStringLiteral("barMain")).toMap(), QVariantMap{});
    }
    void anOldEditLoadsConverted() {
        settings_->uiApply({{QStringLiteral("layoutOverrides"), QVariantMap{{"barMain", fixture("rows.json").toVariantMap()}}}},
                           {QStringLiteral("barEdits")});
        const QVariantMap o = store_->layoutOverride(QStringLiteral("barMain"));
        QVERIFY(stacked(o));
        QVERIFY(store_->hasLayoutOverride(QStringLiteral("barMain")));
        // an entry in barEdits, even an empty one, wins
        settings_->uiSet(QStringLiteral("barEdits"), QVariantMap{{"barMain", QVariantMap{}}});
        QVERIFY(!store_->hasLayoutOverride(QStringLiteral("barMain")));
    }
    // ui.barEdits is format 13: its keys load as written; ui.layoutOverrides takes the renames
    void anEditKeepsItsKeys() {
        const QVariantMap edit{{"items", QVariantList{QVariantMap{{"type", "spacer"}, {"minWidth", 300}}}}};
        const auto child = [this] { return store_->layoutOverride(QStringLiteral("barMain"))["items"].toList().value(0).toMap(); };
        settings_->uiApply({{QStringLiteral("barEdits"), QVariantMap{{"barMain", edit}}}}, {QStringLiteral("layoutOverrides")});
        QCOMPARE(child().value("minWidth").toInt(), 300);
        settings_->uiApply({{QStringLiteral("layoutOverrides"), QVariantMap{{"barMain", edit}}}}, {QStringLiteral("barEdits")});
        QCOMPARE(child().value("hideUnder").toInt(), 300);
        QVERIFY(!child().contains("minWidth"));
        settings_->uiApply({}, {QStringLiteral("barEdits"), QStringLiteral("layoutOverrides")});
    }
    void anExportedLayoutIsFormat13() {
        QTemporaryDir out;
        const QString file = out.path() + QStringLiteral("/bar.json");
        QVariantMap doc = store_->layoutDoc(QStringLiteral("strip"));
        doc["name"] = QStringLiteral("Exported");
        QVERIFY(store_->exportLayoutDoc(doc, file));
        const QJsonObject p = readJson(file);
        QCOMPARE(p["format"].toInt(), 13);
        QCOMPARE(p["kind"].toString(), QStringLiteral("bar"));
        QVERIFY(stacked(p["doc"].toObject()));
        QVERIFY(!p.contains("body"));
        const QString id = store_->importPreset(file);
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(stacked(store_->layoutDoc(id)));
        QCOMPARE(readJson(path(QStringLiteral("presets/bar/%1.json").arg(id)))["format"].toInt(), 13);
        // an older melo's export
        const QString old = out.path() + QStringLiteral("/old.json");
        writeJson(old, QJsonObject{{"id", "rows-test"}, {"name", "Older"}, {"kind", "layout"}, {"body", fixture("rows.json")}});
        const QString oid = store_->importPreset(old);
        QVERIFY2(!oid.isEmpty(), qPrintable(store_->lastError()));
        QCOMPARE(QJsonObject::fromVariantMap(store_->layoutDoc(oid))["items"], ThemeFormat::stackLayout(fixture("rows.json"))["items"]);
        const QJsonObject stored = readJson(path(QStringLiteral("presets/bar/%1.json").arg(oid)));
        QVERIFY(stacked(stored["doc"].toObject()));
        QVERIFY(!stored.contains("body"));
    }
    void aSavedThemeCarriesBars() {
        store_->setActive(QStringLiteral("modern"));
        QVariantMap doc = store_->layoutDoc(QStringLiteral("rows"));
        doc["height"] = 93;
        store_->setLayoutOverride(QStringLiteral("barMain"), doc);
        QTemporaryDir out;
        // exported with the edit on screen
        const QString live = out.path() + QStringLiteral("/live") + ThemeAssets::archiveSuffix();
        QVERIFY(store_->exportLive(live));
        const QJsonObject lt = exportedTheme(live);
        QCOMPARE(lt["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!lt.contains("layouts"));
        const QJsonObject lbar = lt["bars"].toObject()[lt["settings"].toObject()["barMain"].toString()].toObject()["doc"].toObject();
        QVERIFY(stacked(lbar));
        QCOMPARE(lbar["height"].toInt(), 93);
        // saved, then exported
        const QString id = store_->saveThemeAs(QStringLiteral("Stacked"), {});
        QVERIFY(!id.isEmpty());
        const QJsonObject saved = readJson(path(QStringLiteral("themes/%1.json").arg(id)));
        QCOMPARE(saved["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!saved.contains("layouts"));
        const QString file = out.path() + QStringLiteral("/saved") + ThemeAssets::archiveSuffix();
        QVERIFY(store_->exportTheme(id, file));
        const QJsonObject t = exportedTheme(file);
        QCOMPARE(t["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!t.contains("layouts"));
        const QJsonObject entry = t["bars"].toObject()[t["settings"].toObject()["barMain"].toString()].toObject();
        QVERIFY(!entry["name"].toString().isEmpty());
        const QJsonObject bar = entry["doc"].toObject();
        QVERIFY(stacked(bar));
        QCOMPARE(bar["height"].toInt(), 93);
        // and it comes back in
        const QString back = store_->importTheme(file);
        QVERIFY2(!back.isEmpty(), qPrintable(store_->lastError()));
        const QString lid = readJson(path(QStringLiteral("themes/%1.json").arg(back)))["settings"].toObject()["barMain"].toString();
        QCOMPARE(store_->layoutDoc(lid).value("height").toInt(), 93);
        store_->setActive(QStringLiteral("modern"));
    }
    void aHiddenItemAndANameSurviveSaveAndExport() {
        store_->setActive(QStringLiteral("modern"));
        const QVariantMap stack{{"type", "panel"}, {"name", "Transport"},
                                {"items", QVariantList{QVariantMap{{"type", "play"}, {"hidden", true}}}}};
        QVariantMap doc = store_->layoutDoc(QStringLiteral("rows"));
        doc["items"] = QVariantList{stack};
        store_->setLayoutOverride(QStringLiteral("barMain"), doc);
        const auto carries = [](const QVariantMap& d) {
            const QVariantMap s = d.value("items").toList().value(0).toMap();
            return s.value("name").toString() == QLatin1String("Transport")
                && s.value("items").toList().value(0).toMap().value("hidden").toBool();
        };
        // saved as a theme, then read back by a fresh store
        const QString id = store_->saveThemeAs(QStringLiteral("Hidden and named"), {});
        QVERIFY(!id.isEmpty());
        const QString lid = readJson(path(QStringLiteral("themes/%1.json").arg(id)))["settings"].toObject()["barMain"].toString();
        QVERIFY(!lid.isEmpty());
        ThemeStore* again = reloaded(settings_);
        QVERIFY2(carries(again->layoutDoc(lid)), qPrintable(QJsonDocument(QJsonObject::fromVariantMap(again->layoutDoc(lid))).toJson()));
        delete again;
        // exported as a layout, then imported
        QTemporaryDir out;
        const QString file = out.path() + QStringLiteral("/named") + store_->layoutSuffix(doc);
        QVERIFY(store_->exportLayoutDoc(doc, file));
        const QString pid = store_->importPreset(file, QStringLiteral("layout"));
        QVERIFY2(!pid.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(carries(store_->layoutDoc(pid)));
        store_->setActive(QStringLiteral("modern"));
    }
    void anOldThemesLayoutsLoadConverted() {
        QJsonObject deck = fixture("rows.json");
        deck["name"] = QStringLiteral("Deck");
        writeJson(path(QStringLiteral("themes/old12.json")),
                  QJsonObject{{"version", 12}, {"id", "old12"}, {"name", "Old twelve"},
                              {"palette", QJsonObject{{"accent", "#3daee9"}}},
                              {"settings", QJsonObject{{"barMain", "deck"}}}, {"layouts", QJsonObject{{"deck", deck}}}});
        ThemeStore* again = reloaded(settings_);
        const QJsonObject file = readJson(path(QStringLiteral("themes/old12.json")));
        QVERIFY(!file.contains("layouts"));
        const QString lid = file["settings"].toObject()["barMain"].toString();
        QVERIFY(!lid.isEmpty() && lid != QLatin1String("deck"));
        const QJsonObject preset = readJson(path(QStringLiteral("presets/bar/%1.json").arg(lid)));
        QCOMPARE(preset["format"].toInt(), 13);
        QVERIFY(stacked(preset["doc"].toObject()));
        QVERIFY(stacked(again->layoutDoc(lid)));
        delete again;
    }
    void anOlderBuildFindsNoFormat13Layout() {
        QTemporaryDir fresh, out;
        qputenv("MELO_CONFIG_DIR", fresh.path().toLocal8Bit());
        const auto back = qScopeGuard([this] { qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit()); });
        {
            SidecarService sidecar;
            SettingsStore settings(&sidecar);
            ThemeStore store(&settings);
            store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            store.setActive(QStringLiteral("modern"));
            const QString saved = store.saveLayoutDoc(store.layoutDoc(QStringLiteral("strip")), QStringLiteral("Mine"));
            store.setSlotLayout(QStringLiteral("barMain"), saved);
            QVariantMap edit = store.layoutDoc(QStringLiteral("centre"));
            edit["height"] = 70;
            store.setLayoutOverride(QStringLiteral("barNp"), edit);
            QVERIFY(store.hasLayoutOverride(QStringLiteral("barNp")));
            const QString lfile = out.path() + QStringLiteral("/l.json");
            QVERIFY(store.exportLayoutDoc(store.layoutDoc(saved), lfile));
            QVERIFY(!readJson(lfile).contains("body"));
            const QString live = out.path() + QStringLiteral("/live") + ThemeAssets::archiveSuffix();
            QVERIFY(store.exportLive(live));
            QVERIFY(!exportedTheme(live).contains("layouts"));
            const QString id = store.saveThemeAs(QStringLiteral("Later"), {});
            QVERIFY(!id.isEmpty());
            const QString tfile = out.path() + QStringLiteral("/t") + ThemeAssets::archiveSuffix();
            QVERIFY(store.exportTheme(id, tfile));
            QVERIFY(!exportedTheme(tfile).contains("layouts"));
            for (const QVariant& v : settings.uiGet(QStringLiteral("layoutOverrides"), QVariantMap{}).toMap())
                QCOMPARE(v.toMap(), QVariantMap{});
            const QDir themes(fresh.path() + QStringLiteral("/themes"));
            for (const QString& f : themes.entryList({"*.json"}, QDir::Files))
                QVERIFY2(!readJson(themes.filePath(f)).contains("layouts"), qPrintable(f));
        }
        QDirIterator it(fresh.path() + QStringLiteral("/presets/layout"), QDir::Files, QDirIterator::Subdirectories);
        QVERIFY2(!it.hasNext(), it.hasNext() ? qPrintable(it.next()) : "");
        QVERIFY(!QDir(fresh.path() + QStringLiteral("/presets/bar")).entryList({"*.json"}, QDir::Files).isEmpty());
    }
    void builtInLayoutsAreStacks() {
        const QJsonObject old = fixture("builtins.json");
        QCOMPARE(QStringList(old.keys()), QStringList({"centre", "ministrip", "rows", "strip"}));
        for (const QString& id : ThemeFormat::builtInLayoutIds()) {
            const QJsonObject b = ThemeFormat::builtInLayout(id);
            QVERIFY2(stacked(b), qPrintable(id));
            QCOMPARE(b, ThemeFormat::stackLayout(old[id].toObject()));
        }
    }
    void gelsBarIsStacks() {
        const QJsonObject gel = readJson(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/gel/theme.json"));
        QCOMPARE(gel["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!gel.contains("layouts"));
        QCOMPARE(gel["bars"].toObject()["gel-player"].toObject()["name"].toString(), QStringLiteral("Gel"));
        const QJsonObject bar = gel["bars"].toObject()["gel-player"].toObject()["doc"].toObject();
        QVERIFY(stacked(bar));
        QCOMPARE(bar, ThemeFormat::stackLayout(fixture("gel-player.json")));
        const QJsonObject hifi = readJson(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes/hifi/theme.json"));
        QCOMPARE(hifi["version"].toInt(), ThemeFormat::kThemeVersion);
        QVERIFY(!hifi.contains("layouts"));
        QVERIFY(hifi["bars"].toObject().contains("hifi-deck"));
    }
};

QTEST_MAIN(TestBarStacks)
#include "tst_barstacks.moc"
