const ASSISTANT = '[data-markdown-text-style="assistant-message"]';
const FINAL_ASSISTANT = '[data-final-response="true"] ' + ASSISTANT;
const BOLD = /^([^*\r\n]*)\*\*([^\s*][^*\r\n]*[。！？])\*\*(\p{Script=Han}[^*\r\n]*)$/u;
const FENCE = /^ {0,3}(\x60{3,}|~{3,})(.*)$/;

function replyMarkdown(element) {
  const keys = Object.keys(element);
  const fiberKey = keys.find(key => key.startsWith('__reactFiber$'));
  const propsKey = keys.find(key => key.startsWith('__reactProps$'));
  const currentProps = propsKey && element[propsKey];
  if (!currentProps) return;
  let fiber = fiberKey && element[fiberKey];
  // 与当前 DOM 已提交的属性对齐，避免读到 React 复用前的回复。
  if (fiber?.memoizedProps !== currentProps) fiber = fiber?.alternate;
  if (fiber?.memoizedProps !== currentProps) return;
  for (; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (props?.textStyle?.kind === 'assistant-message' && typeof props.children === 'string') {
      return props.isStreaming ? undefined : props.children;
    }
  }
}

function sourceParagraphs(markdown) {
  const paragraphs = new Set();
  const lines = markdown.split(/\r\n?|\n/);
  let fence;
  for (const [index, line] of lines.entries()) {
    const delimiter = line.match(FENCE);
    if (fence) {
      if (delimiter?.[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) {
        fence = undefined;
      }
    } else if (delimiter && (delimiter[1][0] === '~' || !delimiter[2].includes('\x60'))) {
      fence = delimiter[1];
    } else if (!lines[index - 1]?.trim() && !lines[index + 1]?.trim()) {
      paragraphs.add(line);
    }
  }
  return paragraphs;
}

function plainText(paragraph) {
  if (paragraph.childNodes.length !== 1) return;
  let node = paragraph.firstChild;
  // 官方渲染器可以用无属性的 span 包住整段中文。
  if (node.nodeName === 'SPAN' && !node.hasAttributes() && node.childNodes.length === 1) {
    node = node.firstChild;
  }
  if (node.nodeType === Node.TEXT_NODE) return node;
}

export function markdownDisplay(initial, { schedule }) {
  let enabled = initial.enhancements.markdownDisplay !== false;
  let started = false;
  const patches = new Map();
  const style = document.createElement('style');
  style.dataset.ocFeature = 'markdown-display';
  // 同色描边可以加深笔画，也适用于字重档位有限的中文系统字体。
  style.textContent = ASSISTANT + ' strong { -webkit-text-stroke: 0.2px currentColor; }';

  function restore(paragraph, patch, sameReply) {
    patch.observer.disconnect();
    // React 已经写入新文字时，只清理由增强创建的节点。
    if (sameReply && patch.text.data === patch.prefix && paragraph.contains(patch.text)) {
      patch.text.data = patch.original;
    }
    patch.strong.remove();
    patch.tail.remove();
    patches.delete(paragraph);
  }

  function apply(paragraph, root, source, text, match) {
    const [original, prefix, emphasis, suffix] = match;
    const strong = document.createElement('strong');
    strong.dataset.ocMarkdownBold = '';
    strong.textContent = emphasis;
    const tail = document.createTextNode(suffix);
    // 保留 React 持有的 Text 节点，后续重渲染可以继续更新它。
    text.data = prefix;
    text.after(strong, tail);
    const observer = new MutationObserver(schedule);
    observer.observe(text, { characterData: true });
    patches.set(paragraph, { root, source, text, original, prefix, strong, tail, observer });
  }

  function clear() {
    style.remove();
    for (const [paragraph, patch] of patches) {
      restore(paragraph, patch, replyMarkdown(patch.root) === patch.source);
    }
  }

  function render() {
    if (!enabled) return;
    const sources = new Map();
    const sourceFor = root => {
      if (!sources.has(root)) sources.set(root, replyMarkdown(root));
      return sources.get(root);
    };
    for (const [paragraph, patch] of patches) {
      const sameReply = paragraph.closest(FINAL_ASSISTANT) === patch.root &&
        sourceFor(patch.root) === patch.source;
      if (sameReply && paragraph.isConnected && patch.text.data === patch.prefix &&
          patch.text.nextSibling === patch.strong && patch.strong.nextSibling === patch.tail) {
        continue;
      }
      restore(paragraph, patch, sameReply);
    }
    for (const root of document.querySelectorAll(FINAL_ASSISTANT)) {
      const candidates = [];
      const occurrences = new Map();
      for (const paragraph of root.querySelectorAll('p')) {
        const patch = patches.get(paragraph);
        const text = patch?.text ?? plainText(paragraph);
        const line = patch?.original ?? text?.data;
        const match = line?.match(BOLD);
        if (!match) continue;
        occurrences.set(line, (occurrences.get(line) ?? 0) + 1);
        candidates.push({ paragraph, patch, text, match });
      }
      if (!candidates.length) continue;
      const source = sourceFor(root);
      const originals = source && sourceParagraphs(source);
      for (const { paragraph, patch, text, match } of candidates) {
        // 和原 Markdown 逐字核对，重名段落可能来自有意转义的星号。
        const eligible = originals?.has(match[0]) && occurrences.get(match[0]) === 1;
        if (eligible && !patch) apply(paragraph, root, source, text, match);
        else if (!eligible && patch) restore(paragraph, patch, true);
      }
    }
  }

  function show() {
    document.head.append(style);
    schedule();
  }

  return {
    start() {
      started = true;
      if (enabled) show();
    },
    render,
    update(settings) {
      const next = settings.enhancements.markdownDisplay !== false;
      if (next === enabled) return;
      enabled = next;
      if (started && enabled) show();
      else clear();
    },
    dispose: clear
  };
}
