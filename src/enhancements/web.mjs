import entries from 'enhancements:web';

// 网页入口额外提供浏览器动作，与公共功能共用渲染和卸载流程。
export function webFeatures(context, actions) {
  const features = entries.map(({ id, create }) => create({ ...context, ...actions, id }));
  return {
    provides: Object.assign({}, ...features.map(feature => feature.provides)),
    features
  };
}
