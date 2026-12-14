import { localFileDownload } from './integration.mjs';
export { localFileDownload };

// 只向网页菜单提供文件下载动作。
export default function create({ settings, downloadFile }) {
  return localFileDownload(settings, { downloadFile });
}
