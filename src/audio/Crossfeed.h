#pragma once
#include <gst/gst.h>

void meloRegisterCrossfeed();

bool meloCrossfeedSettled(GstElement* xfeed);
bool meloCrossfeedSettled(GstElement* xfeed, GstClockTime end);
