#include "PipeWireVolume.h"
#include "../core/LogClock.h"

#include <dlfcn.h>
#include <unistd.h>
#include <pipewire/pipewire.h>
#include <spa/param/audio/raw.h>
#include <spa/param/props.h>
#include <spa/pod/builder.h>
#include <spa/pod/iter.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>

namespace {
constexpr int kRampMs = 20;
// a ramp runs on the next cycles of the graph; a new one is refused until it ends
constexpr int kSettleMs = 80;
// a step under this is not heard as a click, so it is set at once (a drag's steps)
constexpr double kStepDb = 1.5;
}

struct PipeWireVolume::Impl {
    void* lib = nullptr;
#define PWV_FN(name) decltype(&::name) name = nullptr;
    PWV_FN(pw_init) PWV_FN(pw_thread_loop_new) PWV_FN(pw_thread_loop_get_loop) PWV_FN(pw_thread_loop_start)
    PWV_FN(pw_thread_loop_stop) PWV_FN(pw_thread_loop_destroy) PWV_FN(pw_thread_loop_lock)
    PWV_FN(pw_thread_loop_unlock) PWV_FN(pw_context_new) PWV_FN(pw_context_connect)
    PWV_FN(pw_context_destroy) PWV_FN(pw_core_disconnect) PWV_FN(pw_proxy_destroy)
#undef PWV_FN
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
        bool melo = false;   // melo's tagged stream; a new one can appear before the old one goes
    };
    std::map<uint32_t, std::unique_ptr<Node>> nodes;   // melo-like output streams, checked by their info
    QByteArray tag;
    QByteArray pid;

    // below: under the loop lock
    pw_node* target = nullptr;     // melo's stream
    uint32_t targetId = 0;
    uint32_t channels = 0;         // 0 until its Props are read
    float channel = 1.0f;          // its channel volume, what the mixer shows
    bool ramping = false;

    bool load() {
        lib = dlopen("libpipewire-0.3.so.0", RTLD_NOW | RTLD_LOCAL);
        if (!lib) return false;
#define PWV_LOAD(name) name = reinterpret_cast<decltype(name)>(dlsym(lib, #name)); if (!name) return false;
        PWV_LOAD(pw_init) PWV_LOAD(pw_thread_loop_new) PWV_LOAD(pw_thread_loop_get_loop) PWV_LOAD(pw_thread_loop_start)
        PWV_LOAD(pw_thread_loop_stop) PWV_LOAD(pw_thread_loop_destroy) PWV_LOAD(pw_thread_loop_lock)
        PWV_LOAD(pw_thread_loop_unlock) PWV_LOAD(pw_context_new) PWV_LOAD(pw_context_connect)
        PWV_LOAD(pw_context_destroy) PWV_LOAD(pw_core_disconnect) PWV_LOAD(pw_proxy_destroy)
#undef PWV_LOAD
        return true;
    }

    // Props: the channel count and, outside a ramp, the channel volume the mixer set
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
        if (!info->props || n->melo) return;
        const char* tag = spa_dict_lookup(info->props, PipeWireVolume::kTagKey);
        const char* pid = spa_dict_lookup(info->props, PW_KEY_APP_PROCESS_ID);
        n->melo = tag && pid && d->tag == tag && d->pid == pid;
        if (n->melo && !d->target) d->adopt(n);
    }

    void adopt(Node* n) {
        target = n->proxy;
        targetId = n->id;
        channels = 0;
        ramping = false;
        uint32_t ids[] = {SPA_PARAM_Props};
        pw_node_subscribe_params(n->proxy, ids, 1);
        std::fprintf(stderr, "[%9.1f] [audio] volume fades on PipeWire node %u\n", meloLogMs(), n->id);
    }

    static void onGlobal(void* data, uint32_t id, uint32_t, const char* type, uint32_t, const spa_dict* props) {
        auto* d = static_cast<Impl*>(data);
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
        auto it = d->nodes.find(id);
        if (it == d->nodes.end()) return;
        const bool wasTarget = d->targetId == id;
        spa_hook_remove(&it->second->hook);
        d->pw_proxy_destroy(reinterpret_cast<pw_proxy*>(it->second->proxy));
        d->nodes.erase(it);
        if (!wasTarget) return;
        d->target = nullptr; d->targetId = 0; d->channels = 0; d->ramping = false;
        for (auto& [other, n] : d->nodes)
            if (n->melo) { d->adopt(n.get()); break; }
    }

    bool start() {
        if (!load()) return false;
        pw_init(nullptr, nullptr);
        loop = pw_thread_loop_new("melo-volume", nullptr);
        if (!loop) return false;
        context = pw_context_new(pw_thread_loop_get_loop(loop), nullptr, 0);
        if (!context) return false;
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
            if (registry) { spa_hook_remove(&registryHook); pw_proxy_destroy(reinterpret_cast<pw_proxy*>(registry)); }
            if (core) pw_core_disconnect(core);
            pw_thread_loop_unlock(loop);
            pw_thread_loop_stop(loop);
        }
        if (context) pw_context_destroy(context);
        if (loop) pw_thread_loop_destroy(loop);
        // libpipewire stays loaded: its threads and atexit hooks outlive an unload
    }

    // Under the loop lock. channel < 0 leaves the channel volume as it is.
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
        // the channel takes the new level while the node holds the old one, then the node ramps up
        d_->send(to, from / to, false);
        d_->send(-1, 1.0f, true);
        d_->channel = to;
        d_->ramping = true;
        settle_.start();
    } else {
        // the node ramps down; the channel takes the level once the ramp has played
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
