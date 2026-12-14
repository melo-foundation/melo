# Changelog

## Alpha 5.2

### Security Fixes

**Security update.**

- Fix a yt-dlp update installing an older yt-dlp
- Fix a yt-dlp update checking its download against another release's checksums
- Fix the nightly AppImage offering an older build
- Fix Update on Windows opening a page that is not a melo release
- Fix the dnf repository file skipping the repository signature check
- Improve build security

### Fixes

- Fix a tag lookup overwriting a hand edit
- Fix a tag lookup that finds nothing dropping the album, year and cover
- Fix an early edit dropping an imported file's tags
- Fix a track given another album keeping the old album's cover
- Fix cookie copies staying on disk after a crash
- Fix Send plays to YouTube taking effect only on the next song
- Fix the window freezing while video turns on
- Fix quitting leaving a silence scan running
- Stop melo opening a library from a newer version

## Alpha 5.1

### Security Fixes

**Security update.**

- Fix melo on Windows reading OpenSSL settings from a folder any user can create
- Fix crafted media files reaching unused FFmpeg decoders on Windows (21 FFmpeg CVEs)
- Fix a malicious HTTPS server crashing melo on Windows (nghttp2 CVE-2026-27135)
- Fix a crafted server certificate exhausting melo's memory on Windows (OpenSSL CVE-2026-35189)
- Update the bundled Node.js to 22.24.0
- Update the full AppImage's bundled libraries to Ubuntu's security fixes

### Fixes

- Keep the sign-in through a crash while saving cookies
- Fix Next replaying the same song while its suggestions load
- Fix Pause not stopping the sound as the next song fades in
- Fix Pause not working while a picked song loads
- Fix loud Opus songs clipping
- Fix pictures waiting 8 s when IPv6 fails
- Fix Add to playlist hiding playlists the Library search leaves out
- Fix a Japanese or Chinese album dropping below the artist's name on hover
- Fix Discord linking a dead video for an imported file
- Fix a second Download click starting a second download
- Fix plugin settings buttons sitting off their switch
- Fix a count of one reading "1 tracks"
- Fix file pickers opening behind a pinned melo

## Alpha 5

### Security Fixes

**Security update.**

- Fix writing tags into a crafted Opus file corrupting melo's memory (FFmpeg CVE-2026-135709)
- Fix a crafted MP4 file reading outside melo's memory (FFmpeg CVE-2026-52297, CVE-2026-96611)
- Fix a crafted MP4 file crashing melo (FFmpeg CVE-2026-107678)
- Fix a crafted MP3 file crashing melo (FFmpeg CVE-2026-125072)
- Fix a crafted WebM stream exposing leftover memory (FFmpeg CVE-2026-107676)
- Fix web requests skipping TLS certificate checks (undici CVE-2026-109383, CVE-2026-84961)
- Fix a malicious server poisoning cached web responses (undici CVE-2026-109829, CVE-2026-85152)
- Fix a malicious server exhausting melo's memory or stalling its requests (undici CVE-2026-109869, CVE-2026-87018, CVE-2026-19534, CVE-2026-109924, CVE-2026-109932, CVE-2026-18149)

### Windows Release

- Add a Windows installer
- Add a portable Windows package

### Theme Editor Updates

- Add a theme editor that picks any element in the window
- Add Find to the theme editor
- Add undo for theme edits
- Allow restyling one control on its own
- Allow taking parts from another theme
- Allow reverting an edited part of a theme
- Rework the colour picker
- Add custom swatches to the colour picker
- Allow picking any desktop colour for a theme colour
- Allow exporting and importing themes

### Theme Updates

