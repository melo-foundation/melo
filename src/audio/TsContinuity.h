// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
// MPEG-TS continuity counters made consistent before tsdemux sees them. Some HLS
// remuxers end every segment with adaptation-only packets that still set the
// payload flag and advance the counter; tsdemux does not count a packet with no
// payload, takes the next segment's counter as a gap, and drops a frame at every
// segment start (22 frames in 87 s, the picture then decodes from a lost frame).
// Rule: a payload-less packet becomes adaptation-only, and every packet that
// carries payload gets the next counter of its PID.
#include <cstddef>
#include <cstdint>
#include <algorithm>
#include <cstring>
#include <gst/gst.h>

struct TsContinuity {
    int pos = 0;            // offset inside the current 188-byte packet
    uint8_t hdr[3] = {};    // the packet's first bytes, when they came in an earlier buffer
    uint8_t cc[8192];       // last counter written per PID; 0xff before the first
    TsContinuity() { reset(); }
    void reset() { pos = 0; std::memset(cc, 0xff, sizeof cc); }

    // Rewrites data in place; packets may straddle calls.
    void process(uint8_t* data, size_t n) {
        size_t i = 0;
        while (i < n) {
            if (pos == 0 && data[i] != 0x47) { ++i; continue; }   // find sync
            if (pos < 3) { hdr[pos++] = data[i++]; continue; }
            if (pos == 3) {
                const int pid = ((hdr[1] & 0x1f) << 8) | hdr[2];
                uint8_t& b3 = data[i];
                const int afc = (b3 >> 4) & 3;
                // the adaptation length is the next byte; unseen, the packet counts as payload
                const bool empty = afc == 3 && i + 1 < n && data[i + 1] == 183;
                if (pid != 0x1fff) {
                    if (empty) {
                        b3 = uint8_t((b3 & 0xcf) | 0x20);
                    } else if (afc & 1) {
                        const uint8_t c = cc[pid] == 0xff ? uint8_t(b3 & 0x0f) : uint8_t((cc[pid] + 1) & 0x0f);
                        b3 = uint8_t((b3 & 0xf0) | c);
                        cc[pid] = c;
                    }
                }
                ++i; ++pos;
            }
            const size_t k = std::min(n - i, size_t(188 - pos));
            i += k; pos += int(k);
            if (pos == 188) pos = 0;
        }
    }
};

// Every tsdemux the decodebin plugs gets the rewrite on its input.
inline void meloFixTsContinuity(GstElement* uridecodebin) {
    auto onAdded = +[](GstBin*, GstBin*, GstElement* el, gpointer) {
        GstElementFactory* f = gst_element_get_factory(el);
        if (!f || std::strcmp(GST_OBJECT_NAME(f), "tsdemux") != 0) return;
        GstPad* sink = gst_element_get_static_pad(el, "sink");
        if (!sink) return;
        auto probe = +[](GstPad*, GstPadProbeInfo* info, gpointer user) -> GstPadProbeReturn {
            auto* st = static_cast<TsContinuity*>(user);
            if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM) {
                GstEvent* e = GST_PAD_PROBE_INFO_EVENT(info);
                if (GST_EVENT_TYPE(e) == GST_EVENT_FLUSH_STOP || GST_EVENT_TYPE(e) == GST_EVENT_STREAM_START)
                    st->reset();
                return GST_PAD_PROBE_OK;
            }
            auto fix = [st](GstBuffer* b) {
                GstMapInfo m;
                if (gst_buffer_map(b, &m, GST_MAP_READWRITE)) { st->process(m.data, m.size); gst_buffer_unmap(b, &m); }
            };
            if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
                GstBuffer* b = gst_buffer_make_writable(GST_PAD_PROBE_INFO_BUFFER(info));
                GST_PAD_PROBE_INFO_DATA(info) = b;
                fix(b);
            } else if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER_LIST) {
                GstBufferList* l = gst_buffer_list_make_writable(GST_PAD_PROBE_INFO_BUFFER_LIST(info));
                GST_PAD_PROBE_INFO_DATA(info) = l;
                for (guint j = 0; j < gst_buffer_list_length(l); ++j) {
                    GstBuffer* b = gst_buffer_list_get_writable(l, j);
                    fix(b);
                }
            }
            return GST_PAD_PROBE_OK;
        };
        gst_pad_add_probe(sink, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_BUFFER_LIST |
                                                GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM | GST_PAD_PROBE_TYPE_EVENT_FLUSH),
                          probe, new TsContinuity(), [](gpointer p) { delete static_cast<TsContinuity*>(p); });
        gst_object_unref(sink);
    };
    g_signal_connect(uridecodebin, "deep-element-added", G_CALLBACK(onAdded), nullptr);
}
