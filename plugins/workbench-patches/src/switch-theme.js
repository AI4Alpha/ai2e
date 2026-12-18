// Compatibility adapter: desktop 0.2.1-rc.4 official Switch, verified in
// dsh-web-frontend index-Jtzf36XE.css and index--TtJvO-i.js.
// Public ThemeRuntime.overrideTokens exists, but ON uses shared brand-primary.
// Overriding it recolors unrelated controls. Unknown future classes stay untouched.
export const SWITCH_SELECTOR = 'button._switch_1ik0f_5[role="switch"]';
export const SWITCH_THEME_CSS = `
${SWITCH_SELECTOR} {
  --dsw-alias-brand-primary: #16803c;
  --dsw-alias-border-l3: #767676;
  --dsw-alias-label-primary-foreground: #ffffff;
  --dsw-alias-switch-thumb: #ffffff;
}
${SWITCH_SELECTOR}[aria-checked="true"],
${SWITCH_SELECTOR}[aria-checked="true"]:is(:hover,:active,:focus-visible) {background:#16803c}
${SWITCH_SELECTOR}[aria-checked="false"],
${SWITCH_SELECTOR}[aria-checked="false"]:is(:hover,:active,:focus-visible) {background:#767676}
${SWITCH_SELECTOR}:disabled {opacity:.45;cursor:default}
${SWITCH_SELECTOR}:focus-visible {outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
@media (forced-colors:active) {
  ${SWITCH_SELECTOR} {forced-color-adjust:auto}
}
`;
export function mountSwitchTheme(document) {
  if (typeof document.head?.append !== "function" || typeof document.createElement !== "function") return () => {};
  const sheet = document.createElement("style");
  sheet.setAttribute("data-workbench-patches", "official-switch-theme");
  sheet.textContent = SWITCH_THEME_CSS;
  document.head.append(sheet);
  return () => sheet.remove();
}