- Redesign the Appearance settings
- Redesign Modern
- Keep Modern's previous looks as colour presets
- Add Modern Classic as an importable theme
- Add Malachite as an importable theme
- Add the Gel built-in theme
- Add the Hi-Fi built-in theme
- Add the Brutalissimo built-in theme
- Add colour presets to themes
- Add a Light mode to every theme
- Add a Dark mode to every theme
- Add an Auto mode to every theme
- Add an All themes window
- Add search to the All themes window
- Add sorting to the All themes window
- Allow starring favourite themes
- Offer themes and their colours at first start
- Allow themes to bring a splash screen
- Allow themes to bring a startup sound
- Allow themes to bring their own fonts

### Theme Engine Updates

- Add tints that recolour a theme
- Add layers to tints
- Sync tints with desktop colours
- Add media filters for cover art
- Add media filters for video
- Add media filters for the visualizer
- Add a palette filter with dithering
- Add window shapes to themes
- Add frame bands to themes
- Add glyph import to themes
- Play animated pictures in themes
- Allow themes to set how round corners are
- Allow themes to set text sizes
- Allow themes to set animation timing
- Allow themes to add shadows
- Allow themes to draw a focus ring
- Allow themes to draw buttons as underlined words

### Player Bar Updates

- Rework the player bar's layout editor
- Add stacks to the player bar
- Add panels to the player bar
- Add a Layers panel to the layout editor
- Add undo to the layout editor
- Add a Like button to the player bar
- Add a Dislike button to the player bar
- Add a Repeat button to the player bar
- Add a Go to channel button to the player bar
- Add a Subscribe button to the player bar
- Allow exporting and importing player bar layouts
- Fit Modern's player bar to every window width

### Subscriptions and Library Updates

- Add a Subscriptions page for followed channels
- Allow grouping channels in Subscriptions
- Add a feed of new uploads from subscriptions
- Add a page for each channel
- Show an artist's whole discography
- Allow subscribing on YouTube
- Allow subscribing in melo without an account
- Add the account's YouTube playlists to the Library
- Add Watch later to the Library
- Add Liked videos to the Library
- Add the account's watch history to the Library
- Allow editing YouTube playlists
- Allow saving a melo playlist to YouTube
- Add video downloads for library tracks
- Allow adding a video file to a library track
- Add a per-track audio delay for video
- Auto-tag the whole library in the background
- Identify untagged tracks by their audio
- Save tags inside downloaded files
- Save cover art inside downloaded files

### Search and Home Updates

- Add channels to YouTube search results
- Add movies to YouTube search results
- List YouTube Music albums and playlists in YouTube Music's order
- Show a pasted link's result first in search
- Add Not interested to Home
- Add Don't recommend channel to Home
- Add YouTube Music's mood chips to Suggestions
- Allow creating a guest profile from a playlist
- Ask before reading a browser's cookies

### Playback and Video Updates and Fixes

- Add SponsorBlock support
- Allow choosing the playback device
- Add a startup sound
- Seek to a timestamp clicked in a track's description
- Keep the volume in step with the system mixer
- Keep a system mute across tracks
- Fix clicks when changing the volume
- Keep video in sync with the sound on every output device
- Keep YouTube playback working without a melo update
- Fix melo crashing after a seek in some videos
- Fix seeking stalling in some tracks
- Fix a track left at its end staying silent after a scrub or Play
- Fix a paused track blipping when another track starts
- Fix a skipped track letting a sliver play through
- Fix some downloads failing

### Window and Memory Updates and Fixes

- Add a Memory saver setting
- Bring the running melo to the front when launched again
- Add an applications menu entry for the AppImage
- Fix melo freezing after a click on a window's edge
- Fix melo staying invisible after leaving the mini player
- Fix melo closing after long sessions on NVIDIA
- Fix the video window ignoring click-through
- Fix windows becoming immovable after closing the video window
- Fix a double right-click crashing melo on X11
- Fix menus going off screen on X11
- Fix some titles drawing at the wrong height
- Fix melo crashing on quit with Settings open
- Fix melo hanging on quit

### Plugin Updates

