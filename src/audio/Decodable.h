#pragma once
#include "StreamDemux.h"
#include <QStringList>
#include <gst/gst.h>
#include <functional>
#include <initializer_list>

enum class DecodeStep { Decoder, Demuxer };
struct DecodeNeed { DecodeStep step; const char* caps; };
using DecodeWay = std::initializer_list<DecodeNeed>;
struct DecodeFormat { const char* name; std::initializer_list<DecodeWay> ways; };

inline const std::initializer_list<DecodeFormat>& meloDecodeFormats() {
    using S = DecodeStep;
    static const std::initializer_list<DecodeFormat> formats = {
        {"flac", {{{S::Decoder, "audio/x-flac"}}}},
        {"mp3", {{{S::Decoder, "audio/mpeg, mpegversion=(int)1, layer=(int)3"}}}},
        {"aac", {{{S::Decoder, "audio/mpeg, mpegversion=(int)4, stream-format=(string)raw"}, {S::Demuxer, "video/quicktime"}}}},
        {"alac", {{{S::Decoder, "audio/x-alac"}, {S::Demuxer, "video/quicktime"}}}},
        {"opus", {{{S::Decoder, "audio/x-opus"}, {S::Demuxer, "application/ogg"}}}},
        {"vorbis", {{{S::Decoder, "audio/x-vorbis"}, {S::Demuxer, "application/ogg"}}}},
        {"wav", {{{S::Demuxer, "audio/x-wav"}}}},
        {"aiff", {{{S::Demuxer, "audio/x-aiff"}}}},
        {"wavpack", {{{S::Decoder, "audio/x-wavpack"}}}},
        {"wma", {{{S::Decoder, "audio/x-wma"}, {S::Demuxer, "video/x-ms-asf"}}}},
        {"ac3", {{{S::Decoder, "audio/x-ac3"}}}},
        {"eac3", {{{S::Decoder, "audio/x-eac3"}}}},
        {"dts", {{{S::Decoder, "audio/x-dts"}}}},
        {"ape", {{{S::Decoder, "audio/x-ffmpeg-parsed-ape"}, {S::Demuxer, "application/x-ape"}}}},
        {"dsf", {{{S::Decoder, "audio/x-dsd"}, {S::Demuxer, "audio/x-dsf"}}}},
        {"dff", {{{S::Decoder, "audio/x-dsd"}, {S::Demuxer, "application/x-iff"}}}},
        {"tta", {{{S::Decoder, "audio/x-tta"}, {S::Demuxer, "audio/x-ttafile"}}}},
        {"mpc", {{{S::Decoder, "audio/x-musepack"}},
                 {{S::Decoder, "audio/x-ffmpeg-parsed-musepack"}, {S::Demuxer, "audio/x-musepack"}}}},
        {"tak", {{{S::Decoder, "audio/x-tak"}}}},
        {"truehd", {{{S::Decoder, "audio/x-true-hd"}}}},
        {"mlp", {{{S::Decoder, "audio/x-mlp"}}}},
        {"shorten", {{{S::Decoder, "audio/x-shorten"}}}},
    };
    return formats;
}

using CanSink = std::function<bool(DecodeStep, const char* caps)>;

inline QStringList meloDecodableFormats(const CanSink& canSink) {
    QStringList out;
    for (const DecodeFormat& f : meloDecodeFormats())
        for (const DecodeWay& way : f.ways) {
            bool all = true;
            for (const DecodeNeed& n : way) all = all && canSink(n.step, n.caps);
            if (all) { out << QString::fromLatin1(f.name); break; }
        }
    return out;
}

enum class DecodeFrom { File, Stream };

inline bool meloRegistryCanSink(DecodeStep step, const char* caps, DecodeFrom from = DecodeFrom::File) {
    const GstElementFactoryListType type = step == DecodeStep::Decoder
        ? GST_ELEMENT_FACTORY_TYPE_DECODER | GST_ELEMENT_FACTORY_TYPE_MEDIA_AUDIO
        : GST_ELEMENT_FACTORY_TYPE_DEMUXER;
    GList* list = gst_element_factory_list_get_elements(type, GST_RANK_MARGINAL);
    GstCaps* c = gst_caps_from_string(caps);
    bool found = false;
    for (GList* l = list; l && c && !found; l = l->next) {
        GstElementFactory* f = GST_ELEMENT_FACTORY(l->data);
        found = (from == DecodeFrom::File || meloStreamTakes(f)) && gst_element_factory_can_sink_any_caps(f, c);
    }
    if (c) gst_caps_unref(c);
    gst_plugin_feature_list_free(list);
    return found;
}

inline QStringList meloDecodableFormats(DecodeFrom from) {
    return meloDecodableFormats([from](DecodeStep step, const char* caps) { return meloRegistryCanSink(step, caps, from); });
}
