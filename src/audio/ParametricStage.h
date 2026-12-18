#pragma once
#include "ParametricEq.h"

#include <gst/gst.h>

void meloRegisterParametric();

void meloParametricSet(GstElement* peq, const PeqPreset& preset, bool on);
bool meloParametricSettled(GstElement* peq);
bool meloParametricSettled(GstElement* peq, GstClockTime end);
int meloParametricBiquads(GstElement* peq);

struct Biquad {
    double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
};

Biquad cookbookBiquad(PeqType type, double freq, double gainDb, double q, double rate);
double magnitudeDb(const Biquad& c, double freq, double rate);
