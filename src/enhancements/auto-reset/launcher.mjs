import { cardDeduplication } from './deduplication.mjs';

// 同一启动器的所有实例共享去重状态，成功确认后才更新持久化计数。
export default function autoResetLauncher({ id, increment }) {
  const cards = cardDeduplication(10);
  return {
    methods: {
      take: cards.take,
      finish(payload, owner) {
        if (cards.finish(payload, owner)) return increment(id);
      }
    },
    disconnect: cards.disconnect
  };
}
