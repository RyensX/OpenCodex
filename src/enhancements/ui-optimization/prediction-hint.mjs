import { mountPredictionHint, predictionContents } from './adapter.mjs';

export function predictionHints() {
  const mounted = new Map();

  function attach(content, label) {
    const editor = content.closest('[contenteditable="true"]');
    const { hint, remove } = mountPredictionHint(content, label);

    // 联想容器是 inert，点击会落到编辑器。通过提示自身的可见范围识别操作。
    function hitsHint(event) {
      const { left, right, top, bottom } = hint.getBoundingClientRect();
      return event.clientX >= left && event.clientX < right &&
        event.clientY >= top && event.clientY < bottom;
    }

    // 触摸提示时提前取消编辑器的默认聚焦，采纳仍由后续 click 统一处理。
    function preventTouchFocus(event) {
      if (event.pointerType !== 'touch' || !hitsHint(event)) return;
      event.preventDefault();
      event.stopPropagation();
      // 文档捕获阶段已将这次触摸记为点击输入框，通知键盘模块撤销聚焦请求。
      editor.dispatchEvent(new CustomEvent('oc-prediction-hint-press', { bubbles: true }));
    }

    function accept(event) {
      if (!hitsHint(event)) return;
      event.preventDefault();
      event.stopPropagation();
      // 交给官方编辑器插入完整草稿，并由它处理光标和引用。
      editor.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Tab', code: 'Tab', keyCode: 9, bubbles: true, cancelable: true
      }));
    }

    editor.addEventListener('pointerdown', preventTouchFocus, true);
    editor.addEventListener('click', accept, true);
    return {
      update(text) {
        if (remove && hint.textContent !== text) hint.textContent = text;
      },
      dispose() {
        editor.removeEventListener('pointerdown', preventTouchFocus, true);
        editor.removeEventListener('click', accept, true);
        remove?.();
      }
    };
  }

  return {
    render(label) {
      for (const [content, binding] of mounted) {
        if (content.isConnected) continue;
        binding.dispose();
        mounted.delete(content);
      }
      for (const content of predictionContents()) {
        if (!mounted.has(content)) mounted.set(content, attach(content, label));
        else mounted.get(content).update(label);
      }
    },
    dispose() {
      for (const binding of mounted.values()) binding.dispose();
      mounted.clear();
    }
  };
}
