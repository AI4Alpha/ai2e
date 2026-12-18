# Fixed upstream presentation verification

This is an isolated development patch for exactly DSH 0.2.2-rc.3, not an installed Host patch entry. Do not apply it through the approval-only stager or enable HOST_PATCHES. Installation requires a separate atomic two-package guard.

From the repository root, run:


default fixture reconstruction, archive integrity, MIT license hash, all before/after hashes, patch application, runtime syntax and six method contracts:

    node plugins/workbench-patches/maintenance/presentation-verify.mjs

Requires Node.js with fetch, tar, patch and public npm registry access. Creates only a fresh owned temporary directory and removes it in finally. Does not need the ignored investigation copy, global DSH modules, credentials or boot logs.

Offline: supply PRESENTATION_ARCHIVE_DIR pointing to a directory containing dsh-api-remotes.tgz and dsh-api-gateway.tgz. These must be the exact public archives named in presentation-upstream-source.json; SHA512 checks remain mandatory.

The standard test/presentation-verification.test.mjs is covered by npm test. Its metadata check always runs. Its archive reconstruction is explicitly skipped unless PRESENTATION_VERIFY=1, avoiding hidden network access during ordinary npm test. To run it through the standard test entry:

    PRESENTATION_VERIFY=1 node --test plugins/workbench-patches/test/presentation-verification.test.mjs

The lower-level maintenance/presentation-upstream.test.mjs requires PRESENTATION_SOURCE_ROOT containing the patched isolated package layout. Prefer presentation-verify.mjs, which supplies that variable automatically. Do not point it at an installed Host.

Contracts execute extracted actual patched gateway/remotes/projector functions with controlled Context/JSON helpers. They are not full Host loading or browser E2E. Source, distributed JS and declarations are targeted maintenance edits with interface consistency checks, not compiler-rebuilt artifacts. Upstream source maps remain unchanged and must not be used to locate patched positions. No fsync guarantee is made.
