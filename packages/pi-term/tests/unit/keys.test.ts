import { expect, it } from 'vitest';
import { toTerminalSequence } from '../../src/keys.js';

it.each(['\x1b[1;1C', '\x1b[1;1:1C'])('translates extended Right Arrow %j', data => {
  expect(toTerminalSequence(data)).toBe('\x1b[C');
});

it('ignores releases and preserves modified arrow presses', () => {
  expect(toTerminalSequence('\x1b[1;1:3C')).toBeNull();
  expect(toTerminalSequence('\x1b[1;5:2C')).toBe('\x1b[1;5C');
  expect(toTerminalSequence('\x1b[97;5u')).toBe('\x01');
});

it('preserves ordinary text, legacy arrows and bracketed paste', () => {
  for (const data of ['hello', '🙂', '\x1b[C', '\x1b[200~hello\x1b[201~']) {
    expect(toTerminalSequence(data)).toBe(data);
  }
});
