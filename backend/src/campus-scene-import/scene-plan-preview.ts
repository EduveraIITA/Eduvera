import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { z } from 'zod';
import { MAX_SCENE_IMAGE_BYTES } from '../campus-scenes/campus-scenes.contracts.js';

const runFile = promisify(execFile);
const side = 1600;
const planBytes = 4 * 1024 * 1024;
const inputSchema = z.object({
  format: z.enum(['pdf', 'dxf']),
  page: z.number().int().min(1).max(100),
  rights_confirmed: z.literal(true),
  data_base64: z.string().min(4).max(Math.ceil(planBytes / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();
let conversions = 0;

type Group = { code: number; value: string };
type Point = { x: number; y: number };
const scalar = (groups: Group[], code: number) => Number(groups.find(group => group.code === code)?.value ?? NaN);
const validPoint = ({ x, y }: Point) => Number.isFinite(x) && Number.isFinite(y) && Math.max(Math.abs(x), Math.abs(y)) <= 1e10;

function dxfPaths(source: string) {
  const lines = source.trim().split(/\r?\n/u);
  if (lines.length % 2 || lines.length > 160000 || source.includes('\0')) throw new BadRequestException('Export an ASCII DXF drawing.');
  const groups: Group[] = [];
  for (let index = 0; index < lines.length; index += 2) {
    const code = lines[index]!.trim();
    if (!/^\d{1,4}$/.test(code)) throw new BadRequestException('The DXF group codes could not be read.');
    groups.push({ code: Number(code), value: lines[index + 1]!.trim() });
  }
  const section = groups.findIndex((group, index) => group.code === 0 && group.value === 'SECTION'
    && groups[index + 1]?.code === 2 && groups[index + 1]?.value === 'ENTITIES');
  const end = groups.findIndex((group, index) => index > section && group.code === 0 && group.value === 'ENDSEC');
  if (section < 0 || end < 0) throw new BadRequestException('The DXF has no readable drawing entities.');
  const paths: Point[][] = [];
  const unsupported = new Set<string>();
  let pointCount = 0;
  for (let index = section + 2; index < end;) {
    const entity = groups[index++]!;
    if (entity.code !== 0) throw new BadRequestException('The DXF drawing is malformed.');
    const start = index;
    while (index < end && groups[index]!.code !== 0) index++;
    const fields = groups.slice(start, index);
    const startPoint = { x: scalar(fields, 10), y: scalar(fields, 20) };
    let points: Point[];
    if (entity.value === 'LINE') {
      points = [startPoint, { x: scalar(fields, 11), y: scalar(fields, 21) }];
    } else if (entity.value === 'LWPOLYLINE') {
      if (fields.some(field => field.code === 42 && Number(field.value) !== 0)) {
        unsupported.add('curved polyline'); continue;
      }
      points = [];
      for (let cursor = 0; cursor < fields.length; cursor++) {
        const x = fields[cursor]!, y = fields[cursor + 1];
        if (x.code === 10) points.push({ x: Number(x.value), y: y?.code === 20 ? Number(y.value) : NaN });
      }
      if ((scalar(fields, 70) & 1) && points[0]) points.push(points[0]);
    } else if (entity.value === 'CIRCLE' || entity.value === 'ARC') {
      const radius = scalar(fields, 40);
      const from = entity.value === 'CIRCLE' ? 0 : scalar(fields, 50);
      const to = entity.value === 'CIRCLE' ? 360 : scalar(fields, 51);
      const sweep = ((to - from) % 360 + 360) % 360 || 360;
      if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(radius) || radius <= 0) {
        throw new BadRequestException('The DXF contains an invalid arc.');
      }
      points = Array.from({ length: 49 }, (_, i) => {
        const angle = (from + sweep * i / 48) * Math.PI / 180;
        return { x: startPoint.x + radius * Math.cos(angle), y: startPoint.y + radius * Math.sin(angle) };
      });
    } else {
      unsupported.add(/^[A-Z0-9_]{1,32}$/.test(entity.value) ? entity.value : 'other entities'); continue;
    }
    if (points.length < 2 || !points.every(validPoint)) throw new BadRequestException('The DXF contains invalid geometry.');
    pointCount += points.length;
    if (pointCount > 30000) throw new BadRequestException('Export a single simplified floor from the CAD drawing.');
    paths.push(points);
  }
  if (!paths.length) throw new BadRequestException('No supported lines, polylines, circles or arcs were found. Flatten CAD blocks and export ASCII DXF or PDF.');
  return { paths, unsupported: [...unsupported].slice(0, 10) };
}

async function dxfImage(bytes: Buffer) {
  const { paths, unsupported } = dxfPaths(bytes.toString('utf8').replace(/^\uFEFF/u, ''));
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const path of paths) for (const { x, y } of path) {
    left = Math.min(left, x); right = Math.max(right, x);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  const margin = 24;
  const span = Math.max(right - left, top - bottom);
  if (!span) throw new BadRequestException('The DXF has no visible drawing extent.');
  const scale = (side - margin * 2) / span;
  const width = Math.ceil((right-left) * scale) + margin * 2, height = Math.ceil((top-bottom) * scale) + margin * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/><g stroke="#19232e" stroke-width="2" fill="none">${paths.map(path =>
    `<polyline points="${path.map(point => `${((point.x-left)*scale+margin).toFixed(2)},${((top-point.y)*scale+margin).toFixed(2)}`).join(' ')}"/>`
  ).join('')}</g></svg>`;
  return { image: await sharp(Buffer.from(svg)).png().toBuffer(), unsupported };
}

async function pdfImage(bytes: Buffer, page: number) {
  if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new BadRequestException('Choose a valid PDF floor plan.');
  try {
    const conversion = runFile('pdftoppm', ['-f', String(page), '-l', String(page), '-scale-to', String(side), '-singlefile', '-png', '-'], {
      timeout: 8000, maxBuffer: 12 * 1024 * 1024, encoding: 'buffer',
    });
    conversion.child.stdin?.on('error', () => { /* The renderer reports invalid input through its exit status. */ });
    conversion.child.stdin?.end(bytes);
    const result = await conversion;
    if (!result.stdout.length) throw new Error('No page rendered');
    return await sharp(result.stdout, { limitInputPixels: side * side }).png({ palette: true }).toBuffer();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ServiceUnavailableException('PDF previews are unavailable here. Export the selected page as a PNG.');
    throw new BadRequestException('This PDF page could not be rendered. Check the page number and use an unencrypted PDF.');
  }
}

export async function campusScenePlanPreview(raw: unknown) {
  const input = inputSchema.parse(raw);
  const bytes = Buffer.from(input.data_base64, 'base64');
  if (bytes.length > planBytes || bytes.toString('base64') !== input.data_base64 || (input.format === 'dxf' && input.page !== 1)) {
    throw new BadRequestException('Use a valid PDF or ASCII DXF up to 4 MiB.');
  }
  if (conversions >= 2) throw new ServiceUnavailableException('Plan previews are busy. Try again shortly.');
  conversions++;
  try {
    const { image, unsupported } = input.format === 'dxf'
      ? await dxfImage(bytes) : { image: await pdfImage(bytes, input.page), unsupported: [] };
    if (image.length > MAX_SCENE_IMAGE_BYTES) throw new BadRequestException('Export a simpler plan or a smaller image.');
    return { image_base64: image.toString('base64'), unsupported_entities: unsupported };
  } finally {
    conversions--;
  }
}
