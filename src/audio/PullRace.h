// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <gst/gst.h>

inline GstPadProbeReturn meloPushOnlyScheduling(GstPad* pad, GstPadProbeInfo* info, gpointer) {
    GstQuery* query = GST_PAD_PROBE_INFO_QUERY(info);
    if (GST_QUERY_TYPE(query) != GST_QUERY_SCHEDULING) return GST_PAD_PROBE_OK;
    GstSchedulingFlags flags = GstSchedulingFlags(0);
    gint min = 1, max = -1, align = 0;
    GstQuery* upstream = gst_query_new_scheduling();
    if (GstPad* peer = gst_pad_get_peer(pad)) {
        if (gst_pad_query(peer, upstream)) gst_query_parse_scheduling(upstream, &flags, &min, &max, &align);
        gst_object_unref(peer);
    }
    gst_query_unref(upstream);
    gst_query_set_scheduling(query, flags, min, max, align);
    gst_query_add_scheduling_mode(query, GST_PAD_MODE_PUSH);
    return GST_PAD_PROBE_HANDLED;
}

inline void meloPushOnlyAdded(GstBin*, GstBin*, GstElement* element, gpointer) {
    GstElementFactory* factory = gst_element_get_factory(element);
    if (!factory || g_strcmp0(GST_OBJECT_NAME(factory), "aiffparse") != 0) return;
    if (GstPad* sink = gst_element_get_static_pad(element, "sink")) {
        gst_pad_add_probe(sink, GstPadProbeType(GST_PAD_PROBE_TYPE_QUERY_UPSTREAM | GST_PAD_PROBE_TYPE_PUSH),
                          meloPushOnlyScheduling, nullptr, nullptr);
        gst_object_unref(sink);
    }
}

inline void meloAvoidPullRace(GstElement* decodebin) {
    g_signal_connect(decodebin, "deep-element-added", G_CALLBACK(meloPushOnlyAdded), nullptr);
}
