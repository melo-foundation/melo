#include "PipeWireVolume.h"
#include "../core/LogClock.h"

#include <dlfcn.h>
#include <unistd.h>
#include <pipewire/pipewire.h>
#include <pipewire/extensions/metadata.h>
#include <pipewire/extensions/profiler.h>
#include <pipewire/impl-module.h>
#include <spa/param/audio/format-utils.h>
#include <spa/param/audio/raw.h>
#include <spa/param/profiler.h>
#include <spa/param/props.h>
#include <spa/pod/builder.h>
#include <spa/pod/iter.h>
#include <spa/pod/parser.h>

#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <algorithm>
#include <map>
#include <mutex>

#ifndef PW_KEY_NODE_DRIVER_ID
#define PW_KEY_NODE_DRIVER_ID "node.driver-id"
#endif
#if !PW_CHECK_VERSION(0, 3, 68)
#define SPA_PROP_volumeRampStepSamples 0x10013
#define SPA_PROP_volumeRampTime 0x10014
#endif

namespace {
constexpr int kRampMs = 20;
constexpr int kSettleMs = 80;
constexpr double kStepDb = 1.5;
constexpr int kSampleMs = 2000;
}

struct PipeWireVolume::Impl {
    void* lib = nullptr;
#define PWV_FN(name) decltype(&::name) name = nullptr;
    PWV_FN(pw_init) PWV_FN(pw_thread_loop_new) PWV_FN(pw_thread_loop_get_loop) PWV_FN(pw_thread_loop_start)
    PWV_FN(pw_thread_loop_stop) PWV_FN(pw_thread_loop_destroy) PWV_FN(pw_thread_loop_lock)
    PWV_FN(pw_thread_loop_unlock) PWV_FN(pw_context_new) PWV_FN(pw_context_connect)
    PWV_FN(pw_context_destroy) PWV_FN(pw_core_disconnect) PWV_FN(pw_proxy_destroy)
    PWV_FN(pw_context_load_module)
#undef PWV_FN
    pw_loop* pwLoop = nullptr;
    pw_thread_loop* loop = nullptr;
    pw_context* context = nullptr;
    pw_core* core = nullptr;
    pw_registry* registry = nullptr;
    spa_hook registryHook{};

    struct Node {
        Impl* owner = nullptr;
        uint32_t id = 0;
        pw_node* proxy = nullptr;
        spa_hook hook{};
        bool melo = false;
        uint32_t driverId = 0;
        int rate = 0;
    };
    std::map<uint32_t, std::unique_ptr<Node>> nodes;
    QByteArray tag;
    QByteArray pid;

    uint32_t profilerId = 0;
    pw_profiler* profiler = nullptr;
    spa_hook profilerHook{};
    spa_source* timer = nullptr;
    int streamRate = 0;
    uint32_t driverId = 0;
    pw_node* driver = nullptr;
    spa_hook driverHook{};
    std::atomic<int> graphRate{0};
    std::atomic<int> deviceRate{0};
    std::atomic<unsigned> readings{0};
    int graphLogged = -1;
    pw_metadata* settings = nullptr;
    uint32_t settingsId = 0;
    spa_hook settingsHook{};

    mutable std::mutex readMutex;
    std::vector<int> settingsRates, driverRates;
    int defaultRate = 0, forceRate = 0;
    QString deviceFormat, api, codec, deviceName;
    int deviceDepth = 0;
    PipeWireVolume::DeviceGain deviceGain;

    pw_node* target = nullptr;
    uint32_t targetId = 0;
    uint32_t channels = 0;
    float channel = 1.0f;
    bool ramping = false;

    bool load() {
        lib = dlopen("libpipewire-0.3.so.0", RTLD_NOW | RTLD_LOCAL);
        if (!lib) return false;
#define PWV_LOAD(name) name = reinterpret_cast<decltype(name)>(dlsym(lib, #name)); if (!name) return false;
        PWV_LOAD(pw_init) PWV_LOAD(pw_thread_loop_new) PWV_LOAD(pw_thread_loop_get_loop) PWV_LOAD(pw_thread_loop_start)
        PWV_LOAD(pw_thread_loop_stop) PWV_LOAD(pw_thread_loop_destroy) PWV_LOAD(pw_thread_loop_lock)
        PWV_LOAD(pw_thread_loop_unlock) PWV_LOAD(pw_context_new) PWV_LOAD(pw_context_connect)
        PWV_LOAD(pw_context_destroy) PWV_LOAD(pw_core_disconnect) PWV_LOAD(pw_proxy_destroy)
        PWV_LOAD(pw_context_load_module)
#undef PWV_LOAD
        return true;
    }

