#include <QtTest>
#include <QColor>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QGuiApplication>
#include <QImage>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPalette>
#include <QSignalSpy>
#include <QTemporaryDir>
#include "SettingsStore.h"
#include "ThemeAssets.h"
#include "../plugins/ZipWriter.h"
#include "SidecarService.h"
#include "ThemeFormat.h"
#include "ThemeStore.h"

// A bar panel's look and a transport key's face given inline are drawn under
// a palette key of their own: a real ThemeStore over a temp MELO_CONFIG_DIR.
class TestBarPanels : public QObject {
    Q_OBJECT

    QTemporaryDir dir_;
    SidecarService* sidecar_ = nullptr;
    SettingsStore* settings_ = nullptr;
    ThemeStore* store_ = nullptr;

    // an entry's colour as Qt reads it: a string, or an object's `colour`
    static QString hexOf(const QVariant& v) {
        const QString s = v.typeId() == QMetaType::QVariantMap ? v.toMap().value("colour").toString() : v.toString();
        const QColor c(s);
        return c.isValid() ? c.name(QColor::HexArgb) : QStringLiteral("<%1>").arg(s);
    }
    // a main bar of one panel with this look
    static QVariantMap panelBar(const QJsonValue& look) {
        const QJsonObject panel{{"type", "panel"}, {"look", look},
                                {"rows", QJsonArray{QJsonObject{{"height", 20}, {"cells", QJsonArray{QJsonObject{{"type", "spacer"}, {"w", 20}}}}}}}};
        return QJsonObject{{"height", 40}, {"rows", QJsonArray{QJsonObject{{"height", 40}, {"cells", QJsonArray{panel}}}}}}.toVariantMap();
    }
    static QStringList inlineKeys(const QVariantMap& pal) {
        QStringList out;
        for (auto it = pal.constBegin(); it != pal.constEnd(); ++it)
            if (it.key().startsWith(u'~')) out << it.key();
        return out;
    }
    static bool fileHasInlineKey(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) && f.readAll().contains("\"~");
    }
    // a look of one picture layer
    static QJsonObject pictureLook(const QString& src) {
        return QJsonObject{{"layers", QJsonArray{QJsonObject{{"source", "image"}, {"params", QJsonObject{{"src", src}}}}}}};
    }
    static QString lookSrc(const QVariantMap& doc) {
        const QJsonObject panel = QJsonObject::fromVariantMap(doc)["rows"].toArray()[0].toObject()["cells"].toArray()[0].toObject();
        return panel["look"].toObject()["layers"].toArray()[0].toObject()["params"].toObject()["src"].toString();
    }
    static void writePng(const QString& path) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        QImage img(4, 4, QImage::Format_ARGB32);
        img.fill(QColor("#c08040"));
        QVERIFY(img.save(path, "PNG"));
    }
    static QJsonObject readJson(const QString& path) {
        QFile f(path);
        return f.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(f.readAll()).object() : QJsonObject{};
    }
    QStringList layoutFolders() const {
        return QDir(dir_.path() + QStringLiteral("/presets/layout")).entryList(QDir::Dirs | QDir::NoDotAndDotDot);
    }
    QString layoutDir(const QString& id) const { return dir_.path() + QStringLiteral("/presets/layout/") + id; }

