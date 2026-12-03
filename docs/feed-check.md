# Weekly feed-blocker check

Social sites redesign their pages without notice, which can silently break SuperChrome's
feed blockers. This check runs weekly as a T3 scheduled task ("SuperChrome weekly feed check").
It can also be run by hand.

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

## When a site fails

1. Inspect the live page structure and update that site's focus script so the main rule hides the
   feed again. Do not insert nodes into a React-managed tree; see the X fix in 3.32.4.
2. Update its test (`tests/<site>*.cjs`) with the new layout, and broaden `feed-watch.js` markers if
   the backup rule also missed posts. Run `npm test`.
3. Bump the version in `extension/manifest.json` and `package.json`. Visit any page so the
   extension reloads itself, then check the site again in Chrome, in light and dark mode.
4. Commit and push to `main` (see `AGENTS.md`).

Finish with a short report: one line per site (pass, fixed, skipped or failed, with the reason).
Close the tab you opened.