    static void onParam(void* data, int, uint32_t id, uint32_t, uint32_t, const spa_pod* param) {
        auto* n = static_cast<Node*>(data);
        Impl* d = n->owner;
        if (id != SPA_PARAM_Props || !param || n->proxy != d->target) return;
        const spa_pod_prop* prop = spa_pod_find_prop(param, nullptr, SPA_PROP_channelVolumes);
        if (!prop) return;
        float v[SPA_AUDIO_MAX_CHANNELS];
        const uint32_t count = spa_pod_copy_array(&prop->value, SPA_TYPE_Float, v, SPA_AUDIO_MAX_CHANNELS);
        if (!count) return;
        d->channels = count;
        if (!d->ramping) d->channel = v[0];
    }

    static void onInfo(void* data, const pw_node_info* info) {
        auto* n = static_cast<Node*>(data);
        Impl* d = n->owner;
        if (info->props && !n->melo) {
            const char* tag = spa_dict_lookup(info->props, PipeWireVolume::kTagKey);
            const char* pid = spa_dict_lookup(info->props, PW_KEY_APP_PROCESS_ID);
            n->melo = tag && pid && d->tag == tag && d->pid == pid;
        }
        if (!n->melo) return;
        if ((info->change_mask & PW_NODE_CHANGE_MASK_PROPS) && info->props) {
            const char* drv = spa_dict_lookup(info->props, PW_KEY_NODE_DRIVER_ID);
            n->driverId = drv ? uint32_t(std::strtoul(drv, nullptr, 10)) : 0;
            n->rate = parsePwRate(spa_dict_lookup(info->props, PW_KEY_NODE_RATE));
        }
        if (!d->target) d->adopt(n);
        else if (n->proxy == d->target && (info->change_mask & (PW_NODE_CHANGE_MASK_PROPS | PW_NODE_CHANGE_MASK_STATE)))
            d->follow(n);
    }

    void adopt(Node* n) {
        target = n->proxy;
        targetId = n->id;
        channels = 0;
        ramping = false;
        uint32_t ids[] = {SPA_PARAM_Props};
        pw_node_subscribe_params(n->proxy, ids, 1);
        std::fprintf(stderr, "[%9.1f] [audio] volume fades on PipeWire node %u\n", meloLogMs(), n->id);
        follow(n);
    }

    void follow(const Node* n) {
        streamRate = n->rate;
        if (n->driverId != driverId) watchDriver(n->driverId);
        sample();
    }

    static void onDriverInfo(void* data, const pw_node_info* info) {
        auto* d = static_cast<Impl*>(data);
        if ((info->change_mask & PW_NODE_CHANGE_MASK_PROPS) && info->props) {
            const char* rates = spa_dict_lookup(info->props, "clock.allowed-rates");
            if (!rates) rates = spa_dict_lookup(info->props, PW_KEY_AUDIO_ALLOWED_RATES);
            std::lock_guard<std::mutex> l(d->readMutex);
            d->api = QString::fromUtf8(spa_dict_lookup(info->props, PW_KEY_DEVICE_API));
            d->deviceName = QString::fromUtf8(spa_dict_lookup(info->props, PW_KEY_NODE_NAME));
            d->codec = QString::fromUtf8(spa_dict_lookup(info->props, "api.bluez5.codec"));
            d->driverRates = parseRateList(rates);
        }
        if (info->change_mask & PW_NODE_CHANGE_MASK_STATE) d->graphRate = 0;
        if (info->change_mask & (PW_NODE_CHANGE_MASK_PROPS | PW_NODE_CHANGE_MASK_STATE)) d->sample();
    }
    static void onDriverParam(void* data, int, uint32_t id, uint32_t, uint32_t, const spa_pod* param) {
        auto* d = static_cast<Impl*>(data);
        if (id == SPA_PARAM_Props) { d->deviceProps(param); return; }
        if (id != SPA_PARAM_Format) return;
        {
            int depth = 0;
            const QString name = PipeWireVolume::formatName(param, &depth);
            std::lock_guard<std::mutex> l(d->readMutex);
            d->deviceFormat = name;
            d->deviceDepth = depth;
        }
        const int rate = PipeWireVolume::formatRate(param);
        d->graphRate = PipeWireVolume::graphAfterFormat(d->graphRate, d->deviceRate, rate);
        d->deviceRate = rate;
        d->sample();
    }

