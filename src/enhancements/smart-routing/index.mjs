import { routingPipeline } from './pipeline.mjs';
import { routingView } from './view.mjs';

// 本机和网页复用同一提交管线，并装配各自页面上的展示。
export default function smartRouting(context) {
  return routingPipeline(context.settings, context, routingView);
}
