import { BadRequestException } from "@nestjs/common";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { MAX_SCENE_IMAGE_BYTES } from "./campus-scenes.contracts.js";

const MAX_TIFF_PIXELS = 24_000_000;
type StoredSceneImageMime = "image/png" | "image/jpeg" | "image/webp";

function imageBytes<Mime extends StoredSceneImageMime | "image/tiff">(mime_type: Mime, bytes: Buffer) {
  return {
    bytes,
    mime_type,
    byte_size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** Decode only bounded raster source images. SVG/HTML and remote fetching are not supported. */
export function decodeSceneImage(dataUrl: string) {
  const match =
    /^data:(image\/(?:png|jpeg|webp|tiff));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      dataUrl,
    );
  if (!match)
    throw new BadRequestException("Upload a PNG, JPEG, WebP or TIFF source image.");
  const mime = match[1] as StoredSceneImageMime | "image/tiff",
    encoded = match[2]!;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > MAX_SCENE_IMAGE_BYTES)
    throw new BadRequestException("The source image exceeds the 4 MiB upload limit.");
  if (!bytes.length || bytes.toString("base64") !== encoded)
    throw new BadRequestException("Upload a valid source image.");
  if (mime === "image/tiff") {
    const signature = bytes.subarray(0, 4).toString("hex");
    if (!["49492a00", "4d4d002a", "49492b00", "4d4d002b"].includes(signature))
      throw new BadRequestException("The selected file is not a valid TIFF image.");
    return imageBytes(mime, bytes);
  }
  let width = 0,
    height = 0;
  if (
    mime === "image/png" &&
    bytes.length >= 33 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString("ascii", 12, 16) === "IHDR"
  ) {
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else if (
    mime === "image/jpeg" &&
    bytes.length >= 12 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8
  ) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker) &&
        length >= 8
      ) {
        height = bytes.readUInt16BE(offset + 3);
        width = bytes.readUInt16BE(offset + 5);
        break;
      }
      offset += length;
    }
  } else if (
    mime === "image/webp" &&
    bytes.length >= 30 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(4) + 8 === bytes.length
  ) {
    const kind = bytes.toString("ascii", 12, 16);
    if (kind === "VP8X") {
      width = 1 + bytes.readUIntLE(24, 3);
      height = 1 + bytes.readUIntLE(27, 3);
    } else if (kind === "VP8L" && bytes[20] === 0x2f) {
      width = 1 + (bytes[21]! | ((bytes[22]! & 0x3f) << 8));
      height =
        1 +
        ((bytes[22]! >> 6) | (bytes[23]! << 2) | ((bytes[24]! & 0xf) << 10));
    } else if (
      kind === "VP8 " &&
      bytes.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))
    ) {
      width = bytes.readUInt16LE(26) & 0x3fff;
      height = bytes.readUInt16LE(28) & 0x3fff;
    }
  }
  if (
    !width ||
    !height ||
    width > 30_000 ||
    height > 30_000 ||
    width * height > 100_000_000
  )
    throw new BadRequestException(
      "The source image signature or dimensions are unsupported. Use a PNG, JPEG or WebP no larger than 100 megapixels.",
    );
  return { ...imageBytes(mime, bytes), width, height };
}

/** Convert the authorized source locally into a metadata-free tracing raster. */
export async function normalizeSceneTiff(
  bytes: Buffer,
  declared: { width?: number | undefined; height?: number | undefined },
) {
  try {
    const input = sharp(bytes, { failOn: "warning", limitInputPixels: MAX_TIFF_PIXELS });
    const { format, pages, subifds, width, height } = await input.metadata();
    if (format !== "tiff" || !width || !height)
      throw new BadRequestException("The selected file is not a valid TIFF image.");
    if ((pages ?? 1) !== 1 || (subifds ?? 0) > 0)
      throw new BadRequestException("Choose a single-page TIFF without additional image layers.");
    if (width > 30_000 || height > 30_000 || width * height > MAX_TIFF_PIXELS)
      throw new BadRequestException("Use a TIFF no larger than 24 megapixels or 30,000 pixels on either side.");
    if ((declared.width && declared.width !== width) || (declared.height && declared.height !== height))
      throw new BadRequestException("The supplied image dimensions do not match its bytes.");
    const { data, info } = await input.autoOrient().png().timeout({ seconds: 10 }).toBuffer({ resolveWithObject: true });
    if (data.length > MAX_SCENE_IMAGE_BYTES)
      throw new BadRequestException("The TIFF is too large after conversion. Crop the area or export a smaller image.");
    return { ...imageBytes("image/png", data), width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message))
      throw new BadRequestException("Use a TIFF no larger than 24 megapixels.");
    throw new BadRequestException("This TIFF could not be read. Choose a valid single-page TIFF.");
  }
}