    void deviceProps(const spa_pod* param) {
        std::lock_guard<std::mutex> l(readMutex);
        PipeWireVolume::readDeviceProps(param, deviceGain);
    }

    void watchDriver(uint32_t id) {
        if (driver) {
            spa_hook_remove(&driverHook);
            pw_proxy_destroy(reinterpret_cast<pw_proxy*>(driver));
            driver = nullptr;
        }
        driverId = id;
        graphRate = 0;
        deviceRate = 0;
        {
            std::lock_guard<std::mutex> l(readMutex);
            driverRates.clear();
            deviceFormat.clear();
            api.clear();
            codec.clear();
            deviceName.clear();
            deviceDepth = 0;
            deviceGain = {};
        }
        if (!id || !registry) return;
        driver = static_cast<pw_node*>(pw_registry_bind(registry, id, PW_TYPE_INTERFACE_Node, PW_VERSION_NODE, 0));
        if (!driver) return;
        static const pw_node_events events = {PW_VERSION_NODE_EVENTS, &Impl::onDriverInfo, &Impl::onDriverParam};
        pw_node_add_listener(driver, &driverHook, &events, this);
        uint32_t ids[] = {SPA_PARAM_Format, SPA_PARAM_Props};
        pw_node_subscribe_params(driver, ids, 2);
    }

    void armTimer(int ms) {
        if (!timer) return;
        timespec value{ms / 1000, long(ms % 1000) * 1000000L};
        pw_loop_update_timer(pwLoop, timer, &value, nullptr, false);
    }

    void sample() {
        if (!profilerId || !target || !driverId) return;
        if (!profiler) {
            profiler = static_cast<pw_profiler*>(
                pw_registry_bind(registry, profilerId, PW_TYPE_INTERFACE_Profiler, PW_VERSION_PROFILER, 0));
            if (!profiler) return;
            static const pw_profiler_events events = {PW_VERSION_PROFILER_EVENTS, &Impl::onProfile};
            pw_profiler_add_listener(profiler, &profilerHook, &events, this);
        }
        armTimer(kSampleMs);
    }

    void unbindProfiler() {
        if (!profiler) return;
        spa_hook_remove(&profilerHook);
        pw_proxy_destroy(reinterpret_cast<pw_proxy*>(profiler));
        profiler = nullptr;
    }

    static void onTimer(void* data, uint64_t) {
        auto* d = static_cast<Impl*>(data);
        d->unbindProfiler();
    }

