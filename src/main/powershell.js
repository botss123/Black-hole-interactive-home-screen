'use strict';
// Runs a PowerShell script hidden, with UTF-8 output, and returns stdout.
// -EncodedCommand avoids every quoting problem; -STA is needed for shell COM objects.

const childProcess = require('node:child_process');

const encodeCommand = (script) => Buffer.from(String(script), 'utf16le').toString('base64');

/**
 * @param {string} script
 * @param {{timeoutMs?: number, spawn?: Function}} [opts]
 * @returns {Promise<string>}
 */
function runPowerShell(script, { timeoutMs = 60000, spawn = childProcess.spawn } = {}) {
  // Force UTF-8 on the pipe so non-ASCII names (Sekiro™) are not mangled by the OEM code page.
  const full = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $ProgressPreference = "SilentlyContinue"; ' + script;
  const args = ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeCommand(full)];
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    const out = [];
    const err = [];
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(reject, new Error(`PowerShell timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (d) => out.push(Buffer.from(d)));
    child.stderr.on('data', (d) => err.push(Buffer.from(d)));
    child.on('error', (e) => finish(reject, e));
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8');
      const stderr = Buffer.concat(err).toString('utf8');
      if (code === 0) finish(resolve, stdout);
      else finish(reject, new Error(`PowerShell exited with ${code}: ${stderr.trim() || stdout.trim()}`));
    });
  });
}

module.exports = { runPowerShell, encodeCommand };
