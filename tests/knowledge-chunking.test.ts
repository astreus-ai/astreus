import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkText, splitSentences } from '../src/knowledge/chunking';

const RUNBOOK =
  'Check the status page at status.acme.example for updates. ' +
  'Error rate is 7.8% in eu-west. ' +
  'Upgrade to 0.6.1 first! ' +
  'Is the queue draining? ' +
  'Trailing line without a period';

test('splitSentences keeps dots inside domains, decimals and versions', () => {
  assert.deepEqual(splitSentences(RUNBOOK), [
    'Check the status page at status.acme.example for updates.',
    'Error rate is 7.8% in eu-west.',
    'Upgrade to 0.6.1 first!',
    'Is the queue draining?',
    'Trailing line without a period',
  ]);
});

test('splitSentences returns text without terminal punctuation as one sentence', () => {
  assert.deepEqual(splitSentences('  no punctuation here  '), ['no punctuation here']);
  assert.deepEqual(splitSentences('   '), []);
});

test('chunkText keeps every word of the input', () => {
  const chunks = chunkText(RUNBOOK, 1000, 0);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0], RUNBOOK);
});

test('chunkText splits at sentence boundaries and carries overlap into the next chunk', () => {
  const sentence = (n: number) =>
    `Sentence number ${n} explains step ${n}.${n} of the runbook in detail.`;
  const text = Array.from({ length: 12 }, (_, i) => sentence(i + 1)).join(' ');
  const chunks = chunkText(text, 200, 40);

  assert.ok(chunks.length > 1);
  for (const chunk of chunks)
    assert.ok(chunk.length <= 200 + 80, `chunk too long: ${chunk.length}`);

  // Every sentence, including its decimal step number, lands in some chunk.
  for (let n = 1; n <= 12; n++) {
    assert.ok(
      chunks.some((chunk) => chunk.includes(sentence(n))),
      `missing sentence ${n}`
    );
  }

  // The next chunk opens with the closing words of the previous one.
  const overlap = chunks[1].slice(0, chunks[1].indexOf('Sentence number')).trim();
  assert.ok(overlap.length > 0, 'expected overlap words before the first new sentence');
  assert.ok(chunks[0].endsWith(overlap));
});

test('chunkText keeps short text and joins a short ending to the previous chunk', () => {
  assert.deepEqual(chunkText('Too short.', 1000, 0), ['Too short.']);

  const paragraph = `${'word '.repeat(18)}end.`;
  assert.deepEqual(chunkText(`${paragraph} The code is ZX-81.`, 100, 0), [
    `${paragraph} The code is ZX-81.`,
  ]);
  assert.deepEqual(chunkText('   ', 1000, 0), []);
});
