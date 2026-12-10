import { routingPipeline } from './pipeline.mjs';
import { routingView } from './view.mjs';

// 本机和网页复用同一提交管线，并装配各自页面上的展示。
export function smartRouting(initial, context) {
  return routingPipeline(initial, context, routingView);
}
