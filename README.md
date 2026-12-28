# SuperChrome

![SuperChrome: hide feeds, dark mode and popup blocking for your favorite websites](docs/screenshot.jpg)

A small browser toolkit for Chrome and Brave. [See it in action and install](https://jdjuan.io/superchrome).

## Tools

- **Five-second rewind:** press ← while watching YouTube or Netflix to rewind five seconds. Enabled by default; toggle it in **Video Shortcuts → Five-second rewind**. Supports embedded YouTube players too. Refresh existing video tabs after reloading the extension. Typing fields, menus, dialogs and modified arrow shortcuts keep their normal behavior. No new permissions.

- **YouTube:** Feed → YouTube has one Hide distractions switch. Simple mode hides the Home feed, Shorts shelves/navigation and related-video sidebar. Custom exposes only Feed, Shorts and Sidebar related videos; choices persist when switching modes. On by default. Search, subscriptions, comments, playlists, live chat and deliberately opened videos (including direct Shorts links) remain available. These settings do not add timed breaks or change the separate Brave playback retry.

- **Feed:** hide Instagram Home posts, stories and suggestions, X Home and LinkedIn Home feeds. Messages and notifications stay available. Reveal feeds for 1, 3 or 5 minutes, then hide them again. Specific LinkedIn post URLs, including highlighted posts under `/feed/`, remain visible; saved element hides are suspended while viewing a specific post.
- **LinkedIn suggestions:** a separate checkbox hides notification cards explicitly marked `REACTIONS_BY_YOUR_NETWORK`, including activity by connections on someone else’s posts. Personal reactions/comments, mentions, and unknown types remain visible. This conservative first filter does not guess from quoted text. A second checkbox, **Hide game invites**, hides notification cards whose only destinations are LinkedIn Games pages (for example “X completed Zip. Your turn”). Both are on by default under **Feed → LinkedIn → Customize**. A note at the top says how many are hidden; its **Show** button shows them until you leave the page, and the checkboxes turn the filters off for good. It does not delete notifications, mark them read, or alter LinkedIn’s server-side bell count.
- **Labs:** tools still in development stay hidden for everyone and are switched on only by the owner. Nothing in Labs is active, visible or requests any permission by default.
- **Open Notion Calendar (Labs):** going to Google Calendar's main view in Chrome opens the Notion Calendar app instead (via its `cron://showEvent` link, which also brings the window back when Notion Calendar is running in the background with no window open). Event links, invites, settings and other Google Calendar pages still open in Chrome. The first time, Chrome asks to open Notion Calendar; tick **Always allow**. The empty tab you opened for Calendar closes once Notion Calendar takes focus; a tab that already had a page keeps it. Toggle it in **Tools → Open Notion Calendar**, visible only when Labs is unlocked. No new permissions.
- **Hide an element:** pick something on a website and remember it. W selects a larger container, S a smaller one, Esc cancels. Restore saved rules in Feed. Rules may need updating when a site changes.
- **Save:** download YouTube, Instagram and X videos to `~/Downloads`. Instagram and X save directly from the extension: Instagram uses your signed-in session to find the post's MP4, X uses its public embed data. YouTube needs the optional local Python, yt-dlp and FFmpeg helper; the popup shows its setup prompt only for YouTube links or when a direct download fails. A video that is already an H.264/AAC MP4 is kept as downloaded; any other format is converted, and if that fails the original is kept. Download only media you have permission to save.
- **Instagram media:** the same small download arrow saves post photos and videos, including individual carousel slides. Videos save as Instagram's own MP4 (video + audio) without the helper. Private or blocked posts fall back to the helper if it is installed. If Instagram blocks the image request, the button offers a retry.
- **Stats:** inspect available Facebook reel dates/views. Some reels do not expose metadata.
- **Instagram stats badge:** open any Instagram post or reel and a small badge at the top right shows its upload date (for example “15 Oct”), views, likes, comments, sends and saves. Hover a number for the exact count; × hides it for that post. Toggle it in **Video Stats → Show stats on Instagram posts** (on by default). **Video Stats → Show date & views** reports the same values. Requires being signed in to Instagram; it reads the same post-info request Instagram’s web app uses, so an Instagram change may break it. Saves (and views on photo posts) come from Insights, so they appear only on your own posts; if Instagram changes that query, saves are omitted. Public counts only otherwise. No new permissions.
- **Instagram grid stats:** on profile grids (Posts, Reels, Tagged and Saved tabs) each tile shows a labeled chip: upload date, then views, likes, comments, sends and saves. Tiles load as they scroll into view, six at a time (a 12-tile row takes about a second), pausing for a minute if Instagram rate-limits. Numbers appear first; on your own profile saves are requested in parallel and fill in right after. Results are kept for 10 minutes in the tab's session storage, so revisiting a profile is instant. Toggle it in **Video Stats → Show stats on profile grids** (on by default). Chips sit on photos, so they use their own dark scrim with white text.
- **The bar during a call (Google Meet and Zoom):** stays for the whole call, in three independent parts. The time opens the recording’s menu: **Stop and delete recording** (asks first), **Record from now** after deleting, and **Hide everything** (⌥⇧H, Alt+Shift+H, which also brings it back). **Ask** and the camera work while the call is recorded. **Live / Freeze / Loop** (Google Meet) work with or without a recording, and the bar turns amber while you are not live. With recording off in Settings the bar does not show.
- **Call screenshots (Google Meet and Zoom):** the camera on the recording bar, or **Take a screenshot** in the popup’s Google Meet panel, saves a picture of the whole call tab as you see it: people, names, the shared screen and the chat, without SuperChrome’s own bar and Call Coach. It is saved right away to `Downloads/SuperChrome/Meet/<date and title>/` and shown in the transcript at that moment. Nothing is taken unless you press it. Works while a call is recorded. Reload call tabs that were open before updating.
- **Call audio:** recordings stay in this browser, under **Calls, Audio**, until you delete the call. While a call goes on its sound is also kept in 30-second parts, for the live text; once the final transcript is ready those copies are deleted, which halves the space a call takes. A call whose transcript needs attention, or whose full recording is not complete, keeps everything.
- **Hearing the others:** Google Meet plays the other people’s voices in different ways depending on the computer and the browser, and can change during a call. SuperChrome records every one of them, connects again by itself when a voice stops arriving, and never records anyone twice. If others talk and nothing reaches the recording, the bar shows **Only you** for as long as that lasts and says what to do. It does not warn while they are just silent or you are alone. The transcript, its file and the **Calls** page say from when to when the others are missing.
- **Call report:** short technical notes of how each call was recorded: browser, sources of sound, how loud each got, what was repaired. No names and nothing that was said. Copy it with **Copy the last call’s report** in the popup’s Google Meet panel, or at the end of a call on the **Calls** page, and send it to whoever helps you. It stays in this browser until you copy it. Calls recorded before 3.60.0 have none.
- **Calls with my AI agents (Google Meet and Zoom):** Call Coach and your own AI (Claude Code, Codex or any that can edit files) work together through one folder on your computer, `private/calls` inside the folder SuperChrome is loaded from. Turn it on in the popup’s Google Meet panel or in **Calls, Settings**, then **Copy the instructions for my AI**.
  - **Before a call** your AI leaves a small file named after the meeting’s link, with a goal, a few questions and one thing to remember. SuperChrome shows it on the page where you join, next to the Join button. During the call your questions come up one at a time, in your own words, when the conversation reaches them, marked **Your question**; one that has not come up after 60% of the planned time shows by itself. The goal steers Call Coach’s own suggestions, and the file decides the kind of call instead of the words in its title. It is read again every minute, so your AI can add a question while you talk.
  - **After the call** the transcript goes to the folder’s `inbox`, with who was there, which of your questions were covered and what everyone promised, for your AI to file. Only calls from the day you turn it on. Deleting a call in SuperChrome also deletes the copy that still waits there.
  - **Right away, if you want:** with an address in the folder’s `webhook.txt` (a T3 Code task that a webhook starts, n8n, Zapier or your own), SuperChrome calls it as soon as a transcript lands, so your AI files it and shows you your tasks while the call is fresh. The instructions you copy ask your AI to set it up. The request only says that a call is ready: neither the transcript nor its title goes out. If nobody answers, **Calls, Settings** says so and the call waits in `inbox`.
  - What Call Coach shows is only for you: it hides while you share your whole screen or a window, and your questions wait until you stop.
  - The files stay on your computer. During the call Call Coach reads the prep together with the transcript, so it goes to the AI it already uses, with your own key. Writing the files needs the local helper (the one for video downloads, no new extension permissions); reading what your AI prepared does not.
- **Freeze or loop my video (Google Meet):** on the recording bar, in the popup’s Google Meet panel or with a shortcut. **Freeze** (⌥⇧F, Alt+Shift+F) shows everyone a still of your current picture right away. **Loop** (⌥⇧L, Alt+Shift+L) records 10 seconds of you while you are still live, then repeats them, backwards and forwards in turn so the repeats do not jump. **Go live** brings your camera back. Your own tile shows what everyone sees; your microphone and shared screen are not changed. The recording stays in the tab’s memory and is gone when you go live or leave. It works whether or not the call is recorded. Reload Meet tabs that were open before updating. No new permissions; not available on Zoom.
- **Films:** block unwanted popups on Cuevana/Cineb by default, other sites opt-in. Tabs you open yourself always stay: Cmd, Ctrl, Shift or middle click on a link, or anything you pick from the right-click menu. A plain click on a link to another site is blocked while protection is on for that site, because popup sites hide their ads there; turn protection off for a site where you want those links.
- **Brave:** automatically reload YouTube once per video per tab when its ad-blocker warning blocks playback. Keeps your ad blocker enabled; playback is not guaranteed. Runs only in Brave.

## Installation

1. [Download the latest release](https://github.com/jdjuan/SuperChrome/releases/latest/download/SuperChrome.zip) and unzip to a permanent folder.
2. Open `chrome://extensions` or `brave://extensions`, enable Developer mode and choose **Load unpacked**. Select `SuperChrome`, the folder containing `manifest.json`.
3. Pin the extension and choose your tools. Instagram and X downloads work right away. Instagram, YouTube and X show a download button over their videos (each can be switched off in SuperChrome). YouTube needs the local helper: open **SuperChrome → YouTube → Copy Prompt** to set it up.

Cloning this repo is also supported: load its `extension` folder. The manifest key preserves extension ID `lfbikaodomamodnmfheahbcbkdkaggai`. A clone alone does not install/register the download helper.

## Updates

When you open the popup, SuperChrome checks the latest public GitHub release, reusing the answer for up to a minute. **Check updates** retries immediately. New versions show **Copy update prompt**, with a pinned release URL and checksum file. The prompt guides an AI through replacing files in place, preserving the extension ID and browser storage. Browsers block AI tools from reloading extensions, so SuperChrome reloads itself: once the new files are on disk, it finishes the update the next time you focus Chrome, switch tabs or load a page. If the popup is opened first, it shows only a **Finish updating** button (an **Open the extensions page** link in the update steps is the last-resort fallback). Refresh open websites afterwards. Updates are not silently installed.

**Tools → Update alerts** (on by default) notices new versions without opening the popup. Every time Chrome starts, opens a new window (on macOS, closing the last window keeps Chrome running) or SuperChrome is updated, it asks GitHub for the latest release; otherwise it reuses that answer for up to an hour, checking when Chrome gets focus or switches tabs. Opening the popup asks again when the answer is over a minute old. When a newer release is out, the toolbar icon shows **NEW** (a recording or transcription badge takes priority) and Chrome sends one notification per version. Because notifications can be blocked (macOS or Chrome settings), SuperChrome also opens its own popup with the update box once per version; if no Chrome window is focused, it does so the next time one is. Clicking the notification or the icon opens the popup with the update box already open. The box opens by itself once per version. Switching the option off clears the badge and notification. No new permissions.

**Update now** (in the update box and on the notification) installs the update in one click through the local helper (`io.jdjuan.local_video`, already used for video downloads; no new extension permissions). The helper asks GitHub for the latest release itself, downloads `SuperChrome.zip`, checks it against `SHA256SUMS.txt`, and checks that the package keeps the same manifest key (extension ID). It finds the extension's folder from the browser's own profile settings (the unpacked path recorded for the calling extension ID). It backs up the folder to `~/.superchrome/backups` (last three kept), copies the files in place with `manifest.json` last, and updates its own `host.py` (keeping its first line). SuperChrome then sees the new manifest and restarts itself (during a recorded call it waits until the call ends and its transcript is made, and during a video download until the download ends, so neither is cut off), and a notification confirms the new version. A folder inside a git checkout is never overwritten: the helper runs `git pull --ff-only` there, and stops if there are uncommitted changes. Without the helper, or with a helper from before 3.50.0, it explains why and **Copy update prompt** remains the way to update; that prompt now also updates the helper, so the next update is one click.

Files replaced while the browser is closed need one more step: Chrome and Brave then open with the new manifest, popup and page scripts but keep running the background they had saved, for good. The background knows the version of its own code (`extension/version.js`) and restarts itself when it is older than the files. Backgrounds from before 3.56.0 cannot do that, so 3.56.1 gave the background file a new name (`extension/service-worker.js`), which makes the browser load the current one the next time it starts. The popup also asks the background for its version and offers **Finish updating** when it is an old one.

The website uses GitHub's permanent latest-release URL, so it does not need a version edit with every release. Released ZIPs include the extension, portable helper source and installation instructions. SHA256SUMS.txt provides an integrity check, not an independent publisher signature.

## Development and releases

```sh
npm ci
npm test
npm run package
npm run helper   # after changing helper/host.py: copies it into the extension
```

Release assets are generated under ignored `work/release/`. Bump `extension/manifest.json`, `extension/version.js` and `package.json` together (a test checks that they match), then push to `main`. GitHub Actions verifies tests and publishes a release for each new manifest version. Never overwrite a published version: make a new one. Keep the manifest key stable.

The test suite covers feed routing/timers, element hiding, light/dark contrast, popup behavior, native messaging, helper setup, and update checks. Real website layouts and actual downloads still require loaded-browser checks.

## Permissions and privacy

Uses `activeTab`, `scripting`, `storage`, `nativeMessaging`, `webNavigation` and `downloads`, plus host access to all sites (`<all_urls>`). Chrome requires that to take a picture of a tab from a button in the page; it is used for call screenshots, only when you press the camera. Website content scripts apply hiding rules and popup protection, which defaults off outside Cuevana/Cineb. Facebook inspection runs when clicked. Save hands Instagram/X MP4 addresses to Chrome's downloads manager (`downloads`), reads X post video variants from X's public embed API (`cdn.syndication.twimg.com`), and passes YouTube URLs to the local helper, which contacts the video provider. Settings stay in browser storage.

The update check sends a standard public API request to GitHub with no credentials, page URLs or browser preferences. GitHub receives normal connection metadata such as your IP address. No extra extension permissions, analytics or SuperChrome hosted backend are used. GitHub's API supports CORS for this request.

Uninstall through the extensions page. Remove the optional native-host registration and helper files separately; keep shared Python/yt-dlp/FFmpeg dependencies if other tools need them.

## Gmail dark mode (3.5)

**Appearance → Gmail: follow system theme** darkens the Gmail inbox, opened messages, menus, and compose/reply windows. It follows system appearance by default, automatically enabling dark colors only while the system is dark, works across Gmail accounts in the browser, and saves its preference locally per browser. Gmail tabs open the Appearance tool automatically. Turning it off restores Gmail’s underlying theme immediately.

Each opened message has a **Show original colors** button outside its content. This restores that message’s original design on a light reading surface; **Use dark colors** switches it back. The choice lasts while that message DOM remains open. Photos and logos are not inverted. Dark message rendering normalizes text/background colors and suppresses CSS background images; original colors restore those designs. Embedded cross-origin Google apps (Calendar, Keep, Contacts, Chat, etc.) and attachment previews are outside the scope of this feature.

`gmail-dark.js` batches DOM changes and maps Gmail’s computed surface/text colors to paired dark colors, without depending on its shell’s generated class names. A few stable Gmail selectors identify message bodies, editors, inbox states and monochrome icons. Site theme changes and newly inserted content are reclassified with our stylesheet temporarily gated off during the same task. All CSS is gated by one root attribute. It does not change Gmail account settings or write styles/controls into editable message content. No Gmail API, network service, or additional permissions are used.

Local tests cover toggles and storage failures, startup/account URLs, dynamic messages, runtime theme changes, original-color controls, message/editor HTML integrity, site isolation and at least 4.5:1 text contrast on all four dark surfaces. Chrome live verification covered the inbox, an opened message, original-color switching, monochrome icons, an untouched compose window and immediate restoration through the popup toggle. SuperChrome was reloaded in Chrome and Brave with its stable extension ID. Gmail or email markup changes may require selector adjustments.

### Gmail message-opening flash (3.5.1)

New and reused Gmail panels are classified directly in the mutation observer’s batch, before the next rendering opportunity. Removing the previous 80 ms timer prevents the initial white conversation container from painting when opening an email. Original-color controls and the off toggle retain their behavior. Regression tests assert that inserted conversation shells, headers and reused surfaces are styled by mutation delivery without waiting for a timer.

## LinkedIn dark mode (3.6)

**Appearance → LinkedIn: follow system theme** darkens LinkedIn independently of Gmail and Feed focus. It follows system appearance by default, updates open tabs automatically when the system changes, and persists its opt-out locally per browser. The feature covers feeds, profiles, notifications, jobs, menus, post/comment composers and messaging. Switching it off immediately restores the site's own theme, including an existing native dark theme; it does not change LinkedIn account preferences.

The content script maps computed surface/text colors instead of relying on LinkedIn's generated layout classes. It handles new content during mutation delivery before paint, preserves photos, banners and colored logo artwork, and styles editors through CSS without adding attributes or formatting to their contents. LinkedIn's open `#interop-outlet` shadow root receives a small separately scoped stylesheet and observer for embedded messaging. Same-origin LinkedIn frames are included; third-party ads and external embedded documents are outside this scope. Existing focus and notification overlays refresh their own palettes to match the restored/active page theme.

No permissions were added. Tests cover dynamic panels before paint, SPA routes, same-origin frame URLs, original-theme restoration, independent storage/error rollback, media/editor integrity, messaging shadow content, focus overlay themes under both OS preferences and at least 4.5:1 text contrast. Chrome live verification covered the Feed focus surface, Notifications and immediate restoration of the page and messaging theme gates through the independent popup toggle; generated layout classes and private message content are not stored in the repository.

### System appearance (3.6.2)

Gmail and LinkedIn listen for live system color-scheme changes. Light mode removes the extension’s dark styling and restores the site’s own theme; dark mode reapplies it, including LinkedIn messaging. The Appearance switches enable or disable this automatic behavior. No account theme preferences or extension permissions change.

### Popup controls (3.7.1)

Films lists protected websites, including Cuevana domains and cineb.st by default. Add or stop protection for the active hostname using a named action, remove entries from the list, or pause protection globally without losing the list. Default-family removals persist; adding an individual domain back protects that domain. Changes synchronize between open popup views. Existing explicit hostname exceptions are retained.

Feed uses compact website cards. YouTube has an on/off switch and visible Simple/Custom buttons; the custom choices describe the Home feed, Shorts shelves/shortcuts and related-video sidebar. Disabling YouTube collapses its options without losing saved custom choices. Colors use the existing paired light/dark palettes.

### Compact Feed (3.7.2)

Replaced website cards with plain checkbox rows. YouTube’s settings are behind a collapsed Customize disclosure; All three and Choose retain the existing saved modes and individual choices. Removed repeated descriptions and icons.

### LinkedIn responsiveness and startup (3.7.3)

Dark-mode classification now reads computed colors before writing classification attributes, processes at most 200 elements per task, and coalesces mutation bursts. This avoids alternating style invalidation and computed-style reads for every element in a large LinkedIn update. A dark baseline covers semantic page panels while queued classification finishes; startup backgrounds follow system appearance while settings load. Detailed classification runs after yielding, rather than blocking mutation delivery. Ancestor filtering avoids pairwise comparisons of all changed roots.

LinkedIn's `#interop-outlet` shadow attachment now emits a synchronous notification from the existing main-world guard. Feed focus installs its scoped hiding rules at attachment, before LinkedIn populates the root, while retaining the existing host cover and repair observer. No permissions or account preferences change.

Chrome was found running the older 3.7.0 scripts until the unpacked extension was explicitly reloaded. The hung LinkedIn tab reported `RESULT_CODE_HUNG`. After reloading 3.7.3 with the same extension ID, Feed rendered dark with posts hidden and Notifications loaded dark and remained interactive. This establishes recovery in the tested session, not a controlled attribution of every prior hang or a guarantee against future LinkedIn layout changes. Tests cover synchronous shadow-rule installation and bounded, coalesced read/write batches in addition to existing routing, theme, editor and media checks.

### LinkedIn scroll processing (3.7.4)

The 3.7.3 batching change still switched the page-wide dark gate off and on for every batch. Local Chrome diagnostics measured a 286.7 ms batch on a profile with roughly 3,400 document elements, so a successful navigation check did not establish smooth scrolling.

Classification now temporarily excludes only the elements in a 50-element batch from our color rules. The page-wide gate stays enabled. Class and paint attribute changes reclassify only the changed element; inserted subtrees still receive classification. Inline changes to layout properties such as transform and height do not schedule dark-mode work. Changes to colors and custom properties remain tracked. Existing restoration, editor/media integrity, frame/shadow rules and theme preferences remain in place.

For local timing inspection, load a LinkedIn test URL with the exact fragment `#superchrome-performance`. Only that document exposes cumulative batch count, total milliseconds and maximum batch duration in its root `data-sc-perf` attribute. These timings contain no content, are never sent or persisted, and are disabled on ordinary pages. Refresh existing tabs after reloading the unpacked extension: an extension reload does not replace scripts already running in those documents.

The full local suite passes, including regressions for zero work on scroll transforms, a one-element read for a class change on a parent with 650 descendants, and no page-wide theme gate mutations during classification. After the unpacked-extension reload, Juan confirmed that scrolling works much better. This is user-observed improvement; no controlled before/after frame-time comparison was completed. Browser automation rejected access to the extensions page, so Juan performed the reload.

### Gmail scroll processing (3.7.5)

Gmail now uses the same local sampling approach as LinkedIn 3.7.4: its page-wide dark theme stays active during classification, DOM changes coalesce into scheduled batches of at most 50 elements, and attribute changes update only the changed element. Inline layout changes such as transforms and heights schedule no classification. Color and custom-property changes remain tracked. Semantic conversation panels receive a CSS baseline while classification catches up.

Computed colors are read before classification attributes are written. Temporary sampling attributes never enter message bodies or editors. Original-color controls remain outside message content, refresh on structural changes, and retain their existing toggle and cleanup behavior. No permissions change. Local regression checks cover large mutation batches, unchanged page-wide theme gates, zero work for layout-only scrolling updates, a one-element read for a parent class update with 650 descendants, original colors, draft/message integrity and theme restoration. After Juan reloaded the extension and Gmail, Chrome verification covered the dark inbox, opening and scrolling a long message, switching to original colors and back to dark, and returning to the inbox. No sampling attributes remained after processing. These interaction checks establish functionality in the tested session; no controlled frame-time benchmark was performed.

### LinkedIn root-URL startup (3.7.6)

Signed-in LinkedIn can paint feed posts at `/` before replacing the address with `/feed/`. Focus previously recognized only `/feed` and `/feed/` and marked startup initialized immediately, which removed the manifest stylesheet's first-paint protection while the root URL was still visible. This reproduced the feed flash in Juan's recording.

Root `/` now receives the same feed hiding rules, including in the legacy preload frame. The startup stylesheet remains active on Home until preferences have resolved and persistent hiding rules have been installed. A separate visibility-ready attribute replaces the unconditional initialized marker. Protected shadow hosts remain covered until their scoped styles are ready. Explicit non-feed destinations open without waiting for settings, while saved breaks and disabled focus restore content once loaded. Storage failure keeps the safe default of hiding Home; a late settings read cannot overwrite a newer preference change. No new permissions or page-wide color recalculations are introduced.

Regression coverage includes pre-script hiding, delayed settings, the exact `/` to `/feed/` sequence without waiting for polling, legacy and modern posts, shadow attachment, preload frames, storage failures/races, saved breaks and non-feed destinations. After Juan reloaded the unpacked extension, a fresh Chrome visit to `https://www.linkedin.com/` reached `/feed/` with posts hidden and the new visibility-ready gate active; the old initialized marker was absent. A screenshot confirmed the dark focus surface. The browser snapshot did not capture every startup frame; the no-gap `/` to `/feed/` behavior is additionally covered by the regression tests.


## Settings clarity (3.8.0)

The wider sidebar names each tool explicitly: Hide Feed, Download Video, Video Stats, Popup Blocker, Brave YouTube and Dark Mode. Panels start with a title and a single short explanation. LinkedIn’s network reaction alert setting lives under Customize; download platforms have labeled icons. Popup Blocker keeps one global checkbox, the current-site action and a removable list of protected sites.

Video Stats reads the open individual video using existing activeTab access, without new permissions or network requests. Facebook retains its matching-video metadata inspection and optional Watch link. YouTube reads page date/view metadata; Instagram reads matching VideoObject structured data when available; X reads the matching post timestamp and public view link when present. Matching structured video metadata is also supported on YouTube and X. Missing fields are reported explicitly. This does not provide private creator analytics, and availability depends on each page.

## Fireball branding (3.8.1)

The toolbar, extensions list and popup use the approved Chrome-inspired Fireball logo. Transparent PNG icons are supplied at 16, 32, 48 and 128 pixels, with a 512-pixel source retained in `extension/icons/fireball-source.png`. No permissions or manifest key changes. Verified the complete local test suite, release packaging and the reloaded Chrome extension at its stable ID.

### Larger toolbar mark (3.8.2)

Toolbar-only PNGs remove the source artwork's transparent margins, increasing the visible mark by approximately 18% within Chrome's fixed icon slot. The popup and extension-management artwork retain their existing padding. The full local test suite and release packaging pass. Chrome reload remains manual because concurrent browser interaction interrupted UI verification.

### Instagram download feedback (3.8.4)

The on-video arrow stays busy until the helper finishes. An adjacent status shows download progress, MP4 preparation, completion in Downloads, or the actual error with a retry instruction. A checkmark means the helper confirmed completion. Status follows Instagram replacing the player element. No permissions were added.

### Carousel downloads (3.8.5)

The Instagram on-video arrow saves only the visible carousel slide, including virtualized slides. The helper checks carousel metadata before selecting an entry. If a mixed carousel cannot be matched safely, it reports an error instead of downloading other slides. Popup URL downloads can still produce multiple entries; every output now receives compatible MP4 conversion. No permissions were added.

### Video shortcut controls (3.8.7)

Added a Video Shortcuts sidebar panel and persistent five-second rewind switch that updates open players. The previous version only injected into top-level YouTube pages; embedded players now receive the shortcut, including youtube-nocookie embeds. Netflix uses its managed seek API when available, with a standard media fallback. Local regression tests cover settings changes and embedded URLs. Live playback verification remains pending.

## License

[MIT](LICENSE)

## Direct Instagram and X downloads (3.13)

Instagram and X videos no longer need the local helper. The Instagram ↓ button resolves the post's MP4 through the same post-info request Instagram's web app uses (signed-in session required) and saves it with Chrome's downloads manager; popup Instagram links resolve through an open Instagram tab. X links in the popup read the best MP4 variant from X's public embed API. Only `*.cdninstagram.com`, `*.fbcdn.net` and `video.twimg.com` media addresses are accepted. If a direct download fails, SuperChrome falls back to the helper when installed, otherwise it explains the failure and opens the helper setup. New permissions: `downloads` (save files without loading them into memory) and host access to `cdn.syndication.twimg.com` (X's embed API does not allow extension origins via CORS).

The helper no longer crashes with `[Errno 63] File name too long` when yt-dlp prints a long error on macOS's built-in Python 3.9. Its health check now runs `yt-dlp --version`, and a macOS-blocked standalone `yt-dlp_macos` (`library load disallowed by system policy`) is reported with reinstall instructions. The setup prompt now requires Homebrew or pip yt-dlp on macOS. The Instagram API lookup was verified live in Chrome (720×1280 MP4 with video and audio tracks); the full loaded-extension download flow was not exercised before release because browser automation cannot reload the unpacked extension.

### Meta Ad Library

The **Meta Ad Library** popup option enables compact research rows on English-language Meta Ad Library cards. The prominent badge is days since Meta’s start date, recalculated from that date without a network request, and colored from red (new) to green (long running): red sprout under 30 days, amber trend from 30, light green flame from 90 and green flame from 180. An inactive ad keeps its color with a pause icon; its start date does not establish continuous active time. A green ×N pill shows Meta’s explicit creative-and-text reuse count, while an amber Low reach pill marks low impressions. Every pill owns its colors with at least 5.7:1 text contrast in light and dark themes. Multiple versions do not count as reuse. Original metadata is collapsed behind an accessible chevron; ad copy and media remain visible. Inactive ads that show a start–end range use that range as their run length.

A sticky **filter bar** (its own popup toggle) sits above the results, below Meta's stacked sticky header. It sorts by Meta order, longest running (days actually run) or most reused; filters by days running, format (video when the card has a `<video>`, carousel when it has two or more creative images besides the advertiser avatar, image otherwise), active only and winners only; and shows loaded/total counts (Meta's "~N" or ">N results" text), median days running and winners. **Load all results** scrolls until no new ads appear for five rounds or 2,000 ads, and can be stopped. Ordering uses CSS `order` and filtering inline `display:none` on the grid items only, so Meta's React-managed nodes are never moved; Meta's server ignores ascending sort directions. The choice persists; turning the bar off resets filters.

**Winners** are active, not low reach, and running 180+ days (or 90+ days with reused creative). Their SuperChrome row turns light green (dark green on dark pages) with a solid green ★ Winner tag, and the card gets a faint green outline. The outline is box-shadow only: positioning the card would paint it above Meta's sticky header.

Smoothness: new cards are processed in the next animation frame, before paint, so rows, filters and frames never flash; back-to-back scans are spaced 80 ms apart. Each button is classified once (a WeakSet) instead of every button being compared with every ad on each scan, and unchanged rows skip re-rendering. On Juan's 30X advertiser page (184 ads) this cut total main-thread time while scrolling from about 4.7 s to 3.1 s, including Meta's own work. When sorted, cards keep their position while you read; newly loaded ads queue at the end behind a **↻ Sort N new** button, and sorting resumes automatically at the top or after Load all. Per advertiser page or search (21 days, 200 entries) the bar remembers the loaded count and winners from the last visit. This is a research signal, not proof of profit.

Audience cues reflect **targeting**, not delivery. Eligible EU details load automatically through a temporary inactive tab, one at a time, because Meta blocks framing. The tab closes after a result or a 25-second timeout. Successful results persist in extension storage for 21 days (up to 500 ads); missing data is never inferred from the country search filter. Age and gender, country-level included targets, and their flags are supported. Region/city targets and localized labels are not inferred. Audience pills (flags, age, gender) appear only when data exists; missing or loading data shows nothing rather than placeholders. No new permissions or external services are used. Refresh Ad Library after updating.

## Instagram Audio (3.22.0)

The **Instagram Audio** sidebar option automatically unmutes visible playing Instagram videos and is enabled by default. It uses Instagram’s own audio control when available to keep its sound preference in sync. A manual mute stays in place for the current player/source; new videos start with sound. The switch saves locally and applies to open Instagram tabs. Offscreen and paused players are left alone, and no permissions were added. Refresh Instagram after updating. Chrome requires a page interaction before audible autoplay; a fresh direct visit keeps playing muted until the first click.

Verified the full local suite, including source changes, dynamic players, manual mute, paused/offscreen videos, first-interaction gating and persistent settings. Reloaded the unpacked extension in Chrome with its stable ID; opening a reel from a profile showed Audio playing and Instagram’s volume at 100. The popup uses the existing light/dark theme colors.
