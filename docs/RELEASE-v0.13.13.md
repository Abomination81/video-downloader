**v0.13.13 fixes stalled downloads and the loop on the Page blocked screen.** Existing unified Toolkit installations with automatic updates enabled will receive this signed release automatically. No new Chrome permissions are required.

### What changed

- Downloads reconnect after a helper timeout and recover from interrupted saves. If Chrome loses the download record, check your download folder first. Choose **Save prepared file** in the Toolkit if the file is missing.
- Video selection works better on X and YouTube. The toolbar shows download progress and lets you switch from a saved selection to **Use current tab**.
- **Proceed** opens a blocked link for the current browser session. Check **Don't warn me again about this site** to remember that choice across restarts. Choices made in several tabs now save correctly.
- MP4 cleanup preserves the end of the audio track with FFmpeg 9.1.
- Image cleanup handles large queues and respects the cleanup setting for waiting images.

### Getting the update

The Toolkit checks for releases every six hours and waits for active work to finish. To check sooner, open **Toolkit Settings → Check for updates**. Close the Toolkit menu, Settings and any open previews to let Chrome activate the update. Website tabs can stay open.

If you still use the old separate companion extensions, follow the [one-time setup instructions](https://abomination81.com/video-downloader/#install). For a new installation, use **Video-Downloader.zip** below.
