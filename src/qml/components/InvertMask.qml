import QtQuick
import Melo 1.0

// Contrast without a sampled backdrop inverts the pixels under the coverage.
BlendRect {
    mode: "invert"
    color: "#ffffff"
    maskOnly: true
}
