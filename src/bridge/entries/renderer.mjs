import { createGraphCodec } from '../graph.mjs';
import { mountRenderer } from '../renderer.mjs';

// 隔离世界入口显式绑定共享编解码器。
export function install(ipc, marker) {
  return mountRenderer(ipc, createGraphCodec, marker);
}
