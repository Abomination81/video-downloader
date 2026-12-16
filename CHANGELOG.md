# Changelog

## 0.13.15 — Full-page printing, 2026-12-16

- Choose **Print full page…** from the toolbar or right-click menu to print loaded rows inside scrolling panels. Chrome opens its regular preview for a printer or Save as PDF.
- X Money Activity prints in black on white, with date groups and rows kept together where space allows.

## 0.13.13 — Download and navigation reliability, 2026-12-11

- Preserve the exact end of AAC audio when cleaning MP4 files with FFmpeg 9.1.

- Reconnect after an unresponsive helper. Reuse the original request ID when a start reply gets lost and check Chrome’s existing transfer before retrying a save.
- Keep active jobs through long gaps between heartbeats. A crashed format check now stops polling. Resolve cancellation and file verification in order, and close superseded local transfer servers.
- Keep damaged or missing prepared files from blocking other downloads. A failed cleanup of the private copy no longer marks a verified download as failed.
- Prefer the selected file over unrelated playlists, use request headers from its frame and ignore oversized page elements that could hide the whole player.
- Save concurrent **Proceed** choices in order. Roll back an exception if Chrome rejects its rule.
- Recover valid image cleanup jobs from large or damaged queues. Stop submitting jobs when the helper is full and respect the cleanup switch for waiting images.

### Blocked link navigation

- Fix a loop on the Page blocked screen. **Proceed** now opens the link for this browser session. Checking **Don't warn me again about this site** remembers the site across restarts.
- Show a retry message if Chrome cannot apply the choice. Only the warning for the displayed destination can request its exception.

### Download startup and recovery

- Use the December 6 yt-dlp engine and its matching JavaScript package. Retry failed public lookups on X and YouTube when a saved session returns a missing post or no usable formats.
- Identify X feed videos by post, retain a page lookup when stream addresses fill the list, and accept verified full-range H.264 video.
- Show download progress next to the toolbar controls and distinguish expired media, unavailable posts, format failures, rate limits and connection failures.
- **Save prepared file** recovers a verified local copy when Chrome loses its download record. Failed Chrome saves release their download slots and can be retried.
- The toolbar identifies restored video selections and adds **Use current tab**. The format picker remembers the selected quality when reopened and retries temporary helper disconnects.
- Update the helper to cryptography 50.0.2 and PyAV 18.1.1.

## 0.13.8 — Reddit download repair, 2026-11-14

- Verify actual playable packet counts when MP4 sample-table totals differ, fixing Reddit videos falsely rejected as missing frames. Metadata removal and real missing-content checks remain enforced.
- Read the selected Reddit player’s master playlist through its shadow roots, preserving highest-quality selection even when a hidden preload video is present.
- Keep failed downloads visible through the toolbar error badge and menu message instead of silently clearing their status.

## 0.13.7 — Hover-controls toggle, 2026-11-14

- Add **Hover video controls** directly to the toolbar menu under Browsing tools.
- Apply the toggle immediately to open pages, remember the choice and keep the toolbar and Settings in sync. Existing player controls remain unchanged.

## 0.13.6 — Clearer, faster update activation, 2026-11-06

- Stop treating the update check itself as an active download that blocks activation.
- Notice updates installed by the local helper with a one-minute local check instead of waiting up to an hour. Release-server checks remain limited to every six hours.
- Show the version running in Chrome beside the version installed on disk, with the actual reason activation is waiting.
- Add **Close Settings to apply update** and retry activation as soon as a Toolkit tab closes. Keep download, screenshot and preview safeguards.

## 0.13.5 — Hover-only video controls, 2026-11-06

- Replace the floating seek palette with a slim bottom timeline and playback, volume, speed, pop-out and fullscreen controls.
- Show the fallback only while hovering a video that lacks usable controls; leave native and recognized custom players, including auto-hiding controls, alone.
- Hide immediately on hover exit, scrolling, focus changes and cross-origin frame exit. Retain keyboard shortcuts, remembered speed and existing video input behavior.

## 0.13.4 — Facebook download recovery, 2026-11-05

