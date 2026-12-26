# Weekly feed-blocker, Instagram sound and download button check

Social sites redesign their pages without notice, which can silently break SuperChrome's
feed blockers, Instagram's auto-unmute and the download buttons. This check runs weekly as a T3 scheduled task
("SuperChrome weekly feed check"). It can also be run by hand.

## How a page reports its health

`extension/feed-watch.js` runs on X, Instagram, LinkedIn and YouTube. While a site's blocker
says Home is hidden, it sets `data-superchrome-feed-health` on `<html>`:

- `checking`: the first 5 seconds on Home.
- `ok`: the blocker is hiding the feed by itself.
- `fallback`: posts stayed visible for 2 seconds, so feed-watch hid them with its backup rule.
  The site changed its page and its focus script needs updating. The popup shows a warning.
- absent: the blocker is off for that site, or the page is not Home.

## Steps

Use Claude in Chrome (Juan's Chrome, already signed in, SuperChrome installed). Open one new tab
and visit each page in turn.

**If Chrome is not open or Claude in Chrome does not respond** (tools missing, no connected
browser, or errors after two attempts), do not skip the check. Delegate the whole check to a
Codex agent through T3 `delegate_task`: call `orchestrator_capabilities` first and pick Codex's
highest-quality model. Pass it this file's path and tell it to open Juan's Chrome itself (for
example `open -a "Google Chrome"`, or its computer-control tools), then follow these steps with
its own browser tools. Include its per-site results in the final report and say the check ran
through Codex.

| Site | URL | Focus script |
| --- | --- | --- |
| X | https://x.com/home | `extension/x-focus.js` |
| Instagram | https://www.instagram.com/ | `extension/instagram-focus.js` |
| LinkedIn | https://www.linkedin.com/feed/ | `extension/linkedin-focus.js` |
| YouTube | https://www.youtube.com/ | `extension/youtube-focus.js` |

On each page, wait about 10 seconds, then run in the page:

```js
({health: document.documentElement.dataset.superchromeFeedHealth,
  backupHidden: document.querySelectorAll('[data-superchrome-feed-fallback]').length,
  crashed: /Something went wrong/.test(document.body.innerText)})
```

Take a small screenshot as well. A page passes when `health` is `ok`, nothing is hidden by the
backup rule, the page did not crash, and the screenshot shows no feed posts. For X, Instagram and
LinkedIn, it also shows the "You have better things to do." message.

If `health` is absent, the blocker may be switched off in the popup. Report it as skipped and do
not change settings. If the site shows a login page, report it and skip it.

## Instagram sound (auto-unmute)

`extension/instagram-audio.js` unmutes Instagram's real players (the ones with Instagram's own
"Audio is muted" button: reels, posts, stories) and leaves previews silent. It reports on `<html>`
as `data-superchrome-audio-health`:

- `ok`: a player was unmuted and still had its sound a moment later.
- `needs-click`: Chrome waits for a first click or key on the page before any sound. Not a failure.
- `failing`: Instagram changed its player. A big player on a reel, post or story page had no audio
  button SuperChrome knows (`reason: no-button`), or went silent again by itself (`muted-again`).
  It is saved as `instagramAudioHealth` and the popup shows a warning.
- absent: auto-unmute is off in the popup (report it as skipped; do not change settings), or no
  player played yet.

Steps, in the same tab:

1. Open https://www.instagram.com/reels/ and click once on an empty area of the page, not the video
   (Chrome needs one click before sound). Wait about 5 seconds, then run:

   ```js
   ({audio: document.documentElement.dataset.superchromeAudioHealth,
     withSound: [...document.querySelectorAll('video')].filter(v => !v.paused && !v.muted).length,
     button: [...document.querySelectorAll('svg[aria-label="Audio is muted"], svg[aria-label="Audio is playing"]')].length > 0})
   ```

   It passes when `audio` is `ok`, `withSound` is 1 and `button` is true.
2. Press the Down arrow key for the next reel, wait 3 seconds and run it again: still `ok` and 1.
3. Open https://www.instagram.com/explore/ and wait 5 seconds: `withSound` must be 0 (previews stay
   silent). Click one video tile; after 3 seconds `withSound` must be exactly 1 (only the opened reel,
   never the preview under it).

Never open someone's story for this check: Instagram tells them you viewed it.

When it fails: compare Instagram's player with what `instagram-audio.js` expects (the audio button's
`aria-label`, one video per player), update it and `tests/instagram-audio.cjs`, then continue with
step 2 below.

## Download buttons

`extension/video-download.js` (YouTube and X) and `extension/instagram-images.js` (Instagram) put a
download button in each site's own row of actions, after Share. In the same tab, open:

| Site | URL |
| --- | --- |
| YouTube | https://www.youtube.com/watch?v=rC3vfLjbRz0 |
| X, list | https://x.com/search?q=from%3ANASA%20filter%3Anative_video&f=live |
| X, open post | the first post of that list (click its date) |
| Instagram | https://www.instagram.com/reels/ |

On each page, wait about 8 seconds, then run:

```js
({videos: document.querySelectorAll('article video').length, // X only
  buttons: [...document.querySelectorAll('[data-superchrome$="download-inline"]')].map(host => {
    const slot = host.getBoundingClientRect(), button = host.shadowRoot.querySelector('button')?.getBoundingClientRect();
    let row = host.parentElement;
    while (row && !/auto|scroll/.test(getComputedStyle(row).overflowX)) row = row.parentElement;
    return {inPlace: !!button && button.width > 0 && Math.abs(button.left - slot.left) < 2 && Math.abs(button.top - slot.top) < 2,
      scrollbar: !!row && row !== document.body && row !== document.documentElement && row.scrollWidth > row.clientWidth + 1};
  })})
```

A page passes when it has at least one button (on X, as many as `videos`), every `inPlace` is true and
every `scrollbar` is false. Take a small screenshot too: the button is visible, and the row has no gap
or horizontal bar.

On YouTube, also check a row that loads late, which is when the button once ended up out of sight:
run this, then the check above again.

```js
const row = [...document.querySelectorAll('ytd-watch-metadata #top-level-buttons-computed')].find(el => el.offsetParent);
row.id = 'late'; await new Promise(r => setTimeout(r, 2500));
row.id = 'top-level-buttons-computed'; await new Promise(r => setTimeout(r, 2500));
```

Do not click the buttons: that downloads the video. No button on a site can also mean its switch is off
in the popup; if its row still matches `youtubeAnchor`, `xAnchor` or Instagram's Share icon, report it as
skipped and do not change settings.

## When a site fails

1. Inspect the live page structure and update that site's focus script so the main rule hides the
   feed again. Do not insert nodes into a React-managed tree; see the X fix in 3.32.4.
2. Update its test (`tests/<site>*.cjs`) with the new layout, and broaden `feed-watch.js` markers if
   the backup rule also missed posts. Run `npm test`.
3. Bump the version in `extension/manifest.json` and `package.json`. Visit any page so the
   extension reloads itself, then check the site again in Chrome, in light and dark mode.
4. Commit and push to `main` (see `AGENTS.md`).

Finish with a short report: one line per site, one for Instagram sound and one for the download buttons
(pass, fixed, skipped or failed, with the reason).
Close the tab you opened.
