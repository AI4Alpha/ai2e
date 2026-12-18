// 「正在查看」的引用计数：会话头部标签与右侧栏面板可能同时打开同一个状态点控制器。
// 每个面板实例各自 claim() 一个句柄，只要还有任一句柄在看，控制器就保持 viewing；全部放手才变回未看。
// 句柄只提供 setViewing，和 WorkspaceTab 对 dot 的用法一致。纯模块，Node 可直接测试。
function createViewingClaims(dot) {
  const active = new Set();
  return {
    claim() {
      const token = {};
      return {
        setViewing(next) {
          if (next) active.add(token);
          else active.delete(token);
          dot.setViewing(active.size > 0);
        },
      };
    },
    count: () => active.size,
  };
}

module.exports = { createViewingClaims };
