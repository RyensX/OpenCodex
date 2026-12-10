const ASSISTANT = '[data-conversation-role="assistant"],[data-final-response]';
export const USER = '[data-conversation-role="user"],[data-user-message-bubble]';
export const ACTIONS = '.turn-action-controls[data-markdown-copy="exclude"]';
export const TURN = '[data-turn-key],[data-content-search-turn-key]';
function turnId(node) {
  return (node?.dataset.turnKey ?? node?.dataset.contentSearchTurnKey ?? '')
    .replace(/^history-content:turn:/, '').toLowerCase();
}

export function turnScope(element) {
  let scope = element.closest(TURN);
  const id = turnId(scope);
  // 同一轮可能有两层原生 turn key，按当前 DOM 中的回复分组。
  let outer = scope?.parentElement?.closest(TURN);
  while (outer && turnId(outer) === id) {
    scope = outer;
    outer = scope.parentElement?.closest(TURN);
  }
  return { id, scope };
}

// 用户与助手可能共用轮次 ID，只取助手回复的操作栏。
export function* replyActions() {
  for (const row of document.querySelectorAll(ACTIONS)) {
    const { id, scope } = turnScope(row);
    if (id && row.closest(ASSISTANT) && !row.closest(USER)) yield { row, id, scope };
  }
}