    static void onProfile(void* data, const spa_pod* pod) {
        auto* d = static_cast<Impl*>(data);
        if (!pod || !spa_pod_is_struct(pod)) return;
        const void* body = SPA_POD_CONTENTS(spa_pod_struct, pod);
        const uint32_t size = SPA_POD_BODY_SIZE(pod);
        for (auto* o = static_cast<const spa_pod*>(body); spa_pod_is_inside(body, size, o);
             o = static_cast<const spa_pod*>(spa_pod_next(o))) {
            if (!spa_pod_is_object_type(o, SPA_TYPE_OBJECT_Profiler)) continue;
            int32_t driver = -1;
            spa_fraction rate{0, 0};
            const auto* obj = reinterpret_cast<const spa_pod_object*>(o);
            for (const spa_pod_prop* p = spa_pod_prop_first(&obj->body);
                 spa_pod_prop_is_inside(&obj->body, SPA_POD_BODY_SIZE(obj), p); p = spa_pod_prop_next(p)) {
                if (p->key == SPA_PROFILER_clock) {
                    int32_t flags = 0, id = 0;
                    const char* name = nullptr;
                    int64_t nsec = 0;
                    if (spa_pod_parse_struct(&p->value, SPA_POD_Int(&flags), SPA_POD_Int(&id), SPA_POD_String(&name),
                                             SPA_POD_Long(&nsec), SPA_POD_Fraction(&rate)) < 0)
                        rate = {0, 0};
                } else if (p->key == SPA_PROFILER_driverBlock) {
                    if (spa_pod_parse_struct(&p->value, SPA_POD_Int(&driver)) < 0) driver = -1;
                }
            }
            if (driver < 0 || uint32_t(driver) != d->driverId || !rate.denom) continue;
            d->graphRate = int(rate.denom);
            ++d->readings;
            if (d->graphLogged != int(rate.denom)) {
                d->graphLogged = int(rate.denom);
                std::fprintf(stderr, "[%9.1f] [audio] PipeWire graph rate %u, device %d, stream %d\n", meloLogMs(),
                             rate.denom, d->deviceRate.load(), d->streamRate);
            }
        }
    }

    static int onSetting(void* data, uint32_t subject, const char* key, const char*, const char* value) {
        auto* d = static_cast<Impl*>(data);
        if (subject != 0) return 0;
        std::lock_guard<std::mutex> l(d->readMutex);
        if (!key || std::strcmp(key, "clock.allowed-rates") == 0) d->settingsRates = parseRateList(value);
        if (!key || std::strcmp(key, "clock.rate") == 0) d->defaultRate = parsePwRate(value);
        if (!key || std::strcmp(key, "clock.force-rate") == 0) d->forceRate = parsePwRate(value);
        return 0;
    }

    void dropSettings() {
        if (!settings) return;
        spa_hook_remove(&settingsHook);
        pw_proxy_destroy(reinterpret_cast<pw_proxy*>(settings));
        settings = nullptr;
        settingsId = 0;
        std::lock_guard<std::mutex> l(readMutex);
        settingsRates.clear();
        defaultRate = forceRate = 0;
    }

    static void onGlobal(void* data, uint32_t id, uint32_t, const char* type, uint32_t, const spa_dict* props) {
        auto* d = static_cast<Impl*>(data);
        if (std::strcmp(type, PW_TYPE_INTERFACE_Profiler) == 0) { d->profilerId = id; d->sample(); return; }
        if (std::strcmp(type, PW_TYPE_INTERFACE_Metadata) == 0) {
            const char* name = props ? spa_dict_lookup(props, "metadata.name") : nullptr;
            if (!name || std::strcmp(name, "settings") != 0 || d->settings) return;
            d->settings = static_cast<pw_metadata*>(
                pw_registry_bind(d->registry, id, PW_TYPE_INTERFACE_Metadata, PW_VERSION_METADATA, 0));
            if (!d->settings) return;
            d->settingsId = id;
            static const pw_metadata_events events = {PW_VERSION_METADATA_EVENTS, &Impl::onSetting};
            pw_metadata_add_listener(d->settings, &d->settingsHook, &events, d);
            return;
        }
        if (std::strcmp(type, PW_TYPE_INTERFACE_Node) != 0 || !props) return;
        const char* cls = spa_dict_lookup(props, PW_KEY_MEDIA_CLASS);
        if (!cls || std::strcmp(cls, "Stream/Output/Audio") != 0) return;
        auto n = std::make_unique<Node>();
        n->owner = d;
        n->id = id;
        n->proxy = static_cast<pw_node*>(pw_registry_bind(d->registry, id, PW_TYPE_INTERFACE_Node, PW_VERSION_NODE, 0));
        if (!n->proxy) return;
        static const pw_node_events events = {PW_VERSION_NODE_EVENTS, &Impl::onInfo, &Impl::onParam};
        pw_node_add_listener(n->proxy, &n->hook, &events, n.get());
        d->nodes[id] = std::move(n);
    }

