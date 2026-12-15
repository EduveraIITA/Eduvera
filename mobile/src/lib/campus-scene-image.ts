import type { CampusSceneImage, CampusSceneImageUploadMime } from '../../../packages/contracts/src/campus-scenes/contracts';
import type { NativePendingFile } from './native-pending-action';

const imageTypes: readonly CampusSceneImageUploadMime[] = ['image/png', 'image/jpeg', 'image/webp', 'image/tiff'];
export const campusImageFormats = 'PNG, JPEG, WebP or single-page TIFF';
export const campusImageMaxBytes = 4 * 1024 * 1024;

export function campusImagePickerTypes(web: boolean) {
  return web
    ? [...imageTypes, '.png', '.jpeg', '.jpg', '.webp', '.tif', '.tiff']
    : ['image/*', 'application/octet-stream'];
}

export function isCampusImageUploadMime(value: unknown): value is CampusSceneImageUploadMime {
  return imageTypes.some(type => value === type);
}

/** The picker MIME can be missing or generic. The upload uses the actual image signature. */
export function campusImageUploadMime(bytes: Uint8Array): CampusSceneImageUploadMime {
  const startsWith = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  const classicTiff = bytes.length >= 8 && (startsWith([0x49, 0x49, 0x2a, 0]) || startsWith([0x4d, 0x4d, 0, 0x2a]));
  const bigTiff = bytes.length >= 16 && (startsWith([0x49, 0x49, 0x2b, 0, 8, 0, 0, 0]) || startsWith([0x4d, 0x4d, 0, 0x2b, 0, 8, 0, 0]));
  if (classicTiff || bigTiff) return 'image/tiff';
  throw new Error(`Choose a valid ${campusImageFormats} image.`);
}

export function campusImageFileMetadata(name: string, bytes: Uint8Array) {
  const cleanName = name.replace(/[\u0000-\u001f/\\]/g, '_').trim().slice(0, 160);
  if (!cleanName) throw new Error('Choose a named image file.');
  return { name: cleanName, type: campusImageUploadMime(bytes), size: bytes.length };
}

export function campusImageMatchesUpload(image: unknown, file: NativePendingFile): image is CampusSceneImage {
  if (image === null || typeof image !== 'object') return false;
  const receipt = image as Partial<CampusSceneImage>;
  if (typeof receipt.id !== 'string' || !Number.isSafeInteger(receipt.width) || Number(receipt.width) < 1 ||
      !Number.isSafeInteger(receipt.height) || Number(receipt.height) < 1 ||
      !Number.isSafeInteger(receipt.byte_size) || Number(receipt.byte_size) < 1 || Number(receipt.byte_size) > campusImageMaxBytes ||
      typeof receipt.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(receipt.sha256)) return false;
  if (file.type === 'image/tiff') {
    return receipt.mime_type === 'image/png' && receipt.source?.mime_type === file.type
      && receipt.source.sha256 === file.hash && receipt.source.byte_size === file.size;
  }
  return receipt.source === undefined && receipt.mime_type === file.type
    && receipt.sha256 === file.hash && receipt.byte_size === file.size;
}
