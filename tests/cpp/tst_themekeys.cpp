#include <QtTest>
#include <QDir>
#include <QFile>
#include <QDirIterator>
#include <QFileInfo>
#include <QRegularExpression>
#include <QSet>

// A theme setting written from QML but missing from ThemeStore's
// kAppearanceKeys is silently dropped and its control never latches. Both sides
// are read as text: the array is file-static and the QML is data.
class TestThemeKeys : public QObject {
    Q_OBJECT
    // the part key lists (ThemeParts.h), then the store that reads them
    static QString storeSource() {
        QString out;
        for (const char* f : {"/src/core/ThemeParts.h", "/src/core/ThemeStore.cpp"}) {
            QFile file(QStringLiteral(MELO_SOURCE_DIR) + QLatin1String(f));
            if (file.open(QIODevice::ReadOnly)) out += QString::fromUtf8(file.readAll());
        }
        return out;
    }

private slots:
    void everyKeyQmlWritesIsAllowed() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);

        QFile store(root + "/src/core/ThemeStore.cpp");
        QVERIFY2(store.open(QIODevice::ReadOnly), "ThemeStore.cpp not readable");
        const QString src = storeSource();
        const int from = src.indexOf(QStringLiteral("kAppearanceKeys[] = {"));
        QVERIFY2(from > 0, "kAppearanceKeys not found");
        const int to = src.indexOf(QStringLiteral("};"), from);
        QVERIFY(to > from);

        QSet<QString> allowed;
        QRegularExpression quoted(QStringLiteral("\"([A-Za-z0-9_]+)\""));
        auto it = quoted.globalMatch(src.mid(from, to - from));
        while (it.hasNext()) allowed.insert(it.next().captured(1));
        QVERIFY(allowed.size() > 10);

        QRegularExpression call(
            QStringLiteral("setThemeSetting\\s*\\(\\s*\"([A-Za-z0-9_]+)\""));
        QStringList missing;
        QDirIterator qml(root + "/src/qml", QStringList{"*.qml"},
                         QDir::Files, QDirIterator::Subdirectories);
        while (qml.hasNext()) {
            const QString path = qml.next();
            QFile f(path);
            if (!f.open(QIODevice::ReadOnly)) continue;
            const QString text = QString::fromUtf8(f.readAll());
            auto m = call.globalMatch(text);
            while (m.hasNext()) {
                const QString key = m.next().captured(1);
                if (!allowed.contains(key))
                    missing += key + " (" + QFileInfo(path).fileName() + ")";
            }
        }
        if (!missing.isEmpty())
            QFAIL(qPrintable("written from QML but not in kAppearanceKeys, so it "
                             "will never take effect: " + missing.join(", ")));
    }

    // Edit appearance writes the keys elements.js names; one missing from
    // kAppearanceKeys is a row that never takes effect.
    void everyInspectorKeyIsAllowed() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        QFile store(root + "/src/core/ThemeStore.cpp");
        QVERIFY(store.open(QIODevice::ReadOnly));
        const QStringList allowed = quotedIn(storeSource(),
                                             QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}'));
        QVERIFY(allowed.size() > 10);
        QFile js(root + "/src/qml/components/appearance/elements.js");
        QVERIFY(js.open(QIODevice::ReadOnly));
        const QString text = QString::fromUtf8(js.readAll());
        QRegularExpression key(QStringLiteral("\\bk:\\s*\"([A-Za-z0-9_]+)\""));
        QStringList missing;
        int n = 0;
        auto m = key.globalMatch(text);
        while (m.hasNext()) {
            const QString k = m.next().captured(1);
            ++n;
            if (!allowed.contains(k)) missing << k;
        }
        QVERIFY(n > 50);
        if (!missing.isEmpty()) QFAIL(qPrintable("in elements.js but not in kAppearanceKeys: " + missing.join(", ")));
    }

    static QStringList quotedIn(const QString& text, const QString& from, QChar to) {
        const int f = text.indexOf(from);
        if (f < 0) return {};
        const int t = text.indexOf(to, f + from.size());
        QStringList out;
        const QRegularExpression q(QStringLiteral("\\\"([A-Za-z0-9_]+)\\\""));
        auto m = q.globalMatch(text.mid(f, t - f));
        while (m.hasNext()) out << m.next().captured(1);
        return out;
    }
    // The part list is in two files; a part in one and not the other is
    // saved and never applied.
    void partKindsAgreeAcrossTheTwoFiles() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        QFile f(root + "/src/core/ThemeStore.cpp");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QStringList store = quotedIn(storeSource(), QStringLiteral("kThemeParts[] = {"), QLatin1Char('}'));
        QFile g(root + "/src/core/ThemeFormat.cpp");
        QVERIFY(g.open(QIODevice::ReadOnly));
        const QStringList format = quotedIn(QString::fromUtf8(g.readAll()), QStringLiteral("QStringList partKinds() {"), QLatin1Char('}'));
        QVERIFY2(format.size() >= 10, qPrintable("partKinds parsed as " + format.join(",")));
        QCOMPARE(store, format);
    }

    // Every surface role is blendable and the role list agrees across
    // ThemeFormat.cpp, Theme.qml and SettingsWindow (which reads
    // Theme.surfaceRoles). A mismatch is a swatch nothing draws or a surface
    // nobody can theme.
    void surfaceRolesAgreeAcrossTheThreeFiles() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        auto read = [&root](const char* rel) {
            QFile f(root + QLatin1String(rel));
            if (!f.open(QIODevice::ReadOnly)) return QString();
            return QString::fromUtf8(f.readAll());
        };
        // both read the role table: no list of surfaces is written out in either
        QVERIFY(read("/src/qml/style/Theme.qml").contains(QStringLiteral("readonly property var surfaceRoles: tree.surfaces")));
        QVERIFY(!read("/src/core/ThemeTree.cpp").contains(QStringLiteral("kSurfaceRoles")));
        const QString sw = read("/src/qml/components/SettingsWindow.qml");
        QVERIFY2(sw.contains(QStringLiteral("blendableKeys: Theme.surfaceRoles.concat(Theme.inkRoles)")),
                 "SettingsWindow keeps its own list of blendable keys instead of "
                 "reading Theme.surfaceRoles");
        // and every role has a colour property in Theme, for the plain readers
        const QString tq = read("/src/qml/style/Theme.qml");
        // (the surfaces format 12 listed; a newer role is read through role())
        const QStringList store = quotedIn(read("/src/core/ThemeFormat.cpp"), QStringLiteral("kSurfaceRoles[] = {"), QLatin1Char('}'));
        QVERIFY(store.size() == 27);
        for (const QString& r : store)
            QVERIFY2(tq.contains(QStringLiteral("readonly property color %1: roleColour(\"%1\")").arg(r)),
                     qPrintable("Theme.qml has no colour property for role " + r));
    }

    // F10: the modal dims read the scrim role, the hairlines between parts the divider;
    // a control's outline keeps border
    void scrimsAndHairlinesReadTheirRoles() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR "/src/qml/");
        auto read = [&root](const char* rel) {
            QFile f(root + QLatin1String(rel));
            return f.open(QIODevice::ReadOnly) ? QString::fromUtf8(f.readAll()) : QString();
        };
        for (const char* f : {"components/PromptDialog.qml", "components/PlayFailDialog.qml", "components/SubscribeAsk.qml",
                              "components/appearance/ChoiceDialog.qml", "components/EffectPicker.qml", "Main.qml",
                              "views/SubscriptionsView.qml"}) {
            const QString src = read(f);
            QVERIFY2(src.contains(QStringLiteral("objectName: \"scrim\"; color: Theme.scrim")), f);
            QVERIFY2(!src.contains(QStringLiteral("Qt.rgba(0, 0, 0, 0.5)")), f);
        }
        // the hairline sites: a 1 px line in Theme.divider or role "divider", none left in border
        const QRegularExpression hair(QStringLiteral(
            R"((height|width): 1[;\s}][^\n]*(color: Theme\.border\b|role: "border")|color: Theme\.border\s*$)"),
            QRegularExpression::MultilineOption);
        for (const char* f : {"components/PlaylistFlyout.qml", "components/SettingsWindow.qml", "components/QueuePanel.qml",
                              "components/PlayerBar.qml", "components/nowplaying/NpFacts.qml",
                              "components/appearance/LookPanel.qml", "components/appearance/ThemePanel.qml",
                              "components/appearance/LayoutPanel.qml", "components/appearance/GlyphsPanel.qml",
                              "components/appearance/ThemeEditorWindow.qml"}) {
            const QString src = read(f);
            QVERIFY2(!src.isEmpty(), f);
            QVERIFY2(!hair.match(src).hasMatch(), qPrintable(QLatin1String(f) + ": " + hair.match(src).captured(0)));
        }
    }

    // A palette entry is a colour string or an object. The v2 string
    // "blend:multiply:adaptive:h,l,s" is a value Qt.color() cannot read, and
    // an aborted colour binding takes down every section that shows it, so
    // nothing in QML may build one.
    void nothingConstructsTheOldBlendString() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        QStringList offenders;
        QDirIterator qml(root + "/src/qml", QStringList{"*.qml"},
                         QDir::Files, QDirIterator::Subdirectories);
        while (qml.hasNext()) {
            const QString path = qml.next();
            QFile f(path);
            if (!f.open(QIODevice::ReadOnly)) continue;
            const QString text = QString::fromUtf8(f.readAll());
            // only concatenation of a "blend:" literal counts, so a comment
            // may still mention one
            if (text.contains(QStringLiteral("\"blend:\" +")))
                offenders << QFileInfo(path).fileName();
        }
        if (!offenders.isEmpty())
            QFAIL(qPrintable("builds a v2 blend string, which is not a colour and "
                             "not a v3 entry: " + offenders.join(", ")));
    }

    // Every appearance key is in exactly one part. The parts are what presets
    // apply and what a theme selection copies; a key in none of them is a
    // setting no preset can carry, and a key in two is applied twice.
    void everyAppearanceKeyIsInExactlyOnePart() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        QFile f(root + "/src/core/ThemeStore.cpp");
        QVERIFY(f.open(QIODevice::ReadOnly));
        const QString src = storeSource();
        const QStringList all = quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}'));
        QMap<QString, int> seen;
        for (const char* table : {"kWindowKeys[] = {", "kTypeKeys[] = {", "kSurfacesKeys[] = {",
                                  "kTransparencyKeys[] = {", "kBehaviourKeys[] = {",
                                  "kBackgroundKeys[] = {", "kSizeKeys[] = {", "kControlsKeys[] = {", "kInsetsKeys[] = {",
                                  "kGlyphsKeys[] = {",
                                  "kPlayerKeys[] = {", "kStartupKeys[] = {"})
            for (const QString& k : quotedIn(src, QLatin1String(table), QLatin1Char('}'))) seen[k]++;
        QStringList none, twice;
        for (const QString& k : all) {
            if (!seen.contains(k)) none << k;
            else if (seen[k] > 1) twice << k;
        }
        for (auto it = seen.begin(); it != seen.end(); ++it)
            if (!all.contains(it.key())) none << (it.key() + " (in a part but not appearance)");
        if (!none.isEmpty()) QFAIL(qPrintable("in no part: " + none.join(", ")));
        if (!twice.isEmpty()) QFAIL(qPrintable("in two parts: " + twice.join(", ")));
    }

    // `inputFocus` travels with the controls part and a theme may leave it unset (edge)
    void inputFocusIsAControlsKeyLeftUnset() {
        const QString src = storeSource();
        QVERIFY(quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}')).contains("inputFocus"));
        QVERIFY(quotedIn(src, QStringLiteral("kControlsKeys[] = {"), QLatin1Char('}')).contains("inputFocus"));
        QVERIFY(quotedIn(src, QStringLiteral("kUnsetKeys[] = {"), QLatin1Char('}')).contains("inputFocus"));
    }

    // the focus ring's width and offset travel with the controls part and default in Theme.qml
    void focusRingKeysAreControlsKeysLeftUnset() {
        const QString src = storeSource();
        for (const char* k : {"focusRingWidth", "focusRingOffset"}) {
            QVERIFY2(quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kControlsKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kUnsetKeys[] = {"), QLatin1Char('}')).contains(k), k);
        }
    }

    // `pageActions` travels with the controls part and a theme may leave it unset (secondary)
    void pageActionsIsAControlsKeyLeftUnset() {
        const QString src = storeSource();
        QVERIFY(quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}')).contains("pageActions"));
        QVERIFY(quotedIn(src, QStringLiteral("kControlsKeys[] = {"), QLatin1Char('}')).contains("pageActions"));
        QVERIFY(quotedIn(src, QStringLiteral("kUnsetKeys[] = {"), QLatin1Char('}')).contains("pageActions"));
    }

    // words, separators and the chosen tab's weight travel with the controls part and default in Theme.qml
    void textKeysAreControlsKeysLeftUnset() {
        const QString src = storeSource();
        for (const char* k : {"tabActiveWeight", "windowButtons", "windowButtonWords", "tabSeparator", "chipSeparator"}) {
            QVERIFY2(quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kControlsKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kUnsetKeys[] = {"), QLatin1Char('}')).contains(k), k);
        }
    }

    // the card gap, merged edges, the media filter and Home's title travel with the controls part and default in Theme.qml
    void cardAndEdgeKeysAreControlsKeysLeftUnset() {
        const QString src = storeSource();
        for (const char* k : {"pageTitle", "headerGrid", "cardGap", "edgeMerge", "mediaFilter", "mediaFilterArt", "mediaFilterChannels",
                               "mediaFilterVideo", "mediaFilterVisualizer", "badgePlace", "badgeInset", "pageHeaderRule",
                               "avatarShape", "channelEdge", "headingRule", "newMark", "spinner"}) {
            QVERIFY2(quotedIn(src, QStringLiteral("kAppearanceKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kControlsKeys[] = {"), QLatin1Char('}')).contains(k), k);
            QVERIFY2(quotedIn(src, QStringLiteral("kUnsetKeys[] = {"), QLatin1Char('}')).contains(k), k);
        }
    }

    // The blend modes live in a table in BlendItem.cpp and in an array in
    // ColorPicker.qml, and nothing links them: a mode added to one and not the
    // other is a chip that draws nothing or a mode nobody can reach.
    void everyBlendModeOfferedIsOneThatRenders() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);

        QFile cf(root + "/src/ui/BlendItem.cpp");
        QVERIFY2(cf.open(QIODevice::ReadOnly), "BlendItem.cpp not readable");
        const QString cpp = QString::fromUtf8(cf.readAll());
        const int tf = cpp.indexOf(QStringLiteral("kModes[] = {"));
        QVERIFY2(tf > 0, "kModes table not found");
        const int tt = cpp.indexOf(QStringLiteral("};"), tf);
        QVERIFY(tt > tf);
        QSet<QString> implemented;
        {
            const QRegularExpression q(QStringLiteral("\\{\"([a-z]+)\""));
            auto m = q.globalMatch(cpp.mid(tf, tt - tf));
            while (m.hasNext()) implemented.insert(m.next().captured(1));
        }
        QVERIFY2(implemented.contains(QStringLiteral("invert")),
                 qPrintable("parsed kModes as: " + QStringList(implemented.begin(),
                                                              implemented.end()).join(",")));

        QFile qf(root + "/src/qml/components/ColorPicker.qml");
        QVERIFY2(qf.open(QIODevice::ReadOnly), "ColorPicker.qml not readable");
        const QString qml = QString::fromUtf8(qf.readAll());
        const int af = qml.indexOf(QStringLiteral("blendModes: ["));
        QVERIFY2(af > 0, "blendModes array not found");
        const int at = qml.indexOf(QLatin1Char(']'), af);
        QVERIFY(at > af);
        QStringList offered;
        {
            const QRegularExpression q(QStringLiteral("\"([a-z]+)\""));
            auto m = q.globalMatch(qml.mid(af, at - af));
            while (m.hasNext()) offered << m.next().captured(1);
        }
        QVERIFY2(!offered.isEmpty(), "blendModes parsed as empty");

        // The picker has two rows. The blend row is hardware factors and must
        // match BlendItem exactly. The source row is where the colour comes
        // from; its "adaptive" is the shader in HueLum.qml, not a factor, so a
        // copy in blendModes would draw nothing.
        // the list after "sourceModes:" is the palette row; a filters-only picker offers filters alone
        const int sn = qml.indexOf(QStringLiteral("property var sourceModes:"));
        QVERIFY2(sn > 0, "sourceModes not found");
        const int sf = qml.indexOf(QLatin1Char('['), sn);
        QVERIFY2(sf > 0, "sourceModes array not found");
        const int st = qml.indexOf(QLatin1Char(']'), sf);
        QVERIFY(st > sf);
        QStringList sources;
        {
            const QRegularExpression q(QStringLiteral("\"([a-z]+)\""));
            auto m = q.globalMatch(qml.mid(sf, st - sf));
            while (m.hasNext()) sources << m.next().captured(1);
        }
        QVERIFY2(sources.contains(QStringLiteral("colour")),
                 "the source row has to keep a plain-colour option");
        QVERIFY2(sources.contains(QStringLiteral("adaptive")),
                 "the source row no longer offers adaptive");
        QVERIFY2(!offered.contains(QStringLiteral("adaptive")),
                 "adaptive is in the blend row, where it is not a hardware "
                 "factor and would draw nothing");
        QFile hf(root + "/src/qml/components/HueLum.qml");
        QVERIFY2(hf.open(QIODevice::ReadOnly),
                 "HueLum.qml not readable, but the picker offers adaptive");

        // adaptive replaced invert in the picker, but themes on disk still say
        // "blend:invert" and BlendItem still has to render them.
        const QSet<QString> keptForOldThemes{QStringLiteral("invert")};

        QStringList notReal;
        for (const QString& o : offered)
            if (!implemented.contains(o)) notReal << o;
        if (!notReal.isEmpty())
            QFAIL(qPrintable("the picker offers blend modes BlendItem does not implement, so "
                             "they draw nothing: " + notReal.join(", ")));

        QStringList unreachable;
        for (const QString& i : implemented)
            if (!offered.contains(i) && !keptForOldThemes.contains(i)) unreachable << i;
        if (!unreachable.isEmpty())
            QFAIL(qPrintable("BlendItem implements blend modes the picker never offers, so "
                             "nobody can reach them: " + unreachable.join(", ")));
    }

    // A size preset sets every size key: a skipped key keeps its hand-set
    // value, and matchingPreset can no longer tell which preset is active. Read
    // as text so the failure names the forgotten key.
    void everySizePresetNamesEverySizeKey() {
        const QString root = QStringLiteral(MELO_SOURCE_DIR);
        QFile store(root + "/src/core/ThemeStore.cpp");
        QVERIFY2(store.open(QIODevice::ReadOnly), "ThemeStore.cpp not readable");
        const QString src = storeSource();

        const int kf = src.indexOf(QStringLiteral("kSizeKeys[] = {"));
        QVERIFY2(kf > 0, "kSizeKeys not found");
        const int kt = src.indexOf(QStringLiteral("};"), kf);
        QVERIFY(kt > kf);
        QStringList keys;
        {
            const QRegularExpression q(QStringLiteral("\"([A-Za-z0-9_]+)\""));
            auto m = q.globalMatch(src.mid(kf, kt - kf));
            while (m.hasNext()) keys << m.next().captured(1);
        }
        QVERIFY2(keys.size() >= 6, qPrintable("kSizeKeys parsed as " + keys.join(",")));

        // the one place the built-in sizes are constructed
        const int af = src.indexOf(QStringLiteral("add(QStringLiteral(\"size\")"));
        QVERIFY2(af > 0, "the built-in size presets were not found");
        const int at = src.indexOf(QStringLiteral("});"), af);
        QVERIFY(at > af);
        const QString body = src.mid(af, at - af);

        QStringList missed;
        for (const QString& k : keys)
            if (!body.contains(QLatin1Char('"') + k + QLatin1Char('"')))
                missed << k;
        if (!missed.isEmpty())
            QFAIL(qPrintable("the built-in size presets do not set " + missed.join(", ")
                             + " — a size preset that leaves a lever behind is not "
                               "reproducible, and matchingPreset cannot report it honestly"));
    }
};

QTEST_MAIN(TestThemeKeys)
#include "tst_themekeys.moc"
