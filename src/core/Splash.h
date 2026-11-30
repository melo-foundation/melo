#pragma once
#include <QCoreApplication>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
#include <QImage>
#include <QImageReader>
#include "ThemeAssets.h"
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QPainter>
#include <QPointer>
#include <QProcess>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickRenderControl>
#include <QQuickRenderTarget>
#include <QQuickWindow>
#include <QRandomGenerator>
#include <QRasterWindow>
#include <QScreen>
#include <QSurfaceFormat>
#include <QTime>
#include <QThread>
#include <QTimer>
#include <QUrl>
#include <QVariantAnimation>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <memory>
#include <rhi/qrhi.h>
#include <thread>

#include "AnimatedImages.h"
#include "SelfLaunch.h"
#include "SplashChoice.h"
#include "SplashShape.h"
#include "paths.h"
#include "WindowMask.h"
#ifdef MELO_X11
#include "X11Effects.h"
#endif
#ifdef Q_OS_WIN
#include <windows.h>
#endif

// The startup splash: melo runs itself again as `melo --splash`, which shows
// one of the logo looks in <qml>/splash until melo's window shows. A process
// of its own, because melo's GUI thread is busy building the window until then.
//
// A plain window paints the look's still frame at once. The look renders live
// offscreen meanwhile and takes over once it has settled, since its first
// render compiles shaders (~1.6 s on a GPU). A software renderer keeps the still.
//
// The worn theme may bring its own (SplashChoice.h): a picture, one of melo's
// looks, or a look of its own. A theme look with no still yet shows once its
// first frame has rendered, never melo's in the meantime.

inline constexpr QSize kSplashSize(560, 200);

// wall clock: melo's lines and the splash's interleave in one log
inline void splashLog(const char* who, const QString& what) {
    std::fprintf(stderr, "[%s] %s %s\n", who, qPrintable(QTime::currentTime().toString(QStringLiteral("HH:mm:ss.zzz"))),
                 qPrintable(what));
}

// a fill with a layer that moves
inline bool splashPartMoves(const QJsonValue& part) {
    const QJsonObject o = part.toObject();
    const QJsonArray layers = o.contains(QStringLiteral("layers")) ? o[QStringLiteral("layers")].toArray()
                                                                  : QJsonArray{o};
    for (const QJsonValue& l : layers)
        if (l.toObject()[QStringLiteral("params")].toObject()[QStringLiteral("speed")].toDouble() > 0)
            return true;
    return false;
}

inline QString splashSlug(const QString& name) {
    QString s;
    for (const QChar c : name.toLower()) s += c.isLetterOrNumber() ? c : QChar('-');
    return s;
}

