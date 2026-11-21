#include "SmtcService_win.h"

#include "PlaybackCoordinator.h"
#include "PlayerState.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QPointer>
#include <QUrl>
#include <QWindow>
#include <atomic>
#include <cstdio>
#include <functional>

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <roapi.h>
#include <winstring.h>
#include <wrl/client.h>
#include <windows.foundation.h>
#include <windows.media.h>
#include <windows.storage.streams.h>
#include <systemmediatransportcontrolsinterop.h>
#pragma comment(lib, "runtimeobject.lib")

using Microsoft::WRL::ComPtr;
namespace WM = ABI::Windows::Media;
namespace WF = ABI::Windows::Foundation;
namespace WSS = ABI::Windows::Storage::Streams;

namespace {

void smtcLog(const QString& text) {
    std::fprintf(stderr, "[smtc] %lld %s\n", static_cast<long long>(QDateTime::currentMSecsSinceEpoch()),
                 text.toUtf8().constData());
    std::fflush(stderr);
}
QString hr(HRESULT h) { return QStringLiteral("0x%1").arg(quint32(h), 8, 16, QLatin1Char('0')); }

class HStr {
public:
    explicit HStr(const QString& s) {
        WindowsCreateString(reinterpret_cast<const wchar_t*>(s.utf16()), UINT32(s.size()), &h_);
    }
    explicit HStr(const wchar_t* s) { WindowsCreateString(s, UINT32(wcslen(s)), &h_); }
    ~HStr() { if (h_) WindowsDeleteString(h_); }
    HStr(const HStr&) = delete;
    HStr& operator=(const HStr&) = delete;
    operator HSTRING() const { return h_; }
private:
    HSTRING h_ = nullptr;
};

// IAgileObject: the controls call handlers on a thread of their own
const IID kIIDAgileObject = {0x94ea2b94, 0xe9cc, 0x49e0, {0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}};

template <typename Handler, typename Args>
class EventHandler : public Handler {
public:
    explicit EventHandler(std::function<void(Args*)> fn) : fn_(std::move(fn)) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** out) override {
        if (!out) return E_POINTER;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, __uuidof(Handler)) || IsEqualIID(riid, kIIDAgileObject)) {
            *out = static_cast<Handler*>(this);
            AddRef();
            return S_OK;
        }
        *out = nullptr;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG r = --refs_;
        if (!r) delete this;
        return r;
    }
    HRESULT STDMETHODCALLTYPE Invoke(WM::ISystemMediaTransportControls*, Args* args) override {
        if (args) fn_(args);
        return S_OK;
    }
private:
    std::atomic<ULONG> refs_{1};
    std::function<void(Args*)> fn_;
};

using ButtonHandler = EventHandler<__FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CSystemMediaTransportControlsButtonPressedEventArgs,
                                   WM::ISystemMediaTransportControlsButtonPressedEventArgs>;
using SeekHandler = EventHandler<__FITypedEventHandler_2_Windows__CMedia__CSystemMediaTransportControls_Windows__CMedia__CPlaybackPositionChangeRequestedEventArgs,
                                 WM::IPlaybackPositionChangeRequestedEventArgs>;

WF::TimeSpan span(double seconds) {
    WF::TimeSpan t;
    t.Duration = INT64(qMax(0.0, seconds) * 10000000.0);   // 100 ns units
    return t;
}

}   // namespace

struct SmtcService::Native {
    ComPtr<WM::ISystemMediaTransportControls> smtc;
    ComPtr<WM::ISystemMediaTransportControls2> smtc2;
    ComPtr<WM::ISystemMediaTransportControlsDisplayUpdater> display;
    EventRegistrationToken buttonToken{}, seekToken{};
};

SmtcService::SmtcService(PlaybackCoordinator* player, PlayerState* state, QObject* parent)
    : QObject(parent), player_(player), state_(state) {
    connect(state_, &PlayerState::isPlayingChanged, this, &SmtcService::pushStatus);
    connect(state_, &PlayerState::trackChanged, this, [this] { pushStatus(); pushTrack(); pushTimeline(); });
    connect(state_, &PlayerState::trackInfoChanged, this, &SmtcService::pushTrack);
    connect(state_, &PlayerState::durationChanged, this, &SmtcService::pushTimeline);
    connect(player_, &PlaybackCoordinator::seeked, this, &SmtcService::pushTimeline);
    // the flyout's bar moves only when told: once a second while playing
    connect(state_, &PlayerState::positionChanged, this, [this] {
        if (!timelineSent_.isValid() || timelineSent_.elapsed() >= 1000) pushTimeline();
    });
}

