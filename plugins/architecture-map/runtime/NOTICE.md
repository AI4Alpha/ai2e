# Archify runtime

This local runtime uses Archify v3.2.0, commit
`208acba8d412335185b2056fedf54b3405df43fb`, under the MIT license.
The archive includes the upstream license and notices, and the embedded
JetBrains Mono font's OFL license. Source: https://github.com/tt-a1i/archify/tree/v3.2.0.

Workbench modifications remove the generated third-party brand artwork and
reject brand-mark requests before any capture. A bounded `Archify.view.restore`
interface restores this editor's zoom/pan without replacing the camera engine.
Companion JSON schemas omit HTTP `$id` values so native validation resolves
their relative references from the local bundle.
The first-party sandbox bridge in `lib/frame.js` uses that existing restore API for
conservative initial fitting from rendered node/edge bounds and captures camera state
on actual DOM input events. It does not modify the archived engine. Its exact script
digest is computed into the CSP and pinned by `test/render.test.mjs`; no script, network,
frame, or source-path permissions are added.

The renderer and viewer engine are otherwise unchanged. `sources.json` records the original source subset;
`pin.cjs` records the modified artifact and every installed file digest, and
the two fixed executable template script hashes used by the Webview CSP.

Reproduce from a local copy of that exact source revision:

```sh
python3 desktop/code-oss/build/architect-package.py /path/to/pinned/archify
```

The normal native media build extracts only the checked-in, digest-verified
archive. No package manager, service, network download or global installation
is required. This is a diagram renderer, not a scanner or workflow executor.
