import { constants, openSync, readFileSync, closeSync, fstatSync } from 'node:fs';
import { dirname, resolve, basename } from 'node:path';
import { badRequest } from '../helpers.js';

// Never forward arbitrary local files to a provider. Accept only MEK uploads.
export function readImages(dir, paths) {
  if (!Array.isArray(paths) || paths.length > 4) throw badRequest('每次最多发送 4 张图片');
  return paths.map((path) => {
    if (
      typeof path !== 'string' ||
      dirname(path) !== resolve(dir, 'uploads') ||
      !/^\d+-[a-f0-9-]{36}-/.test(basename(path))
    )
      throw badRequest('无效图片路径');
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > 4194304) throw badRequest('图片不可用或超过 4 MiB');
      const bytes = readFileSync(fd);
      const sig = bytes.subarray(0, 12).toString('hex');
      const mimeType = sig.startsWith('89504e470d0a1a0a')
        ? 'image/png'
        : sig.startsWith('ffd8ff')
          ? 'image/jpeg'
          : sig.startsWith('47494638')
            ? 'image/gif'
            : /^52494646........57454250/.test(sig)
              ? 'image/webp'
              : null;
      if (!mimeType) throw badRequest('仅支持 PNG、JPEG、GIF 和 WebP 图片');
      return { type: 'image', mimeType, data: bytes.toString('base64') };
    } finally {
      closeSync(fd);
    }
  });
}
