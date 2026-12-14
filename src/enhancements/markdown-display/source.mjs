// 从当前已提交的回复读取原文，排除代码围栏并识别可修复的独立段落。
export const BOLD = /^([^*\r\n]*)\*\*([^\s*][^*\r\n]*[。！？])\*\*(\p{Script=Han}[^*\r\n]*)$/u;
const FENCE = /^ {0,3}(\x60{3,}|~{3,})(.*)$/;

export function replyMarkdown(element) {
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

export function sourceParagraphs(markdown) {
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

export function plainText(paragraph) {
  if (paragraph.childNodes.length !== 1) return;
  let node = paragraph.firstChild;
  // 官方渲染器可以用无属性的 span 包住整段中文。
  if (node.nodeName === 'SPAN' && !node.hasAttributes() && node.childNodes.length === 1) {
    node = node.firstChild;
  }
  if (node.nodeType === Node.TEXT_NODE) return node;
}
