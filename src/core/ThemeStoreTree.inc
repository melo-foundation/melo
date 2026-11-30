// ThemeStore: undo, the kind tree's reaches, and tints. Included at the end
// of ThemeStore.cpp for its file-local helpers (keysFor, lookParts, merged).

// ---- undo ------------------------------------------------------------------
// ui keys a step restores as they were, or clears: absent stays absent
static const char* kDraftKeys[] = {"paletteOverrides", "layoutOverrides", "themeSwatches", "tints", "themePresets",
                                   "presetEdits", "colourMode", "customColours", "barEdits"};
QVariantMap ThemeStore::draftSnapshot() const {
    QVariantMap over;
    for (const QString& part : lookParts())
        for (const QString& k : keysFor(part))
            if (settings_->uiHas(k)) over[k] = settings_->uiGet(k);
    QVariantMap s{{"from", activeId_}, {"overrides", over}};
    for (const char* k : kDraftKeys)
        if (settings_->uiHas(QLatin1String(k))) s[QLatin1String(k)] = settings_->uiGet(QLatin1String(k));
    return s;
}
// a draft put back: the worn theme and every override as captured
void ThemeStore::applySnapshot(const QVariantMap& s) {
    const QVariantMap over = s.value(QStringLiteral("overrides")).toMap();
    QVariantMap patch = over;
    QStringList clear;
    for (const QString& part : lookParts())
        for (const QString& k : keysFor(part))
            if (!over.contains(k)) clear << k;
    for (const char* k : kDraftKeys) {
        if (s.contains(QLatin1String(k))) patch[QLatin1String(k)] = s.value(QLatin1String(k));
        else clear << QLatin1String(k);
    }
    const QString was = activeId_;
    activeId_ = s.value(QStringLiteral("from")).toString();
    patch[QStringLiteral("activeThemeId")] = activeId_;
    // an arrangement put back is announced by the settings handler, as layoutsChanged
    settings_->uiApply(patch, clear);
    applyPalette();
    rebuildSettings();
    emit themeSwatchesChanged();
    // a step back to another theme moves what its presets and styles read
    if (activeId_ != was) announceThemes();
}
static constexpr int kUndoDepth = 100;
void ThemeStore::pushUndo() {
    emit stepping();
    undo_.append(draftSnapshot());
    if (undo_.size() > kUndoDepth) undo_.removeFirst();
    redo_.clear();
    emit historyChanged();
}
void ThemeStore::clearHistory() {
    if (undo_.isEmpty() && redo_.isEmpty()) return;
    undo_.clear();
    redo_.clear();
    emit historyChanged();
}
void ThemeStore::undo() {
    if (undo_.isEmpty()) return;
    emit stepping();
    redo_.append(draftSnapshot());
    applySnapshot(undo_.takeLast());
    emit historyChanged();
    emit stepped();
}
void ThemeStore::redo() {
    if (redo_.isEmpty()) return;
    emit stepping();
    undo_.append(draftSnapshot());
    applySnapshot(redo_.takeLast());
    emit historyChanged();
    emit stepped();
}
int ThemeStore::editCount() const {
    int n = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().size();
    if (anyLayoutOverride()) ++n;
    const QJsonObject ts = wornSettings();
    for (const QString& part : lookParts()) {
        if (part == QLatin1String("palette")) continue;
        for (const QString& k : keysFor(part)) {
            if (!settings_->uiHas(k)) continue;
            const QJsonValue want = ts.contains(k) ? ts[k] : defaults_[k];
            if (uiOver(settings_, k, want) != want) ++n;
        }
    }
    if (tintsDirty()) {
        const QJsonArray b = baseTints(activeId_), c = currentTints();
        int t = 0;
        for (const QJsonValue& v : c) if (!b.contains(v)) ++t;
        for (const QJsonValue& v : b) {
            bool kept = false;
            for (const QJsonValue& w : c) if (w.toObject()["id"] == v.toObject()["id"]) kept = true;
            if (!kept) ++t;
        }
        n += std::max(t, 1);
    }
    return n;
}
void ThemeStore::renameTheme(const QString& id, const QString& name) {
    if (meloRefuseFromPlugin("ThemeBackend.renameTheme")) return;
    if (name.trimmed().isEmpty()) return;
    for (const ListedTheme& e : std::as_const(userThemes_)) {
        if (e.id != id) continue;
        QJsonObject t = findTheme(id);
        if (t.isEmpty()) return;
        t["name"] = name.trimmed();
        putTheme(t);
        writeUserTheme(t);
        announceThemes();
        if (id == activeId_) announcedName_ = activeName();
        emit themeChanged();
        return;
    }
}
QVariantMap ThemeStore::themePalette(const QString& id) const {
    return drawnPalette(themeTree(id == activeId_ ? wornTheme() : findTheme(id)), baseTints(id));
}
// a frame band's colour follows a tint as a palette slot does
static QJsonValue bandsResolved(const QJsonValue& frame, const QJsonArray& tints) {
    QJsonObject wf = frame.toObject();
    QJsonArray bs = wf.value(QStringLiteral("bands")).toArray();
    if (bs.isEmpty()) return frame;
    const ThemeFormat::TintMap tm = liveTints(tints);
    for (int i = 0; i < bs.size(); ++i) {
        QJsonObject b = bs[i].toObject();
        if (!b.value(QStringLiteral("colour")).isObject()) continue;
        b[QStringLiteral("colour")] = ThemeFormat::resolveRefs(b.value(QStringLiteral("colour")), tm);
        bs[i] = b;
    }
    wf[QStringLiteral("bands")] = bs;
    return wf;
}
QVariant ThemeStore::drawnSetting(const QString& key) const {
    QJsonValue v = QJsonValue::fromVariant(mergedSettings_.value(key));
    if (key == QLatin1String("windowFrame")) v = bandsResolved(v, shownTints_);
    return ThemeFormat::shiftAll(v, ThemeFormat::allShift(shownTints_)).toVariant();
}
// settings as drawn: the bands' tints resolved, every colour under the All colours shift
static QVariantMap shiftedSettings(QVariantMap st, const QJsonArray& tints) {
    const QString wf = QStringLiteral("windowFrame");
    if (st.contains(wf)) st[wf] = bandsResolved(QJsonValue::fromVariant(st.value(wf)), tints).toVariant();
    const ThemeFormat::Shift s = ThemeFormat::allShift(tints);
    if (s.none()) return st;
    return ThemeFormat::shiftAll(QJsonObject::fromVariantMap(st), s).toObject().toVariantMap();
}
QVariantMap ThemeStore::themeResolved(const QString& id) const {
    // "variant:<kind>:<preset>": the worn theme with a style on it, for a
    // style's preview; a layout names the main bar's
    if (id.startsWith(QLatin1String("variant:"))) return withStyle(id, themeResolved(activeId_), currentTints());
    if (id == activeId_)
        return QVariantMap{{"palette", resolvedPalette_}, {"settings", shiftedSettings(shownSettings_, shownTints_)}};
    return themeSaved(id);
}
// what themeprefs.js kindOf reads: palette.window, settings.opacity.window, cornerStyle, windowRadius
static QVariantMap lookOf(const QVariantMap& r) {
    QVariantMap settings;
    const QVariantMap st = r.value("settings").toMap();
    const QVariantMap op = st.value("opacity").toMap();
    if (op.contains(QStringLiteral("window"))) settings[QStringLiteral("opacity")] = QVariantMap{{"window", op.value("window")}};
    for (const char* k : {"cornerStyle", "windowRadius"})
        if (st.contains(QLatin1String(k))) settings[QLatin1String(k)] = st.value(QLatin1String(k));
    return QVariantMap{{"palette", QVariantMap{{"window", r.value("palette").toMap().value("window")}}}, {"settings", settings}};
}
QVariantMap ThemeStore::resolvedLook(const QString& id) const { return lookOf(themeSaved(id)); }
QVariantMap ThemeStore::themeLook(const QString& id) const {
    // the worn theme's edits show; the rest are as saved, read once per content
    if (id == activeId_) return lookOf(themeResolved(id));
    // a built-in as shipped: resolving Hi-Fi's costs 46-91 ms
    if (const ListedTheme* e = listed(id); e && e->builtIn && !e->ownPresets) {
        static const QJsonObject shipped = QJsonDocument::fromJson(QByteArray(kBuiltInLooks)).object();
        if (shipped.contains(id)) return shipped.value(id).toObject().toVariantMap();
    }
    const QByteArray key = lookKey(id);
    if (key.isEmpty()) return resolvedLook(id);
    readLooks();
    if (auto c = looks_.constFind(key); c != looks_.constEnd()) return *c;
    const QVariantMap l = resolvedLook(id);
    looks_.insert(key, l);
    if (!looksQueued_) {
        looksQueued_ = true;
        QTimer::singleShot(2000, this, [this] { looksQueued_ = false; writeLooks(); });
    }
    return l;
}
void ThemeStore::readLooks() const {
    if (looksRead_) return;
    looksRead_ = true;
    QFile f(looksPath());
    if (!f.open(QIODevice::ReadOnly)) return;
    const QJsonObject o = QJsonDocument::fromJson(f.readAll()).object();
    for (auto it = o.constBegin(); it != o.constEnd(); ++it) looks_.insert(it.key().toLatin1(), it.value().toObject().toVariantMap());
}
void ThemeStore::fillLooks(std::function<bool()> quiet) {
    fillWhen_ = std::move(quiet);
    fillAt_ = 0;
    if (!fillTimer_) {
        fillTimer_ = new QTimer(this);
        fillTimer_->setSingleShot(true);
        connect(fillTimer_, &QTimer::timeout, this, &ThemeStore::fillStep);
    }
    fillTimer_->start(1000);
}
// In list order, so the first tiles of All themes are ready first. Reading a
// file and resolving its look are separate steps: Hi-Fi's are 19 and 46-91 ms.
void ThemeStore::fillStep() {
    if (fillWhen_ && !fillWhen_()) { fillTimer_->start(500); return; }
    readLooks();
    const qsizetype all = builtIns_.size() + userThemes_.size();
    while (fillAt_ < all) {
        const qsizetype i = fillAt_;
        const bool builtIn = i < builtIns_.size();   // shipped, or resolved when the picker asks
        const QString id = builtIn ? builtIns_[i].id : userThemes_[i - builtIns_.size()].id;
        const QByteArray key = builtIn || id == activeId_ ? QByteArray() : lookKey(id);
        if (key.isEmpty() || looks_.contains(key)) { ++fillAt_; fillRead_ = false; continue; }
        QElapsedTimer clock;
        clock.start();
        const bool reading = !fillRead_;
        if (reading) {
            (void)findTheme(id);
            fillRead_ = true;
        } else {
            (void)themeLook(id);
            ++fillAt_;
            fillRead_ = false;
        }
        if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG"))
            std::fprintf(stderr, "[theme] fill %s %s %.1f ms\n", reading ? "read" : "look", qPrintable(id), clock.nsecsElapsed() / 1e6);
        fillTimer_->start(30);
        return;
    }
    if (qEnvironmentVariableIsSet("MELO_THEME_DEBUG")) std::fprintf(stderr, "[theme] looks filled\n");
}
// the theme's own content, what it points at, and how a look is read
QByteArray ThemeStore::lookKey(const QString& id) const {
    const ListedTheme* e = listed(id);
    if (!e || e->hash.isEmpty()) return {};
    QCryptographicHash h(QCryptographicHash::Sha1);
    h.addData(QByteArrayLiteral("look2|") + QCoreApplication::applicationVersion().toUtf8() + '|');
    h.addData(e->hash);
    for (const QJsonValue& v : e->parts) {
        const ListedTheme* p = listed(v.toString());
        h.addData(p ? p->hash : QByteArrayLiteral("-"));
    }
    return h.result().toHex();
}
QString ThemeStore::looksPath() const {
    return QFileInfo(PictureBake::cacheRoot()).path() + QStringLiteral("/theme-looks.json");
}
// the looks of the themes there are now
void ThemeStore::writeLooks() const {
    QJsonObject o;
    const auto add = [&](const ListedTheme& e) {
        const QByteArray k = lookKey(e.id);
        if (auto c = looks_.constFind(k); !k.isEmpty() && c != looks_.constEnd()) o.insert(QString::fromLatin1(k), QJsonObject::fromVariantMap(*c));
    };
    for (const ListedTheme& e : builtIns_) add(e);
    for (const ListedTheme& e : userThemes_) add(e);
    QDir().mkpath(QFileInfo(looksPath()).path());
    QSaveFile f(looksPath());
    if (f.open(QIODevice::WriteOnly)) { f.write(QJsonDocument(o).toJson(QJsonDocument::Compact)); f.commit(); }
}
// A theme whose default colours are the desktop's is drawn in its first other
// default (Modern: Dark), with each desktop accent at its fallback: a tile never
// reads the desktop's palette. A built-in's own palette is its default look; a
// user theme is drawn in its default colours.
QJsonObject ThemeStore::tileTheme(const QString& id) const {
    QJsonObject t = findTheme(id);
    const QJsonArray list = ThemePresets::colourPresets(t);
    const QJsonObject def = ThemePresets::defaults(t);
    const auto desktop = [](const QJsonObject& p) { return p.value("mode").toString() == QLatin1String("desktop"); };
    const QJsonObject worn = ThemePresets::findPreset(list, def.value("colours").toString());
    QJsonObject cp;
    if (!desktop(worn)) {
        if (t.value("builtIn").toBool() || worn.isEmpty()) return t;
        cp = worn;
    }
    for (const char* k : {"dark", "light"}) {
        if (!cp.isEmpty()) break;
        const QJsonObject p = ThemePresets::findPreset(list, def.value(QLatin1String(k)).toString());
        if (!p.isEmpty() && !desktop(p)) { cp = p; break; }
    }
    for (int i = 0; cp.isEmpty() && i < list.size(); ++i)
        if (!desktop(list[i].toObject())) cp = list[i].toObject();
    if (cp.isEmpty()) return t;
    // a palette lent by another theme is drawn from a copy, as wornBase draws it
    const QJsonObject src = paletteSource(t);
    if (src != t) {
        t["palette"] = src.value("palette");
        for (const char* k : {"scopes", "tints", "shift"})
            if (!t.contains(QLatin1String(k)) && src.contains(QLatin1String(k))) t[QLatin1String(k)] = src.value(QLatin1String(k));
    }
    t = ThemePresets::withColours(t, cp);
    t = ThemePresets::withAdvanced(t, cp.value("advanced").toArray(), def.value("transparency").toString(),
                                   cp.value("mode").toString(), merged(defaults_, themeSettingsOf(t)));
    QJsonArray tints = t.value("tints").toArray();
    for (QJsonValueRef v : tints) {
        QJsonObject o = v.toObject();
        const QString c = o.value("colour").toString();
        if (c.startsWith(QLatin1String("systemaccent:"))) { o["colour"] = c.mid(13); v = o; }
    }
    t["tints"] = tints;
    return t;
}
// a theme as its file has it, in its own colours: no edits, picks, Mode,
// Amount or transparency, so only a save moves its tile; a style on the worn
// theme as saved
QVariantMap ThemeStore::themeSaved(const QString& id) const {
    const bool style = id.startsWith(QLatin1String("variant:"));
    const QJsonObject theme = tileTheme(style ? activeId_ : id);
    const QJsonArray tints = tintsOf(paletteSource(theme));
    QJsonObject s = merged(defaults_, themeSettingsOf(theme));
    // size and behaviour are the profile's, whichever theme is shown
    for (const char* p : {"size", "behaviour"})
        for (const QString& k : keysFor(QLatin1String(p)))
            if (mergedSettings_.contains(k)) s[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    // the inline looks of the theme's own bar layouts
    QJsonObject raw = themeTree(theme);
    for (const char* slot : {"barMain", "barNp", "barMini"}) {
        const QString lid = s.value(QLatin1String(slot)).toString();
        const QJsonObject vals = inlineOf(layoutDoc(lid.isEmpty() ? defaultSlotLayout(QLatin1String(slot)) : lid));
        for (auto it = vals.constBegin(); it != vals.constEnd(); ++it) raw.insert(it.key(), it.value());
    }
    QVariantMap pal = drawnPalette(raw, tints);
    // a role added to the tree leaves the key of a theme that does not name it
    for (const QString& k : ThemeFormat::unsetNewerKeys(pal.keys(), raw)) pal.remove(k);
    const QVariantMap r{{"palette", pal}, {"settings", shiftedSettings(s.toVariantMap(), tints)}};
    return style ? withStyle(id, r, tints) : r;
}
QVariantMap ThemeStore::savedOwnKeys(const QString& id) const {
    const bool style = id.startsWith(QLatin1String("variant:"));
    const QJsonObject s = themeSettingsOf(tileTheme(style ? activeId_ : id));
    QVariantMap own;
    for (const char* k : kAppearanceKeys)
        if (s.contains(QLatin1String(k))) own[QLatin1String(k)] = true;
    if (style) {
        const QVariantMap base = themeSaved(activeId_).value("settings").toMap();
        const QVariantMap styled = themeSaved(id).value("settings").toMap();
        for (auto it = styled.constBegin(); it != styled.constEnd(); ++it)
            if (base.value(it.key()) != it.value()) own[it.key()] = true;
    }
    return own;
}
QVariantList ThemeStore::wearPictures(const QString& id) const {
    if (findTheme(id).isEmpty()) return {};
    const QJsonObject t = QJsonObject::fromVariantMap(themeSaved(id));
    const QJsonObject settings = t.value("settings").toObject();
    QVariantList out;
    QSet<QString> seen;
    const double dpr = qApp ? qApp->devicePixelRatio() : 1.0;   // the highest of all screens
    const auto add = [&](const QString& src, const char* size) {
        if (src.isEmpty() || seen.contains(QLatin1String(size) + src)) return;
        seen.insert(QLatin1String(size) + src);
        out.append(QVariantMap{{"src", src}, {"size", QLatin1String(size)}, {"url", picture(src, dpr)}});
    };
    // a layer's picture is params.src; fit 4 and 5 place it at its own pixels (StyledFill)
    const std::function<void(const QJsonValue&)> walk = [&](const QJsonValue& v) {
        if (v.isArray()) { for (const QJsonValue& x : v.toArray()) walk(x); return; }
        if (!v.isObject()) return;
        const QJsonObject o = v.toObject();
        const QJsonObject params = o.value("params").toObject();
        const QString src = params.value("src").toString();
        if (!src.isEmpty()) {
            const QJsonObject own = params.value("own").isObject() ? params.value("own").toObject() : params;
            add(src, own.value("fit").toDouble(0) >= 4 ? "native" : "fill");
        }
        for (auto it = o.constBegin(); it != o.constEnd(); ++it) walk(it.value());
    };
    walk(t.value("palette"));
    walk(settings);
    for (const char* slot : {"barMain", "barNp", "barMini"}) {
        const QString lid = settings.value(QLatin1String(slot)).toString();
        walk(QJsonObject::fromVariantMap(layoutDoc(lid.isEmpty() ? defaultSlotLayout(QLatin1String(slot)) : lid)));
    }
    const QJsonObject bg = settings.value("background").toObject();
    if (bg.value("type").toString() == QLatin1String("image")) add(bg.value("src").toString(), "natural");
    return out;
}
QJsonArray ThemeStore::savedStamp(const QString& id) const {
    const bool style = id.startsWith(QLatin1String("variant:"));
    const QString tid = style ? activeId_ : id;
    QJsonObject profile;
    for (const char* p : {"size", "behaviour"})
        for (const QString& k : keysFor(QLatin1String(p)))
            if (mergedSettings_.contains(k)) profile[k] = QJsonValue::fromVariant(mergedSettings_[k]);
    // its revisions and those of the themes it takes parts from stand for the
    // documents: a stamp holding the documents would keep every theme read
    QJsonArray a{id, revsOf(tid), profile};
    // the layouts its bars name
    const QStringList bars = barsOf(tid);
    for (int i = 0; i < 3; ++i) {
        static const char* const kSlots[] = {"barMain", "barNp", "barMini"};
        QString lid = bars.value(i);
        if (lid.isEmpty()) lid = defaultSlotLayout(QLatin1String(kSlots[i]));
        a.append(lid);
        a.append(findPreset(QStringLiteral("layout"), lid));
    }
    if (style) {
        const QStringList part = id.split(QLatin1Char(':'));
        if (part.size() > 2) a.append(findPreset(part[1], part.mid(2).join(QLatin1Char(':'))));
    }
    return a;
}
QVariantMap ThemeStore::withStyle(const QString& id, QVariantMap r, const QJsonArray& tints) const {
    const int a = id.indexOf(QLatin1Char(':')), b = id.indexOf(QLatin1Char(':'), a + 1);
    if (b < 0) return r;
    const QString kind = id.mid(a + 1, b - a - 1), pid = id.mid(b + 1);
    QVariantMap st = r.value("settings").toMap();
    if (kind == QLatin1String("layout")) {
        st[QStringLiteral("barMain")] = pid;
        const QJsonObject vals = inlineOf(layoutDoc(pid));
        if (!vals.isEmpty()) {
            QVariantMap pal = r.value(QStringLiteral("palette")).toMap();
            const QVariantMap drawn = drawnPalette(vals, tints);
            for (auto it = drawn.constBegin(); it != drawn.constEnd(); ++it) pal.insert(it.key(), it.value());
            r[QStringLiteral("palette")] = pal;
        }
    }
    else {
        const QJsonObject body = findPreset(kind, pid).value("body").toObject();
        if (kind == QLatin1String("palette")) {
            // the bar's inline looks stay: they draw under the same tints
            const QVariantMap was = r.value(QStringLiteral("palette")).toMap();
            QVariantMap pal = drawnPalette(body, tints);
            for (auto it = was.constBegin(); it != was.constEnd(); ++it)
                if (it.key().startsWith(QLatin1Char('~'))) pal.insert(it.key(), it.value());
            r[QStringLiteral("palette")] = pal;
        }
        // what applying it would write: the master's opacity map, the menu's own
        else {
            const QVariantMap patch = presetPatch(kind, body, st);
            for (auto it = patch.constBegin(); it != patch.constEnd(); ++it) st[it.key()] = it.value();
        }
    }
    r[QStringLiteral("settings")] = st;
    return r;
}

// ---- the tree ------------------------------------------------------------------
QVariantMap ThemeStore::nodeParents() const { return ThemeFormat::nodeParents().toVariantMap(); }
QVariantMap ThemeStore::nodeNames() const {
    QVariantMap m;
    for (const QString& r : ThemeFormat::legacyRoles()) m[r] = ThemeFormat::nodeOf(r);
    return m;
}
void ThemeStore::writeOverrides(const QVariantMap& set, const QStringList& unset) {
    if (recordPalette(set, unset)) return;
    QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    for (auto it = set.constBegin(); it != set.constEnd(); ++it) over[it.key()] = it.value();
    for (const QString& k : unset) over.remove(k);
    settings_->uiSet("paletteOverrides", over);
    applyPalette();
    rebuildSettings();
}
// the overrides hold these values already: writing them changes nothing
bool ThemeStore::overridesHold(const QVariantMap& set) const {
    if (recordAdvanced_ && !wornColour().isEmpty()) return false;
    const QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    for (auto it = set.constBegin(); it != set.constEnd(); ++it) {
        const auto o = over.constFind(it.key());
        if (o == over.constEnd() || QJsonValue::fromVariant(o.value()) != QJsonValue::fromVariant(it.value())) return false;
    }
    return true;
}
// the scopes a reach reads from: the reach and those outside it in the chain
static QStringList reachScopes(const QString& scope, const QStringList& chain) {
    if (scope.isEmpty()) return {};
    const int at = chain.indexOf(scope);
    return at >= 0 ? chain.mid(at) : QStringList{scope};
}
// An entry naming its own kind and at most an effect draws the kind's colour from outside:
// not a colour of its own (Brutalissimo's underlined account name)
static bool followsOut(const QJsonValue& v, const QString& sel) {
    if (!v.isObject()) return false;
    const QJsonObject o = v.toObject();
    for (auto it = o.constBegin(); it != o.constEnd(); ++it)
        if (it.key() != QLatin1String("kind") && it.key() != QLatin1String("effect")) return false;
    return ThemeFormat::canonicalKey(o.value(QStringLiteral("kind")).toString()) == ThemeFormat::canonicalKey(sel);
}
// "A+B": a family of kinds an edit at one reach writes together; a plain selector is a family of one
static QStringList familyOf(const QString& selector) { return selector.split(QLatin1Char('+'), Qt::SkipEmptyParts); }
// Places inside a reach with their own entry for the kind: for everywhere, every scoped entry
// plus user overrides; for a scope, the picked chain's inner scopes plus element scopes inside it
QVariantList ThemeStore::ownInside(const QString& selector, const QString& scope, const QString& part,
                                   const QStringList& chain) const {
    const QJsonObject theme = themeTree(wornTheme());
    const QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    QVariantList out;
    QSet<QString> seen;
    const auto add = [&](const QString& s) {
        if (s.isEmpty() || s == QLatin1String("window") || seen.contains(s)) return;
        for (const QString& sel : familyOf(selector)) {
            const QString k = ThemeFormat::selectorKey(sel, part, s);
            const QJsonValue v = over.contains(k) ? QJsonValue::fromVariant(over.value(k)) : theme.value(k);
            if ((theme.contains(k) || over.contains(k)) && !followsOut(v, sel)) {
                seen.insert(s);
                const QVariantMap v = nodeValue(selector, s, part, chain);
                out << QVariantMap{{"scope", s}, {"key", k}, {"colour", v.value("colour")}};
                break;
            }
        }
    };
    // everywhere: every scoped entry of the kind in the theme plus overrides
    if (scope.isEmpty()) {
        QSet<QString> scopes;
        for (auto it = theme.constBegin(); it != theme.constEnd(); ++it) {
            const ThemeFormat::Selector p = ThemeFormat::parseSelector(it.key());
            if (!p.scope.isEmpty()) scopes.insert(p.scope);
        }
        for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
            const ThemeFormat::Selector p = ThemeFormat::parseSelector(it.key());
            if (!p.scope.isEmpty()) scopes.insert(p.scope);
        }
        for (const QString& s : scopes) add(s);
        return out;
    }
    // a scope: the picked chain's scopes inside it, plus element scopes named <scope>.<x>
    const int at = chain.indexOf(scope);
    if (at <= 0) return out;
    for (const QString& s : chain.mid(0, at)) add(s);
    const QString pre = scope + QLatin1Char('.');
    for (auto it = theme.constBegin(); it != theme.constEnd(); ++it) {
        const QString s = ThemeFormat::parseSelector(it.key()).scope;
        if (s.startsWith(pre)) add(s);
    }
    for (auto it = over.constBegin(); it != over.constEnd(); ++it) {
        const QString s = ThemeFormat::parseSelector(it.key()).scope;
        if (s.startsWith(pre)) add(s);
    }
    return out;
}
// A write at a reach covers the thing picked: the scopes inside the reach drop their own entry
void ThemeStore::giveWayInside(QVariantMap& set, QStringList& unset, const QString& selector, const QString& scope,
                               const QString& part, const QStringList& chain) const {
    const QVariantList own = ownInside(selector, scope, part, chain);
    for (const QVariant& v : own) {
        const QVariantMap m = v.toMap();
        const QString k = m.value("key").toString();
        if (k.isEmpty() || set.contains(k)) continue;
        const QJsonObject theme = themeTree(wornTheme());
        // the theme's own colour is unset; an override over a theme entry that follows out goes
        if (theme.contains(k) && !followsOut(theme.value(k), ThemeFormat::parseSelector(k).key)) set[k] = QVariant::fromValue(nullptr);
        else unset << k;
    }
}
// the tints a key resolves with: the theme's, re-bound by the scope it sits in
static ThemeFormat::TintMap tintsIn(const QJsonObject& raw, const QString& key, const QJsonArray& tints) {
    ThemeFormat::TintMap tm = liveTints(tints);
    const QString scope = ThemeFormat::parseSelector(key).scope;
    if (scope.isEmpty()) return tm;
    const QJsonObject ov = raw.value(QLatin1Char('@') + scope).toObject();
    for (auto it = ov.constBegin(); it != ov.constEnd(); ++it) {
        ThemeFormat::TintDef t = tm.value(it.key());
        const ThemeFormat::Rgb c = ThemeFormat::parseHex(it.value().toObject().value("colour").toString());
        if (c.ok) { t.colour = c; tm.insert(it.key(), t); }
    }
    return tm;
}
// an entry for a key, each literal beside a ref the colour it draws there (a scope's tints included)
QJsonValue ThemeStore::literalsAt(const QString& key, const QJsonValue& e) const {
    return ThemeFormat::withLiterals(QJsonObject{{key, e}}, tintsIn(rawPalette(), key, currentTints())).value(key);
}
// what a tint's colour is written as: a hex, or a desktop colour, the accent
// with its colour now as the fallback
static QString tintEntry(const QString& colour) {
    if (colour == QLatin1String("systemaccent"))
        return QStringLiteral("systemaccent:") + QGuiApplication::palette().color(QPalette::Highlight).name();
    if (ThemeFormat::isDesktopColour(colour)) return colour;
    // a tint keeps its alpha: every place following it draws at it
    const QColor c(colour);
    return c.isValid() ? c.name(c.alpha() < 255 ? QColor::HexArgb : QColor::HexRgb) : QString();
}
QJsonObject ThemeStore::winningEntry(const QString& selector, const QString& scope, const QString& part,
                                     const QStringList& chain) const {
    const QJsonObject raw = rawPalette();
    const ThemeFormat::Hit h = ThemeFormat::resolveScoped(raw, selector, reachScopes(scope, chain), part);
    if (h.key.isEmpty()) return {};
    if (!ThemeFormat::parseSelector(h.key).scope.isEmpty() && followsOut(h.entry, selector)) {
        // one scope out's entry, wearing this one's effect: an edit here starts from what shows
        const QStringList rs = reachScopes(scope, chain);
        const int at = int(rs.indexOf(ThemeFormat::parseSelector(h.key).scope));
        QJsonObject outer = winningEntry(selector, at >= 0 ? rs.value(at + 1) : QString(), part, chain);
        const QJsonValue ef = h.entry.toObject().value(QStringLiteral("effect"));
        if (ef.isObject()) {
            const QJsonValue e = outer.value(QStringLiteral("entry"));
            QJsonObject o = e.isObject() ? e.toObject() : QJsonObject{{"colour", e}};
            o[QStringLiteral("effect")] = ef;
            outer[QStringLiteral("entry")] = o;
        }
        return outer;
    }
    // its literals as they draw now, refs kept, so an edit starts from what shows
    const QJsonObject one = ThemeFormat::withLiterals(QJsonObject{{h.key, h.entry}}, tintsIn(raw, h.key, currentTints()));
    return QJsonObject{{"key", h.key}, {"entry", one.value(h.key)}};
}
QVariantMap ThemeStore::nodeValue(const QString& selector, const QString& scope, const QString& part,
                                  const QStringList& chain) const {
    if (selector.contains(QLatin1Char('+'))) return nodeValue(familyOf(selector).value(0), scope, part, chain);
    const QJsonObject raw = rawPalette();
    const QString here = ThemeFormat::selectorKey(selector, part, scope);
    const ThemeFormat::Hit h = ThemeFormat::resolveScoped(raw, selector, reachScopes(scope, chain), part);
    QVariantMap out{{"key", here}, {"set", raw.contains(here) && !raw.value(here).isNull()}, {"from", h.key},
                    {"edited", settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().contains(here)}};
    if (h.key.isEmpty()) {
        // no node names it: the built-in default, or for a part the component's own
        out["colour"] = QString();
        out["slots"] = QVariantList{};
        return out;
    }
    if (!ThemeFormat::parseSelector(h.key).scope.isEmpty() && followsOut(h.entry, selector)) {
        // drawn as one scope out draws it: that value, this place's key
        const QStringList rs = reachScopes(scope, chain);
        const int at = int(rs.indexOf(ThemeFormat::parseSelector(h.key).scope));
        QVariantMap outer = nodeValue(selector, at >= 0 ? rs.value(at + 1) : QString(), part, chain);
        for (const char* k : {"key", "set", "from", "edited"}) outer[QLatin1String(k)] = out.value(QLatin1String(k));
        return outer;
    }
    const QJsonValue lit = ThemeFormat::withLiterals(QJsonObject{{h.key, h.entry}}, tintsIn(raw, h.key, currentTints())).value(h.key);
    out["colour"] = ThemeFormat::firstColour(lit);
    out["entry"] = ThemeFormat::resolveRefs(lit, tintsIn(raw, h.key, currentTints())).toVariant();
    // the entry with its refs: what the picker opens on, so a slot keeps following
    out["refs"] = lit.toVariant();
    // each colour slot: its colour, and the tint it follows with its offsets
    QVariantList slotList;
    const int n = ThemeFormat::slotCount(lit);
    QStringList cols = ThemeFormat::literalsOf(lit);
    const QStringList names = ThemeFormat::slotNames(lit);
    for (int i = 0; i < n; ++i) {
        QVariantMap sm{{"index", i}, {"colour", i < cols.size() ? cols[i] : QString()},
                       {"name", i < names.size() ? names[i] : QString()}};
        const ThemeFormat::Rgb c = ThemeFormat::parseHex(sm["colour"].toString());
        sm["grey"] = c.ok && ThemeFormat::lchOf(c).C < ThemeFormat::kGreyPlace;
        const QJsonObject r = ThemeFormat::slotRef(lit, i);
        if (!r.isEmpty()) sm["ref"] = r.toVariantMap();
        slotList << sm;
    }
    out["slots"] = slotList;
    // the tint a part follows: the first of its slots that follows one
    for (int i = 0; i < n; ++i) {
        const QString id = ThemeFormat::slotRef(lit, i).value("id").toString();
        if (!id.isEmpty()) { out["tint"] = id; break; }
    }
    return out;
}
bool ThemeStore::nodeSetHere(const QString& selector, const QString& scope, const QString& part) const {
    const QJsonObject raw = rawPalette();
    const QString k = ThemeFormat::selectorKey(selector, part, scope);
    return raw.contains(k) && !raw.value(k).isNull();
}
QStringList ThemeStore::scopeKeys(const QString& scope) const {
    QStringList out;
    const QJsonObject raw = rawPalette();
    for (auto it = raw.constBegin(); it != raw.constEnd(); ++it) {
        if (it->isNull()) continue;
        if (it.key() == QLatin1Char('@') + scope || ThemeFormat::parseSelector(it.key()).scope == scope) out << it.key();
    }
    return out;
}
void ThemeStore::setNode(const QString& selector, const QString& scope, const QString& part,
                         const QVariant& entry, const QStringList& chain, bool coverInside) {
    const QVariant v = QJsonValue::fromVariant(unwrapJs(entry)).toVariant();
    QVariantMap set;
    for (const QString& one : selector.contains(QLatin1Char('+')) ? familyOf(selector) : QStringList{selector})
        set[ThemeFormat::selectorKey(one, part, scope)] = v;
    QStringList unset;
    if (coverInside) giveWayInside(set, unset, selector, scope, part, chain);
    if (unset.isEmpty() && overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set, unset);
}
// the entry an edit at a reach starts from: what wins there, or a flat colour
static QJsonValue seedEntry(const QJsonObject& win, const QString& fallback) {
    const QJsonValue e = win.value(QStringLiteral("entry"));
    if (!e.isUndefined() && !e.isNull()) return e;
    return QJsonValue(fallback.isEmpty() ? QStringLiteral("#808080") : fallback);
}
// A colour picked for a part: its first slot takes it. A slot following a tint
// keeps following it, with the offsets that give the colour picked.
QJsonValue ThemeStore::slotColoured(const QString& selector, const QString& scope, const QString& part,
                                    const QString& colour, const QStringList& chain, int slot) const {
    const QColor qc(colour);
    if (!qc.isValid()) return {};
    const ThemeFormat::Rgb c{qc.redF(), qc.greenF(), qc.blueF(), qc.alphaF(), true};
    const QString key = ThemeFormat::selectorKey(selector, part, scope);
    const QJsonValue seed = seedEntry(winningEntry(selector, scope, part, chain), colour);
    const int at = std::max(0, slot);
    const QJsonObject ref = ThemeFormat::slotRef(seed, at);
    QJsonValue e = ThemeFormat::setSlotColour(ThemeFormat::untint(seed, at, {}), at, ThemeFormat::toHex(c));
    if (!ref.isEmpty()) {
        const ThemeFormat::TintMap tm = tintsIn(rawPalette(), key, currentTints());
        const QString id = ref.value("id").toString();
        if (tm.contains(id)) e = ThemeFormat::assignTint(e, at, id, tm.value(id));
        // a ref with its own alpha keeps it, at the colour's alpha
        if (ref.value("a").isDouble()) {
            QJsonObject r = ThemeFormat::slotRef(e, at);
            r["a"] = c.a;
            e = ThemeFormat::setOffsets(e, at, r);
        }
    }
    return literalsAt(key, e);
}
void ThemeStore::setNodeColour(const QString& selector, const QString& scope, const QString& part,
                               const QString& colour, const QStringList& chain, int slot, bool coverInside) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) setNodeColour(one, scope, part, colour, chain, slot, coverInside); return; }
    const QJsonValue e = slotColoured(selector, scope, part, colour, chain, slot);
    if (e.isUndefined()) { endPreview(); return; }
    QVariantMap set{{ThemeFormat::selectorKey(selector, part, scope), e.toVariant()}};
    QStringList unset;
    if (coverInside) giveWayInside(set, unset, selector, scope, part, chain);
    if (unset.isEmpty() && overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set, unset);
}
// While the picker is open: what the screen would show with this value at the
// reach (a whole entry, or one slot's colour), nothing written.
void ThemeStore::previewNode(const QString& selector, const QString& scope, const QString& part, int slot,
                             const QVariant& value, const QStringList& chain, bool coverInside) {
    const QVariant v = unwrapJs(value);
    QJsonObject raw = rawPalette();
    // covering the places inside with their own colour: drawn as if they gave way
    if (coverInside)
        for (const QVariant& o : ownInside(selector, scope, part, chain)) raw.remove(o.toMap().value("key").toString());
    for (const QString& one : familyOf(selector)) {
        QJsonValue e;
        if (slot >= 0) e = slotColoured(one, scope, part, v.toString(), chain, slot);
        else e = QJsonValue::fromVariant(v);
        if (e.isUndefined() || e.isNull()) { applyPalette(); return; }
        raw[ThemeFormat::selectorKey(one, part, scope)] = e;
    }
    showPreview(raw, currentTints());
}
void ThemeStore::previewTint(const QString& id, const QString& colour, const QString& scope) {
    const QString written = tintEntry(colour);
    if (written.isEmpty() || (!scope.isEmpty() && !QColor(colour).isValid())) { applyPalette(); return; }
    QJsonObject raw = rawPalette();
    QJsonArray tints = currentTints();
    if (scope.isEmpty()) {
        for (int i = 0; i < tints.size(); ++i)
            if (tints[i].toObject()["id"].toString() == id) {
                QJsonObject o = tints[i].toObject(); o["colour"] = written; tints[i] = o;
            }
    } else {
        QJsonObject o = raw.value(QLatin1Char('@') + scope).toObject();
        o[id] = QJsonObject{{"colour", tintEntry(colour)}};
        raw[QLatin1Char('@') + scope] = o;
    }
    showPreview(raw, tints);
}
void ThemeStore::showPreview(const QJsonObject& raw, const QJsonArray& tints) {
    previewShown_ = true;
    const QVariantMap resolved = drawFrom(raw, tints);
    if (resolved == resolvedPalette_) return;
    publishPalette(resolved);
}
void ThemeStore::assignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                const QString& tintId, int slot, const QStringList& chain, bool coverInside) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) assignNodeTint(one, scope, part, tintId, slot, chain, coverInside); return; }
    const QString key = ThemeFormat::selectorKey(selector, part, scope);
    const ThemeFormat::TintMap tm = tintsIn(rawPalette(), key, currentTints());
    if (!tm.contains(tintId)) { endPreview(); return; }
    const QVariantMap now = nodeValue(selector, scope, part, chain);
    const QJsonValue seed = seedEntry(winningEntry(selector, scope, part, chain), now.value("colour").toString());
    QVariantMap set{{key, literalsAt(key, ThemeFormat::assignTint(seed, slot, tintId, tm.value(tintId))).toVariant()}};
    QStringList unset;
    if (coverInside) giveWayInside(set, unset, selector, scope, part, chain);
    if (unset.isEmpty() && overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set, unset);
}
void ThemeStore::unassignNodeTint(const QString& selector, const QString& scope, const QString& part,
                                  int slot, const QStringList& chain) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) unassignNodeTint(one, scope, part, slot, chain); return; }
    const QJsonValue seed = seedEntry(winningEntry(selector, scope, part, chain), {});
    const QVariantMap set{{ThemeFormat::selectorKey(selector, part, scope), ThemeFormat::untint(seed, slot, {}).toVariant()}};
    if (overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set);
}
void ThemeStore::releaseTintPlace(const QString& selector, const QString& scope, const QString& part,
                                  const QString& tintId, const QStringList& chain) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) releaseTintPlace(one, scope, part, tintId, chain); return; }
    EditStep step(this);
    const QString key = ThemeFormat::selectorKey(selector, part, scope);
    const QJsonObject theme = themeTree(wornTheme());
    const ThemeFormat::Hit th = ThemeFormat::resolveScoped(theme, selector, reachScopes(scope, chain), part);
    const bool themeTies = !th.key.isEmpty() && ThemeFormat::tintsOf(th.entry).contains(tintId);
    // the theme names nothing here: an assignment made here is dropped, back to the default
    if (th.key.isEmpty() && settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().contains(key)) {
        writeOverrides({}, {key});
        return;
    }
    if (!th.key.isEmpty() && !themeTies) {
        // what the theme gives it, before the tint was assigned
        if (th.key == key) writeOverrides({}, {key});
        else writeOverrides({{key, ThemeFormat::withLiterals(QJsonObject{{th.key, th.entry}}, tintsIn(theme, th.key, baseTints(activeId_))).value(th.key).toVariant()}});
        return;
    }
    const QJsonValue seed = themeTies
        ? ThemeFormat::withLiterals(QJsonObject{{th.key, th.entry}}, tintsIn(theme, th.key, baseTints(activeId_))).value(th.key)
        : seedEntry(winningEntry(selector, scope, part, chain), {});
    writeOverrides({{key, ThemeFormat::untint(seed, -1, tintId).toVariant()}});
}
void ThemeStore::setNodeOffsets(const QString& selector, const QString& scope, const QString& part,
                                int slot, const QVariantMap& offsets, const QStringList& chain, bool coverInside) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) setNodeOffsets(one, scope, part, slot, offsets, chain, coverInside); return; }
    const QString key = ThemeFormat::selectorKey(selector, part, scope);
    const QJsonValue seed = seedEntry(winningEntry(selector, scope, part, chain), {});
    QJsonValue e = ThemeFormat::setOffsets(seed, slot, QJsonObject::fromVariantMap(unwrapJs(offsets).toMap()));
    // the literal beside the ref follows the new offsets
    e = literalsAt(key, e);
    QVariantMap set{{key, e.toVariant()}};
    QStringList unset;
    if (coverInside) giveWayInside(set, unset, selector, scope, part, chain);
    if (unset.isEmpty() && overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set, unset);
}
void ThemeStore::resetNode(const QString& selector, const QString& scope, const QString& part) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) resetNode(one, scope, part); return; }
    const QString k = ThemeFormat::selectorKey(selector, part, scope);
    // the theme's own value at this key is unset by a null; an edit is dropped
    if (themeTree(wornTheme()).contains(k)) {
        const QVariantMap set{{k, QVariant::fromValue(nullptr)}};
        if (overridesHold(set)) { endPreview(); return; }
        EditStep step(this);
        writeOverrides(set);
    } else {
        if (!settings_->uiGet("paletteOverrides", QVariantMap{}).toMap().contains(k)) { endPreview(); return; }
        EditStep step(this);
        writeOverrides({}, {k});
    }
}
void ThemeStore::pushUpNode(const QString& selector, const QString& scope, const QString& part,
                            const QString& toScope) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) pushUpNode(one, scope, part, toScope); return; }
    const QJsonObject raw = rawPalette();
    const QString from = ThemeFormat::selectorKey(selector, part, scope);
    if (!raw.contains(from) || raw.value(from).isNull()) return;
    EditStep step(this);
    QVariantMap set{{ThemeFormat::selectorKey(selector, part, toScope), raw.value(from).toVariant()}};
    QStringList unset;
    if (themeTree(wornTheme()).contains(from)) set[from] = QVariant::fromValue(nullptr);
    else unset << from;
    writeOverrides(set, unset);
}

