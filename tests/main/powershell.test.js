import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { runPowerShell, encodeCommand } from '../../src/main/powershell.js';

function fakeSpawn({ stdout = '', stderr = '', code = 0, hang = false } = {}) {
  const calls = [];
  const spawn = vi.fn((cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn(() => setTimeout(() => child.emit('close', null), 0));
    calls.push({ cmd, args, opts, child });
    if (!hang) {
      setTimeout(() => {
        if (stdout) child.stdout.emit('data', Buffer.from(stdout, 'utf8'));
        if (stderr) child.stderr.emit('data', Buffer.from(stderr, 'utf8'));
        child.emit('close', code);
      }, 0);
    }
    return child;
  });
  return { spawn, calls };
}

describe('runPowerShell', () => {
  it('runs an encoded, hidden, non-interactive PowerShell and resolves UTF-8 stdout', async () => {
    const { spawn, calls } = fakeSpawn({ stdout: 'Sekiro™' });
    await expect(runPowerShell('Get-StartApps', { spawn })).resolves.toBe('Sekiro™');
    const { cmd, args, opts } = calls[0];
    expect(cmd).toBe('powershell.exe');
    expect(args).toEqual(expect.arrayContaining(['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']));
    const encoded = args[args.indexOf('-EncodedCommand') + 1];
    const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
    expect(decoded).toMatch(/OutputEncoding = \[System\.Text\.Encoding\]::UTF8/);
    expect(decoded.endsWith('; Get-StartApps')).toBe(true);
    expect(encodeCommand('a')).toBe(Buffer.from('a', 'utf16le').toString('base64'));
    expect(opts.windowsHide).toBe(true);
  });
  it('rejects with stderr on a non-zero exit', async () => {
    const { spawn } = fakeSpawn({ stderr: 'bad', code: 1 });
    await expect(runPowerShell('x', { spawn })).rejects.toThrow(/bad/);
  });
  it('kills and rejects on timeout', async () => {
    const { spawn, calls } = fakeSpawn({ hang: true });
    await expect(runPowerShell('x', { spawn, timeoutMs: 5 })).rejects.toThrow(/timed out/);
    expect(calls[0].child.kill).toHaveBeenCalled();
  });
});