class SplashWindow : public QRasterWindow {
public:
    explicit SplashWindow(QSize size = kSplashSize) {
#ifdef Q_OS_WIN
        // topmost and not activated: the foreground stays melo's to take (see SplashLauncher)
        setFlags(Qt::SplashScreen | Qt::FramelessWindowHint | Qt::WindowStaysOnTopHint);
        setProperty("_q_showWithoutActivating", true);
#else
        setFlags(Qt::SplashScreen | Qt::FramelessWindowHint);
#endif
        setTitle(QStringLiteral("melo"));
        QSurfaceFormat f = format();
        f.setAlphaBufferSize(8);   // see-through around the logo
        setFormat(f);
        resize(size);
        // placed only where the client may place itself (X11, Windows)
        if (QScreen* s = QGuiApplication::primaryScreen())
            setPosition(s->availableGeometry().center() - QPoint(width() / 2, height() / 2));
    }
    void setFrame(const QImage& frame) {
        // opaque: the shape is the edge, and a see-through pixel would draw black
        frame_ = shaped_ ? frame.convertToFormat(QImage::Format_ARGB32).convertToFormat(QImage::Format_RGB32)
                         : frame;
        update();
    }
    // Cut to the still's alpha, for an X server with no compositing manager.
    // Call before the first setFrame.
    void shapeTo(const QImage& still) {
        shaped_ = true;
        setMask(meloWindowMask(splashShape(still, size())));
    }
    bool fading() const { return fading_; }
    // runs once, after the first paint: the window knows its scale by then
    std::function<void()> afterFirstPaint;
    // painted, not QWindow::setOpacity: Wayland has no window opacity
    void fadeOut(const QString& why, WId handTo = 0) {
        if (fading_) return;
        fading_ = true;
        splashLog("splash", QStringLiteral("closes: ") + why);
#ifdef Q_OS_WIN
        // a click made the splash the foreground: only it may give it to melo's window
        if (handTo) {
            DWORD fgPid = 0;
            GetWindowThreadProcessId(GetForegroundWindow(), &fgPid);
            const bool ours = fgPid == GetCurrentProcessId();
            const bool ok = ours && SetForegroundWindow(reinterpret_cast<HWND>(handTo));
            splashLog("splash", QStringLiteral("foreground to melo: ")
                                    + QLatin1StringView(!ours ? "not the splash's" : ok ? "yes" : "refused"));
        }
#else
        Q_UNUSED(handTo);
#endif
        // an opaque window fades to black
        if (shaped_) {
            QTimer::singleShot(0, qApp, &QCoreApplication::quit);
            return;
        }
        auto* a = new QVariantAnimation(this);
        a->setDuration(150);
        a->setStartValue(1.0);
        a->setEndValue(0.0);
        QObject::connect(a, &QVariantAnimation::valueChanged, this, [this](const QVariant& v) {
            opacity_ = v.toReal();
            update();
        });
        QObject::connect(a, &QVariantAnimation::finished, qApp, &QCoreApplication::quit);
        a->start(QAbstractAnimation::DeleteWhenStopped);
    }

protected:
    void paintEvent(QPaintEvent*) override {
        QPainter p(this);
        p.setCompositionMode(QPainter::CompositionMode_Source);
        p.fillRect(QRect(QPoint(0, 0), size()), Qt::transparent);
        p.setCompositionMode(QPainter::CompositionMode_SourceOver);
        p.setRenderHint(QPainter::SmoothPixmapTransform);
        p.setOpacity(opacity_);
        p.drawImage(QRectF(QPointF(0, 0), QSizeF(size())), frame_);
        if (painted_) return;
        painted_ = true;
        splashLog("splash", QStringLiteral("first frame"));
        if (afterFirstPaint) QTimer::singleShot(0, this, afterFirstPaint);
    }

private:
    QImage frame_;
    bool fading_ = false;
    bool shaped_ = false;
    bool painted_ = false;
    qreal opacity_ = 1.0;
};

