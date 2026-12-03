import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('../src/lib/large-action-store.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const scope = `thatcampus.pending.v1.campus.${'a'.repeat(64)}`;
const name = 'thatcampus-action-journals-v1.db';
const directory = '/data/user/0/app.thatcampus.mobile/files/SQLite sandbox#%';
const fileUri = 'file:///data/user/0/app.thatcampus.mobile/files/SQLite%20sandbox%23%25';

function storage(defaultDirectory: string | null, options: { fileBytes?: number; key?: string } = {}) {
  const events: string[] = [];
  const exports = {} as typeof import('../src/lib/large-action-store');
  class File {
    constructor(private uri: string, private filename: string) {}
    get exists() {
      new URL(this.uri);
      events.push(`probe:${this.uri}/${this.filename}`);
      return options.fileBytes !== undefined;
    }
    get size() { return options.fileBytes; }
  }
  const bindings: Record<string, unknown> = {
    'expo-file-system': { File },
    'expo-crypto': { getRandomBytesAsync: async () => new Uint8Array(32) },
    './device-storage': {
      getItemAsync: async () => options.key,
      setItemAsync: async () => { events.push('save-key'); },
    },
    'expo-sqlite': {
      defaultDatabaseDirectory: defaultDirectory,
      openDatabaseAsync: async (filename: string, _options: unknown, sqliteDirectory: string) => {
        events.push(`open:${sqliteDirectory}/${filename}`);
        return {
          getFirstAsync: async (query: string) => {
            if (query === 'PRAGMA cipher_version') return { cipher_version: '4.10.0' };
            return { payload: 'retained layout' };
          },
          execAsync: async (query: string) => { if (query.startsWith('PRAGMA key')) events.push('apply-key'); },
          closeAsync: async () => {},
        };
      },
    },
  };
  runInNewContext(source, { exports, require(module: string) { assert.ok(module in bindings); return bindings[module]; } });
  return { journal: exports.createLargeActionStorage(scope), events };
}

test('the encrypted action journal probes the same database path with an absolute file URI', async () => {
  const { journal, events } = storage(directory, { fileBytes: 64, key: 'a'.repeat(64) });
  assert.equal(await journal.read(), 'retained layout');
  assert.deepEqual(events, [`probe:${fileUri}/${name}`, `open:${directory}/${name}`, 'apply-key']);
});

test('an existing journal with a missing device key is preserved without opening SQLite or writing a new key', async () => {
  const { journal, events } = storage(directory, { fileBytes: 64 });
  await assert.rejects(journal.read(), /encryption key is unavailable.*database was preserved/i);
  assert.deepEqual(events, [`probe:${fileUri}/${name}`]);
});

test('a missing or non-local SQLite directory fails before probing or creating a journal', async () => {
  for (const value of [null, 'relative/SQLite', '//example.invalid/SQLite']) {
    const { journal, events } = storage(value);
    await assert.rejects(journal.read(), /storage directory is unavailable/i);
    assert.deepEqual(events, []);
  }
});