private slots:
    void initTestCase() {
        QVERIFY(dir_.isValid());
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
        QPalette p;
        p.setColor(QPalette::Highlight, QColor("#3daee9"));
        QGuiApplication::setPalette(p);
        sidecar_ = new SidecarService(this);
        settings_ = new SettingsStore(sidecar_, this);
        store_ = new ThemeStore(settings_, this);
        store_->addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
    }
    void cleanup() {
        for (const char* slot : {"barMain", "barNp", "barMini"}) store_->clearLayoutOverride(QLatin1String(slot));
    }

    void anInlineKeyIsItsValue() {
        const QJsonObject a{{"colour", "#204060"}, {"params", QJsonObject{{"w", 100}}}};
        const QJsonObject b{{"params", QJsonObject{{"w", 100.0}}}, {"colour", "#204060"}};
        const QString k = ThemeFormat::inlineKey(a);
        QCOMPARE(ThemeFormat::inlineKey(b), k);
        QVERIFY(k.startsWith(u'~'));
        QCOMPARE(k.size(), 17);
        QVERIFY(ThemeFormat::inlineKey(QJsonValue("#204060")) != k);
        QCOMPARE(store_->inlineKey(a.toVariantMap()), k);
        QVERIFY(ThemeFormat::isInlineValue(QJsonValue("#204060")));
        QVERIFY(ThemeFormat::isInlineValue(a));
        QVERIFY(!ThemeFormat::isInlineValue(QJsonValue("accent")));
    }
    void anInlineLookIsDrawnUnderItsKey() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject look{{"colour", "#204060"}};
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        const QString k = ThemeFormat::inlineKey(look);
        QVERIFY2(store_->palette().contains(k), qPrintable(inlineKeys(store_->palette()).join(',')));
        QCOMPARE(hexOf(store_->palette()[k]), QStringLiteral("#ff204060"));
        // a bare hex as well
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(QJsonValue("#336699")));
        QCOMPARE(hexOf(store_->palette()[ThemeFormat::inlineKey(QJsonValue("#336699"))]), QStringLiteral("#ff336699"));
        QVERIFY(!store_->palette().contains(k));
    }
    void anInlineTintFollowsThePreset() {
        store_->setActive(QStringLiteral("hifi"));
        store_->setColourMode(QStringLiteral("dark"));
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("amber"));
        const QJsonObject look{{"colour", "#ffb444"}, {"tint", QJsonObject{{"id", "amber"}, {"l", 0}, {"c", 1}, {"h", 0}}}};
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        const QString k = ThemeFormat::inlineKey(look);
        QCOMPARE(hexOf(store_->palette()[k]), hexOf(store_->palette()["vfdInk"]));
        const QString amber = hexOf(store_->palette()[k]);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("green-vfd"));
        QCOMPARE(hexOf(store_->palette()[k]), hexOf(store_->palette()["vfdInk"]));
        QVERIFY(hexOf(store_->palette()[k]) != amber);
        store_->pickColour(QStringLiteral("dark"), QStringLiteral("amber"));
    }
    void anInlineTintTheThemeLacksDrawsItsColour() {
        store_->setActive(QStringLiteral("hifi"));
        const QJsonObject look{{"colour", "#204060"}, {"tint", QJsonObject{{"id", "nope"}, {"l", 0.2}, {"c", 1}, {"h", 0}}}};
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        QCOMPARE(hexOf(store_->palette()[ThemeFormat::inlineKey(look)]), QStringLiteral("#ff204060"));
    }
    void anInlineKeyMovesOnlyItself() {
        store_->setActive(QStringLiteral("modern"));
        QSignalSpy spy(store_, &ThemeStore::paletteMoved);
        const QJsonObject look{{"colour", "#123456"}};
        const QString k = ThemeFormat::inlineKey(look);
        store_->registerInline(look.toVariantMap());
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy[0][0].toStringList(), QStringList{k});
        QCOMPARE(spy[0][1].toBool(), false);
        QCOMPARE(hexOf(store_->palette()[k]), QStringLiteral("#ff123456"));
        // a key already drawn is no move
        store_->registerInline(look.toVariantMap());
        QCOMPARE(spy.count(), 1);
        // the next commit drops it, moving it alone
        spy.clear();
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(QJsonValue("accent")));
        QVERIFY(!store_->palette().contains(k));
        QCOMPARE(spy.count(), 1);
        QCOMPARE(spy[0][0].toStringList(), QStringList{k});
        QCOMPARE(spy[0][1].toBool(), false);
    }
    // the picker previews while other settings are written; only a layout moving drops it
    void anInlinePreviewOutlivesAnUnrelatedWrite() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject look{{"colour", "#654321"}};
        const QString k = ThemeFormat::inlineKey(look);
        store_->registerInline(look.toVariantMap());
        QVERIFY(store_->palette().contains(k));
        settings_->uiSet(QStringLiteral("windowW"), 1234);
        QVERIFY(store_->palette().contains(k));
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(QJsonValue("accent")));
        QVERIFY(!store_->palette().contains(k));
    }
    void inlineKeysNeverReachAFile() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject look{{"colour", "#204060"}};
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        QVERIFY(store_->palette().contains(ThemeFormat::inlineKey(look)));
        const QString id = store_->saveThemeAs(QStringLiteral("Panels"), {});
        QVERIFY(!id.isEmpty());
        QVERIFY(store_->palette().contains(ThemeFormat::inlineKey(look)));   // the saved theme's bar keeps it
        const QString laid = store_->saveLayoutDoc(panelBar(look), QStringLiteral("Panel bar"));
        QVERIFY(!laid.isEmpty());
        const QString out = dir_.path() + QStringLiteral("/exported-layout.json");
        QVERIFY(store_->exportLayoutDoc(panelBar(look), out));
        int files = 0;
        QDirIterator it(dir_.path(), {QStringLiteral("*.json")}, QDir::Files, QDirIterator::Subdirectories);
        while (it.hasNext()) {
            const QString f = it.next();
            ++files;
            QVERIFY2(!fileHasInlineKey(f), qPrintable(f));
        }
        QVERIFY(files >= 3);
        // a saved palette preset draws from the same palette
        const QString preset = store_->savePreset(QStringLiteral("palette"), QStringLiteral("Mine"));
        QDirIterator again(dir_.path(), {QStringLiteral("*.json")}, QDir::Files, QDirIterator::Subdirectories);
        while (again.hasNext()) { const QString f = again.next(); QVERIFY2(!fileHasInlineKey(f), qPrintable(f)); }
        Q_UNUSED(preset);
        store_->setActive(QStringLiteral("modern"));
    }
    // a group recolour that takes in a bar's colour writes no `~` override
    void aRecolouredGroupLeavesBarColoursOut() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject look{{"colour", "#204060"}};
        const QString k = ThemeFormat::inlineKey(look);
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        store_->setPalette(QVariantMap{{k, "#ff0000"}, {QStringLiteral("accent"), "#ff0000"}});
        store_->setPaletteColor(k, "#00ff00");
        store_->previewPaletteColor(k, "#0000ff");
        const QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
        QCOMPARE(inlineKeys(over), QStringList{});
        QVERIFY(over.contains(QStringLiteral("accent")));
        QCOMPARE(hexOf(store_->palette()[k]), QStringLiteral("#ff204060"));
        // one already stored never reaches a saved theme
        QVariantMap stale = over;
        stale[k] = "#ff0000";
        settings_->uiSet(QStringLiteral("paletteOverrides"), stale);
        QCOMPARE(hexOf(store_->palette()[k]), QStringLiteral("#ff204060"));
        const QString id = store_->saveThemeAs(QStringLiteral("Recoloured"), {});
        QVERIFY(!id.isEmpty());
        QVERIFY(!fileHasInlineKey(dir_.path() + QStringLiteral("/themes/") + id + QStringLiteral(".json")));
        QVERIFY(QFileInfo::exists(dir_.path() + QStringLiteral("/themes/") + id + QStringLiteral(".json")));
        store_->setActive(QStringLiteral("modern"));
        store_->discardRoles({QStringLiteral("accent")}, false);
        settings_->uiSet(QStringLiteral("paletteOverrides"), QVariantMap{});
    }
    // an inline face with no hover of its own is drawn a step away from the window
    void aBareInlineFaceHasADerivedHover() {
        store_->setActive(QStringLiteral("modern"));
        store_->setColourMode(QStringLiteral("dark"));
        const QJsonObject face{{"colour", "#204060"}};
        const QString k = ThemeFormat::inlineKey(face);
        const auto keyBar = [](const QJsonObject& key) {
            return QJsonObject{{"height", 40}, {"rows", QJsonArray{QJsonObject{{"height", 40}, {"cells", QJsonArray{key}}}}}}.toVariantMap();
        };
        store_->setLayoutOverride(QStringLiteral("barMain"), keyBar(QJsonObject{{"type", "play"}, {"disc", true}, {"face", face}}));
        QVERIFY2(store_->palette().contains(k + QStringLiteral("Hover")), qPrintable(inlineKeys(store_->palette()).join(',')));
        const bool dark = QColor(hexOf(store_->palette()[QStringLiteral("window")])).lightness() < 128;
        const QColor want = dark ? QColor("#204060").lighter(112) : QColor("#204060").darker(112);
        QCOMPARE(hexOf(store_->palette()[k + QStringLiteral("Hover")]), want.name(QColor::HexArgb));
        // a hover of its own: none derived
        store_->setLayoutOverride(QStringLiteral("barMain"),
                                  keyBar(QJsonObject{{"type", "play"}, {"disc", true}, {"face", face}, {"faceHover", "accent"}}));
        QVERIFY(!store_->palette().contains(k + QStringLiteral("Hover")));
        // never stored
        const QVariantMap over = settings_->uiGet(QStringLiteral("paletteOverrides"), QVariantMap{}).toMap();
        QCOMPARE(inlineKeys(over), QStringList{});
        // a palette face is derived under ~<face>Hover, never over the theme's own
        store_->setLayoutOverride(QStringLiteral("barMain"), keyBar(QJsonObject{{"type", "play"}, {"disc", true}, {"face", "window"}}));
        const QString wh = QStringLiteral("~windowHover");
        QVERIFY2(store_->palette().contains(wh), qPrintable(inlineKeys(store_->palette()).join(',')));
        const QColor win(hexOf(store_->palette()[QStringLiteral("window")]));
        QCOMPARE(hexOf(store_->palette()[wh]), (dark ? win.lighter(112) : win.darker(112)).name(QColor::HexArgb));
        QVERIFY(!store_->palette().contains(QStringLiteral("windowHover")));
        // a face whose hover the theme draws: none derived
        store_->setLayoutOverride(QStringLiteral("barMain"), keyBar(QJsonObject{{"type", "play"}, {"disc", true}, {"face", "accent"}}));
        QVERIFY(store_->palette().contains(QStringLiteral("accentHover")));
        QVERIFY(!store_->palette().contains(QStringLiteral("~accentHover")));
        store_->clearLayoutOverride(QStringLiteral("barMain"));
        store_->setColourMode(QStringLiteral("auto"));
    }
    void anArrangedInlineLookDrawsAfterReload() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject look{{"colour", "#405060"}};
        store_->setLayoutOverride(QStringLiteral("barNp"), panelBar(look));
        ThemeStore again(settings_);
        again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QCOMPARE(hexOf(again.palette()[ThemeFormat::inlineKey(look)]), QStringLiteral("#ff405060"));
    }
    void aPaletteKeyLookAddsNoKey() {
        store_->setActive(QStringLiteral("modern"));
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(QJsonValue("accent")));
        QCOMPARE(inlineKeys(store_->palette()), QStringList{});
    }
    void aSavedLayoutKeepsItsPicture() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/p.png"));
        const QJsonObject look = pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/p.png")).toString());
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(look));
        const QString id = store_->saveLayoutDoc(store_->layoutOverride(QStringLiteral("barMain")), QStringLiteral("Picture bar"));
        QVERIFY(!id.isEmpty());
        const QString pic = layoutDir(id) + QStringLiteral("/pictures/p.png");
        QVERIFY2(QFileInfo::exists(pic), qPrintable(pic));
        const QJsonObject file = readJson(dir_.path() + QStringLiteral("/presets/layout/") + id + QStringLiteral(".json"));
        QCOMPARE(lookSrc(file["body"].toObject().toVariantMap()), QStringLiteral("pictures/p.png"));
        QCOMPARE(lookSrc(store_->layoutDoc(id)), QUrl::fromLocalFile(pic).toString());
        // the picture's own copy outlives the one it came from
        elsewhere.remove();
        ThemeStore again(settings_);
        again.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
        QCOMPARE(lookSrc(again.layoutDoc(id)), QUrl::fromLocalFile(pic).toString());
        // saved again, it stays where it is
        store_->setLayoutDoc(id, store_->layoutDoc(id));
        QCOMPARE(lookSrc(store_->layoutDoc(id)), QUrl::fromLocalFile(pic).toString());
        QCOMPARE(QDir(layoutDir(id) + QStringLiteral("/pictures")).entryList(QDir::Files).size(), 1);
    }
    void anExportedLayoutBringsItsPicture() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/q.png"));
        const QVariantMap bar = panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/q.png")).toString()));
        const QString out = elsewhere.path() + QStringLiteral("/bar.json");
        QVERIFY(store_->exportLayoutDoc(bar, out));
        QFile f(out);
        QVERIFY(f.open(QIODevice::ReadOnly));
        QVERIFY(ThemeAssets::looksLikeArchive(f.readAll()));
        f.close();
        QFile::remove(elsewhere.path() + QStringLiteral("/q.png"));
        // a fresh config
        QTemporaryDir fresh;
        qputenv("MELO_CONFIG_DIR", fresh.path().toLocal8Bit());
        {
            SidecarService sidecar;
            SettingsStore settings(&sidecar);
            ThemeStore store(&settings);
            store.addBundledThemes(QStringLiteral(MELO_SOURCE_DIR "/src/qml/themes"));
            store.setActive(QStringLiteral("modern"));
            const QString id = store.importPreset(out);
            QVERIFY2(!id.isEmpty(), qPrintable(store.lastError()));
            const QString pic = fresh.path() + QStringLiteral("/presets/layout/") + id + QStringLiteral("/pictures/q.png");
            QVERIFY2(QFileInfo::exists(pic), qPrintable(pic));
            const QVariantMap doc = store.layoutDoc(id);
            QCOMPARE(lookSrc(doc), QUrl::fromLocalFile(pic).toString());
            store.setSlotLayout(QStringLiteral("barMain"), id);
            const QJsonObject look = QJsonObject::fromVariantMap(doc)["rows"].toArray()[0].toObject()["cells"].toArray()[0].toObject()["look"].toObject();
            const QString k = ThemeFormat::inlineKey(look);
            QVERIFY2(store.palette().contains(k), qPrintable(inlineKeys(store.palette()).join(',')));
            const QStringList srcs = ThemeAssets::pictures(QJsonObject{{"v", QJsonValue::fromVariant(store.palette()[k])}});
            QVERIFY(!srcs.isEmpty());
            for (const QString& s : srcs) QVERIFY2(QFileInfo::exists(ThemeAssets::localPath(s)), qPrintable(s));
        }
        qputenv("MELO_CONFIG_DIR", dir_.path().toLocal8Bit());
    }
    void aBundledThemesLayoutPictureResolves() {
        QTemporaryDir bundled;
        const QString tdir = bundled.path() + QStringLiteral("/pictured");
        writePng(tdir + QStringLiteral("/pictures/a.png"));
        QJsonObject x = QJsonObject::fromVariantMap(panelBar(pictureLook(QStringLiteral("pictures/a.png"))));
        x["name"] = QStringLiteral("X");
        const QJsonObject theme{{"version", ThemeFormat::kThemeVersion}, {"name", "Pictured"},
                                {"palette", QJsonObject{{"accent", "#3daee9"}}}, {"layouts", QJsonObject{{"x", x}}}};
        QFile f(tdir + QStringLiteral("/theme.json"));
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(QJsonDocument(theme).toJson());
        f.close();
        store_->addBundledThemes(bundled.path());
        QCOMPARE(lookSrc(store_->layoutDoc(QStringLiteral("x"))), QUrl::fromLocalFile(tdir + QStringLiteral("/pictures/a.png")).toString());
    }
    void aPlainLayoutStillExportsAsJson() {
        const QString out = dir_.path() + QStringLiteral("/plain-layout.json");
        QVERIFY(store_->exportLayoutDoc(panelBar(QJsonValue("accent")), out));
        QFile f(out);
        QVERIFY(f.open(QIODevice::ReadOnly));
        QJsonParseError pe{};
        const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &pe);
        QCOMPARE(pe.error, QJsonParseError::NoError);
        QCOMPARE(doc.object()["kind"].toString(), QStringLiteral("layout"));
    }
    // a layout with a picture exports as .melolayout, a plain one as .json
    void aLayoutsSuffixFollowsItsPictures() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/s.png"));
        QCOMPARE(store_->layoutSuffix(panelBar(QJsonValue("accent"))), QStringLiteral(".json"));
        QCOMPARE(store_->layoutSuffix(panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/s.png")).toString()))),
                 QStringLiteral(".melolayout"));
    }
    void aRefusedLayoutSaysSo() {
        QTemporaryDir elsewhere;
        const auto refused = [&](const QString& name, const QByteArray& bytes, qint64 size) {
            const QString out = elsewhere.path() + QLatin1Char('/') + name;
            QFile f(out);
            if (!f.open(QIODevice::WriteOnly)) return QStringLiteral("<unwritable>");
            f.write(bytes);
            if (size > 0) f.resize(size);
            f.close();
            if (!store_->importPreset(out).isEmpty()) return QStringLiteral("<imported>");
            return store_->lastError();
        };
        const QString bad = QStringLiteral("Not a melo layout. Pick a .json or .melolayout exported by melo.");
        QCOMPARE(refused(QStringLiteral("garbage.melolayout"), QByteArray("PK\x03\x04garbage", 12), 0), bad);
        ZipWriter style;
        style.add(ThemeAssets::themeEntry(), QJsonDocument(QJsonObject{{"kind", "style"}, {"name", "S"},
                                                                        {"body", QJsonObject{{"a", 1}}}}).toJson());
        QCOMPARE(refused(QStringLiteral("style.melolayout"), style.finish(), 0), bad);
        QCOMPARE(refused(QStringLiteral("empty.json"), QJsonDocument(QJsonObject{{"kind", "layout"}, {"name", "E"},
                                                                                {"body", QJsonObject{}}}).toJson(), 0), bad);
        QCOMPARE(refused(QStringLiteral("huge.melolayout"), QByteArray("PK"), (qint64(64) << 20) + 1), bad);
        // from the layout menu: any other kind, and the size cap, are no layout either
        const auto asLayout = [&](const QString& name, const QByteArray& bytes, qint64 size) {
            const QString out = elsewhere.path() + QLatin1Char('/') + name;
            QFile f(out);
            if (!f.open(QIODevice::WriteOnly)) return QStringLiteral("<unwritable>");
            f.write(bytes);
            if (size > 0) f.resize(size);
            f.close();
            if (!store_->importPreset(out, QStringLiteral("layout")).isEmpty()) return QStringLiteral("<imported>");
            return store_->lastError();
        };
        QCOMPARE(asLayout(QStringLiteral("style.json"), QJsonDocument(QJsonObject{{"kind", "style"}, {"name", "S"},
                                                                               {"body", QJsonObject{{"a", 1}}}}).toJson(), 0), bad);
        QCOMPARE(asLayout(QStringLiteral("huge.json"), QByteArray("{"), (qint64(64) << 20) + 1), bad);
    }
    // the picker's previews go when it closes; a committed look's key stays
    void aClosedPickerLeavesNoPreviewKey() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject kept{{"colour", "#112233"}}, tried{{"colour", "#445566"}};
        store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(kept));
        store_->registerInline(tried.toVariantMap());
        QVERIFY(store_->palette().contains(ThemeFormat::inlineKey(tried)));
        store_->dropInlinePreviews();
        QVERIFY(!store_->palette().contains(ThemeFormat::inlineKey(tried)));
        QVERIFY(store_->palette().contains(ThemeFormat::inlineKey(kept)));
    }
    void anArchiveCannotWriteOutsideItsFolder() {
        // an archive's names are refused before anything is written
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/r.png"));
        QFile png(elsewhere.path() + QStringLiteral("/r.png"));
        QVERIFY(png.open(QIODevice::ReadOnly));
        const QJsonObject preset{{"kind", "layout"}, {"name", "Bad"},
                                 {"body", QJsonObject::fromVariantMap(panelBar(pictureLook(QStringLiteral("../evil.png"))))}};
        ZipWriter zip;
        zip.add(ThemeAssets::themeEntry(), QJsonDocument(preset).toJson());
        zip.add(QStringLiteral("../evil.png"), png.readAll());
        const QString out = elsewhere.path() + QStringLiteral("/bad.json");
        QFile f(out);
        QVERIFY(f.open(QIODevice::WriteOnly));
        f.write(zip.finish());
        f.close();
        const int before = store_->presets(QStringLiteral("layout")).size();
        const QStringList folders = layoutFolders();
        QVERIFY(store_->importPreset(out).isEmpty());
        QVERIFY(!store_->lastError().isEmpty());
        QCOMPARE(store_->presets(QStringLiteral("layout")).size(), before);
        QVERIFY(!QFileInfo::exists(dir_.path() + QStringLiteral("/presets/layout/evil.png")));
        QCOMPARE(layoutFolders(), folders);
    }
    // a layout, archived or loose, naming a picture outside itself is refused
    void aLayoutNamingAPictureElsewhereIsRefused() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/private.png"));
        const QString abs = elsewhere.path() + QStringLiteral("/private.png");
        const int before = store_->presets(QStringLiteral("layout")).size();
        for (const QString& ref : {QUrl::fromLocalFile(abs).toString(), abs, QStringLiteral("https://example.com/p.png")}) {
            const QJsonObject preset{{"kind", "layout"}, {"name", "Elsewhere"},
                                     {"body", QJsonObject::fromVariantMap(panelBar(pictureLook(ref)))}};
            const QString loose = elsewhere.path() + QStringLiteral("/loose.json");
            {
                QFile f(loose);
                QVERIFY(f.open(QIODevice::WriteOnly));
                f.write(QJsonDocument(preset).toJson());
            }
            QVERIFY(store_->importPreset(loose).isEmpty());
            QCOMPARE(store_->lastError(), QStringLiteral("Unsafe picture path %1. Put it beside the layout file.").arg(ref));
            ZipWriter zip;
            zip.add(ThemeAssets::themeEntry(), QJsonDocument(preset).toJson());
            const QString archived = elsewhere.path() + QStringLiteral("/archived.melolayout");
            {
                QFile f(archived);
                QVERIFY(f.open(QIODevice::WriteOnly));
                f.write(zip.finish());
            }
            QVERIFY(store_->importPreset(archived).isEmpty());
            QCOMPARE(store_->lastError(), QStringLiteral("Unsafe picture path %1 in the archive.").arg(ref));
        }
        QCOMPARE(store_->presets(QStringLiteral("layout")).size(), before);
    }
    // another kind of preset comes in with such a picture left out
    void aBackgroundPresetDropsAPictureElsewhere() {
        QTemporaryDir elsewhere;
        const QString abs = QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/bg.png")).toString();
        const QJsonObject preset{{"kind", "background"}, {"name", "Bg"},
                                 {"body", QJsonObject{{"background", QJsonObject{{"type", "image"}, {"src", abs}}}}}};
        const QString file = elsewhere.path() + QStringLiteral("/bg.json");
        {
            QFile f(file);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(preset).toJson());
        }
        const QString id = store_->importPreset(file);
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        const QJsonObject stored = readJson(dir_.path() + QStringLiteral("/presets/background/") + id + QStringLiteral(".json"));
        QCOMPARE(stored["body"].toObject()["background"].toObject()["src"].toString(), QString());
        QCOMPARE(stored["body"].toObject()["background"].toObject()["type"].toString(), QStringLiteral("image"));
        store_->deletePreset(QStringLiteral("background"), id);
    }
    // melo's own exports come back in
    void aThemeWithPicturesRoundTrips() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/t.png"));
        store_->setActive(QStringLiteral("modern"));
        store_->setLayoutOverride(QStringLiteral("barMain"),
                                  panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/t.png")).toString())));
        const QString laid = store_->saveLayoutDoc(store_->layoutOverride(QStringLiteral("barMain")), QStringLiteral("Trip"));
        store_->setSlotLayout(QStringLiteral("barMain"), laid);
        const QString id = store_->saveThemeAs(QStringLiteral("Trip"), {});
        QVERIFY(!id.isEmpty());
        // a picture gone since is left out, not carried as a path
        const QString gone = store_->saveLayoutDoc(panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/gone.png")).toString())),
                                                   QStringLiteral("Gone"));
        const QString out = elsewhere.path() + QStringLiteral("/trip.melotheme");
        QVERIFY2(store_->exportTheme(id, out), qPrintable(store_->lastError()));
        QVERIFY2(!store_->importTheme(out).isEmpty(), qPrintable(store_->lastError()));
        const QString lout = elsewhere.path() + QStringLiteral("/gone.json");
        QVERIFY(store_->exportLayoutDoc(store_->layoutDoc(gone), lout));
        QVERIFY2(!store_->importPreset(lout).isEmpty(), qPrintable(store_->lastError()));
        store_->setActive(QStringLiteral("modern"));
    }
    // the Styles row's Save as and Export treat a layout as the bar editor does
    void aLayoutStyleSavesAndExportsWithItsPictures() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/u.png"));
        store_->setActive(QStringLiteral("modern"));
        const QString src = store_->saveLayoutDoc(panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/u.png")).toString())),
                                                  QStringLiteral("Source"));
        store_->setSlotLayout(QStringLiteral("barMain"), src);
        QCOMPARE(store_->presetSuffix(QStringLiteral("layout")), QStringLiteral(".melolayout"));
        QCOMPARE(store_->presetSuffix(QStringLiteral("controls")), QStringLiteral(".json"));
        const QString id = store_->savePreset(QStringLiteral("layout"), QStringLiteral("Styled"));
        QVERIFY(!id.isEmpty());
        QVERIFY(id != src);
        QVERIFY2(QFileInfo::exists(layoutDir(id) + QStringLiteral("/pictures/u.png")), qPrintable(layoutDir(id)));
        const QJsonObject file = readJson(dir_.path() + QStringLiteral("/presets/layout/") + id + QStringLiteral(".json"));
        QCOMPARE(lookSrc(file["body"].toObject().toVariantMap()), QStringLiteral("pictures/u.png"));
        QCOMPARE(file["name"].toString(), QStringLiteral("Styled"));
        const QString out = elsewhere.path() + QStringLiteral("/styled.melolayout");
        QVERIFY2(store_->exportCurrent(QStringLiteral("layout"), QStringLiteral("Styled"), out), qPrintable(store_->lastError()));
        QFile f(out);
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QByteArray bytes = f.readAll();
        QVERIFY(ThemeAssets::looksLikeArchive(bytes));
        QVERIFY(!bytes.contains("file:"));
        f.close();
        const QString back = store_->importPreset(out);
        QVERIFY2(!back.isEmpty(), qPrintable(store_->lastError()));
        QVERIFY(QFileInfo::exists(layoutDir(back) + QStringLiteral("/pictures/u.png")));
        store_->setActive(QStringLiteral("modern"));
    }
    // a layout saved in the old row and plate format still reads as itself
    void anOldFormatLayoutIsNotCustom() {
        store_->setActive(QStringLiteral("modern"));
        const QJsonObject body = readJson(QFINDTESTDATA("data/royale-player.json"));
        QVERIFY(!body.isEmpty());
        QTemporaryDir elsewhere;
        const QString file = elsewhere.path() + QStringLiteral("/old.json");
        {
            QFile f(file);
            QVERIFY(f.open(QIODevice::WriteOnly));
            f.write(QJsonDocument(QJsonObject{{"kind", "layout"}, {"name", "Old"}, {"body", body}}).toJson());
        }
        const QString id = store_->importPreset(file);
        QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
        store_->setSlotLayout(QStringLiteral("barMain"), id);
        QCOMPARE(store_->matchingPreset(QStringLiteral("layout")), id);
        store_->setActive(QStringLiteral("modern"));
    }
    // deleting a layout takes its own pictures and no other layout's
    void deletingALayoutTakesOnlyItsPictures() {
        QTemporaryDir elsewhere;
        writePng(elsewhere.path() + QStringLiteral("/a.png"));
        writePng(elsewhere.path() + QStringLiteral("/b.png"));
        const QString a = store_->saveLayoutDoc(panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/a.png")).toString())),
                                                QStringLiteral("A"));
        const QString b = store_->saveLayoutDoc(panelBar(pictureLook(QUrl::fromLocalFile(elsewhere.path() + QStringLiteral("/b.png")).toString())),
                                                QStringLiteral("B"));
        QVERIFY(QFileInfo::exists(layoutDir(a) + QStringLiteral("/pictures/a.png")));
        QVERIFY(QFileInfo::exists(layoutDir(b) + QStringLiteral("/pictures/b.png")));
        const QStringList before = layoutFolders();
        store_->deletePreset(QStringLiteral("layout"), a);
        QVERIFY(!QFileInfo::exists(layoutDir(a)));
        QVERIFY(!QFileInfo::exists(dir_.path() + QStringLiteral("/presets/layout/") + a + QStringLiteral(".json")));
        QVERIFY(QFileInfo::exists(layoutDir(b) + QStringLiteral("/pictures/b.png")));
        QStringList want = before;
        want.removeOne(a);
        QCOMPARE(layoutFolders(), want);
        store_->deletePreset(QStringLiteral("layout"), b);
    }
    // syncInline runs on every settings write: its cost on Hi-Fi's three slots, then a
    // saved Royale layout in all three with an inline look arranged on the main bar
    void syncInlineCost_data() {
        QTest::addColumn<QString>("bar");
        QTest::newRow("hifi") << QString();
        QTest::newRow("royale") << QStringLiteral("royale");
    }
    void syncInlineCost() {
        QFETCH(QString, bar);
        store_->setActive(QStringLiteral("hifi"));
        QString id;
        if (!bar.isEmpty()) {
            QTemporaryDir elsewhere;
            const QString file = elsewhere.path() + QStringLiteral("/royale.json");
            {
                QFile f(file);
                QVERIFY(f.open(QIODevice::WriteOnly));
                f.write(QJsonDocument(QJsonObject{{"kind", "layout"}, {"name", "Royale"},
                                                  {"body", readJson(QFINDTESTDATA("data/royale-player.json"))}}).toJson());
            }
            id = store_->importPreset(file);
            QVERIFY2(!id.isEmpty(), qPrintable(store_->lastError()));
            for (const char* s : {"barMain", "barNp", "barMini"}) store_->setSlotLayout(QLatin1String(s), id);
            store_->setLayoutOverride(QStringLiteral("barMain"), panelBar(QJsonObject{{"colour", "#204060"}}));
        }
        QBENCHMARK { store_->syncInline(); }
        if (!id.isEmpty()) {
            store_->clearLayoutOverride(QStringLiteral("barMain"));
            for (const char* s : {"barMain", "barNp", "barMini"}) store_->resetLayoutSlot(QLatin1String(s));
            store_->deletePreset(QStringLiteral("layout"), id);
        }
        store_->setActive(QStringLiteral("modern"));
    }
    void onlyPicturesAreCopied() {
        // a text file, a text file named .png, and a picture over the cap
        QTemporaryDir elsewhere;
        const QString txt = elsewhere.path() + QStringLiteral("/secret.txt"), fake = elsewhere.path() + QStringLiteral("/secret.png");
        const QString big = elsewhere.path() + QStringLiteral("/big.png");
        for (const QString& f : {txt, fake}) {
            QFile out(f);
            QVERIFY(out.open(QIODevice::WriteOnly));
            out.write("not a picture");
        }
        {
            QFile out(big);
            QVERIFY(out.open(QIODevice::WriteOnly));
            QVERIFY(out.resize(ThemeAssets::kMaxPictureBytes + 1));
        }
        const auto bar = [](const QString& path) {
            QJsonObject panel{{"type", "panel"}, {"look", pictureLook(QUrl::fromLocalFile(path).toString())},
                              {"rows", QJsonArray{QJsonObject{{"height", 20}, {"cells", QJsonArray{QJsonObject{{"type", "spacer"}, {"w", 20}}}}}}}};
            return panel;
        };
        QJsonArray cells;
        for (const QString& f : {txt, fake, big}) cells.append(bar(f));
        QJsonObject layout{{"height", 40}, {"name", "Bad"}, {"rows", QJsonArray{QJsonObject{{"height", 40}, {"cells", cells}}}}};
        const auto copied = [this]() {
            QStringList out;
            QDirIterator it(dir_.path() + QStringLiteral("/presets/layout"), QDir::Files, QDirIterator::Subdirectories);
            while (it.hasNext()) {
                const QString f = it.next();
                if (f.contains(QStringLiteral("secret")) || f.contains(QStringLiteral("big"))) out << f;
            }
            return out;
        };
        // a theme import
        const QJsonObject theme{{"version", ThemeFormat::kThemeVersion}, {"name", "Bad layouts"},
                                {"palette", QJsonObject{{"accent", "#3daee9"}}},
                                {"settings", QJsonObject{{"barMain", "bad"}}}, {"layouts", QJsonObject{{"bad", layout}}}};
        const QString file = elsewhere.path() + QStringLiteral("/bad-theme.json");
        {
            QFile out(file);
            QVERIFY(out.open(QIODevice::WriteOnly));
            out.write(QJsonDocument(theme).toJson());
        }
        // a package naming a picture outside itself is refused
        const int before = store_->presets(QStringLiteral("layout")).size();
        const int themes = store_->themes().size();
        QVERIFY(store_->importTheme(file).isEmpty());
        QVERIFY2(store_->lastError().startsWith(QStringLiteral("Unsafe picture path file:")), qPrintable(store_->lastError()));
        QCOMPARE(store_->themes().size(), themes);
        QCOMPARE(store_->presets(QStringLiteral("layout")).size(), before);
        QCOMPARE(copied(), QStringList{});
        // a setLayoutDoc
        const QString id = store_->saveLayoutDoc(panelBar(QJsonValue("accent")), QStringLiteral("Plain"));
        store_->setLayoutDoc(id, layout.toVariantMap());
        QCOMPARE(copied(), QStringList{});
        const QJsonObject doc = QJsonObject::fromVariantMap(store_->layoutDoc(id));
        QCOMPARE(doc["rows"].toArray()[0].toObject()["cells"].toArray()[0].toObject()["look"].toObject()["layers"].toArray()[0]
                     .toObject()["params"].toObject()["src"].toString(), QUrl::fromLocalFile(txt).toString());
    }
};

QTEST_MAIN(TestBarPanels)
#include "tst_barpanels.moc"
