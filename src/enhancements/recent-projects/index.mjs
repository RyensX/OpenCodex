import { projectSession } from './connection.mjs';

// 将功能开关和宿主消息接入当前挂载的项目会话。
export default function recentProjects({ settings, send, sidebar }) {
  const session = projectSession(settings.enhancements.recentProjects, sidebar, send);
  return {
    update(next) {
      session.update(next.enhancements.recentProjects);
    },
    render: session.render,
    outgoing: session.outgoing,
    observe: session.observe,
    dispose: session.dispose
  };
}
