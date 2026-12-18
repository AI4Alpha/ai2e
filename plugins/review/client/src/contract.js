// Remote 契约（Client 侧描述符）。与 Host lib/remote-shape.js 一一对应（Linear A4A-2195），namespace `review`。
// 线格式约定：每个方法只有一个 json 参数 `input`（即契约里的那个对象）；getPendingCounts 无参数。
// Client 侧严格 codec 只需 mode === 'strict'（Host 用自己的 codec 校验）。

const PACKAGE = '@dsh-local/review';
const NAMESPACE = 'review';

const READ_METHODS = ['listReviews', 'getReview', 'getPendingCounts', 'getSettings', 'getScan', 'getModels', 'getRiskPolicy'];
const WRITE_METHODS = ['decide', 'answerQuestion', 'retryNotify', 'scanNow', 'setModels', 'setRiskPolicy'];
const NO_INPUT = { getPendingCounts: true };

function codec(typeSymbol) {
  const schema = { parse: (value) => value };
  return { mode: 'strict', typeSymbol, create: () => schema, schema };
}

function descriptor(method) {
  const parameters = NO_INPUT[method] ? [] : [{ name: 'input', wire: 'input', source: 'json', codec: codec(method === 'setRiskPolicy' ? 'ReviewRiskPolicyInput' : 'ReviewInput') }];
  return {
    id: PACKAGE + '#' + NAMESPACE + '/' + method,
    service: NAMESPACE,
    namespace: NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters,
    result: codec('ReviewResult'),
  };
}

const METHODS = READ_METHODS.concat(WRITE_METHODS);

module.exports = {
  PACKAGE,
  NAMESPACE,
  METHODS,
  READ_METHODS,
  WRITE_METHODS,
  NO_INPUT,
  CONTRIBUTION: { package: PACKAGE, descriptors: METHODS.map(descriptor) },
};
