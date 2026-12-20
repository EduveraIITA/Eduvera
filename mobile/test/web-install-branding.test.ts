import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const asset = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url));
test('Expo web home screen references packaged ThatCampus PNG icons and install manifest', () => {
  const html = asset('index.html').toString();
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/icons\/thatcampus-touch-v4.png"/);
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  const manifest = JSON.parse(asset('manifest.webmanifest').toString());
  assert.equal(manifest.name, 'ThatCampus'); assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  const icons = [{ src: '/icons/thatcampus-touch-v4.png', sizes: '180x180' }, ...manifest.icons];
  assert.equal(icons.length, 3);
  for (const icon of icons) {
    const bytes = asset(icon.src.slice(1)); const size = Number(icon.sizes.split('x')[0]);
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(bytes.readUInt32BE(16), size); assert.equal(bytes.readUInt32BE(20), size);
  }
  assert.deepEqual(asset('apple-touch-icon.png'), asset('icons/thatcampus-touch-v4.png'));
});
