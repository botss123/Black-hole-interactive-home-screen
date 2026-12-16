import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import log from '../../src/main/log.js';

describe('log', () => {
  it('appends formatted lines (bigint as hex) to logs/main.log', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-log-'));
    process.env.REVISELAB_LOG_CONSOLE = '0';
    const file = log.init(path.join(dir, 'logs'));
    log('attach', { parent: 0x1234n }, 255n);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toMatch(/attach \{"parent":"0x1234"\} 0xff\n$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
