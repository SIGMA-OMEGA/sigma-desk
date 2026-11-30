import type { DragEvent } from 'react';
import type { AttachmentItem } from './types/pi';

export interface LightboxImageItem {
  src: string;
  mimeType?: string;
  alt?: string;
  filePath?: string;
}

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|bmp|svg|avif|ico)$/i;
const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

export function imageFileName(image: LightboxImageItem, fallback = 'image'): string {
  const localName = image.filePath?.split(/[\\/]/).pop();
  if (localName) return localName;
  if (image.alt && IMAGE_EXTENSION.test(image.alt)) return image.alt;
  if (/^https?:\/\//i.test(image.src)) {
    try {
      const urlName = new URL(image.src).pathname.split('/').pop();
      if (urlName && IMAGE_EXTENSION.test(urlName)) return decodeURI(urlName);
    } catch {
      // Use the MIME-based name for malformed URL paths.
    }
  }
  const mime = image.mimeType || /^data:([^;,]+)/i.exec(image.src)?.[1] || '';
  return `${fallback}.${MIME_EXTENSIONS[mime] || 'png'}`;
}

async function readImageBlob(src: string): Promise<Blob> {
  const response = await fetch(src);
  if (!response.ok) throw new Error('图片无法读取');
  const blob = await response.blob();
  if (!blob.type.startsWith('image/') || !blob.size) throw new Error('图片格式无效');
  return blob;
}

export async function imageAttachment(image: LightboxImageItem): Promise<AttachmentItem> {
  let dataUrl = image.src;
  if (!dataUrl.startsWith('data:')) {
    const blob = await readImageBlob(image.src);
    dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) throw new Error('图片格式无效');
  return {
    kind: 'image',
    name: imageFileName({ ...image, mimeType: match[1] }),
    path: image.filePath || '',
    mimeType: match[1],
    base64: match[2],
  };
}

export async function copyImage(image: LightboxImageItem): Promise<void> {
  const png = readImageBlob(image.src).then(async (blob) => {
    if (blob.type === 'image/png') return blob;
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('无法转换图片');
      context.drawImage(img, 0, 0);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => {
          if (result) resolve(result);
          else reject(new Error('无法转换图片'));
        }, 'image/png');
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

export async function downloadImage(image: LightboxImageItem, fallback?: string): Promise<void> {
  if (/^https?:\/\//i.test(image.src) && window.piDesktop?.downloadImageUrl) {
    await window.piDesktop.downloadImageUrl(image.src);
    return;
  }
  const link = document.createElement('a');
  link.href = image.src;
  link.download = imageFileName(image, fallback);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function imageFileSource(image: LightboxImageItem) {
  return {
    filePath: image.filePath,
    dataUrl: image.src.startsWith('data:image/') ? image.src : undefined,
    name: imageFileName(image),
  };
}

export function dragImage(event: DragEvent, image: LightboxImageItem) {
  const desktop = window.piDesktop;
  if (!desktop?.startImageDrag || (!image.filePath && !image.src.startsWith('data:image/'))) return;
  event.preventDefault();
  event.stopPropagation();
  desktop.startImageDrag(imageFileSource(image));
}
