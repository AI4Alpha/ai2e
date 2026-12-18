// 数据表格的统一样式：外框 + 表头底色 + 行分隔线。结构用原生 table：
// <div class="wb-table-wrap"><table class="wb-table"><thead>…</thead><tbody>…</tbody></table></div>
// 可点击的行加 data-clickable="true"，选中行加 aria-selected="true"。列宽、对齐由插件按列自己定。
export const WB_TABLE_CSS = `
.wb-table-wrap{overflow:auto;border:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));border-radius:8px;background:var(--dsw-alias-bg-base)}
.wb-table{width:100%;border-collapse:collapse;font-size:13px}
.wb-table th{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;text-align:left;padding:9px 16px;border-bottom:1px solid var(--dsw-alias-border-l2,var(--dsw-alias-border-l1));white-space:nowrap}
.wb-table td{padding:11px 16px;border-top:1px solid var(--dsw-alias-border-l1);vertical-align:middle;overflow-wrap:anywhere}
.wb-table tbody tr:first-child td{border-top:0}
.wb-table tbody tr:hover td{background:var(--dsw-alias-interactive-bg-hover)}
.wb-table tr[data-clickable=true]{cursor:pointer}
.wb-table tr[aria-selected=true] td{background:var(--dsw-alias-interactive-bg-active)}
`;