- Recover Facebook downloads when the extractor cannot parse the signed-in page: retry the same video once with a fresh public session.
- Apply the same recovery to MP3 downloads and the format picker. Keep authenticated extraction first; private/login-required and DRM failures do not trigger this fallback.
- Retain highest-quality compatible MP4 output, metadata verification and Chrome download-panel delivery.

## 0.13.3 — Zillow and LoopNet compatibility, 2026-11-05

- Whitelist Zillow, LoopNet and their subdomains across ad filtering, cookie rejection, popup protection, hover video controls and right-click/copy overrides.
- Preserve native listing-to-map hover behavior and leave embedded page interactions alone. Manual downloads, screenshots and metadata cleaning remain available.
- Keep built-in exceptions through settings changes, protection toggles and browser restarts; show their status in the toolbar.
- Existing unified installations receive the signed update automatically. Refresh open Zillow/LoopNet pages after activation to clear already-applied page filters.

## 0.13.2 — Abomination81 Toolkit, 2026-11-05

- Rename the extension to **Abomination81 Toolkit** across Chrome's extension list, native menu group, toolbar, settings, screenshot preview, installer and public guide.
- Describe the full suite: ad protection, media downloads, screenshots, cookie rejection, popup controls, video controls, copying and local image text recognition.
- Keep the existing extension identity, installation location and signed update route so current unified installations update without reinstalling or losing preferences.
- Stop an old video-control scan when Chrome invalidates its extension context during an automatic update; retain the page, form content and working replacement controls.

## 0.13.1 — 2026-11-05

- Fix stereo/surround-to-MP3 downloads failing final metadata verification. Normalize the gapless header to a fixed technical marker while removing source tags and encoder identity. Preserve sample-accurate playback of copied MP3s.
- Reproduced against live YouTube audio in the installed unified extension; added a real surround/stereo conversion and copy regression.
- Verified the single extension in the user's Chrome: native screenshot/photo/video commands, downloads after navigation, automatic image cleanup, and WatchLuna playback, seeking, right-click and pop-out.


## 0.13.0 — One extension, 2026-11-05

- Combined video, MP3, photos, screenshots, full uBlock Origin Lite protection and browsing tools under one stable Chrome extension ID.
- Unified context menu and toolbar, direct internal protection controls, serialized offscreen tasks and screenshot-aware update deferral.
- Screenshot startup waits for the toolbar popup to close and focus to settle; completion restores the shared download badge.
- Page-script teardown tolerates Chrome replacing the extension context during automatic updates.
- Retired the overlapping basic filter engine and companion setup. One-time reinstall is required because Chrome permissions change; subsequent signed updates remain automatic.
- Tightened shared message routing and documented the combined GPL distribution and shared permission boundary.

## 0.12.0 — Browsing tools, 2026-11-05

- Reject optional cookies with pinned, local Autoconsent rules; restore unsupported or failed dialogs instead of hiding unhandled consent.
- Enable supported overlay, notification and widget nuisance lists through Full Ad Protection, preserving user-selected lists and leaving cosmetic cookie lists off.
- Add surprise-window recovery notices with Open once and per-site allowance; retain explicit links and ordinary login/payment popups.
- Add hover-video seeking, per-site playback speed and native picture-in-picture without intercepting ordinary seek-bar input.
- Add local English image/screenshot OCR with packaged workers, one-use selections, cookieless cross-origin fallback, bounded decoding and recognition. No OCR uploads or new Chrome permissions.
- Add hostile-message, sender-isolation, consent, popup, video, OCR and live-site compatibility checks. Keep native download menus and existing output defaults.

## 0.11.0 — Full video and website ad protection

- Add a separately loaded Ad Protection component powered by the full uBlock Origin Lite 2026.1103.1743 engine in Complete mode: scriptlets, player ad-SDK replacements, popup filtering, extended cosmetic filters, regional lists and upstream troubleshooting tools.
- Main-menu global/site controls delegate to the full engine; existing site pauses transfer once. The old EasyList/Pluto and Still YouTube engines stand down automatically to avoid overlapping player changes.
- Include fixed component identity, narrow background-only controls, signed update activation, permission validation, GPL notices and offline source packaging.
- Load `protection-companion` once from the stable installed extension folder, then reload open pages. Existing users keep the earlier basic protection until then. Future updates remain automatic. Coverage varies by site; ads embedded in content can remain.


