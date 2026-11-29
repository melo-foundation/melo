#pragma once

// The picker's look of each built-in theme as shipped (ThemeStore::themeLook).
// tst_themebuiltin checks it against the themes and prints the table to paste when they move.
inline constexpr const char* kBuiltInLooks = R"({
"brutalissimo":{"palette":{"window":"#ffffff"},"settings":{"cornerStyle":"squared","opacity":{"window":1},"windowRadius":0}},
"gel":{"palette":{"window":"#e9e9e9"},"settings":{"cornerStyle":"squared","opacity":{"window":1},"windowRadius":11}},
"hifi":{"palette":{"window":{"colour":"#36393d","params":{"angle":90,"colours":[],"fineness":1500,"grain":0.14,"scale":1,"sheen":0.06,"speed":0},"source":"brushed","space":"item"}},"settings":{"cornerStyle":"rounded","opacity":{"window":1},"windowRadius":4}},
"modern":{"palette":{"window":"#0f0f0f"},"settings":{"cornerStyle":"rounded","opacity":{"window":1},"windowRadius":8}},
"swiss":{"palette":{"window":"#f2f2f2"},"settings":{"cornerStyle":"squared","opacity":{"window":1},"windowRadius":0}}
})";
