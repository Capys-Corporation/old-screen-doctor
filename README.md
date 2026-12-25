# old-screen-doctor

**Your website works on your computer. On the TV in the lounge the screen stays black, and there is no way to see why.**

old-screen-doctor opens your page in the same Chromium version that an old TV was sold with, and tells you which file and line it could not read. Then it translates your files and looks again. When the translated page draws, it says the cause is proved. When it does not, it says that too.

![Two TVs with the same page: black as it is, and drawn once the script was translated](docs/before-after.jpg)

```text
$ npx github:Capys-Corporation/old-screen-doctor check examples/bakery --screen "Samsung 2019"

The screen stays blank, and the cause is proved.
Proof: with translated scripts, the page draws and the script fault is gone, in the same browser.

LIKELY WRONG  /menu.js cannot be read, so none of it runs
  It uses optional chaining (?.) (new in Chrome 80).
  at  /menu.js:12:64
      …st row = (item) => `<li><span>${item.name}</span>${item.oven?.hot ? '<span class="hot">…
  fix Set the target of your build tool to chrome63 (for example Vite "build.target", esbuild
      "--target", Babel "targets") and check that it also translates the packages in
      node_modules.
```

It is free, needs no account, uses no AI service, and sends us nothing.

## What it finds

| | Examples |
|---|---|
| **A blank screen, and why** | One `?.` in one file is enough: an old engine then refuses the whole file. |
| **Missing parts of the language** | `Array.at`, `Object.fromEntries`, `globalThis`, `ResizeObserver`. A build target does not add these. |
| **Styles that are ignored** | `clamp()`, `inset`, `@layer`, `:has()`, and space between items in a flex row. Only styles that touch something on your page, and only when no older value stands next to them. Finishing touches are kept in one line. |
| **The trap with variables** | `padding: 40px; padding: var(--x)`, where `--x` holds a `clamp()`. The old value does **not** save you, because the browser finds out too late. |
| **Small text** | Text under 20 pixels at 1920x1080, the smallest size in LG's guide for TVs. |

## Use it

You need Linux on a 64-bit Intel or AMD computer and [Node.js](https://nodejs.org) 22.15 or newer. On Windows use [WSL](https://learn.microsoft.com/windows/wsl/install). On first use it downloads the old browser, about 100 MB (165 MB for the newest one), and checks its fingerprint before opening it. If you keep your own copies, set `OLD_SCREEN_DOCTOR_MIRROR` to their address.

### On the command line

```sh
npx github:Capys-Corporation/old-screen-doctor check ./dist
npx github:Capys-Corporation/old-screen-doctor check https://your-site.example --screen "LG 2021" --report report
```

`--report` writes [a page with the pictures and every finding](docs/report.jpg). `--help` shows the rest. The exit code is 0 when nothing is likely wrong, 1 when something is, and 2 when it could not check, for example because part of the page did not arrive.

### In a GitHub workflow

```yaml
jobs:
  old-tv:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
      - run: npm ci && npm run build
      - uses: Capys-Corporation/old-screen-doctor@v0.1.0
        with:
          target: dist
          screen: Samsung 2019
```

The answer appears on the page of the run, and the report with pictures is kept for 14 days. GitHub stores that report, and in a public project other people can open it. Set `report-name: ''` to keep none.

### With an AI assistant

It is also an [MCP](https://modelcontextprotocol.io) server, so an assistant can look at an old TV by itself, fix the build and look again.

```json
{
  "mcpServers": {
    "old-screen-doctor": { "command": "npx", "args": ["-y", "github:Capys-Corporation/old-screen-doctor", "mcp"] }
  }
}
```

It has three tools: `check_page`, `check_script` (instant, no browser needed) and `list_screens`.

## Which TVs

A TV keeps the browser engine it was sold with, so a 2019 TV still has a browser from 2017.

| Engine | Version the maker lists for |
|---|---|
| Chromium 63 | Samsung 2019 |
| Chromium 69 | Samsung 2020 |
| Chromium 79 | LG 2021 |
| Chromium 87 | LG 2022 |
| Chromium 108 | Samsung 2024, LG 2024 |

For the years between, it uses the next older engine and says so. The years come from [Samsung](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html) and [LG](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine).

Samsung, LG, Google, Chrome, Chromium and Ubuntu are names of their owners. We use them only to say which browser version a TV has and where files come from. This project is not connected to, approved by or sponsored by any of them.

## What it does not do

- It is the same **engine**, not the TV. The maker's own changes, small memory, video formats and TV-only functions are not there. A pass means that nothing was found, not that the TV was tested.
- It opens one page. It does not click, sign in, or walk around with the remote control.
- It only reads. Requests that would send something (POST and the like) are stopped and listed.
- "Proved" means: with the files translated, the same page drew in the same browser. So the age of the browser was the cause. It does not prove that every line in the list had a part in it.

## Safety

An old browser has known security holes, so **only open pages that you own, or that the owner lets you test, and that you trust**. We made it as safe as we could:

- The old browser cannot reach the network by itself. A separate part of this tool fetches the files and hands them over. Our tests try direct connections, early lookups, video calls, frames and new windows.
- A public page cannot reach addresses on your own network through it.
- The browser runs in its own safety box (sandbox). Newer Ubuntu versions do not allow that for downloaded browsers; you can then add `--no-sandbox`, for your own pages only. The GitHub Action does this too, because that machine is thrown away afterwards.
- Every downloaded browser must match the fingerprint in [`src/engines.js`](src/engines.js).

## Missing libraries

GitHub's `ubuntu-24.04` has everything. On a bare server you may need:

```sh
sudo apt install xz-utils libnss3 libxss1 libasound2t64 libgtk-3-0t64 libxtst6 libgbm1
```

## Good to know next to it

[tizen-sim](https://github.com/lucaskfp/tizen-sim) runs packaged Samsung TV apps in old engines. For looking at a page yourself on a real old browser, use a paid device service.

## Licence

[MIT](LICENSE), made by [Capys Corporation](https://capyscorporation.co.za) in South Africa. The parts it uses are in [THIRD-PARTY.md](THIRD-PARTY.md). Questions: support@capyscorporation.co.za