// ---- tints -------------------------------------------------------------------------
bool ThemeStore::tintsDirty() const {
    return settings_->uiHas(QStringLiteral("tints")) && currentTints() != baseTints(activeId_);
}
void ThemeStore::writeTints(const QJsonArray& list) {
    if (list == baseTints(activeId_)) settings_->uiApply({}, {QStringLiteral("tints")});
    else settings_->uiSet(QStringLiteral("tints"), list.toVariantList());
    applyPalette();
    rebuildSettings();
}
// places by tint: every slot following it, and the roles they are in
void ThemeStore::countPlaces() const {
    if (placesAt_ == placesGen_) return;
    placesAt_ = placesGen_;
    places_.clear();
    placeList_.clear();
    const QJsonObject tree = rawPalette();
    for (auto it = tree.constBegin(); it != tree.constEnd(); ++it) {
        if (it.key().startsWith('@') || it->isNull()) continue;
        const ThemeFormat::Selector sel = ThemeFormat::parseSelector(it.key());
        const QString role = sel.key;
        const int n = ThemeFormat::slotCount(it.value());
        for (int i = 0; i < n; ++i) {
            const QString t = ThemeFormat::slotRef(it.value(), i).value("id").toString();
            if (t.isEmpty()) continue;
            auto& p = places_[t];
            p.first += 1;
            if (!p.second.contains(role)) p.second << role;
            placeList_[t] << QVariantMap{{"key", it.key()}, {"node", sel.key}, {"part", sel.part},
                                         {"scope", sel.scope}, {"slot", i}};
        }
    }
}
QVariantList ThemeStore::tints() const {
    countPlaces();
    QVariantList out;
    const QJsonArray list = currentTints();
    const ThemeFormat::TintMap live = liveTints(list);
    for (const QJsonValue& v : list) {
        if (v.toObject().value("id").toString() == ThemeFormat::kAllShiftId) continue;
        QVariantMap m = v.toObject().toVariantMap();
        const QString id = m.value("id").toString();
        m["entry"] = m.value("colour");
        m["desktop"] = ThemeFormat::isDesktopColour(m.value("colour").toString());
        // a desktop colour under the name melo gave it: one of a desktop look's own
        const QString kind = ThemeFormat::desktopKind(m.value("colour").toString());
        m["derived"] = m["desktop"].toBool()
            && (m.value("name").toString() == ThemeFormat::desktopTintName(kind) || m.value("name").toString() == ThemeFormat::oldDesktopTintName(kind));
        // the desktop colour it follows, by name: "Desktop window"
        m["follows"] = m["desktop"].toBool() ? ThemeFormat::desktopTintName(kind) : QString();
        const auto t = live.constFind(id);
        if (m["desktop"].toBool() && t != live.constEnd())
            m["colour"] = ThemeFormat::toHex(t->colour);
        // Resolved swatch entry: plain colour when unlayered, or the tint's own layer stack.
        if (t != live.constEnd() && !t->layers.isEmpty()) {
            const QJsonObject sample{{QStringLiteral("colour"), ThemeFormat::toHex(t->colour)},
                                     {QStringLiteral("tint"), ThemeFormat::placeRef(t->colour, *t, id)}};
            const QJsonValue drawn = ThemeFormat::resolveRefs(ThemeFormat::expandTintLayers(sample, live), live);
            m["chip"] = withPictures(QVariantMap{{QStringLiteral("c"), drawn.toVariant()}}).value(QStringLiteral("c"));
        } else {
            m["chip"] = m.value("colour");
        }
        const auto p = places_.value(id);
        m["places"] = p.first;
        m["roles"] = p.second;
        out << m;
    }
    return out;
}
QStringList ThemeStore::tintRoles(const QString& id) const {
    countPlaces();
    return places_.value(id).second;
}
QVariantList ThemeStore::tintPlaces(const QString& id) const {
    countPlaces();
    return placeList_.value(id);
}
// one tint's object in the list, changed by `edit`; false when the list has no such tint
static bool editTintIn(QJsonArray& list, const QString& id, const std::function<void(QJsonObject&)>& edit) {
    for (int i = 0; i < list.size(); ++i) {
        QJsonObject o = list[i].toObject();
        if (o["id"].toString() != id) continue;
        edit(o);
        list[i] = o;
        return true;
    }
    return false;
}
void ThemeStore::setTint(const QString& id, const QString& colour) {
    const QString written = tintEntry(colour);
    if (written.isEmpty()) { endPreview(); return; }
    QJsonArray list = currentTints();
    if (editTintIn(list, id, [&](QJsonObject& o) { o["colour"] = written; }) && list != currentTints()) {
        EditStep step(this);
        writeTints(list);
    } else endPreview();
}
void ThemeStore::setTintShift(const QString& id, double l, double c, double h, const QString& mode) {
    const bool set = mode == QLatin1String("set");
    QJsonArray list = currentTints();
    const bool found = editTintIn(list, id, [&](QJsonObject& o) {
        if (!set && l == 0 && c == 1 && h == 0) o.remove("shift");
        else {
            QJsonObject sh{{"l", l}, {"c", c}, {"h", h}};
            if (set) sh["hmode"] = QStringLiteral("set");
            o["shift"] = sh;
        }
    });
    if (found && list != currentTints()) {
        EditStep step(this);
        writeTints(list);
    } else endPreview();
}
static QJsonArray tintLayersOf(const QVariantList& layers) {
    QJsonArray out;
    for (const QVariant& v : layers) {
        if (out.size() >= ThemeFormat::kTintLayers) break;
        out.append(QJsonValue::fromVariant(unwrapJs(v)));
    }
    return out;
}
void ThemeStore::setTintLayers(const QString& id, const QVariantList& layers) {
    const QJsonArray ls = tintLayersOf(unwrapJs(layers).toList());
    QJsonArray list = currentTints();
    if (editTintIn(list, id, [&](QJsonObject& o) { if (ls.isEmpty()) o.remove("layers"); else o["layers"] = ls; })
        && list != currentTints()) {
        EditStep step(this);
        writeTints(list);
    } else endPreview();
}
// Two lists of a tint's layers that differ only in numbers inside `params`: a lever moved. A
// picture or a contour never counts: its levers change what is built (a file, the field's reach).
static bool leversOnly(const QJsonArray& was, const QJsonArray& now) {
    if (was.size() != now.size() || was.isEmpty()) return false;
    const auto lever = [](const QJsonValue& v) { return v.isDouble() || v.isBool() || v.isUndefined(); };
    for (int i = 0; i < was.size(); ++i) {
        if (!was[i].isObject() || !now[i].isObject()) return false;
        QJsonObject a = was[i].toObject(), b = now[i].toObject();
        const QString src = b.value("source").toString();
        if (src == QLatin1String("image") || src == QLatin1String("contour")) return false;
        QJsonObject pa = a.value("params").toObject(), pb = b.value("params").toObject();
        QStringList keys = pa.keys() + pb.keys();
        for (const QString& k : std::as_const(keys))
            if (lever(pa.value(k)) && lever(pb.value(k)) && (pa.contains(k) || pb.contains(k))) { pa.remove(k); pb.remove(k); }
        a["params"] = pa; b["params"] = pb;
        if (a != b) return false;
    }
    return true;
}
// `next` against the tints as drawn: tint `id` alone differs, and only by a lever step on its
// layers. Then its fills take the numbers (tintLevers) and the palette stays as it is.
bool ThemeStore::leverStep(const QString& id, const QJsonArray& next) {
    if (next.size() != shownTints_.size()) return false;
    QJsonArray layers;
    bool found = false;
    for (int i = 0; i < next.size(); ++i) {
        QJsonObject was = shownTints_[i].toObject(), now = next[i].toObject();
        if (now.value("id").toString() != id) { if (was != now) return false; continue; }
        layers = now.value("layers").toArray();
        if (!leversOnly(was.value("layers").toArray(), layers)) return false;
        was.remove("layers"); now.remove("layers");
        if (was != now) return false;
        found = true;
    }
    if (!found) return false;
    leverTint_ = id;
    emit tintLevers(id, layers.toVariantList());
    return true;
}
void ThemeStore::previewTintLayers(const QString& id, const QVariantList& layers) {
    const QJsonArray ls = tintLayersOf(unwrapJs(layers).toList());
    QJsonArray list = currentTints();
    editTintIn(list, id, [&](QJsonObject& o) { if (ls.isEmpty()) o.remove("layers"); else o["layers"] = ls; });
    if (leverStep(id, list)) return;
    showPreview(rawPalette(), list);
}
void ThemeStore::setTintApply(const QString& id, const QString& apply) {
    QJsonArray list = currentTints();
    const bool known = apply == QLatin1String("forced") || apply == QLatin1String("always");
    if (editTintIn(list, id, [&](QJsonObject& o) { if (known) o["apply"] = apply; else o.remove("apply"); })
        && list != currentTints()) {
        EditStep step(this);
        writeTints(list);
    } else endPreview();
}
void ThemeStore::setTintPosition(const QString& id, const QString& position) {
    QJsonArray list = currentTints();
    const bool known = position == QLatin1String("under") || position == QLatin1String("over");
    if (editTintIn(list, id, [&](QJsonObject& o) { if (known) o["position"] = position; else o.remove("position"); })
        && list != currentTints()) {
        EditStep step(this);
        writeTints(list);
    } else endPreview();
}
// one tint's object with an edit laid over it; false for a colour this cannot write
static bool editedTint(QJsonObject& o, const QVariantMap& e) {
    if (e.contains("colour")) {
        const QString w = tintEntry(e.value("colour").toString());
        if (w.isEmpty()) return false;
        o["colour"] = w;
    }
    if (e.contains("shift")) {
        const QJsonObject sh = QJsonObject::fromVariantMap(unwrapJs(e.value("shift")).toMap());
        const bool set = sh.value("hmode").toString() == QLatin1String("set");
        if (!set && sh.value("l").toDouble(0) == 0 && sh.value("c").toDouble(1) == 1 && sh.value("h").toDouble(0) == 0) o.remove("shift");
        else o["shift"] = sh;
    }
    if (e.contains("layers")) {
        const QJsonArray ls = tintLayersOf(unwrapJs(e.value("layers")).toList());
        if (ls.isEmpty()) o.remove("layers"); else o["layers"] = ls;
    }
    if (e.contains("apply")) {
        const QString a = e.value("apply").toString();
        if (a == QLatin1String("forced") || a == QLatin1String("always")) o["apply"] = a; else o.remove("apply");
    }
    if (e.contains("position")) {
        const QString p = e.value("position").toString();
        if (p == QLatin1String("under") || p == QLatin1String("over")) o["position"] = p; else o.remove("position");
    }
    return true;
}
void ThemeStore::previewTintEdit(const QString& id, const QVariantMap& edit) {
    const QVariantMap e = unwrapJs(edit).toMap();
    QJsonArray list = currentTints();
    bool ok = true;
    editTintIn(list, id, [&](QJsonObject& o) { ok = editedTint(o, e); });
    if (!ok) { applyPalette(); return; }
    if (leverStep(id, list)) return;
    showPreview(rawPalette(), list);
}
void ThemeStore::setTintEdit(const QString& id, const QVariantMap& edit) {
    const QVariantMap e = unwrapJs(edit).toMap();
    if (e.isEmpty()) { applyPalette(); return; }
    QJsonArray list = currentTints();
    bool ok = true;
    if (!editTintIn(list, id, [&](QJsonObject& o) { ok = editedTint(o, e); }) || !ok || list == currentTints()) { applyPalette(); return; }
    EditStep step(this);
    writeTints(list);
}
void ThemeStore::setNodeTintLayers(const QString& selector, const QString& scope, const QString& part,
                                   int slot, bool on, const QStringList& chain, bool coverInside) {
    if (selector.contains(QLatin1Char('+'))) { EditStep step(this); for (const QString& one : familyOf(selector)) setNodeTintLayers(one, scope, part, slot, on, chain, coverInside); return; }
    const QJsonValue seed = seedEntry(winningEntry(selector, scope, part, chain), {});
    if (ThemeFormat::slotRef(seed, std::max(0, slot)).isEmpty()) { endPreview(); return; }
    QVariantMap set{{ThemeFormat::selectorKey(selector, part, scope), ThemeFormat::setPlaceLayers(seed, std::max(0, slot), on).toVariant()}};
    QStringList unset;
    if (coverInside) giveWayInside(set, unset, selector, scope, part, chain);
    if (unset.isEmpty() && overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set, unset);
}
// All colours: the tints with the shift entry set to (l, c, h), first; none drops it
static QJsonArray withAllShift(QJsonArray list, double l, double c, double h, const QString& mode) {
    for (int i = list.size() - 1; i >= 0; --i)
        if (list[i].toObject().value("id").toString() == ThemeFormat::kAllShiftId) list.removeAt(i);
    const ThemeFormat::Shift s{l, c, h, mode == QLatin1String("set")};
    if (!s.none()) {
        QJsonObject sh{{"l", l}, {"c", c}, {"h", h}};
        if (s.hueSet) sh["hmode"] = QStringLiteral("set");
        list.prepend(QJsonObject{{"id", ThemeFormat::kAllShiftId}, {"shift", sh}});
    }
    return list;
}
double ThemeStore::tintHue(const QString& id) const {
    const ThemeFormat::TintMap m = liveTints(currentTints());
    return m.contains(id) ? ThemeFormat::shifted(m.value(id)).h : 0;
}
QString ThemeStore::hueColour(double h) const {
    return ThemeFormat::toHex(ThemeFormat::fromLch({0.72, 0.14, std::fmod(h + 360, 360)}, 1));
}
QVariantMap ThemeStore::allShift() const {
    const ThemeFormat::Shift s = ThemeFormat::allShift(currentTints());
    return {{"l", s.l}, {"c", s.c}, {"h", s.h}, {"hmode", s.hueSet ? QStringLiteral("set") : QStringLiteral("shift")}};
}
void ThemeStore::setAllShift(double l, double c, double h, const QString& mode) {
    const QJsonArray list = withAllShift(currentTints(), l, c, h, mode);
    if (list == currentTints()) { applyPalette(); return; }
    EditStep step(this);
    writeTints(list);
}
void ThemeStore::previewAllShift(double l, double c, double h, const QString& mode) {
    showPreview(rawPalette(), withAllShift(currentTints(), l, c, h, mode));
}
int ThemeStore::suggestTints() {
    if (recordAdvanced_) return 0;   // a recording is single-element edits
    QJsonArray list = currentTints(), made;
    QStringList ids;
    for (const QJsonValue& v : list) ids << v.toObject()["id"].toString();
    const QJsonObject raw = rawPalette();
    const QJsonObject out = ThemeFormat::suggestTints(raw, ids, &made);
    if (made.isEmpty()) return 0;
    EditStep step(this);
    QVariantMap set;
    for (auto it = out.constBegin(); it != out.constEnd(); ++it)
        if (raw.value(it.key()) != it.value()) set[it.key()] = it.value().toVariant();
    for (const QJsonValue& v : made) list.append(v);
    settings_->uiSet(QStringLiteral("tints"), list.toVariantList());
    writeOverrides(set);
    return int(made.size());
}
// A, B, C… for a new tint, the first letter no tint has
QString ThemeStore::addTint(const QString& colour, const QString& name) {
    EditStep step(this);
    QJsonArray list = currentTints();
    QSet<QString> ids, names;
    for (const QJsonValue& v : list) { ids.insert(v.toObject()["id"].toString()); names.insert(v.toObject()["name"].toString()); }
    int n = 1;
    while (ids.contains(QStringLiteral("t%1").arg(n))) ++n;
    const QString id = QStringLiteral("t%1").arg(n);
    QString nm = name.trimmed();
    for (int i = 0; nm.isEmpty(); ++i) {
        const QString cand = i < 26 ? QString(QChar('A' + i)) : QStringLiteral("Tint %1").arg(i + 1);
        if (!names.contains(cand)) nm = cand;
    }
    const QString written = tintEntry(colour);
    list.append(QJsonObject{{"id", id}, {"name", nm}, {"colour", written.isEmpty() ? QStringLiteral("#808080") : written}});
    writeTints(list);
    return id;
}
void ThemeStore::renameTint(const QString& id, const QString& name) {
    if (name.trimmed().isEmpty()) {
        lastError_ = QStringLiteral("Name is empty. Type a name.");
        emit lastErrorChanged();
        return;
    }
    EditStep step(this);
    QJsonArray list = currentTints();
    for (int i = 0; i < list.size(); ++i) {
        QJsonObject o = list[i].toObject();
        if (o["id"].toString() != id) continue;
        o["name"] = name.trimmed();
        list[i] = o;
        writeTints(list);
        return;
    }
}
// a deleted tint's places keep the colour they draw now, as their own
void ThemeStore::deleteTint(const QString& id) {
    if (recordAdvanced_) return;
    EditStep step(this);
    const QJsonObject raw = rawPalette();
    const QJsonObject drawn = ThemeFormat::withLiterals(raw, liveTints(currentTints()));
    QVariantMap set;
    for (auto it = drawn.constBegin(); it != drawn.constEnd(); ++it) {
        if (it.key().startsWith('@') || it->isNull()) continue;
        if (!ThemeFormat::tintsOf(it.value()).contains(id)) continue;
        set[it.key()] = ThemeFormat::untint(it.value(), -1, id).toVariant();
    }
    QJsonArray kept;
    for (const QJsonValue& v : currentTints()) if (v.toObject()["id"].toString() != id) kept.append(v);
    if (kept == baseTints(activeId_)) settings_->uiApply({}, {QStringLiteral("tints")});
    else settings_->uiSet(QStringLiteral("tints"), kept.toVariantList());
    writeOverrides(set);
}
QVariantMap ThemeStore::scopeTints(const QString& scope) const {
    return rawPalette().value(QLatin1Char('@') + scope).toObject().toVariantMap();
}
void ThemeStore::setScopeTint(const QString& scope, const QString& id, const QString& colour) {
    if (!QColor(colour).isValid()) { endPreview(); return; }
    QJsonObject o = rawPalette().value(QLatin1Char('@') + scope).toObject();
    o[id] = QJsonObject{{"colour", tintEntry(colour)}};
    const QVariantMap set{{QLatin1Char('@') + scope, o.toVariantMap()}};
    if (overridesHold(set)) { endPreview(); return; }
    EditStep step(this);
    writeOverrides(set);
}
void ThemeStore::resetScopeTint(const QString& scope, const QString& id) {
    QJsonObject o = rawPalette().value(QLatin1Char('@') + scope).toObject();
    if (!o.contains(id)) return;
    EditStep step(this);
    o.remove(id);
    if (o.isEmpty()) writeOverrides({}, {QLatin1Char('@') + scope});
    else writeOverrides({{QLatin1Char('@') + scope, o.toVariantMap()}});
}

