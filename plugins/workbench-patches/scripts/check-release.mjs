// Release gate for the sidebar adapter: every supported DSH version must have its native sidebar script pinned.
// On develop a version may carry `sidebar: null` (supported, not yet pinned); a release may not. Pinning is the review step:
// measure the served script on a real host (runtime.webSidebar.sourceHashes from /api/workbench-patches), verify the adapter
// there, then record the hash in src/web-sidebar-dom.js. Run: npm run check:release
import { unpinnedWebSidebarVersions } from '../src/web-sidebar-dom.js';

const unpinned = unpinnedWebSidebarVersions();
if (unpinned.length) {
  console.error('workbench-patches release check failed: the sidebar script is not pinned for DSH ' + unpinned.join(', ')
    + '. Measure it on a real host, verify the adapter there, then add the SHA-256 to WEB_SOURCE_PROFILES (src/web-sidebar-dom.js).');
  process.exit(1);
}
console.log('workbench-patches release check ok');