    static void onGlobalRemove(void* data, uint32_t id) {
        auto* d = static_cast<Impl*>(data);
        if (id == d->profilerId) { d->unbindProfiler(); d->profilerId = 0; d->graphRate = 0; return; }
        if (id == d->settingsId) { d->dropSettings(); return; }
        if (id == d->driverId) d->watchDriver(0);
        auto it = d->nodes.find(id);
        if (it == d->nodes.end()) return;
        const bool wasTarget = d->targetId == id;
        spa_hook_remove(&it->second->hook);
        d->pw_proxy_destroy(reinterpret_cast<pw_proxy*>(it->second->proxy));
        d->nodes.erase(it);
        if (!wasTarget) return;
        d->target = nullptr; d->targetId = 0; d->channels = 0; d->ramping = false;
        d->streamRate = 0;
        d->watchDriver(0);
        for (auto& [other, n] : d->nodes)
            if (n->melo) { d->adopt(n.get()); break; }
    }

    bool start() {
        if (!load()) return false;
        pw_init(nullptr, nullptr);
        loop = pw_thread_loop_new("melo-volume", nullptr);
        if (!loop) return false;
        pwLoop = pw_thread_loop_get_loop(loop);
        context = pw_context_new(pwLoop, nullptr, 0);
        if (!context) return false;
        timer = pw_loop_add_timer(pwLoop, &Impl::onTimer, this);
        if (!pw_context_load_module(context, PW_EXTENSION_MODULE_PROFILER, nullptr, nullptr))
            std::fprintf(stderr, "[%9.1f] [audio] PipeWire profiler not loaded: graph rate unknown\n", meloLogMs());
        if (pw_thread_loop_start(loop) < 0) return false;
        pw_thread_loop_lock(loop);
        core = pw_context_connect(context, nullptr, 0);
        if (core) {
            registry = pw_core_get_registry(core, PW_VERSION_REGISTRY, 0);
            static const pw_registry_events events = {PW_VERSION_REGISTRY_EVENTS, &Impl::onGlobal, &Impl::onGlobalRemove};
            if (registry) pw_registry_add_listener(registry, &registryHook, &events, this);
        }
        pw_thread_loop_unlock(loop);
        return core && registry;
    }

    void stop() {
        if (loop) {
            pw_thread_loop_lock(loop);
            for (auto& [id, n] : nodes) {
                spa_hook_remove(&n->hook);
                pw_proxy_destroy(reinterpret_cast<pw_proxy*>(n->proxy));
            }
            nodes.clear();
            target = nullptr;
            unbindProfiler();
            dropSettings();
            watchDriver(0);
            if (timer) pw_loop_destroy_source(pwLoop, timer);
            timer = nullptr;
            if (registry) { spa_hook_remove(&registryHook); pw_proxy_destroy(reinterpret_cast<pw_proxy*>(registry)); }
            if (core) pw_core_disconnect(core);
            pw_thread_loop_unlock(loop);
            pw_thread_loop_stop(loop);
        }
        if (context) pw_context_destroy(context);
        if (loop) pw_thread_loop_destroy(loop);
    }

    void send(float ch, float node, bool ramp) {
        if (!target || !channels) return;
        uint8_t buf[1024];
        spa_pod_builder b = SPA_POD_BUILDER_INIT(buf, sizeof buf);
        spa_pod_frame f;
        spa_pod_builder_push_object(&b, &f, SPA_TYPE_OBJECT_Props, SPA_PARAM_Props);
        if (ch >= 0) {
            float v[SPA_AUDIO_MAX_CHANNELS];
            for (uint32_t i = 0; i < channels; ++i) v[i] = ch;
            spa_pod_builder_prop(&b, SPA_PROP_channelVolumes, 0);
            spa_pod_builder_array(&b, sizeof(float), SPA_TYPE_Float, channels, v);
        }
        if (ramp) {
            spa_pod_builder_add(&b, SPA_PROP_volumeRampTime, SPA_POD_Int(kRampMs),
                                SPA_PROP_volumeRampStepSamples, SPA_POD_Int(1), 0);
        }
        spa_pod_builder_add(&b, SPA_PROP_volume, SPA_POD_Float(node), 0);
        auto* pod = static_cast<spa_pod*>(spa_pod_builder_pop(&b, &f));
        pw_node_set_param(target, SPA_PARAM_Props, 0, pod);
    }
};