// What Save writes: refs with their literal brought up to date, the scopes
// split out, and the tints as they are now.
QJsonObject ThemeStore::savedPalette(QJsonObject* scopes, QJsonArray* tints) const {
    const QJsonArray cur = currentTints();
    const QJsonObject tree = ThemeFormat::withLiterals(rawPalette(), liveTints(cur));
    if (tints) *tints = cur;
    return ThemeFormat::splitScopes(tree, scopes);
}

QVariantMap ThemeStore::tintRef(const QString& id, const QString& colour) const {
    const ThemeFormat::TintMap tm = liveTints(currentTints());
    const ThemeFormat::Rgb c = ThemeFormat::parseHex(QColor(colour).name(QColor::HexArgb));
    if (!tm.contains(id) || !c.ok) return {};
    const QJsonObject ref = ThemeFormat::placeRef(c, tm.value(id), id);
    return {{"ref", ref.toVariantMap()}, {"grey", ThemeFormat::lchOf(c).C < ThemeFormat::kGreyPlace},
            {"colour", ThemeFormat::toHex(ThemeFormat::placeColour(ref, tm.value(id), c.a))}};
}
QString ThemeStore::tintColour(const QVariantMap& ref, double alpha) const {
    const ThemeFormat::TintMap tm = liveTints(currentTints());
    const QString id = ref.value("id").toString();
    if (!tm.contains(id)) return {};
    return ThemeFormat::toHex(ThemeFormat::placeColour(QJsonObject::fromVariantMap(ref), tm.value(id), alpha));
}
QString ThemeStore::tintColourOf(const QString& themeId, const QVariantMap& ref, double alpha) const {
    const bool style = themeId.startsWith(QLatin1String("variant:"));
    const QJsonObject theme = tileTheme(style ? activeId_ : themeId);
    const ThemeFormat::TintMap tm = liveTints(tintsOf(paletteSource(theme)));
    const QString id = ref.value("id").toString();
    if (!tm.contains(id)) return {};
    return ThemeFormat::toHex(ThemeFormat::placeColour(QJsonObject::fromVariantMap(ref), tm.value(id), alpha));
}

