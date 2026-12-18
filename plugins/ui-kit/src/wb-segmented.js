// 分段选择：一组互斥的短选项（视图 / 代码、日 / 周）。选中项浮起一层底色。
// <div class="wb-seg" role="group" aria-label="…"><button type="button" aria-pressed="true">选项</button>…</div>
// 单选用 role="radiogroup" + aria-checked 也可。放进表单字段时自动靠左，不拉满宽度。
export const WB_SEG_CSS = `
.wb-seg{display:inline-flex;gap:4px;height:28px;box-sizing:border-box;padding:2px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);max-width:100%;vertical-align:middle}
.wb-seg button{flex:none;height:24px;padding:0 8px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer}
.wb-seg button:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.wb-seg button[aria-pressed=true],.wb-seg button[aria-checked=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 0 0 1px var(--dsw-alias-border-l2)}
.wb-seg button:disabled{cursor:default;opacity:.55}
.wb-seg button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.wb-field>.wb-seg{align-self:flex-start}
`;
