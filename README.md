# Autoplay and Loop for Obsidian

Automatically play and loop embedded audio and video inside Obsidian notes.

## Features

- **Independent Audio & Video controls**: Configure autoplay, looping, muting, single-track playback, and pause-out-of-view separately for audio and video.
- **Sequential audio playback**: Play audio tracks in a note one after another; when **Loop audio** is also enabled, playback loops back to the first track after the last one ends.
- **Respects manual pause**: Pausing a track keeps it paused while it remains in view.
- **Per-note autoplay disable**: Disable autoplay in specific notes using either `cssclasses` or frontmatter properties.

## Disable Autoplay Per Note

Add a `cssclasses` entry or a frontmatter property to any note:

```yaml
---
cssclasses:
  - no-autoplay # disables both audio and video autoplay
  # or use no-autoplay-audio / no-autoplay-video
---
```

Or using frontmatter booleans:

```yaml
---
autoplay: false # disables both audio and video autoplay
# or use autoplay-audio: false / autoplay-video: false
---
```