QString ThemeStore::drawnColour(const QString& colour) const {
    const QColor q(colour);
    if (!q.isValid()) return colour;
    const ThemeFormat::Shift s = ThemeFormat::allShift(shownTints_);
    if (s.none()) return colour;
    const ThemeFormat::Rgb c = ThemeFormat::parseHex(q.name(QColor::HexArgb));
    return c.ok ? ThemeFormat::toHex(ThemeFormat::shiftColour(c, s)) : colour;
}

// ---- Take parts… ----------------------------------------------------------------
void ThemeStore::previewTakeParts(const QString& id, const QStringList& parts) {
    if (recordAdvanced_) return;
    if (!taking_) { takeSnap_ = draftSnapshot(); taking_ = true; }
    ++editDepth_;   // a look, not an edit: no undo step
    applySnapshot(takeSnap_);
    takePartsInto(id, parts);
    --editDepth_;
}
void ThemeStore::endTakeParts(bool apply, const QString& id, const QStringList& parts) {
    if (taking_) {
        ++editDepth_;
        applySnapshot(takeSnap_);
        --editDepth_;
        taking_ = false;
        takeSnap_.clear();
    }
    if (!apply || parts.isEmpty() || recordAdvanced_) return;
    EditStep step(this);
    takePartsInto(id, parts);
}
void ThemeStore::takePartsInto(const QString& id, const QStringList& parts) {
    QStringList settingsParts;
    bool colours = false;
    QString preset;
    for (const QString& p : parts) {
        if (p == QLatin1String("palette")) colours = true;
        else if (p.startsWith(QLatin1String("palette:"))) { colours = true; preset = p.mid(8); }
        else settingsParts << p;
    }
    const bool borders = settingsParts.removeAll(QStringLiteral("borders")) > 0;
    if (!settingsParts.isEmpty()) applyThemeParts(id, settingsParts);
    if (colours) takePaletteFrom(id, preset);
    if (borders) takeBordersFrom(id);
}
QVariantList ThemeStore::colourPresetsOf(const QString& id) const {
    const QJsonObject theme = findTheme(id);
    const QString def = ThemePresets::defaults(theme).value("colours").toString();
    QVariantList out;
    for (const QJsonValue& v : ThemePresets::colourPresets(theme)) {
        const QJsonObject p = v.toObject();
        const QVariantMap row{{"id", p.value("id").toString()}, {"name", p.value("name").toString()},
                              {"mode", p.value("mode").toString()}};
        if (row.value("id").toString() == def) out.prepend(row);
        else out.append(row);
    }
    return out;
}
// The theme as wearing `preset` draws it: its palette inlined, the preset's
// colours and its advanced entries for the worn transparency, in the preset's mode.
QJsonObject ThemeStore::themeInPreset(const QString& id, const QString& preset) const {
    QJsonObject t = findTheme(id);
    const QJsonObject cp = ThemePresets::findPreset(ThemePresets::colourPresets(t), preset);
    if (t.isEmpty() || cp.isEmpty()) return t;
    const QJsonObject src = paletteSource(t);
    if (src != t) {
        t["palette"] = src.value("palette");
        for (const char* k : {"scopes", "tints", "shift"})
            if (!t.contains(QLatin1String(k)) && src.contains(QLatin1String(k))) t[QLatin1String(k)] = src.value(QLatin1String(k));
    }
    t = ThemePresets::withColours(t, cp);
    const QString m = cp.value("mode").toString();
    const QString mode = m == QLatin1String("light") || m == QLatin1String("dark") ? m : wornKind();
    return ThemePresets::withAdvanced(t, cp.value("advanced").toArray(), wornTransparency(), mode,
                                      merged(defaults_, themeSettingsOf(t)), effectsOn());
}
// The other theme's palette as edits of the worn one: every key it sets,
// its scoped keys and parts with them, the worn theme's own keys it lacks
// unset; its tints join the worn theme's, renamed where an id is taken.
void ThemeStore::takePaletteFrom(const QString& id, const QString& preset) {
    const QJsonObject theme = preset.isEmpty() ? findTheme(id) : themeInPreset(id, preset);
    if (theme.isEmpty()) return;
    EditStep step(this);
    const QJsonObject other = themeTree(theme);
    QJsonArray tints = currentTints();
    QSet<QString> taken;
    for (const QJsonValue& v : tints) taken << v.toObject().value("id").toString();
    QHash<QString, QString> rename;
    int n = 1;
    // the other's All colours shift comes with its colours, in place of the worn one's
    for (int i = tints.size() - 1; i >= 0; --i)
        if (tints[i].toObject().value("id").toString() == ThemeFormat::kAllShiftId) tints.removeAt(i);
    for (const QJsonValue& v : preset.isEmpty() ? baseTints(id) : tintsOf(paletteSource(theme))) {
        QJsonObject t = v.toObject();
        QString tid = t.value("id").toString();
        if (tid == ThemeFormat::kAllShiftId) { tints.prepend(t); continue; }
        if (taken.contains(tid)) {
            QString fresh;
            do fresh = QStringLiteral("t%1").arg(n++); while (taken.contains(fresh));
            rename[tid] = fresh;
            tid = fresh;
            t["id"] = fresh;
        }
        taken << tid;
        tints.append(t);
    }
    QVariantMap set;
    for (auto it = other.constBegin(); it != other.constEnd(); ++it) {
        QJsonValue e = it.value();
        if (!rename.isEmpty() && (e.isObject() || e.isArray())) {
            QByteArray j = QJsonDocument(e.isObject() ? QJsonDocument(e.toObject()) : QJsonDocument(e.toArray())).toJson(QJsonDocument::Compact);
            for (auto r = rename.constBegin(); r != rename.constEnd(); ++r)
                j.replace("\"id\":\"" + r.key().toUtf8() + "\"", "\"id\":\"" + r.value().toUtf8() + "\"");
            const QJsonDocument d = QJsonDocument::fromJson(j);
            e = d.isObject() ? QJsonValue(d.object()) : QJsonValue(d.array());
        }
        set[it.key()] = e.toVariant();
    }
    // what the worn theme sets and the other does not: unset, so the other's colours show
    const QJsonObject worn = themeTree(wornTheme());
    for (auto it = worn.constBegin(); it != worn.constEnd(); ++it)
        if (!other.contains(it.key())) set[it.key()] = QVariant::fromValue(nullptr);
    writeTints(tints);
    writeOverrides(set);
}

