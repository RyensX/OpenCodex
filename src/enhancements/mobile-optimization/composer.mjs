// 当前前端把发送、排队和引导渲染为普通按钮，三者都显式传入 onPreviewClick。
export function submissionEditor(button) {
  const root = button.closest('[data-codex-composer-root]');
  if (!root) return;
  const editor = root.querySelector('[contenteditable="true"]');
  if (button.type === 'submit') return editor;

  const keys = Object.keys(button);
  let fiber = button[keys.find(key => key.startsWith('__reactFiber$'))];
  const current = button[keys.find(key => key.startsWith('__reactProps$'))];
  if (fiber?.memoizedProps !== current) fiber = fiber?.alternate;
  for (; fiber && fiber.stateNode !== root; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (props?.supportsMorphing && Object.hasOwn(props, 'onPreviewClick')) return editor;
  }
}
