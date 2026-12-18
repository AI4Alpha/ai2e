# Fixed upstream approval request patch

This patch targets only `@deepseek-ai/dsh-user-approval@0.2.2-rc.3`. The pinned archive and all original member hashes are defined in `dsh-user-approval-source.json`; `approval-upstream-source.json` records patch and result hashes. The upstream MIT license is retained unchanged.

## Reproduce without an installed Host

From this plugin directory run:

```sh
node maintenance/approval-upstream-verify.mjs
```

The verifier downloads only the pinned archive, checks SHA-256, SHA-512 integrity, every original member, package identity and license; reconstructs a fresh owned temporary directory; applies the maintained patch; checks all result hashes and JavaScript syntax; and executes the actual patched request function using isolated public Host mocks. Its temporary directory is removed in `finally`. Network/archive failures are errors, never successes. For offline replay provide an explicit archive:

```sh
APPROVAL_UPSTREAM_ARCHIVE=/absolute/path/to/pinned.tgz node maintenance/approval-upstream-verify.mjs
```

The ordinary test suite does not use ignored local copies or fetch the network. It visibly skips this integration test unless `APPROVAL_UPSTREAM_JS` explicitly selects a reconstructed patched fixture. The verifier supplies that opt-in after validating the fixture.

## Host contract and limitations

A trusted bootstrap must call `approval.configureHostPorts({ bindApprovalPresentation, timeoutMs })` before registering trusted adapters through `registerExternalAnswerer({ matches, open, verify })`. The binding signature is `bindApprovalPresentation(originalRequest, onHandle): unbind`; `onHandle(close)` supplies the real pending presentation close hook. No field or capability is attached to the original request, and its signal is not replaced. Missing ports or handles do not start an external channel. The setter is implemented but **not wired to a real bootstrap** here. Registration is Host-only, not a tool or an authentication mechanism.

The patch adds `lib/approval-channel.mjs`, a byte copy of the existing maintained arbitration primitive. Its metadata records the original file as absent (`sha256: null`) and the exact result hash. **The existing stager does not support this added member; this patch is not installable through it.** This work does not modify that stager, apply logic, existing hash registries, installed ASAR or CLI.

Source and Host declarations are manually mapped; no upstream compiler/typecheck or source-map regeneration is claimed. Existing map positions are stale for patched code. The fixed session source confirms that synchronous `Session.append(type,data)` returns the committed `SessionEvent`; the request adapter extracts matching type, ID and outcome from that returned event.

The request tests cover native/external first winner, abort, timeout, unregister, append throw, mismatched receipt, missing port/handle, late handle after native completion, and never policy. These are isolated actual-request integration tests, **not real gateway/Linear E2E**. No installation, reload, commit, push, Linear mutation or review action is performed by the verifier.