- Run plugins in a sandbox on Linux
- Run plugins in a sandbox on Windows
- Fix some plugin tracks not playing in the AppImages

### Build and Packaging Improvements

- Update the bundled FFmpeg to 9.1
- Publish a list of bundled components with each release
- Check every release daily for known security flaws
- Use less memory while an AppImage runs

## Alpha 4.4

### Security Fixes

- Fix a web server making melo run out of memory (Qt CVE-2026-116337)
- Fix imported themes loading pictures from the network
- Fix an oversized theme file stalling melo
- Fix plugins reading files outside their folder through a link
- Fix plugin web requests reaching hosts their manifest does not list
- Fix plugin web requests reaching the local network
- Fix plugins seeing melo's environment variables
- Fix a changed plugin keeping its earlier permissions
- Fix a copied plugin folder taking over an enabled plugin
- Fix plugins playing streams from any kind of URL
- Fix plugins writing log lines that look like melo's
- Fix plugin tracks showing up in YouTube watch history
- Fix a crafted MP4 corrupting memory in the silence scan (FFmpeg CVE-2026-40962)

### Home Fixes

- Fix guest Home ignoring what a guest plays

### Build and Packaging Improvements

- Update the bundled Node.js to 22.23.5
- Update the full AppImage's bundled libraries to Ubuntu's security fixes

## Alpha 4.3

### Fixes

- Fix some languages and regions, such as English (UK), Hebrew and China, breaking search or falling back to English
- Fix a yt-dlp config file changing melo's downloads and cookies
- Fix melo ignoring a proxy set in HTTPS_PROXY
- Fix YouTube's cookie consent page blocking guests in Europe
- Fix the search filters that gave wrong or empty results
- Fix importing browser cookies not finding Firefox, breaking Home or missing your YouTube recommendations
- Fix Home not loading for new guests

## Alpha 4.2

### Startup Fixes

- Fix melo crashing on its first start on older systems

## Alpha 4.1

### Known Issues

On X11 desktops without a compositor, the splash shows a black box around the logo.

With Source set to YouTube Music, the Podcasts chip on Home shows nothing.

### Interface Fixes

- Fix some titles losing words or turning italic
- Fix symbols in some titles showing as codes
- Fix the queue's background changing when it opens in its own window

### AppImage Updates and Fixes

- Add an AppImage that runs on minimal and very old Linux distributions
- Fix yt-dlp downloading over and over when it cannot run

### Build and Packaging Improvements

- Allow building with Qt 6.8
- Add GMP's source to the release sources archive

## Alpha 4

### Playback Updates and Fixes

- Use the higher-quality audio of YouTube Premium accounts
- Fix tracks that start behind a YouTube ad failing to play
- Fix some tracks stopping just before the end
- Fix playback freezing when a stream stops sending
- Fix Try again freezing after a dropped stream
- Fix Retry starting the track again from the beginning
- Fix Play doing nothing after the queue ends
- Fix no sound at the first start until pause and play
- Fix media controls showing melo as playing after Stop

### Video Updates and Fixes

- Add video to Now Playing and the mini player
- Add a video quality setting
- Add a video fit setting
- Add video and visualizer transparency
- Add video snapshots
- Fix the cursor staying hidden over a video when it moves

### YouTube Music Updates

- Add YouTube Music search results
- Add YouTube Music suggestions and song radio
- Add YouTube Music albums and singles
- Add tagging from YouTube Music

### Account and Cookie Updates

- Allow playing and downloading with the browser's YouTube account
- Keep only YouTube's cookies from the browser
- Keep browser cookies off disk
- Read browsers only when the account menu opens

### Window and Mini Player Updates and Fixes

- Add queue, visualizer and video windows
- Allow resizing the mini player with the queue or visualizer open
- Restore windows at startup
- Add click-through mode
- Fix windows wobbling during resize on X11
- Fix black windows at launch
- Fix windows opening behind melo or showing on the taskbar
- Fix the mini player's popup jumping or vanishing during resize on X11
- Fix the layout shifting as melo starts
- Fix loading rows overlapping when melo opens maximised