## 0.10.0 — website ad blocking, 2026-11-04

- Add opt-in website filtering to the main extension, with bundled EasyList data, native Chrome network rules and cosmetic selectors. Pack equivalent domain filters without dropping supported entries from this snapshot.
- Add a global switch, per-site pause and explicit page reload controls. Filtering permission is requested only from the user's Enable button; existing required permissions and the four-extension setup are unchanged.
- Add a narrow Pluto on-demand adapter for known session metadata and DASH ad periods, plus pause-ad hiding. Live, unknown and stitched HLS ads can remain. YouTube retains its separate protection engine.
- Keep filter refreshes inside signed releases, include source/attribution, and validate Chrome regex support before activation. Player failure does not disable downloads.

## 0.9.2 — local design update, 2026-11-04

- Replace the ghoul/eye artwork with an original green download mark across the tool, toolbar and companion icons.
- Retain the main downloader menu with system typography, cleaner green/black styling, a complete feature overview, companion availability and prominent @abomination81 links.
- Use short native right-click labels, including Save full-page screenshot. Chrome retains control of native menu appearance and extension identification.
- Match the audio, YouTube and screenshot screens to the same branding; include shared artwork in offline companion source builds.
- Avoid repeated activation attempts when Chrome is loaded from an old unpacked folder; explain the one-time installed-folder setup in Settings.

## 0.9.1 — local fix, 2026-11-04

- Restore Chrome's native right-click menu after reconnecting to pages whose earlier handlers cancel it, including YouTube's custom player menu.
- Apply restoration to tabs already open during initial installation as well as updates, without refreshing their pages.
- Preserve the restoration toggle, ordinary event cancellation, video seeking and scrubbing; give the menu priority before collecting media details.

## 0.9.0 — local integration, 2026-11-04

- Bundle Full Page Screenshot by Abomination81 as a separate companion, retaining Still's one-click right-click PNG/ZIP download and optional toolbar preview.
- Add installation/status in Settings, a stable companion identity, version-only local coordination, and capture-aware update deferral.
- Validate companion identity, CSP and minimal permissions during signed updates; include pinned source and offline build instructions.
- Preserve the audio and YouTube companions and the main downloader permission list.

## 0.8.0

- Bundle YouTube Protection by Abomination81 as an optional, separately installed YouTube-only companion powered by Still 0.1.2.
- Show its local status and install folder in Settings. Its own toolbar popup controls pause; downloader privileges are unchanged.
- Coordinate version activation through the signed bundle updater, preserve pause state, and reject companion identity, permission, network-policy and rule-scope changes.
- Include GPL source, build instructions and notices in installer bundles. Disable standalone Still before enabling the companion.
- Existing YouTube tabs need a reload after changes. Controlled live mid-roll verification remains pending; deterministic mid-roll fixtures are covered.

## 0.7.0 — 2026-11-04

- Replace the branded context-menu tree with direct commands. Video targets show **Download video** and **Download audio**; audio targets show **Download audio**; image targets show **Download photo**.
- Add a small audio companion extension to keep the audio command separate under Chrome's menu rules. Load its installed folder once; it shares the existing helper, settings and history, and updates with the main extension.
- Keep **Choose format** and **Copy clean link** in the toolbar popup. Clean-link copying uses the most recently right-clicked link for 15 seconds, then the current page.
- Preserve selected sources across immediate tab closure while the companion forwards a request. Validate the companion sender, source fields, and request identifiers; repeated requests reuse the same job.
- Validate the companion's identity, version and limited permissions during future signed updates.

## 0.6.0 — 2026-10-31

- Add **Choose video format…** in the right-click menu and toolbar popup. Inspect actual source resolutions, frame rates, codecs and source size estimates, with compatible MP4, original-codec MP4 and MP3 output choices.
- Add right-click **Download audio as MP3**. Prefer audio-only sources, default to up to 320 kbps, and preserve existing MP3 audio without re-encoding when possible. Optional lower bitrates apply to one download.
- Remove MP3 tags, chapters and artwork. Check frame structure, independent metadata readers, full decoding and duration; compare decoded-audio hashes when copying MP3. Retain necessary playback headers.
- Keep highest-quality compatible H.264/AAC MP4 as the one-click default, along with normal Chrome download entries, each person's download folder, tab-independent jobs and signed updates.
- Reduce local-transfer cold-start overhead and allow a slower Mac more time to start its transfer server.
- Run format inspection in a separate bounded background pool. Resume the picker after closing it, expire selections after 15 minutes, and fail explicitly if a selected format changes or disappears. Cookies and source URLs are absent from the private format cache.

