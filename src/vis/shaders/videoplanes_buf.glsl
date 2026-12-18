layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    mat4 colorMatrix;
    float qt_Opacity;
    vec4 mfKind;
    vec4 mfOpacity;
    vec4 mfSize;
    vec4 mfP2[4];
    vec4 mfP3[4];
    vec4 mfPal[16];
    vec4 mfPalAt;
    vec4 mfPalN;
    vec4 mfP4[4];
    vec4 mfP5[4];
    vec4 mfP6[4];
};