// SplashScene.qml rendered offscreen into a texture and read back each frame.
class SplashRenderer : public QObject {
public:
    // dpr: output pixels per scene unit
    bool start(const QString& dir, const QJsonObject& look, qreal dpr) {
        window_ = std::make_unique<QQuickWindow>(&control_);
        window_->setColor(Qt::transparent);
        component_ = std::make_unique<QQmlComponent>(&engine_,
            QUrl::fromLocalFile(dir + QStringLiteral("/SplashScene.qml")));
        scene_ = qobject_cast<QQuickItem*>(component_->createWithInitialProperties(
            {{QStringLiteral("look"), look.toVariantMap()}}));
        if (!scene_) return false;
        scene_->setParentItem(window_->contentItem());
        window_->contentItem()->setSize(QSizeF(kSplashSize));
        window_->setGeometry(QRect(QPoint(0, 0), kSplashSize));
        if (!control_.initialize()) return false;
        QRhi* rhi = control_.rhi();
        // Refuse a software renderer, so the splash keeps its still: it would draw
        // the fills on the CPU that melo's own startup needs. OpenGL reports no
        // device type, only the renderer's name.
        const QRhiDriverInfo info = rhi->driverInfo();
        static const char* const cpu[] = {"llvmpipe", "softpipe", "swiftshader", "software rasterizer",
                                          "basic render"};
        if (info.deviceType == QRhiDriverInfo::CpuDevice) return false;
        for (const char* name : cpu)
            if (info.deviceName.toLower().contains(name)) return false;
        const QSize px = (QSizeF(kSplashSize) * dpr).toSize();
        tex_.reset(rhi->newTexture(QRhiTexture::RGBA8, px, 1,
                                   QRhiTexture::RenderTarget | QRhiTexture::UsedAsTransferSource));
        ds_.reset(rhi->newRenderBuffer(QRhiRenderBuffer::DepthStencil, px, 1));
        if (!tex_->create() || !ds_->create()) return false;
        QRhiTextureRenderTargetDescription desc{QRhiColorAttachment(tex_.get())};
        desc.setDepthStencilBuffer(ds_.get());
        rt_.reset(rhi->newTextureRenderTarget(desc));
        rp_.reset(rt_->newCompatibleRenderPassDescriptor());
        rt_->setRenderPassDescriptor(rp_.get());
        if (!rt_->create()) return false;
        QQuickRenderTarget target = QQuickRenderTarget::fromRhiRenderTarget(rt_.get());
        target.setDevicePixelRatio(dpr);
        window_->setRenderTarget(target);
        return true;
    }
    void setHold(bool hold) { scene_->setProperty("hold", hold); }
    QImage render() {
        control_.polishItems();
        control_.beginFrame();
        control_.sync();
        control_.render();
        QRhiReadbackResult result;
        QRhiResourceUpdateBatch* batch = control_.rhi()->nextResourceUpdateBatch();
        batch->readBackTexture(tex_.get(), &result);
        control_.commandBuffer()->resourceUpdate(batch);
        control_.endFrame();   // an offscreen frame: the readback is done here
        const QImage img(reinterpret_cast<const uchar*>(result.data.constData()),
                         result.pixelSize.width(), result.pixelSize.height(),
                         QImage::Format_RGBA8888_Premultiplied);
        if (!control_.rhi()->isYUpInFramebuffer()) return img.copy();
#if QT_VERSION >= QT_VERSION_CHECK(6, 9, 0)
        return img.flipped();
#else
        return img.mirrored(false, true);   // flipped() is Qt 6.9's name for it
#endif
    }

private:
    QQmlEngine engine_;
    QQuickRenderControl control_;
    std::unique_ptr<QQuickWindow> window_;
    std::unique_ptr<QQmlComponent> component_;
    QQuickItem* scene_ = nullptr;
    std::unique_ptr<QRhiTexture> tex_;
    std::unique_ptr<QRhiRenderBuffer> ds_;
    std::unique_ptr<QRhiTextureRenderTarget> rt_;
    std::unique_ptr<QRhiRenderPassDescriptor> rp_;
};

// Renders with the clock held until two frames match: the distance fields
// have settled and the picture is the still frame's.
inline QImage settleSplash(SplashRenderer& r, const std::function<bool()>& stop = {}) {
    QImage prev;
    for (int i = 0; i < 30 && !(stop && stop()); ++i) {
        QImage img = r.render();
        if (img == prev) return img;
        prev = img;
        QCoreApplication::processEvents();
    }
    return prev;
}

// An animated splash picture: at most 1000 frames and 128 MB of canvases, 4096 px a
// side; over any of them it shows as its first frame.
inline Apng::Caps splashFrameCaps() {
    Apng::Caps c;
    c.maxFrames = 1000;
    c.maxSide = 4096;
    c.maxBytes = 128ll << 20;
    return c;
}

