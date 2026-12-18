#pragma once
#include <gst/gst.h>
#include <gst/base/gstbasetransform.h>
#include <gst/controller/gstdirectcontrolbinding.h>
#include <gst/controller/gstinterpolationcontrolsource.h>
#include <mutex>

class VolumeRamp {
public:
    VolumeRamp(GstElement* volume, double ms) : el_(GST_ELEMENT(gst_object_ref(volume))) {
        st_ = new State;
        st_->el = el_;
        st_->length = gint64(ms * GST_MSECOND);
        g_object_get(el_, "volume", &st_->target, nullptr);
        pad_ = gst_element_get_static_pad(el_, "sink");
        if (pad_) probe_ = gst_pad_add_probe(pad_, GstPadProbeType(GST_PAD_PROBE_TYPE_BUFFER | GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM),
                                             &VolumeRamp::onBuffer, st_,
                                             [](gpointer p) { delete static_cast<State*>(p); });
        else delete st_;
    }
    ~VolumeRamp() {
        if (pad_) {
            gst_pad_remove_probe(pad_, probe_);
            gst_object_unref(pad_);
        }
        gst_object_unref(el_);
    }
    VolumeRamp(const VolumeRamp&) = delete;
    VolumeRamp& operator=(const VolumeRamp&) = delete;

    void set(double level) {
        if (!pad_) { g_object_set(el_, "volume", level, nullptr); return; }
        std::lock_guard<std::mutex> l(st_->m);
        st_->target = level;
        st_->pending = true;
    }

private:
    struct State {
        std::mutex m;
        GstElement* el = nullptr;
        gint64 length = 0;
        bool pending = false, active = false;
        double target = 1;
        gint64 start = 0, end = 0;
        GstControlSource* curve = nullptr;
        ~State() { if (curve) gst_object_unref(curve); }
        void unbind(double level) {
            if (GstControlBinding* b = gst_object_get_control_binding(GST_OBJECT(el), "volume")) {
                gst_object_remove_control_binding(GST_OBJECT(el), b);
                gst_object_unref(b);
            }
            if (curve) { gst_object_unref(curve); curve = nullptr; }
            active = false;
            g_object_set(el, "volume", level, nullptr);
            if (level == 1.0) gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(el), TRUE);
        }
    };

    static GstPadProbeReturn onBuffer(GstPad* pad, GstPadProbeInfo* info, gpointer user) {
        auto* s = static_cast<State*>(user);
        std::lock_guard<std::mutex> l(s->m);
        if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM) {
            GstEvent* ev = GST_PAD_PROBE_INFO_EVENT(info);
            if (s->active && ev && (GST_EVENT_TYPE(ev) == GST_EVENT_SEGMENT || GST_EVENT_TYPE(ev) == GST_EVENT_FLUSH_STOP))
                s->unbind(s->target);
            return GST_PAD_PROBE_OK;
        }
        if (!s->pending && !s->active) return GST_PAD_PROBE_OK;
        GstBuffer* buf = GST_PAD_PROBE_INFO_BUFFER(info);
        if (!buf || !GST_BUFFER_PTS_IS_VALID(buf)) return GST_PAD_PROBE_OK;
        GstEvent* ev = gst_pad_get_sticky_event(pad, GST_EVENT_SEGMENT, 0);
        if (!ev) return GST_PAD_PROBE_OK;
        const GstSegment* seg = nullptr;
        gst_event_parse_segment(ev, &seg);
        const guint64 st = seg->format == GST_FORMAT_TIME
            ? gst_segment_to_stream_time(seg, GST_FORMAT_TIME, GST_BUFFER_PTS(buf)) : GST_CLOCK_TIME_NONE;
        gst_event_unref(ev);
        if (!GST_CLOCK_TIME_IS_VALID(st)) return GST_PAD_PROBE_OK;
        const gint64 at = gint64(st);
        if (s->active && !s->pending && at < s->start) {
            s->unbind(s->target);
            return GST_PAD_PROBE_OK;
        }
        if (s->pending) {
            s->pending = false;
            double from = 1.0;
            if (!s->curve || !gst_control_source_get_value(s->curve, GstClockTime(at), &from))
                g_object_get(s->el, "volume", &from, nullptr);
            if (from == s->target) { s->unbind(s->target); return GST_PAD_PROBE_OK; }
            s->start = at;
            s->end = at + s->length;
            GstControlSource* cs = gst_interpolation_control_source_new();
            g_object_set(cs, "mode", GST_INTERPOLATION_MODE_LINEAR, nullptr);
            auto* tv = GST_TIMED_VALUE_CONTROL_SOURCE(cs);
            if (at > 0) gst_timed_value_control_source_set(tv, 0, from);
            gst_timed_value_control_source_set(tv, GstClockTime(at), from);
            gst_timed_value_control_source_set(tv, GstClockTime(s->end), s->target);
            gst_object_add_control_binding(GST_OBJECT(s->el),
                                           gst_direct_control_binding_new_absolute(GST_OBJECT(s->el), "volume", cs));
            gst_base_transform_set_passthrough(GST_BASE_TRANSFORM(s->el), FALSE);
            if (s->curve) gst_object_unref(s->curve);
            s->curve = cs;
            s->active = true;
        } else if (at >= s->end) {
            s->unbind(s->target);
        }
        return GST_PAD_PROBE_OK;
    }

    GstElement* el_;
    GstPad* pad_ = nullptr;
    gulong probe_ = 0;
    State* st_ = nullptr;
};
