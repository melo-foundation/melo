#pragma once
#include <gst/gst.h>
#include <cstdio>
#include <cstring>
#include <string>

inline bool libavFreesPipe(const char* version) {
    unsigned major = 0, minor = 0, micro = 0;
    if (!version || std::sscanf(version, "%u.%u.%u", &major, &minor, &micro) < 2 || major != 1) return false;
    const unsigned v = minor * 1000 + micro;
    return (v >= 25001 && v < 26012) || (v >= 27000 && v < 28004) || (v >= 29000 && v < 29002);
}

inline bool libavDemuxFailsOnStream(const char* name) {
    static const char* const fail[] = {"avdemux_ape", "avdemux_iff", "avdemux_mpc", "avdemux_mpc8"};
    for (const char* f : fail)
        if (std::strcmp(name, f) == 0) return true;
    return false;
}

inline bool meloStreamTakes(GstElementFactory* factory) {
    const char* name = GST_OBJECT_NAME(factory);
    if (!name || !g_str_has_prefix(name, "avdemux_")) return true;
    if (libavDemuxFailsOnStream(name)) return false;
    GstPluginFeature* f = GST_PLUGIN_FEATURE(factory);
    GstPlugin* p = gst_plugin_feature_get_plugin(f);
    if (!p) p = gst_registry_find_plugin(gst_registry_get(), gst_plugin_feature_get_plugin_name(f));
    const bool frees = !p || libavFreesPipe(gst_plugin_get_version(p));
    if (p) gst_object_unref(p);
    return !frees;
}

enum MeloAutoplugSelect { kMeloAutoplugTry = 0, kMeloAutoplugSkip = 2 };

inline int meloSkipStreamDemuxer(GstElement*, GstPad*, GstCaps*, GstElementFactory* factory, gpointer) {
    return factory && !meloStreamTakes(factory) ? kMeloAutoplugSkip : kMeloAutoplugTry;
}

inline bool meloLoopbackUri(const std::string& uri) {
    const auto at = uri.find("://");
    if (at == std::string::npos) return false;
    const std::string rest = uri.substr(at + 3);
    for (const char* h : {"127.", "localhost:", "localhost/", "[::1]"})
        if (rest.rfind(h, 0) == 0) return true;
    return rest == "localhost";
}

inline void meloSourceDirect(GstElement*, GstElement* src, gpointer) {
    if (g_object_class_find_property(G_OBJECT_GET_CLASS(src), "proxy")) g_object_set(src, "proxy", "", nullptr);
}

inline void meloGuardStreamDemuxers(GstElement* uridecodebin, const std::string& uri) {
    if (uri.rfind("http", 0) != 0) return;
    g_signal_connect(uridecodebin, "autoplug-select", G_CALLBACK(meloSkipStreamDemuxer), nullptr);
    if (meloLoopbackUri(uri)) g_signal_connect(uridecodebin, "source-setup", G_CALLBACK(meloSourceDirect), nullptr);
}