// ---- Borders, and going back -----------------------------------------------------
// a line role's or an edge's key, any scope
static bool isBorderKey(const QString& k) {
    if (k.startsWith(QLatin1Char('@')) || k.startsWith(QLatin1Char('~'))) return false;
    const ThemeFormat::Selector sel = ThemeFormat::parseSelector(k);
    return sel.part == QLatin1String("edge") || (!sel.key.isEmpty() && ThemeFormat::roleClass(sel.key) == QLatin1String("Lines"));
}
// a frame, widths or edges that plain has not: the line colours alone are plain
bool ThemeStore::hasBorders(const QJsonObject& theme) const {
    if (theme.isEmpty()) return false;
    const QJsonObject ts = themeSettingsOf(theme);
    for (const QString& k : keysFor(QStringLiteral("borders")))
        if (ts.contains(k) && ts[k] != defaults_.value(k)) return true;
    const QJsonObject tree = themeTree(theme);
    for (auto it = tree.constBegin(); it != tree.constEnd(); ++it)
        if (!it.key().startsWith(QLatin1Char('@')) && ThemeFormat::parseSelector(it.key()).part == QLatin1String("edge")) return true;
    return false;
}
QStringList ThemeStore::borderOverrides() const {
    QStringList out;
    const QVariantMap over = settings_->uiGet("paletteOverrides", QVariantMap{}).toMap();
    for (auto it = over.constBegin(); it != over.constEnd(); ++it)
        if (isBorderKey(it.key())) out << it.key();
    return out;
}
// The other theme's borders on the worn one: its border settings, and its line
// and edge entries as literals in the palette it wears in the worn mode.
void ThemeStore::takeBordersFrom(const QString& id) {
    const QJsonObject base = findTheme(id);
    if (base.isEmpty()) return;
    EditStep step(this);
    const QJsonObject def = ThemePresets::defaults(base);
    const QString preset = def.value(wornKind()).toString(def.value(QStringLiteral("colours")).toString());
    const QJsonObject theme = preset.isEmpty() ? base : themeInPreset(id, preset);
    const QJsonObject other = themeTree(theme);
    const QJsonArray tints = tintsOf(paletteSource(theme));
    // settings: the theme's, else the default
    const QJsonObject ts = merged(defaults_, themeSettingsOf(base));
    QVariantMap patch;
    QStringList clear;
    for (const QString& k : keysFor(QStringLiteral("borders"))) {
        if (!ts.contains(k)) { clear << k; continue; }
        QJsonValue v = ts[k];
        if (k == QLatin1String("windowFrame")) {
            QJsonObject f = v.toObject();
            QJsonArray bands = f.value(QStringLiteral("bands")).toArray();
            for (auto b = bands.begin(); b != bands.end(); ++b) {
                QJsonObject o = b->toObject();
                if (o.contains(QStringLiteral("colour"))) o[QStringLiteral("colour")] = ThemeFormat::resolveRefs(o.value(QStringLiteral("colour")), liveTints(tints));
                *b = o;
            }
            if (!bands.isEmpty()) { f[QStringLiteral("bands")] = bands; v = f; }
        }
        patch[k] = v.toVariant();
    }
    // the palette: what it sets, and what the worn one sets that it does not unset
    QVariantMap set;
    for (auto it = other.constBegin(); it != other.constEnd(); ++it)
        if (isBorderKey(it.key())) set[it.key()] = ThemeFormat::resolveRefs(it.value(), tintsIn(other, it.key(), tints)).toVariant();
    const QJsonObject worn = rawPalette();
    for (auto it = worn.constBegin(); it != worn.constEnd(); ++it)
        if (isBorderKey(it.key()) && !other.contains(it.key())) set[it.key()] = QVariant::fromValue(nullptr);
    settings_->uiApply(patch, clear);
    writeOverrides(set);
}