SmtcService::~SmtcService() {
    if (!n_) return;
    if (n_->smtc) {
        n_->smtc->remove_ButtonPressed(n_->buttonToken);
        n_->smtc->put_IsEnabled(false);
    }
    if (n_->smtc2) n_->smtc2->remove_PlaybackPositionChangeRequested(n_->seekToken);
    delete n_;
}

void SmtcService::setWindow(QWindow* w) {
    if (!w || n_) return;
    const HWND hwnd = reinterpret_cast<HWND>(w->winId());
    ComPtr<ISystemMediaTransportControlsInterop> interop;
    HRESULT h = RoGetActivationFactory(HStr(L"Windows.Media.SystemMediaTransportControls"),
                                       __uuidof(ISystemMediaTransportControlsInterop),
                                       reinterpret_cast<void**>(interop.GetAddressOf()));
    if (FAILED(h)) { smtcLog(QStringLiteral("unavailable: activation factory %1").arg(hr(h))); return; }
    auto* n = new Native;
    h = interop->GetForWindow(hwnd, __uuidof(WM::ISystemMediaTransportControls),
                              reinterpret_cast<void**>(n->smtc.GetAddressOf()));
    if (FAILED(h) || !n->smtc) {
        smtcLog(QStringLiteral("unavailable: GetForWindow %1").arg(hr(h)));
        delete n;
        return;
    }
    n_ = n;
    n->smtc.As(&n->smtc2);
    n->smtc->get_DisplayUpdater(n->display.GetAddressOf());
    n->smtc->put_IsEnabled(true);
    n->smtc->put_IsPlayEnabled(true);
    n->smtc->put_IsPauseEnabled(true);
    n->smtc->put_IsStopEnabled(true);
    n->smtc->put_IsNextEnabled(true);
    n->smtc->put_IsPreviousEnabled(true);

    QPointer<SmtcService> self(this);
    auto* buttons = new ButtonHandler([self](WM::ISystemMediaTransportControlsButtonPressedEventArgs* a) {
        WM::SystemMediaTransportControlsButton b;
        if (FAILED(a->get_Button(&b))) return;
        const int button = int(b);
        QMetaObject::invokeMethod(qApp, [self, button] { if (self) self->onButton(button); }, Qt::QueuedConnection);
    });
    h = n->smtc->add_ButtonPressed(buttons, &n->buttonToken);
    buttons->Release();
    if (FAILED(h)) smtcLog(QStringLiteral("buttons not wired: %1").arg(hr(h)));
    if (n->smtc2) {
        auto* seek = new SeekHandler([self](WM::IPlaybackPositionChangeRequestedEventArgs* a) {
            WF::TimeSpan t;
            if (FAILED(a->get_RequestedPlaybackPosition(&t))) return;
            const double s = double(t.Duration) / 10000000.0;
            QMetaObject::invokeMethod(qApp, [self, s] {
                if (!self) return;
                self->player_->seek(s);
                self->pushTimeline();
            }, Qt::QueuedConnection);
        });
        n->smtc2->add_PlaybackPositionChangeRequested(seek, &n->seekToken);
        seek->Release();
    }
    smtcLog(QStringLiteral("session on the main window"));
    pushStatus();
    pushTrack();
    pushTimeline();
}

void SmtcService::onButton(int button) {
    switch (WM::SystemMediaTransportControlsButton(button)) {
    case WM::SystemMediaTransportControlsButton::SystemMediaTransportControlsButton_Play:
        if (!state_->isPlaying()) player_->togglePlay();
        break;
    case WM::SystemMediaTransportControlsButton::SystemMediaTransportControlsButton_Pause:
        if (state_->isPlaying()) player_->togglePlay();
        break;
    case WM::SystemMediaTransportControlsButton::SystemMediaTransportControlsButton_Stop:
        player_->stop();
        break;
    case WM::SystemMediaTransportControlsButton::SystemMediaTransportControlsButton_Next:
        player_->next();
        break;
    case WM::SystemMediaTransportControlsButton::SystemMediaTransportControlsButton_Previous:
        player_->previous();
        break;
    default:
        return;
    }
    smtcLog(QStringLiteral("button %1").arg(button));
}