// `melo --splash [--look=<name>] [--still=<file>] [--first=<file>]`: up until a
// byte arrives on stdin or stdin closes (melo showed its window, or melo is
// gone), then fades out. --still writes the look's still frame instead; with
// no --look, the worn theme's look. --first writes the frame the window would
// paint first, and exits.
inline int runSplash(int argc, char** argv, QString (*qmlDir)()) {
    QGuiApplication app(argc, argv);
#ifdef Q_OS_WIN
    // Windows: follow main's choice (opengl-on file or MELO_GRAPHICS=opengl forces OpenGL)
    const bool glOn = qEnvironmentVariable("MELO_GRAPHICS") == QLatin1String("opengl")
        || QFileInfo::exists(QCoreApplication::applicationDirPath() + QStringLiteral("/opengl-on"));
    if (glOn) QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
    // else Qt's D3D11 default
#else
    QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
#endif
    app.setApplicationName(QStringLiteral("melo"));   // melo's cache folders
    QString wantLook, stillOut, firstOut;
    for (const QString& a : QCoreApplication::arguments()) {
        if (a.startsWith(QStringLiteral("--look="))) wantLook = a.mid(7);
        if (a.startsWith(QStringLiteral("--still="))) stillOut = a.mid(8);
        if (a.startsWith(QStringLiteral("--first="))) firstOut = a.mid(8);
    }
    // the worn theme's, unless a look is named
    using SplashChoice::Plan;
    const Plan plan = wantLook.isEmpty() ? SplashChoice::plan(SplashChoice::read(meloConfigDir())) : Plan{};
    if (plan.kind == Plan::Off && stillOut.isEmpty()) return 0;
    const bool themeLook = plan.kind == Plan::Look && plan.lookName.isEmpty();
    if (plan.kind == Plan::Look && !themeLook) wantLook = plan.lookName;

    const QString dir = qmlDir() + QStringLiteral("/splash");
    QJsonObject look;
    QImage still;
    bool moves = false;
    QSize size = kSplashSize;
    if (plan.kind == Plan::Picture) {
        QImageReader r(plan.image);
        if (!ThemeAssets::pin(r, plan.image)) return 0;
        r.setAutoTransform(true);
        still = r.read();
        if (still.isNull()) return 0;
        const QScreen* screen = QGuiApplication::primaryScreen();
        const qreal dpr = screen ? screen->devicePixelRatio() : 1.0;
        size = SplashChoice::windowSize(QSizeF(still.size()) / 2, screen ? screen->availableGeometry().size() : QSize(),
                                        plan.scale, SplashChoice::givenSize(plan.actual, plan.size, plan.sizeDevice, still.size(), dpr));
    } else if (themeLook) {
        look = plan.look;
        if (!plan.image.isEmpty()) {
            QImageReader r(plan.image);
            if (ThemeAssets::pin(r, plan.image)) still = r.read();
        }
    } else {
        // --still alone renders the theme's look, or nothing
        if (!stillOut.isEmpty() && wantLook.isEmpty()) return 1;
        QFile f(dir + QStringLiteral("/looks.json"));
        if (!f.open(QIODevice::ReadOnly)) return 0;
        const QJsonArray all = QJsonDocument::fromJson(f.readAll()).array();
        QJsonArray pool;
        for (const QJsonValue& v : all)
            if (wantLook.isEmpty() || v.toObject()[QStringLiteral("name")].toString() == wantLook) pool.append(v);
        // a theme naming a look this melo lacks: melo's
        if (pool.isEmpty() && plan.kind == Plan::Look) pool = all;
        if (pool.isEmpty()) return 0;
        look = pool.at(QRandomGenerator::global()->bounded(int(pool.size()))).toObject();
        // one of melo's at another size: the first frame rendered at that size, once there
        if (stillOut.isEmpty() && !plan.image.isEmpty()) still = QImage(plan.image);
        if (stillOut.isEmpty() && still.isNull())
            still = QImage(dir + QStringLiteral("/stills/") + splashSlug(look[QStringLiteral("name")].toString())
                           + QStringLiteral(".webp"));
    }
    // a look at its scale: the window, and every frame rendered at its pixels
    if (plan.kind != Plan::Picture) {
        const QScreen* screen = QGuiApplication::primaryScreen();
        const qreal dpr = screen ? screen->devicePixelRatio() : 1.0;
        size = SplashChoice::windowSize(QSizeF(kSplashSize), screen ? screen->availableGeometry().size() : QSize(),
                                        plan.scale, SplashChoice::givenSize(false, plan.size, plan.sizeDevice, QSize(), dpr));
    }
    // rendered at the window's pixels; a size off the look's aspect stretches it
    const qreal lookScale = qMax(qreal(size.width()) / kSplashSize.width(), qreal(size.height()) / kSplashSize.height());
    if (!look.isEmpty())
        for (const QJsonValue& p : look[QStringLiteral("parts")].toObject())
            moves = moves || splashPartMoves(p);

    if (!stillOut.isEmpty()) {
        if (look.isEmpty()) return 1;
        SplashRenderer r;
        if (!r.start(dir, look, 2.0 * lookScale)) return 1;
        // whole or not at all: the splash reads it at its next start
        const QString part = stillOut + QStringLiteral(".part");
        if (!settleSplash(r).save(part, "PNG")) return 1;
        QFile::remove(stillOut);
        return QFile::rename(part, stillOut) ? 0 : 1;
    }

    // A theme look with no still: its first frame renders before the window
    // shows. Nothing shows when it cannot.
    SplashRenderer live;
    bool liveStarted = false;
    if (still.isNull() && themeLook) {
        const QScreen* screen = QGuiApplication::primaryScreen();
        if (!live.start(dir, look, (screen ? screen->devicePixelRatio() : 1.0) * lookScale)) {
            std::fprintf(stderr, "[splash] the theme's look has no still and cannot render\n");
            return 0;
        }
        liveStarted = true;
        still = settleSplash(live);
        live.setHold(false);
    }
    if (still.isNull()) return 0;
    if (!firstOut.isEmpty()) {
        // logical px, then the device px the window covers at the screen's scale
        const qreal dpr = QGuiApplication::primaryScreen() ? QGuiApplication::primaryScreen()->devicePixelRatio() : 1.0;
        std::fprintf(stderr, "[splash] size %dx%d, device %dx%d\n", size.width(), size.height(),
                     qRound(size.width() * dpr), qRound(size.height() * dpr));
        return still.save(firstOut, "PNG") ? 0 : 1;
    }

    SplashWindow w(size);
#ifdef MELO_X11
    if (!x11CompositorRunning()) {
        w.shapeTo(still);
        std::fprintf(stderr, "[splash] no compositor: shaped\n");
    }
#endif
    w.setFrame(still);
    w.show();
    splashLog("splash", plan.kind == Plan::Melo ? QStringLiteral("shown") : QStringLiteral("shown: the theme's"));
    // "x": melo is ready; "h<window>\n": ready, and the splash gives that window the foreground
    std::thread([&w] {
        char c = 0;
        WId handTo = 0;
        const bool told = std::fread(&c, 1, 1, stdin) == 1;
        char line[32] = {};
        if (told && c == 'h' && std::fgets(line, sizeof line, stdin)) handTo = WId(std::strtoull(line, nullptr, 10));
        const QString why = told ? QStringLiteral("melo is ready") : QStringLiteral("melo is gone");
        QMetaObject::invokeMethod(&w, [&w, why, handTo] { w.fadeOut(why, handTo); }, Qt::QueuedConnection);
    }).detach();
    // no time limit: a first start can take minutes, and stdin closes with melo

    // An animated picture plays once its first frame is on screen; the frames
    // decode off the GUI thread, so a fade asked for meanwhile is not held up.
    QTimer step;
    step.setSingleShot(true);
    auto anim = std::make_shared<AnimatedDecode::Frames>();
    std::unique_ptr<QThread> decoder;
    if (plan.kind == Plan::Picture) w.afterFirstPaint = [&] {
        const QString path = plan.image;
        decoder.reset(QThread::create([anim, path] { *anim = AnimatedDecode::decodeFile(path, splashFrameCaps()); }));
        QObject::connect(decoder.get(), &QThread::finished, &app, [&] {
            if (anim->frames.size() < 2 || w.fading()) return;
            std::fprintf(stderr, "[splash] picture moves: %d frames\n", int(anim->frames.size()));
            auto at = std::make_shared<int>(0), played = std::make_shared<int>(0);
            QObject::connect(&step, &QTimer::timeout, &app, [&, at, played] {
                const int n = int(anim->frames.size());
                if (*at == n - 1) {
                    ++*played;
                    if (anim->loops > 0 && *played >= anim->loops) return;   // ends on its last frame
                }
                *at = (*at + 1) % n;
                if (*at == 1 && *played == 0) std::fprintf(stderr, "[splash] picture frame 2 of %d\n", n);
                w.setFrame(anim->frames[*at]);
                step.start(AnimatedImages::playDelay(anim->delays.value(*at)));
            });
            step.start(AnimatedImages::playDelay(anim->delays.value(0)));
        });
        decoder->start();
    };
    // the decoder outlives no quit
    struct JoinDecoder { std::unique_ptr<QThread>& t; ~JoinDecoder() { if (t) t->wait(); } } joinDecoder{decoder};

    // live once the still is on screen
    QTimer tick;
    const auto run = [&] {
        std::fprintf(stderr, "[splash] live, look %s\n", qPrintable(look[QStringLiteral("name")].toString()));
        QObject::connect(&tick, &QTimer::timeout, &app, [&] { w.setFrame(live.render()); });
        tick.start(16);
    };
    // a look that does not move is its still: nothing to render
    // melo can show before the live look is ready (its shaders compile
    // slowly on a new GPU driver); from then on the look is not wanted
    if (moves && liveStarted) w.afterFirstPaint = run;
    else if (moves) w.afterFirstPaint = [&] {
        if (!live.start(dir, look, w.devicePixelRatio() * lookScale)) {
            std::fprintf(stderr, "[splash] still only\n");
            return;
        }
        QCoreApplication::processEvents();
        const QImage settled = settleSplash(live, [&w] { return w.fading(); });
        if (w.fading()) return;
        w.setFrame(settled);
        live.setHold(false);
        run();
    };
    return app.exec();
}