PipeWireVolume::PipeWireVolume(const QByteArray& tag, QObject* parent)
    : QObject(parent), d_(std::make_unique<Impl>()) {
    d_->tag = tag;
    d_->pid = QByteArray::number(qint64(getpid()));
    settle_.setSingleShot(true);
    settle_.setInterval(kSettleMs);
    connect(&settle_, &QTimer::timeout, this, &PipeWireVolume::finishRamp);
    if (!d_->start()) {
        std::fprintf(stderr, "[%9.1f] [audio] PipeWire not reachable: volume changes step\n", meloLogMs());
        d_->stop();
        d_.reset();
    }
}

PipeWireVolume::~PipeWireVolume() {
    if (d_) d_->stop();
}

int PipeWireVolume::graphRate() const {
    return d_ ? d_->graphRate.load() : 0;
}

unsigned PipeWireVolume::readings() const {
    return d_ ? d_->readings.load() : 0;
}

int PipeWireVolume::deviceRate() const {
    return d_ ? d_->deviceRate.load() : 0;
}

ServerReading PipeWireVolume::reading() const {
    ServerReading r;
    if (!d_) return r;
    r.present = true;
    r.graphRate = d_->graphRate.load();
    r.deviceRate = d_->deviceRate.load();
    r.readings = d_->readings.load();
    std::lock_guard<std::mutex> l(d_->readMutex);
    if (d_->forceRate) {
        r.allowedRates = {d_->forceRate};
    } else {
        r.allowedRates = d_->settingsRates;
        if (!d_->driverRates.empty()) {
            std::vector<int> both;
            for (int rate : d_->driverRates)
                if (r.allowedRates.empty() || std::find(r.allowedRates.cbegin(), r.allowedRates.cend(), rate) != r.allowedRates.cend())
                    both.push_back(rate);
            r.allowedRates = both;
        }
    }
    r.defaultRate = d_->forceRate ? d_->forceRate : d_->defaultRate;
    r.deviceFormat = d_->deviceFormat;
    r.deviceDepth = d_->deviceDepth;
    r.api = d_->api;
    r.codec = d_->codec;
    r.deviceName = d_->deviceName;
    r.volume = d_->deviceGain.applied();
    r.muted = d_->deviceGain.muted;
    return r;
}

QString PipeWireVolume::formatName(const spa_pod* format, int* depth) {
    if (depth) *depth = 0;
    uint32_t type = 0, subtype = 0;
    if (!format || spa_format_parse(format, &type, &subtype) < 0 || type != SPA_MEDIA_TYPE_audio
        || subtype != SPA_MEDIA_SUBTYPE_raw)
        return {};
    spa_audio_info_raw raw{};
    if (spa_format_audio_raw_parse(format, &raw) < 0) return {};
    struct Name { spa_audio_format f; const char* name; int bits; };
    static const Name names[] = {
        {SPA_AUDIO_FORMAT_S8, "S8", 8}, {SPA_AUDIO_FORMAT_U8, "U8", 8}, {SPA_AUDIO_FORMAT_S16_LE, "S16LE", 16},
        {SPA_AUDIO_FORMAT_S16_BE, "S16BE", 16}, {SPA_AUDIO_FORMAT_S24_32_LE, "S24_32LE", 24},
        {SPA_AUDIO_FORMAT_S24_32_BE, "S24_32BE", 24}, {SPA_AUDIO_FORMAT_S32_LE, "S32LE", 32},
        {SPA_AUDIO_FORMAT_S32_BE, "S32BE", 32}, {SPA_AUDIO_FORMAT_S24_LE, "S24LE", 24},
        {SPA_AUDIO_FORMAT_S24_BE, "S24BE", 24}, {SPA_AUDIO_FORMAT_S20_LE, "S20LE", 20},
        {SPA_AUDIO_FORMAT_S18_LE, "S18LE", 18}, {SPA_AUDIO_FORMAT_F32_LE, "F32LE", 0},
        {SPA_AUDIO_FORMAT_F32_BE, "F32BE", 0}, {SPA_AUDIO_FORMAT_F64_LE, "F64LE", 0},
        {SPA_AUDIO_FORMAT_F64_BE, "F64BE", 0}, {SPA_AUDIO_FORMAT_U8P, "U8", 8}, {SPA_AUDIO_FORMAT_S16P, "S16LE", 16},
        {SPA_AUDIO_FORMAT_S24_32P, "S24_32LE", 24}, {SPA_AUDIO_FORMAT_S32P, "S32LE", 32},
        {SPA_AUDIO_FORMAT_S24P, "S24LE", 24}, {SPA_AUDIO_FORMAT_F32P, "F32LE", 0}, {SPA_AUDIO_FORMAT_F64P, "F64LE", 0},
        {SPA_AUDIO_FORMAT_S8P, "S8", 8}};
    for (const Name& n : names)
        if (n.f == raw.format) {
            if (depth) *depth = n.bits;
            return QString::fromLatin1(n.name);
        }
    return {};
}

