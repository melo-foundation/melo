#pragma once
#include <QSet>
#include <QString>

// The roles the next Modern's design picks (genmodern.cpp nextModern) take over from each
// colour preset, and the states that follow them; every other role keeps the preset's colour.
inline const QSet<QString> kNextModernTaken{
    "buttonHover", "buttonPress", "buttonFocus", "buttonActiveHover", "tabFaceHover", "tabFacePress",
    "tabFaceActive", "tabFaceActiveHover", "tabFaceActivePress", "tabFaceFocus", "cardHover", "cardPress", "cardSelectedHover",
    "checkBox", "checkBoxOn", "checkBoxHover", "checkBoxOnHover", "checkMark", "checkBoxBorder", "focusRing",
    "toggleOff", "toggleKnobOn", "toggleKnobOff", "sliderKnob", "volumeKnob", "scrubberKnob", "scrollbarThumb",
    "scrim", "selection", "textOnSelection", "settingsRow", "inputFocus",
    "titleButtonHover", "titleButtonPress", "closeFaceHover", "closeFacePress", "iconFaceHover", "iconFacePress", "iconFaceActivePress",
    "roundFaceHover", "roundFacePress", "roundFaceFocus"};
