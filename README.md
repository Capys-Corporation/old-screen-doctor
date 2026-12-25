# old-screen-doctor

**Your website works on your computer. On the TV in the lounge the screen stays black, and there is no way to see why.**

old-screen-doctor opens your page in the same Chromium version that an old TV was sold with, and tells you which file and line it could not read. Then it translates your files and looks again. When the translated page draws, it says the cause is proved. When it does not, it says that too.

![Two TVs with the same page: black as it is, and drawn once the script was translated](docs/before-after.jpg)

```text
$ npx github:Capys-Corporation/old-screen-doctor#v0.1.0 check examples/bakery --screen "Samsung 2019"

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
| **Styles that are ignored** | `clamp()`, `inset`, `@layer`, `:has()`, and space between items in a flex row. Only styles that touch something on your page, and only when no other rule gives an older value. Finishing touches are kept in one line. |
| **The trap with variables** | `padding: 40px; padding: var(--x)`, where `--x` holds a `clamp()`. The old value does **not** save you, because the browser finds out too late. |
| **Small text** | Text under 20 pixels at 1920x1080, the smallest size in LG's guide for TVs. |

## Use it

You need Linux on a 64-bit Intel or AMD computer and [Node.js](https://nodejs.org) 22.15 or newer. On Windows use [WSL](https://learn.microsoft.com/windows/wsl/install). On first use it downloads the old browser, about 100 MB (165 MB for the newest one), and checks its fingerprint before opening it. If you keep your own copies, set `OLD_SCREEN_DOCTOR_MIRROR` to their address.

### On the command line

```sh
npx github:Capys-Corporation/old-screen-doctor#v0.1.0 check ./dist
npx github:Capys-Corporation/old-screen-doctor#v0.1.0 check https://your-site.example --screen "LG 2021" --report report
```

`--report` writes [a page with the pictures and every finding](docs/report.jpg). `--help` shows the rest. The exit code is 0 when nothing is likely wrong, 1 when something is, and 2 when it could not check, for example because part of the page did not arrive.

### In a GitHub workflow

```yaml
jobs:
  old-tv:
    runs-on: ubuntu-24.04
    permissions: { contents: read }
    steps:
      - uses: actions/checkout@v7
        with: { persist-credentials: false }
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
    "old-screen-doctor": { "command": "npx", "args": ["-y", "github:Capys-Corporation/old-screen-doctor#v0.1.0", "mcp"] }
  }
}
```

It has three tools: `check_page`, `check_script` (instant, no browser needed) and `list_screens`. It opens public pages, folders and `localhost`. Other addresses on your own network are refused, unless you set `OLD_SCREEN_DOCTOR_ALLOW_PRIVATE=1` for it.

## What it found on our own sites

On 25 December 2026 it opened eleven of our own websites as a 2019 TV would. **One stayed completely blank**, and with translated files it drew. Five more drew, but had scripts that did not run or stopped halfway, and on two of those we saw parts missing. Five had nothing likely wrong.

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

An old browser has known security holes, so **only open pages that you own, or that the owner lets you test, and that you trust**. This is what protects you, and where it stops:

- **The old browser has no network.** Linux gives it a box of its own without any connection, and it also keeps its own sandbox. A separate part of this tool fetches the files and hands them over. Only the browser's filter for system calls is off in the versions before 100, because that filter stops them on today's Linux. The box is about the network only: a serious hole in an old browser could still reach the files of the person who runs it.
- **A page cannot use this tool to look around in your network.** A public page gets no private addresses, also not after a redirect. When you test a folder or a local address, only that one site may be private. If your page needs a second one, name it: `--also-allow http://localhost:3000`. Behind a proxy it is the proxy that looks names up, so there the proxy has the last word.
- **It only reads.** Requests that send data, such as a form, are stopped and mentioned in the answer.
- **Every downloaded browser must match the fingerprint** in [`src/engines.js`](src/engines.js) before it is opened. After that it stays in `~/.cache/old-screen-doctor`, where only you can change it.
- **The second look is not your real page.** Its scripts were translated, so the page's own rules about which scripts may run are switched off for that look.

Ubuntu 23.10 and newer refuse that box to downloaded programs. You then get a message and two choices:

1. Allow it on this computer until the next restart, for all programs: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`
2. Run with `--no-sandbox`, for your own pages only. Then none of the first point holds: a hostile page could send network packets by itself, and a hole in the old browser would reach your files.

The Action uses the first way on GitHub's own machines, which are thrown away after the job. On your own runner it changes nothing. Give it a job of its own, not the one that puts your site online.

With version 63 the browser listens on a port of your computer while a check runs, and other people who are signed in to the same computer could use it. Do not run it on a computer you share. Newer versions have no such port.

Found a hole? Please write to support@capyscorporation.co.za with "Security" in the subject.

## Missing libraries

GitHub's `ubuntu-24.04` has everything. On a bare server you may need:

```sh
sudo apt install xz-utils libnss3 libxss1 libasound2t64 libgtk-3-0t64 libxtst6 libgbm1
```

## Good to know next to it

[tizen-sim](https://github.com/lucaskfp/tizen-sim) runs packaged Samsung TV apps in old engines. For looking at a page yourself on a real old browser, use a paid device service.

## Licence

[MIT](LICENSE), made by [Capys Corporation](https://capyscorporation.co.za) in South Africa. The parts it uses are in [THIRD-PARTY.md](THIRD-PARTY.md). Questions: support@capyscorporation.co.za
