# Installable web app and background behaviour — Plan

**Goal:** On mobile, users can install the app, and generation survives the user switching apps as far as the platform allows. Branch `feat/pwa-install`.

## The hard limit (read first)

No web API lets a page keep computing in the background on a phone. iOS suspends a backgrounded web app within seconds. Android freezes or throttles it. The Wake Lock API only holds the screen on while the app is **visible**. Service workers can't run a TTS model for hours. Installing the app does not change this. So "keeps running when I open another app" cannot be promised. The plan therefore does three things:

1. Make it installable (real value regardless).
2. **Spike** one keep-alive that sometimes works, and ship it only if it measurably does.
3. Make interruption cheap: resume automatically, and say so honestly.

**Update (2026-10-07):** device-voice narration runs in the background on iPhone (owner-tested), so the install work is mostly convenience; the keep-alive spike for *generation* stays but is optional and lower priority. Design approved.

## Facts

- Generation already holds a wake lock and writes an interrupted-run marker (`lib/synthesis/interrupted-run.ts`), which records that the reader left the page, with "Resuming · N passages left" on return. Finished passages are stored per chunk, so resuming costs nothing.
- `isHandheld()` in `lib/adapters/tts/kokoro-backend.ts` already treats phones differently (processor path, warnings).
- The `GlobalPlayer` already plays audio and has Media Session support (`lib/player/media-session.ts`).
- Nothing PWA-related exists yet (`public/` has no manifest or icons).

## Tasks

1. **Manifest and icons.** `app/manifest.ts` (`name`, `short_name`, `start_url: '/library'`, `display: 'standalone'`, theme/background colours from DESIGN.md), icons 192/512 plus maskable in `public/icons/`, `apple-touch-icon`, and `appleWebApp` + `viewport.themeColor` in `app/layout.tsx` metadata. Check auth redirects work from the standalone start URL and OAuth returns into the app, not a browser tab.
2. **Install button and guide** (laptop and mobile). One `InstallApp` client component, three placements, all opening the same dialog:
   - **More menu** (phone) and the running head's overflow on laptop: an "Install app" row.
   - **Settings**: an "Install app" section.
   - **Landing nav** (`components/landing/LandingNav.tsx`): a quiet "Install" link for signed-out visitors.

   The dialog has two parts:
   - **Install now** button. Shown only when the browser fired `beforeinstallprompt` (Chrome/Edge on Android, Windows, macOS, Linux). Capture the event once at the app root into a small store, so it isn't lost before the dialog opens, and call `prompt()` on click. Track `appinstalled` to flip to the installed state. Where no event is available (iOS, Safari, Firefox) the button is replaced by the guide alone, with one line saying why: "Your browser installs apps from its menu."
   - **How to install** guide: tabs for *iPhone / iPad*, *Android*, *Laptop*, with the tab matching the detected platform preselected. Short numbered steps, using the browser's real wording:
     - iPhone/iPad (Safari): Share → Add to Home Screen → Add. Says Safari only; if opened in another iOS browser or an in-app browser, "open this page in Safari first".
     - Android (Chrome): ⋮ menu → Install app (or Add to Home screen).
     - Laptop: Chrome/Edge: install icon at the right of the address bar, or ⋮ → Install. Safari on macOS (Sonoma and later): File → Add to Dock. Firefox desktop: no install support, so suggest Chrome or Edge.
   - **Already installed** (`display-mode: standalone` or `navigator.standalone`): the entry becomes "Installed ✓. Open it from your home screen or dock", with no button.

   Platform detection is a pure function `installContext(userAgent, standalone, hasPrompt) → { platform, canPromptInstall, installed }` so it is testable. Treat detection as a hint only: the tabs are always switchable.
3. **Service worker, minimal.** Only if needed for offline shell: cache static assets only. **Never cache authenticated HTML or `/api`**, so user data can't leak between accounts on a shared phone. If the manifest alone installs on the target browsers, skip the service worker (YAGNI).
4. **Spike: silent-audio keep-alive** (decision gate). While a run is active on a handheld, play a looping silent track through an `<audio>` element with a Media Session entry "Generating *Title*", the way audio apps stay alive. Test on a real iPhone and a real Android phone: start a run, background the app for 5 minutes, count passages generated. **Ship only if it keeps generating**; otherwise drop it. It may conflict with the real player, so it must yield when the audiobook plays. Document the result in this file.
5. **Honest resume.** On `visibilitychange` → visible with an interrupted marker, auto-resume (or one-tap "Resume") and show "Paused while you were away · resumed". Handheld copy before the first run: "Keep this app open while it generates. If you switch away it pauses and picks up where it left off." Reuse the marker's "reader had left" field.

## Tests (few)

- `installContext`: standalone → installed, iOS Safari → guide with no button, `beforeinstallprompt` present → install button (one table test).
- Resume on visible with a marker (the regression this feature exists for).
- No test for the manifest contents. Verify with Lighthouse's installable check and by installing on both phones.

`build:verify` required (new app route and metadata).

## Status (2026-10-07, branch `feat/pwa-install`)

Built: tasks 1, 2 and 5. Skipped on purpose: task 3. Not done: task 4.

- **Task 1.** `app/manifest.ts`, `public/icons/` (192, 512, maskable 512), `app/apple-icon.png` (180; Next links it as the apple-touch-icon), `appleWebApp` in metadata, `viewport.themeColor` per colour scheme. Chromium's `Page.getInstallabilityErrors` returns nothing and `Page.getAppManifest` parses it with no errors. *Not checked, needs a phone:* that auth redirects from the standalone start URL work, and that Google OAuth returns into the installed app rather than a browser tab (iOS in particular shows cross-origin sign-in in a sheet).
- **Task 2.** `lib/install/` (pure `installContext`, the `beforeinstallprompt` store), `components/install/InstallApp.tsx`. Placements: phone More menu row, laptop running-head icon (the head has no overflow menu at md and up, so it is an icon beside Settings, not a menu row), Settings section, landing nav link. The landing link is hidden below `sm`: with Sign in, the theme toggle and Start reading, a fourth item wrapped the bar at 390px. Signed-out phone visitors therefore see no install entry until they sign in.
- **Task 3 (service worker): not needed.** Current Chrome and Edge install from the manifest alone (verified with CDP, above), Safari adds to the Home Screen without one, and an offline shell would be the only reason to add one, which nothing asks for. If one is added, it must cache static assets only, never signed-in HTML or `/api`.
- **Task 4: not done.** Needs a real iPhone and Android phone. The user-facing copy therefore says plainly that installing does not make generation run in the background.
- **Task 5.** *Plan assumption that was wrong:* "on `visibilitychange` to visible with a marker, auto-resume". A phone either keeps the page frozen and thaws it with the run still going (nothing to resume), or kills it and reloads it on return, which reads the marker on mount. So no `visibilitychange` handler is needed, and none was added. The marker already records `away`. Changed: the offer says "Paused while you were away, at N of M passages" instead of "A run was interrupted" when `away` is set, a "Paused while you were away · resumed." line follows a Resume, and a phone that can generate is told before its first run to keep the app open. Resume stays one tap, not automatic: opening a book must not start the GPU unasked, and `SynthesisPanel.test.tsx` already holds that.
- **Other plan notes.** The facts line "`Resuming · N passages left`" belongs to the upload/transfer path (`planResumeSeed`), not to the interrupted-run marker. `display-mode` cannot be emulated through CDP `Emulation.setEmulatedMedia`; the installed state was checked by answering the media query from a page script. The theme-colour tag follows the operating system's scheme and cannot follow a reader-chosen ground (warm, newsprint).