## 0.5.2 — 2026-10-31

- Defer update activation while a foreground action is selecting a video, collecting session details, starting a download, saving an image or copying a link.
- Recheck foreground activity after the helper idle query, so a newly started request cannot race the extension reload.
- Retain the signed updates, Mac background agent, metadata cleanup and highest-source compatible MP4 behavior from 0.5.1.

## 0.5.1 — 2026-10-31

- Run Mac updates through a standard per-user launchd agent, on demand or every six hours. A live rollout check found that installing native Python libraries from Chrome’s process context could be rejected by macOS; agent-based preparation succeeds without changing security settings.
- Keep the silent signed update path, idle-job checks, separate runtime, recovery journal and automatic Chrome activation. The updater agent exits after its check and respects the automatic-update preference.
- Install/remove the agent with the normal per-user installer/uninstaller. Existing 0.4.x and initial 0.5.0 copies need this installer once to enable the complete update path.

## 0.5.0 — 2026-10-31

- Add silent signed updates for the helper and personal unpacked Chrome extension. Existing users need one final installer run and extension reload to enable them.
- Preserve download destinations, settings and history; wait for active jobs, prepare a separate runtime, and recover the previous installation after a failed commit.
- Activate updated content scripts on existing pages without refreshing pages or losing unsent forms. Keep old event listeners from interfering after future updates.
- Add update status, installed versions, a manual check and an automatic-update preference in Settings.
- Publish signed versioned releases automatically after main-branch checks pass. Keep download-engine dependencies hash-locked and retain the stable extension identity.

## 0.4.1 — 2026-10-31

- Fix copy/selection restoration swallowing left clicks and drags on custom video seek bars, including players with plain div controls.
- Preserve selection behavior for native media, sliders and other marked interactive controls.
- Add real Chrome regression checks for seek-bar clicking and pointer-captured scrubbing on ordinary, shadow-root and embedded players, plus native video controls, copying and text selection.

## 0.4.0 — 2026-10-30

- Compatible H.264/AAC MP4 is now the default, fixing source-codec mismatches such as YouTube AV1/Opus downloads rejected by X.
- Prefer original H.264/AAC tracks at the best available resolution/frame rate; convert incompatible tracks when needed. Compatible tracks are copied without re-encoding.
- Keep resolution, frame rate and audio/video alignment; verify conversion before removing metadata. Show conversion progress state and actual audio/video codecs.
- Add an Original source option for codec-preserving downloads, including HDR. HDR requiring tone mapping fails safely in compatible mode.
- Preserve existing browsing/image settings while upgrading old installations to the new video default.

## 0.3.0 — 2026-10-30

First public release. Built by [Abomination81](https://abomination81.com).

- Right-click video downloads with the highest available source quality, copied into MP4 without re-encoding.
- Identifying metadata removal with independent output checks; necessary playback, HDR and orientation data retained.
- Native Chrome download entries, each person's Downloads folder, and background jobs that continue after the source tab closes.
- Source detection across overlays, embedded frames, shadow roots, HLS/DASH and MediaSource players where a downloadable source exists.
- Default right-click, copying and text-selection restoration, plus a conservative **Copy clean link** command.
- **Save original image** and automatic cleanup of newly completed ordinary Chrome image downloads. Original picture quality, rotation and animation are verified.
- Black/neon-green interface, original ghoul artwork, local Anton font and creator links.
- Per-user Mac installer and supplied Windows installer, update and uninstall scripts.

Validated on macOS arm64: 60 Python tests, 20 TypeScript tests and real Chrome integration checks. Windows installation is not yet certified. DRM, recording and sources the site does not expose are outside this release's coverage. Unsupported or unverified metadata structures fail explicitly.