### Interface Updates and Fixes

- Add picture glyphs
- Add a checkbox toggle style
- Add insets for view tabs, page tabs and the mini player
- Fix low-resolution art in Now Playing for saved tracks
- Fix menus cutting off their labels
- Fix menus staying open after a click outside them
- Fix the seek and slider knobs shimmering as they move
- Fix importing an exported built-in theme
- Remove the Paste URL action setting

### Error Reporting Updates

- Make errors say what to do
- Add Report… to every error
- Add a log file
- Add a Discord link to the bug form

### Plugin Updates

- Prevent plugins from changing settings, the library, themes or files

### Integration Updates

- Add Discord Rich Presence
- Turn Last.fm tagging off for new installs

### AppImage and Update Improvements

- Add AppImage updates
- Add an AppImage for musl, older distributions and systems without FUSE
- Add AV1 video to the full AppImage
- Fix balance doing nothing in the full AppImage

### Build and Packaging Improvements

- Update to Qt 6.12.0
- Set up melo's package repository when the deb or rpm installs

## Alpha 3.2

- Updated Node.js to 22.23.4, the October 2026 security release

## Alpha 3.1

- Fixed blurry artwork in Now Playing

## Alpha 3

### Added

- Updates through apt, dnf, zypper and pacman
- A splash screen while melo starts
- Mini player gesture in the setup window
- Clear button for shortcuts
- Startup cache for AppImages
- Mouse wheel on inset boxes in the theme editor

### Changes

- Improved glyph rendering
- Improved browser cookie reading
- Assigning a key that is already in use removes it from its previous shortcut
- Much faster sorting, filtering and opening playlists in large libraries
- Adjusted scrollbar placement
- The .deb and .rpm file names carry the version

### Fixes

- Fixed melo briefly showing default settings on launch
- Fixed the queue's Q key not showing in Shortcuts
- Fixed songs not playing when the home disk is nearly full
- Fixed some long videos not playing
- Fixed yt-dlp leaving files in /tmp and running after melo quits
- Fixed plugins running after melo quits
- Fixed Play All and Shuffle ignoring the library's sort and filter
- Fixed resize instability after switching to the mini player and back
- Fixed the setup window's Colour choice always showing System
- Fixed the Mini player shortcut not showing the gesture that is bound
- Fixed None not turning off the mini player gestures
- Fixed a stale frame in the account drop-down
- Fixed layers disappearing after being moved past a filter layer
- Fixed bar drags reaching Now Playing while arranging the player bar
- Fixed recommendations after resetting the guest session
- Fixed unstable mini bar resize after closing the visualiser

## Alpha 2.2

- Fixed playback on Arch-based distributions
- Added updates through AppImageUpdate and Gear Lever

## Alpha 2.1

- Fixed the full AppImage not opening in AppImage tools

## Alpha 2

### Added

- Pin button on GNOME, Cinnamon, labwc, Pantheon, Budgie and XFCE on Wayland
- First-run yt-dlp download progress
- AppStream metadata in the AppImages and packages

### Changes

- yt-dlp installs and updates only from the signed release
- The deb and rpm bundle Node
- Where melo cannot place windows, the mini player's queue opens the full player

### Fixes

- Fixed glass blur on Plasma 6.7, GNOME 51 and Plasma 6 X11
- Fixed the pin button outside Plasma 6 on Wayland
- Fixed the mini player's placement on Plasma 6 X11
- Fixed yt-dlp errors on first start and on distros that ship an old yt-dlp, such as Mint
- Fixed AAC playback and the Node download on first start for the deb and rpm
- Fixed maximising on GNOME X11
- Fixed the number of loading placeholders in a fresh window

## Alpha 1

First release.
