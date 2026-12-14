import { desktopUsage } from './desktop.mjs';

// 用量统计和上下文详情共享当前客户端的读取通道。
export default function usageClient({ owner }) {
  const usage = desktopUsage(owner);
  return {
    provides: { readTokenUsage: usage.read },
    host: { acceptUsage: usage.accept },
    dispose: usage.dispose
  };
}
