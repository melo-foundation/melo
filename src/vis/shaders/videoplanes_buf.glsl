// The planes material's uniform block, included by every stage: AMD's OpenGL
// driver refuses to link a program whose stages declare it differently.
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    mat4 colorMatrix;
    float qt_Opacity;
    vec4 mfKind;        // the media filter's layers: kind, 0 for none
    vec4 mfOpacity;
    vec4 mfSize;        // the frame's pixels
    vec4 mfP2[4];
    vec4 mfP3[4];
    vec4 mfPal[16];     // chosen colours
    vec4 mfPalAt;       // each layer's first chosen colour
    vec4 mfPalN;        // and how many
    vec4 mfP4[4];       // options past eight
    vec4 mfP5[4];
    vec4 mfP6[4];       // options past sixteen
};