void PipeWireVolume::readDeviceProps(const spa_pod* param, DeviceGain& g) {
    if (!param || !spa_pod_is_object(param)) return;
    const auto* obj = reinterpret_cast<const spa_pod_object*>(param);
    if (const spa_pod_prop* p = spa_pod_object_find_prop(obj, nullptr, SPA_PROP_softMute)) {
        bool on = false;
        if (spa_pod_get_bool(&p->value, &on) >= 0) g.muted = on;
    }
    if (const spa_pod_prop* p = spa_pod_object_find_prop(obj, nullptr, SPA_PROP_volume)) {
        float v = 1;
        if (spa_pod_get_float(&p->value, &v) >= 0) g.volume = v;
    }
    if (const spa_pod_prop* p = spa_pod_object_find_prop(obj, nullptr, SPA_PROP_softVolumes)) {
        float v[SPA_AUDIO_MAX_CHANNELS];
        const uint32_t n = spa_pod_copy_array(&p->value, SPA_TYPE_Float, v, SPA_AUDIO_MAX_CHANNELS);
        g.soft = 1;
        for (uint32_t i = 0; i < n; ++i)
            if (std::abs(v[i] - 1.0f) > std::abs(float(g.soft) - 1.0f)) g.soft = v[i];
    }
}

int PipeWireVolume::formatRate(const spa_pod* format) {
    uint32_t type = 0, subtype = 0;
    if (!format || spa_format_parse(format, &type, &subtype) < 0 || type != SPA_MEDIA_TYPE_audio
        || subtype != SPA_MEDIA_SUBTYPE_raw)
        return 0;
    spa_audio_info_raw raw{};
    if (spa_format_audio_raw_parse(format, &raw) < 0) return 0;
    return int(raw.rate);
}

bool PipeWireVolume::set(double gain) {
    if (!d_) return false;
    d_->pw_thread_loop_lock(d_->loop);
    const bool ready = d_->target && d_->channels;
    d_->pw_thread_loop_unlock(d_->loop);
    if (!ready) return false;
    if (settle_.isActive()) { pending_ = gain; return true; }
    apply(gain);
    return true;
}

void PipeWireVolume::apply(double gain) {
    const float to = float(std::max(0.0, gain));
    d_->pw_thread_loop_lock(d_->loop);
    const float from = d_->channel;
    const bool tiny = from > 0 && to > 0 && std::abs(20.0 * std::log10(double(to) / from)) < kStepDb;
    if (tiny || from == to) {
        d_->send(to, 1.0f, false);
        d_->channel = to;
    } else if (to > from) {
        d_->send(to, from / to, false);
        d_->send(-1, 1.0f, true);
        d_->channel = to;
        d_->ramping = true;
        settle_.start();
    } else {
        d_->send(-1, to / from, true);
        d_->ramping = true;
        rampTo_ = to;
        settle_.start();
    }
    d_->pw_thread_loop_unlock(d_->loop);
}

void PipeWireVolume::finishRamp() {
    d_->pw_thread_loop_lock(d_->loop);
    if (rampTo_ >= 0) {
        d_->send(rampTo_, 1.0f, false);
        d_->channel = rampTo_;
        rampTo_ = -1;
    }
    d_->ramping = false;
    d_->pw_thread_loop_unlock(d_->loop);
    if (pending_ >= 0) {
        const double next = pending_;
        pending_ = -1;
        apply(next);
    }
}
