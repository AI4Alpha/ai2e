// The one table of tab order for everything Workbench shows next to the conversation. Own plugins inline it at build time
// (/*@@MODULE ../ui-kit/src/tab-order.js as TabOrderKit@@*/); the third-party patches in workbench-patches/maintenance carry the
// same numbers and workbench-patches/scripts/check.mjs fails when a patch disagrees with this table.
// ES module without imports; only `export const` so the build can inline it.
//
// conversation: the tabs above a conversation (the `conversation.view` slot), left to right.
// sidebarRight: the start-page cards of the right sidebar (`sidebarRightTabs` guide), top to bottom. It lists only the tabs
//   Workbench owns and must keep the same relative order as `conversation`.
export const TAB_ORDER = {
  conversation: {
    taskboard: 2,
    fleet: 4,
    git: 6,
    'architecture-map': 8,
    'experiment-board': 20,
    context: 45,
  },
  sidebarRight: {
    'architecture-map': 30,
    'experiment-board': 32,
  },
};