void SmtcService::pushStatus() {
    if (!n_) return;
    const auto s = !state_->hasTrack() ? WM::MediaPlaybackStatus::MediaPlaybackStatus_Stopped
                 : state_->isPlaying() ? WM::MediaPlaybackStatus::MediaPlaybackStatus_Playing
                                       : WM::MediaPlaybackStatus::MediaPlaybackStatus_Paused;
    n_->smtc->put_PlaybackStatus(s);
    pushTimeline();
}

void SmtcService::pushTrack() {
    if (!n_ || !n_->display) return;
    auto& d = n_->display;
    if (!state_->hasTrack()) {
        d->ClearAll();
        d->Update();
        artSent_.clear();
        return;
    }
    const Track t = state_->currentTrack();
    d->put_Type(WM::MediaPlaybackType::MediaPlaybackType_Music);
    ComPtr<WM::IMusicDisplayProperties> music;
    if (SUCCEEDED(d->get_MusicProperties(music.GetAddressOf())) && music) {
        music->put_Title(HStr(t.title));
        music->put_Artist(HStr(t.channel));
    }
    // a URL the controls fetch themselves; a library path goes as file://
    const QString art = t.thumbnail.isEmpty() ? QString()
                      : t.thumbnail.contains(QLatin1String("://")) ? t.thumbnail
                      : QUrl::fromLocalFile(t.thumbnail).toString();
    if (art != artSent_) {
        artSent_ = art;
        ComPtr<WSS::IRandomAccessStreamReference> ref;
        if (!art.isEmpty()) {
            ComPtr<WF::IUriRuntimeClassFactory> uris;
            ComPtr<WF::IUriRuntimeClass> uri;
            ComPtr<WSS::IRandomAccessStreamReferenceStatics> refs;
            HRESULT h = RoGetActivationFactory(HStr(RuntimeClass_Windows_Foundation_Uri), __uuidof(WF::IUriRuntimeClassFactory),
                                               reinterpret_cast<void**>(uris.GetAddressOf()));
            if (SUCCEEDED(h)) h = uris->CreateUri(HStr(art), uri.GetAddressOf());
            if (SUCCEEDED(h))
                h = RoGetActivationFactory(HStr(RuntimeClass_Windows_Storage_Streams_RandomAccessStreamReference),
                                           __uuidof(WSS::IRandomAccessStreamReferenceStatics),
                                           reinterpret_cast<void**>(refs.GetAddressOf()));
            if (SUCCEEDED(h)) h = refs->CreateFromUri(uri.Get(), ref.GetAddressOf());
            if (FAILED(h)) smtcLog(QStringLiteral("no art for %1: %2").arg(art, hr(h)));
        }
        d->put_Thumbnail(ref.Get());
    }
    const HRESULT h = d->Update();
    if (FAILED(h)) smtcLog(QStringLiteral("track not shown: %1").arg(hr(h)));
}

void SmtcService::pushTimeline() {
    if (!n_ || !n_->smtc2) return;
    timelineSent_.start();
    ComPtr<IInspectable> obj;
    if (FAILED(RoActivateInstance(HStr(RuntimeClass_Windows_Media_SystemMediaTransportControlsTimelineProperties),
                                  obj.GetAddressOf())))
        return;
    ComPtr<WM::ISystemMediaTransportControlsTimelineProperties> tl;
    if (FAILED(obj.As(&tl))) return;
    const double len = state_->hasTrack() ? qMax(0.0, state_->duration()) : 0.0;
    tl->put_StartTime(span(0));
    tl->put_MinSeekTime(span(0));
    tl->put_EndTime(span(len));
    tl->put_MaxSeekTime(span(len));
    tl->put_Position(span(qMin(len, state_->position())));
    n_->smtc2->UpdateTimelineProperties(tl.Get());
}
