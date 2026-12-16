import { desktopManagers } from './managers.mjs';

// 先提供原始管理器能力，公共管线就绪后再接入桌面提交入口。
export default function routingClient({ objects, remember }) {
  const managers = desktopManagers(objects, remember);
  const host = {};
  return {
    provides: { routingAdapter: { forHost: managers.forHost } },
    host,
    attach(pipeline) {
      managers.attach(pipeline);
      host.listModels = pipeline.listModels;
      host.selectRoute = pipeline.selectRoute;
    },
    dispose: managers.dispose
  };
}