// melo's side: starts the splash and tells it when the window is up.
class SplashLauncher {
public:
    void start() {
        proc_.setProgram(selfLaunchPath(QCoreApplication::applicationFilePath(), qEnvironmentVariable("SHARUN_DIR")));
        proc_.setArguments({QStringLiteral("--splash")});
        // the launcher's activation token is for melo's window: a splash that
        // opened with it would spend it, and the window would open unfocused
        QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
        env.remove(QStringLiteral("XDG_ACTIVATION_TOKEN"));
        env.remove(QStringLiteral("DESKTOP_STARTUP_ID"));
        proc_.setProcessEnvironment(env);
        proc_.setStandardOutputFile(QProcess::nullDevice());
#ifdef Q_OS_WIN
        // its lines go to melo.log beside melo's
        proc_.setProcessChannelMode(QProcess::ForwardedErrorChannel);
#else
        // MELO_SPLASH_LOG=1 lets its log through
        if (qEnvironmentVariableIsSet("MELO_SPLASH_LOG")) proc_.setProcessChannelMode(QProcess::ForwardedErrorChannel);
        else proc_.setStandardErrorFile(QProcess::nullDevice());
#endif
        // no AllowSetForegroundWindow for it: a grant to another process ends melo's own
        proc_.start();
        splashLog("melo", QStringLiteral("splash started"));
    }
    // why: for the log; handTo: the window that takes the foreground (Windows)
    void close(const QString& why, WId handTo = 0) {
        if (told_ || proc_.state() == QProcess::NotRunning) return;
        told_ = true;
        splashLog("melo", QStringLiteral("splash closes: ") + why);
#ifdef Q_OS_WIN
        // melo's launch right first; refused, the splash gives it if a click made it the foreground
        if (handTo) {
            const HWND hwnd = reinterpret_cast<HWND>(handTo);
            const bool own = GetForegroundWindow() == hwnd || SetForegroundWindow(hwnd);
            splashLog("melo", QStringLiteral("foreground: ") + QLatin1StringView(own ? "own" : "refused, asking the splash"));
            if (!own) {
                proc_.write("h" + QByteArray::number(quint64(handTo)) + "\n");
                proc_.closeWriteChannel();
                return;
            }
        }
#else
        Q_UNUSED(handTo);
#endif
        proc_.write("x", 1);
        proc_.closeWriteChannel();
    }
    ~SplashLauncher() {
        close(QStringLiteral("melo quits"));
        // the fade is 150 ms; melo quitting before then takes the splash with it
        if (!proc_.waitForFinished(500)) proc_.kill();
    }

private:
    QProcess proc_;
    bool told_ = false;
};
