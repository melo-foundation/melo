.pragma library
var heavySw = 4.6
var sets = {
 "heavy": {
  "play": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M6.5 4L19.5 12L6.5 20Z"
   ]
  },
  "pause": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M7 4V20",
    "M17 4V20"
   ]
  },
  "prev": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M4.5 4V20",
    "M19.5 4.5L9.5 12L19.5 19.5Z"
   ]
  },
  "next": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M4.5 4.5L14.5 12L4.5 19.5Z",
    "M19.5 4V20"
   ]
  },
  "search": {
   "fill": false,
   "ink": 16.5,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3.5 9.5A6 6 0 1 1 15.5 9.5A6 6 0 1 1 3.5 9.5Z",
    "M14 14L20 20"
   ]
  },
  "settings": {
   "fill": false,
   "ink": 19.2,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M6.2 12A5.8 5.8 0 1 1 17.8 12A5.8 5.8 0 1 1 6.2 12Z",
    "M12 17.8L12 21.6",
    "M6.98 14.9L3.69 16.8",
    "M6.98 9.1L3.69 7.2",
    "M12 6.2L12 2.4",
    "M17.02 9.1L20.31 7.2",
    "M17.02 14.9L20.31 16.8"
   ]
  },
  "pin": {
   "fill": false,
   "ink": 16.5,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M10.5 3.75H13.5V10.75H10.5Z",
    "M5 13.75H19",
    "M12 13.75V20.25"
   ]
  },
  "check": {
   "fill": false,
   "ink": 16,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M4 12.5L9.5 18L20 7.5"
   ]
  },
  "eq": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M5 21V9",
    "M12 21V3",
    "M19 21V13"
   ]
  },
  "queue": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3 5.5H21",
    "M3 12H21",
    "M3 18.5H13"
   ]
  },
  "radio": {
   "fill": false,
   "ink": 22,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M11.2 11.2H12.8V12.8H11.2Z",
    "M6 4.5L2 12L6 19.5",
    "M18 4.5L22 12L18 19.5"
   ]
  },
  "vis": {
   "fill": false,
   "ink": 22,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M2 12H6L9 5L15 19L18 12H22"
   ]
  },
  "lyrics": {
   "fill": false,
   "ink": 19,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M8.5 3H15.5V13H8.5Z",
    "M4.5 10V16H19.5V10",
    "M12 16V21.5"
   ]
  },
  "subscribe": {
   "fill": false,
   "ink": 19,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M6 17V9H18V17",
    "M3 17H21",
    "M10 21H14"
   ]
  },
  "channel": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M8 3H16V11H8Z",
    "M4 21V15H20V21"
   ]
  },
  "mini": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3 5H21V19H3Z",
    "M12 12H17V15H12Z"
   ]
  },
  "volume": {
   "fill": false,
   "ink": 19,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3.5 9H7.5L12.5 5V19L7.5 15H3.5Z",
    "M16.5 9L18 12L16.5 15",
    "M20 6L22 12L20 18"
   ]
  },
  "volumeMute": {
   "fill": false,
   "ink": 19,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3.5 9H7.5L12.5 5V19L7.5 15H3.5Z",
    "M16.5 9.5L21.5 14.5",
    "M21.5 9.5L16.5 14.5"
   ]
  },
  "sidebar": {
   "fill": false,
   "ink": 18,
   "sw": 4.6,
   "cap": "square",
   "join": "miter",
   "paths": [
    "M3 5H21V19H3Z",
    "M9 5V19"
   ]
  },
  "filter": {
   "fill": true,
   "ink": 15,
   "paths": [
    "M10 3.5H14V7.5H10Z",
    "M10 10H14V14H10Z",
    "M10 16.5H14V20.5H10Z"
   ]
  },
  "layoutList": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H14V3.4H0Z",
    "M0 5.3H14V8.7H0Z",
    "M0 10.6H14V14H0Z"
   ],
   "vb": 14
  },
  "layoutCompact": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H14V2.3H0Z",
    "M0 3.9H14V6.2H0Z",
    "M0 7.8H14V10.1H0Z",
    "M0 11.7H14V14H0Z"
   ],
   "vb": 14
  },
  "layoutGrid": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H6V6H0Z",
    "M8 0H14V6H8Z",
    "M0 8H6V14H0Z",
    "M8 8H14V14H8Z"
   ],
   "vb": 14
  }
 },
 "solid": {
  "play": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3L12 3L21 12L12 21L3 21Z"
   ]
  },
  "pause": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3H10.5V21H3Z",
    "M13.5 3H21V21H13.5Z"
   ]
  },
  "prev": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3H8V21H3Z",
    "M21 3L21 21L14 21L8.5 12L14 3Z"
   ]
  },
  "next": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3L10 3L15.5 12L10 21L3 21Z",
    "M16 3H21V21H16Z"
   ]
  },
  "search": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M2.5 10A7.5 7.5 0 1 1 17.5 10A7.5 7.5 0 1 1 2.5 10ZM6.6 10A3.4 3.4 0 1 0 13.4 10A3.4 3.4 0 1 0 6.6 10Z",
    "M11.46 15L20.5 24.04L24.04 20.5L15 11.46Z"
   ]
  },
  "settings": {
   "fill": true,
   "ink": 22,
   "paths": [
    "M22.79 9.85L22.79 14.15L20.04 13.6L18.82 16.56L21.15 18.11L18.11 21.15L16.56 18.82L13.6 20.04L14.15 22.79L9.85 22.79L10.4 20.04L7.44 18.82L5.89 21.15L2.85 18.11L5.18 16.56L3.96 13.6L1.21 14.15L1.21 9.85L3.96 10.4L5.18 7.44L2.85 5.89L5.89 2.85L7.44 5.18L10.4 3.96L9.85 1.21L14.15 1.21L13.6 3.96L16.56 5.18L18.11 2.85L21.15 5.89L18.82 7.44L20.04 10.4ZM8.6 12A3.4 3.4 0 1 0 15.4 12A3.4 3.4 0 1 0 8.6 12Z"
   ]
  },
  "pin": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M7 3L17 3L16 10L19.5 15.5L4.5 15.5L8 10Z",
    "M10.5 15.5H13.5V22H10.5Z"
   ]
  },
  "minimize": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 10H20V14.5H4Z"
   ]
  },
  "maximize": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 4H20V20H4ZM8 8H16V16H8Z"
   ]
  },
  "restore": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 9H15V20H4ZM7.5 12.5H11.5V16.5H7.5Z",
    "M9 4H20V7.5H9Z",
    "M16.5 4H20V15H16.5Z"
   ]
  },
  "close": {
   "fill": true,
   "ink": 15,
   "paths": [
    "M2.11 5.5L18.5 21.89L21.89 18.5L5.5 2.11Z",
    "M18.5 2.11L2.11 18.5L5.5 21.89L21.89 5.5Z"
   ]
  },
  "minus": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 10H20V14.5H4Z"
   ]
  },
  "plus": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M9.75 4H14.25V20H9.75Z",
    "M4 9.75H9.75V14.25H4Z",
    "M14.25 9.75H20V14.25H14.25Z"
   ]
  },
  "check": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M3.5 12L7 8.5L10 11.5L17 4.5L20.5 8L10 18.5Z"
   ]
  },
  "chevron": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M8 4L17.5 12L8 20Z"
   ]
  },
  "queue": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3.5H21V8H3Z",
    "M3 10H21V14.5H3Z",
    "M3 16.5H14V21H3Z"
   ]
  },
  "eq": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 9H8.5V21H3Z",
    "M9.25 3H14.75V21H9.25Z",
    "M15.5 13H21V21H15.5Z"
   ]
  },
  "radio": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M8.8 12A3.2 3.2 0 1 1 15.2 12A3.2 3.2 0 1 1 8.8 12Z",
    "M6 5.5L9.5 5.5L6.5 12L9.5 18.5L6 18.5L2.5 12Z",
    "M18 5.5L14.5 5.5L17.5 12L14.5 18.5L18 18.5L21.5 12Z"
   ]
  },
  "vis": {
   "fill": true,
   "ink": 22,
   "paths": [
    "M2 10H5.5V21H2Z",
    "M6.6 4H10.1V21H6.6Z",
    "M11.2 8H14.7V21H11.2Z",
    "M15.8 2H19.3V21H15.8Z",
    "M20.4 12H23.9V21H20.4Z"
   ]
  },
  "mini": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 4.5H21V19.5H3ZM5.5 7H18.5V17H5.5Z",
    "M10.5 10.5H18.5V17H10.5Z"
   ]
  },
  "volume": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M2.5 8L7.5 8L13.5 3L13.5 21L7.5 16L2.5 16Z",
    "M15.5 9H18V15H15.5Z",
    "M19.5 6H22V18H19.5Z"
   ]
  },
  "volumeMute": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M2.5 8L7.5 8L13.5 3L13.5 21L7.5 16L2.5 16Z",
    "M13.88 9L21.5 16.62L23.62 14.5L16 6.88Z",
    "M21.5 6.88L13.88 14.5L16 16.62L23.62 9Z"
   ]
  },
  "sidebar": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 4.5H21V19.5H3ZM10.5 7H18.5V17H10.5Z"
   ]
  },
  "lyrics": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M8 2.5H16V14H8Z",
    "M4.5 9.5L7 9.5L7 15.5L17 15.5L17 9.5L19.5 9.5L19.5 18L13.5 18L13.5 21.5L10.5 21.5L10.5 18L4.5 18Z"
   ]
  },
  "lock": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M4 10.5H20V21.5H4ZM10.5 13.5H13.5V18H10.5Z",
    "M7 10.5L7 3L17 3L17 10.5L14 10.5L14 6L10 6L10 10.5Z"
   ]
  },
  "download": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M9.5 2.5L14.5 2.5L14.5 10L19 10L12 17L5 10L9.5 10Z",
    "M3.5 18.5H20.5V21.5H3.5Z"
   ]
  },
  "link": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M2 8H13V16H2ZM5 11H10V13H5Z",
    "M11 8H22V16H11ZM14 11H19V13H14Z"
   ]
  },
  "like": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M2 11H6.5V22H2Z",
    "M8 11L12 2L15 2L15 9L21.5 9L19.5 22L8 22Z"
   ]
  },
  "dislike": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M17.5 2H22V13H17.5Z",
    "M16 13L12 22L9 22L9 15L2.5 15L4.5 2L16 2Z"
   ]
  },
  "channel": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M7.5 2.5H16.5V11.5H7.5Z",
    "M3.5 13.5H20.5V21.5H3.5Z"
   ]
  },
  "subscribe": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M6 16.5L6 9L8.5 5L15.5 5L18 9L18 16.5L21 16.5L21 19L3 19L3 16.5Z",
    "M10 20H14V22.5H10Z"
   ]
  },
  "alert": {
   "fill": true,
   "ink": 22,
   "paths": [
    "M12 2L23 21.5L1 21.5ZM10.6 9H13.4V15.5H10.6ZM10.6 17H13.4V19.5H10.6Z"
   ]
  },
  "shuffle": {
   "fill": true,
   "ink": 20,
   "paths": [
    "M4 21.55L19.55 6L17 3.45L1.45 19Z",
    "M14 3L21 3L21 10Z",
    "M1.45 5L9 12.55L11.55 10L4 2.45Z",
    "M10.95 14.5L17 20.55L19.55 18L13.5 11.95Z",
    "M14 21L21 21L21 14Z"
   ]
  },
  "repeat": {
   "fill": true,
   "ink": 22,
   "paths": [
    "M2.5 6H18V9.5H2.5Z",
    "M16 2L22 7.75L16 13.5Z",
    "M2.5 6H6V12.5H2.5Z",
    "M6 14.5H21.5V18H6Z",
    "M8 10.5L2 16.25L8 22Z",
    "M18 11.5H21.5V18H18Z"
   ]
  },
  "revert": {
   "fill": true,
   "ink": 21,
   "paths": [
    "M1.5 3L1.5 11L9.5 11Z",
    "M4.5 13A8.5 8.5 0 1 1 21.5 13A8.5 8.5 0 1 1 4.5 13ZM8 13A5 5 0 1 0 18 13A5 5 0 1 0 8 13Z"
   ]
  },
  "refresh": {
   "fill": true,
   "ink": 21,
   "paths": [
    "M22.5 3L22.5 11L14.5 11Z",
    "M2.5 13A8.5 8.5 0 1 1 19.5 13A8.5 8.5 0 1 1 2.5 13ZM6 13A5 5 0 1 0 16 13A5 5 0 1 0 6 13Z"
   ]
  },
  "filter": {
   "fill": true,
   "ink": 15,
   "paths": [
    "M10 3.5H14V7.5H10Z",
    "M10 10H14V14H10Z",
    "M10 16.5H14V20.5H10Z"
   ]
  },
  "layoutList": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H14V3.4H0Z",
    "M0 5.3H14V8.7H0Z",
    "M0 10.6H14V14H0Z"
   ],
   "vb": 14
  },
  "layoutCompact": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H14V2.3H0Z",
    "M0 3.9H14V6.2H0Z",
    "M0 7.8H14V10.1H0Z",
    "M0 11.7H14V14H0Z"
   ],
   "vb": 14
  },
  "layoutGrid": {
   "fill": true,
   "ink": 14,
   "paths": [
    "M0 0H6V6H0Z",
    "M8 0H14V6H8Z",
    "M0 8H6V14H0Z",
    "M8 8H14V14H8Z"
   ],
   "vb": 14
  },
  "up": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 16.5L12 7L20 16.5Z"
   ]
  },
  "down": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M4 7.5L20 7.5L12 17Z"
   ]
  },
  "left": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M16 4L16 20L6.5 12Z"
   ]
  },
  "right": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M8 4L17.5 12L8 20Z"
   ]
  },
  "upLeft": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M6 6L18 6L6 18Z"
   ]
  },
  "upRight": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M6 6L18 6L18 18Z"
   ]
  },
  "downLeft": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M6 6L18 18L6 18Z"
   ]
  },
  "downRight": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M18 6L18 18L6 18Z"
   ]
  },
  "centre": {
   "fill": true,
   "ink": 16,
   "paths": [
    "M8.5 12A3.5 3.5 0 1 1 15.5 12A3.5 3.5 0 1 1 8.5 12Z"
   ]
  },
  "solo": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM6.5 12A5.5 5.5 0 1 0 17.5 12A5.5 5.5 0 1 0 6.5 12Z",
    "M9.5 12A2.5 2.5 0 1 1 14.5 12A2.5 2.5 0 1 1 9.5 12Z"
   ]
  },
  "copy": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M9.5 9.5H21V21H9.5Z",
    "M3 3L14.5 3L14.5 7L7 7L7 14.5L3 14.5Z"
   ]
  },
  "paste": {
   "fill": true,
   "ink": 19,
   "paths": [
    "M4.5 4H19.5V22H4.5ZM8 9H16V18.5H8Z",
    "M8.5 1.5H15.5V6.5H8.5Z"
   ]
  },
  "swatches": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3H21V21H3ZM6.5 6.5H17.5V10.5H6.5ZM6.5 13.5H17.5V17.5H6.5Z"
   ]
  },
  "source": {
   "fill": true,
   "ink": 18,
   "paths": [
    "M3 3H21V10.5H3ZM6.5 5.25H9.5V8.25H6.5Z",
    "M3 13.5H21V21H3ZM6.5 15.75H9.5V18.75H6.5Z"
   ]
  }
 }
}
