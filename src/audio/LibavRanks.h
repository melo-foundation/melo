#pragma once
#include <QFileInfo>
#include <QString>
#include <gst/gst.h>
#include <cctype>
#include <cstdio>
#include <cstring>
#include <string>

inline bool libavFeatureKept(const char* name) {
    static const char* const keep[] = {
        "avdec_aac", "avdec_alac", "avdec_h264", "avdec_opus",
        "avdec_wmav1", "avdec_wmav2", "avdec_wmapro", "avdec_wmalossless", "avdec_wmavoice",
        "avdec_ac3", "avdec_eac3", "avdec_dca",
        "avdec_ape", "avdemux_ape",
        "avdec_dsd_lsbf", "avdec_dsd_msbf", "avdec_dsd_lsbf_planar", "avdec_dsd_msbf_planar",
        "avdemux_dsf", "avdemux_iff"};
    for (const char* k : keep)
        if (std::strcmp(name, k) == 0) return true;
    return false;
}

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

inline bool libavFileInside(const char* file, const char* root) {
    if (!file || !root || !*root) return false;
    auto norm = [](const char* p) {
        std::string s(p);
        for (char& c : s) {
            if (c == '\\') c = '/';
#ifdef _WIN32
            c = char(std::tolower(static_cast<unsigned char>(c)));
#endif
        }
        return s;
    };
    std::string f = norm(file), r = norm(root);
    while (r.size() > 1 && r.back() == '/') r.pop_back();
    return f.size() > r.size() && f.compare(0, r.size(), r) == 0 && f[r.size()] == '/';
}

inline int rankDownLibav(GstRegistry* registry, const char* plugin = "libav") {
    GList* features = gst_registry_get_feature_list_by_plugin(registry, plugin);
    int down = 0;
    for (GList* l = features; l; l = l->next)
        down += rankDownLibavFeature(GST_PLUGIN_FEATURE(l->data));
    gst_plugin_feature_list_free(features);
    g_signal_connect(registry, "feature-added", G_CALLBACK(rankDownAddedLibavFeature), const_cast<char*>(plugin));
    return down;
}

inline bool libavPluginIsBundled(const char* file, const QString& root) {
    if (!file || root.isEmpty()) return false;
    const QString f = QFileInfo(QString::fromUtf8(file)).canonicalFilePath();
    const QString r = QFileInfo(root).canonicalFilePath();
    return !f.isEmpty() && !r.isEmpty() && libavFileInside(f.toUtf8().constData(), r.toUtf8().constData());
}

inline int rankDownBundledLibav(GstRegistry* registry, const QString& root) {
    GstPlugin* plugin = gst_registry_find_plugin(registry, "libav");
    const bool ours = plugin && libavPluginIsBundled(gst_plugin_get_filename(plugin), root);
    if (plugin) gst_object_unref(plugin);
    return ours ? rankDownLibav(registry) : -1;
}

inline constexpr guint kLibavOpusRank = GST_RANK_PRIMARY + 1;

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

inline bool rankUpLibavOpus(GstRegistry* registry, const char* name = "avdec_opus") {
    GstPluginFeature* f = gst_registry_lookup_feature(registry, name);
    const bool raised = f && libavOpusFeatureTrims(registry, f);
    if (raised) gst_plugin_feature_set_rank(f, kLibavOpusRank);
    if (f) gst_object_unref(f);
    g_signal_connect(registry, "feature-added", G_CALLBACK(rankUpAddedLibavOpus), const_cast<char*>(name));
    return raised;
}

inline const char* meloOpusDecoderName(GstRegistry* registry, const char* name = "avdec_opus") {
    GstPluginFeature* f = gst_registry_lookup_feature(registry, name);
    const bool raised = f && gst_plugin_feature_get_rank(f) >= kLibavOpusRank;
    if (f) gst_object_unref(f);
    return raised ? name : "opusdec";
}

inline bool libavMusepackDemuxer(const char* name) {
    return std::strcmp(name, "avdemux_mpc") == 0 || std::strcmp(name, "avdemux_mpc8") == 0;
}

inline bool featureAutoplugs(GstRegistry* registry, const char* name) {
    GstPluginFeature* f = gst_registry_lookup_feature(registry, name);
    const bool ranked = f && gst_plugin_feature_get_rank(f) >= GST_RANK_MARGINAL;
    if (f) gst_object_unref(f);
    return ranked;
}

inline void rankDownAddedLibavMusepack(GstRegistry* registry, GstPluginFeature* f, gpointer native) {
    if (libavMusepackDemuxer(gst_plugin_feature_get_name(f)) && featureAutoplugs(registry, static_cast<const char*>(native)))
        gst_plugin_feature_set_rank(f, GST_RANK_NONE);
}

inline int rankDownLibavMusepack(GstRegistry* registry, const char* native = "musepackdec") {
    int down = 0;
    if (featureAutoplugs(registry, native))
        for (const char* name : {"avdemux_mpc", "avdemux_mpc8"})
            if (GstPluginFeature* f = gst_registry_lookup_feature(registry, name)) {
                if (gst_plugin_feature_get_rank(f) != GST_RANK_NONE) {
                    gst_plugin_feature_set_rank(f, GST_RANK_NONE);
                    ++down;
                }
                gst_object_unref(f);
            }
    g_signal_connect(registry, "feature-added", G_CALLBACK(rankDownAddedLibavMusepack), const_cast<char*>(native));
    return down;
}

inline int applyLibavRanks(GstRegistry* registry, const QString& root) {
    const int down = rankDownBundledLibav(registry, root);
    rankUpLibavOpus(registry);
    rankDownLibavMusepack(registry);
    return down;
}
