#version 440
layout(location = 0) in vec2 qt_Vertex;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    vec4 color;
    float qt_Opacity;
};
void main() {
    gl_Position = qt_Matrix * vec4(qt_Vertex, 0.0, 1.0);
}
