# Privacy — steerio

steerio is a local Chrome extension. It does not include a backend, analytics, or account system.

## What steerio accesses

### Tab audio
With your action (opening the popup and choosing an output), steerio may capture the **active tab’s audio** so it can play that audio to the device you select. Capture is initiated by you; other tabs’ existing routes continue independently.

### Audio output devices
steerio lists your system’s audio **output** devices so you can choose where each tab plays.

### Microphone permission (one-time)
Chrome often requires microphone permission on the extension origin before it exposes labeled output devices and allows non-default `setSinkId` targets.

- steerio requests this only to unlock device access.
- The microphone track is **stopped immediately**.
- Audio is **not** recorded, uploaded, or stored.

### Storage
steerio stores on your machine (Chrome local storage):

- Preferred output device IDs by website hostname (e.g. `youtube.com` → a device id)
- A setup flag that device access was completed

No browsing history is sent anywhere.

## What steerio does not do

- No cloud sync
- No advertising identifiers
- No sale of data
- No listening to your mic for features beyond the one-time unlock above

## Revoking access

In Chrome: **Settings → Privacy and security → Site settings → Microphone** (or the site controls for `chrome-extension://…`), revoke access for steerio. Open the extension again to re-run setup if needed.
