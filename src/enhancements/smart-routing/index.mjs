import { routingPipeline } from './pipeline.mjs';
import { routingView } from './view.mjs';

// 本机和网页复用同一提交管线，并装配各自页面上的展示。
export default function smartRouting({ settings, send, publishRoute, schedule, routingAdapter }) {
  return routingPipeline(settings, { send, publishRoute, schedule, routingAdapter }, routingView);
}