QStringList ThemeStore::editedParts(const QString& id) const {
    if (id != activeId_) return customsOf(id).isEmpty() ? QStringList{} : QStringList{QStringLiteral("palette")};
    QStringList out;
    for (const QString& p : lookParts()) {
        bool edited = partDirty(p);
        if (p == QLatin1String("palette"))
            edited = edited || colourCustom() || !customsOf(id).isEmpty();
        if (edited) out << p;
        if (p == QLatin1String("window") && partDirty(QStringLiteral("borders"))) out << QStringLiteral("borders");
    }
    return out;
}
void ThemeStore::revertPart(const QString& id, const QString& part) {
    EditStep step(this);
    QVariantMap customs = settings_->uiGet(QStringLiteral("customColours"), QVariantMap{}).toMap();
    if (part == QLatin1String("palette") && customs.remove(id)) settings_->uiSet(QStringLiteral("customColours"), customs);
    if (id != activeId_) return;
    if (part == QLatin1String("borders")) {
        const QStringList roles = borderOverrides();
        settings_->uiApply({}, keysFor(part));
        if (!roles.isEmpty()) discardRoles(roles, false);
        return;
    }
    if (part != QLatin1String("palette")) { discardPart(part); return; }
    // the colours: overrides, tints, theme swatches and the preset's advanced edits
    QVariantMap edits = settings_->uiGet(QStringLiteral("presetEdits"), QVariantMap{}).toMap();
    QVariantMap patch{{QStringLiteral("paletteOverrides"), QVariantMap{}}};
    if (edits.remove(id)) patch[QStringLiteral("presetEdits")] = edits;
    settings_->uiApply(patch, {QStringLiteral("tints"), QStringLiteral("themeSwatches")});
    applyPalette();
    rebuildSettings();
    emit themeSwatchesChanged();
}
void ThemeStore::revertTheme(const QString& id) {
    if (id != activeId_) { revertPart(id, QStringLiteral("palette")); return; }
    // Discard, kept as one step: it clears the history as a switch does
    emit stepping();
    const QVariantMap before = draftSnapshot();
    const QList<QVariantMap> kept = undo_;
    discard();
    undo_ = kept;
    undo_.append(before);
    if (undo_.size() > kUndoDepth) undo_.removeFirst();
    redo_.clear();
    emit historyChanged();
}
