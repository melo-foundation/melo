#pragma once
#include <gst/gst.h>
#include <cstdio>
#include <cstring>

// Only AAC, ALAC, H.264 and Opus autoplug from gst-libav on Windows: every other FFmpeg decoder,
// demuxer and muxer is out of reach of crafted media (21 open CVEs).
inline bool libavFeatureKept(const char* name) {
    static const char* const keep[] = {"avdec_aac", "avdec_alac", "avdec_h264", "avdec_opus"};
    for (const char* k : keep)
        if (std::strcmp(name, k) == 0) return true;
    return false;
}

// true when the feature changed
inline bool rankDownLibavFeature(GstPluginFeature* f) {
    if (libavFeatureKept(gst_plugin_feature_get_name(f)) || gst_plugin_feature_get_rank(f) == GST_RANK_NONE)
        return false;
    gst_plugin_feature_set_rank(f, GST_RANK_NONE);
    return true;
}

inline void rankDownAddedLibavFeature(GstRegistry*, GstPluginFeature* f, gpointer plugin) {
    if (g_strcmp0(gst_plugin_feature_get_plugin_name(f), static_cast<const char*>(plugin)) == 0)
        rankDownLibavFeature(f);
}

// The plugin's features to GST_RANK_NONE but the kept ones, now and as a stale registry adds
// them at plugin load; returns how many changed. plugin must outlive the registry.
inline int rankDownLibav(GstRegistry* registry, const char* plugin = "libav") {
    GList* features = gst_registry_get_feature_list_by_plugin(registry, plugin);
    int down = 0;
    for (GList* l = features; l; l = l->next)
        down += rankDownLibavFeature(GST_PLUGIN_FEATURE(l->data));
    gst_plugin_feature_list_free(features);
    g_signal_connect(registry, "feature-added", G_CALLBACK(rankDownAddedLibavFeature), const_cast<char*>(plugin));
    return down;
}

// avdec_opus decodes to float and opusdec to S16 only, which clips a loud Opus at decode: avdec_opus ranks above it.
inline constexpr guint kLibavOpusRank = GST_RANK_PRIMARY + 1;

// gst-libav maps the clipping meta to FFmpeg's skip samples from 1.22: before it avdec_opus keeps Opus's
// pre-skip and end padding, so a track starts late and a join is no longer gapless.
inline bool libavTrimsOpus(const char* version) {
    unsigned major = 0, minor = 0;
    if (!version || std::sscanf(version, "%u.%u", &major, &minor) != 2) return false;
    return major > 1 || (major == 1 && minor >= 22);
}

inline bool libavOpusFeatureTrims(GstRegistry* registry, GstPluginFeature* f) {
    GstPlugin* p = gst_plugin_feature_get_plugin(f);
    if (!p) p = gst_registry_find_plugin(registry, gst_plugin_feature_get_plugin_name(f));
    const bool trims = p && libavTrimsOpus(gst_plugin_get_version(p));
    if (p) gst_object_unref(p);
    return trims;
}

inline void rankUpAddedLibavOpus(GstRegistry* registry, GstPluginFeature* f, gpointer name) {
    if (g_strcmp0(gst_plugin_feature_get_name(f), static_cast<const char*>(name)) == 0 && libavOpusFeatureTrims(registry, f))
        gst_plugin_feature_set_rank(f, kLibavOpusRank);
}

// name to kLibavOpusRank when its gst-libav trims Opus, now and as a stale registry adds it at plugin load;
// true when it was raised now. name must outlive the registry.
inline bool rankUpLibavOpus(GstRegistry* registry, const char* name = "avdec_opus") {
    GstPluginFeature* f = gst_registry_lookup_feature(registry, name);
    const bool raised = f && libavOpusFeatureTrims(registry, f);
    if (raised) gst_plugin_feature_set_rank(f, kLibavOpusRank);
    if (f) gst_object_unref(f);
    g_signal_connect(registry, "feature-added", G_CALLBACK(rankUpAddedLibavOpus), const_cast<char*>(name));
    return raised;
}
