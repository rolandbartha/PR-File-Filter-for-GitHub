# PR File Filter for GitHub

A Chrome extension that hides noisy files and folders on GitHub pull request pages (diffs and the file tree). `*.spec.ts` is filtered by default, and you can add your own filters.

## Install (unpacked)

1. Clone or download this repo.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Open a GitHub pull request. Filtered files disappear; a pill at the bottom right shows how many are hidden (click to show them temporarily).

## Filters

Click the extension icon to add, toggle or remove filters.

| Pattern | Matches |
| --- | --- |
| `*.snap` | file name anywhere (no `/` in pattern) |
| `src/**/*.test.ts` | path glob; `*` stays within a folder, `**` crosses folders |
| `package-lock.json` | no wildcard: substring of the path |
| `__mocks__/` | trailing `/`: a folder and everything inside it |

Settings sync through your Chrome account.

## Known limitations

GitHub changes its diff markup often. Hiding diff panels relies on the file tree sidebar being visible. If a filtered file still shows, open an issue with the HTML of its container.
