// The processes that the packaged app runs, and which of them has a given text in its environment: for
// packaging/probe.cjs, in the check's own copy only. The system is asked, not the app. On Linux the
// framework writes its processes' titles over the place where the system shows their environment, so the
// memory they keep it in is read; the app's own process may read that of the ones it started.
/* global require, module */
/* eslint-disable @typescript-eslint/no-require-imports */
const { Buffer } = require("node:buffer");
const { setTimeout: sleep } = require("node:timers/promises");
const { execFileSync } = require("node:child_process");
const { closeSync, openSync, readdirSync, readFileSync, readSync } = require("node:fs");

const typeOf = (command) => /--type=([a-z-]+)/.exec(command)?.[1] ?? "other";

/** Every process below this one: [{ pid, type }]. */
function below(rows) {
  const found = new Set([process.pid]);
  for (let before = 0; before !== found.size; ) {
    before = found.size;
    for (const r of rows) if (found.has(r.parent)) found.add(r.pid);
  }
  return rows.filter((r) => r.pid !== process.pid && found.has(r.pid));
}

/** Whether each text is in what the process itself wrote: its heap, its stack and the memory of its allocators. */
function linuxHas(pid, texts) {
  const found = texts.map(() => false);
  const step = 1 << 20;
  const buffer = Buffer.alloc(step + Math.max(...texts.map((t) => t.length)));
  const mem = openSync(`/proc/${pid}/mem`, "r");
  try {
    for (const line of readFileSync(`/proc/${pid}/maps`, "utf8").split("\n")) {
      const m = /^([0-9a-f]+)-([0-9a-f]+) rw\S* \S+ \S+ 0\s*(.*)$/.exec(line);
      if (!m || (m[3] !== "" && !/^\[(?!vvar|vsyscall)/.test(m[3]))) continue;
      const end = parseInt(m[2], 16);
      for (let at = parseInt(m[1], 16); at < end; at += step) {
        let n = 0;
        try {
          n = readSync(mem, buffer, 0, Math.min(buffer.length, end - at), at);
        } catch {
          // A page that is gone by now.
        }
        texts.forEach((t, k) => (found[k] ||= buffer.subarray(0, n).includes(t)));
      }
    }
    return found;
  } finally {
    closeSync(mem);
  }
}

/** Every process there is, but those that have ended and only wait to be told so: they have no environment any more. */
function linuxRows() {
  return readdirSync("/proc").filter((d) => /^\d+$/.test(d)).flatMap((pid) => {
    try {
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      if (/^State:\s*[ZX]/m.test(status)) return [];
      return [{ pid: Number(pid), parent: Number(/^PPid:\s*(\d+)$/m.exec(status)[1]), type: typeOf(readFileSync(`/proc/${pid}/cmdline`, "utf8")) }];
    } catch {
      return [];
    }
  });
}

function macRows() {
  return execFileSync("/bin/ps", ["-axww", "-o", "pid=,ppid=,stat=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+([^Z\s]\S*)\s+(.*)$/.exec(line);
    return m && !m[4].startsWith("/bin/ps") ? [{ pid: Number(m[1]), parent: Number(m[2]), type: typeOf(m[4]) }] : [];
  });
}

/** Whether each text is in the environment that `ps` shows of the process. */
function macHas(pid, texts) {
  const shown = execFileSync("/bin/ps", ["-Eww", "-o", "command=", "-p", String(pid)], { encoding: "utf8", maxBuffer: 1 << 26 });
  return [...texts.map((t) => shown.includes(t)), shown];
}

/** The variable that every process has is looked for too: where it is not found, the environment was not looked at. */
function unix(rowsNow, hasEach, text) {
  return below(rowsNow()).flatMap(({ pid, type }) => {
    try {
      const [read, has, shown] = hasEach(pid, [`PATH=${process.env.PATH}`, text]);
      return [{ type: read ? type : `unread ${type} (${(shown ?? "").slice(0, 300)})`, has }];
    } catch (e) {
      // Ended since, or not to be read.
      return rowsNow().some((r) => r.pid === pid) ? [{ type: `unread ${type} (${String(e.message).slice(0, 300)})`, has: false }] : [];
    }
  });
}

// The environment where Windows keeps it, in each process's own parameters (64-bit).
const WINDOWS = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Env {
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, IntPtr[] info, int size, IntPtr got);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr h, IntPtr at, byte[] to, IntPtr size, out IntPtr got);
  static byte[] Read(IntPtr h, long at, int size) {
    byte[] b = new byte[size]; IntPtr got;
    if (!ReadProcessMemory(h, new IntPtr(at), b, new IntPtr(size), out got)) throw new Exception("cannot read");
    return b;
  }
  public static string Of(int pid) {
    IntPtr h = OpenProcess(0x410, false, pid);
    if (h == IntPtr.Zero) throw new Exception("cannot open");
    IntPtr[] info = new IntPtr[6];
    if (NtQueryInformationProcess(h, 0, info, 48, IntPtr.Zero) != 0) throw new Exception("cannot ask");
    long at = BitConverter.ToInt64(Read(h, info[1].ToInt64() + 0x20, 8), 0);
    int size = (int)BitConverter.ToInt64(Read(h, at + 0x3F0, 8), 0);
    return Encoding.Unicode.GetString(Read(h, BitConverter.ToInt64(Read(h, at + 0x80, 8), 0), size));
  }
}
'@
$all = @(Get-CimInstance Win32_Process | ForEach-Object {
  $shown = ''
  if ($_.ExecutablePath -eq $env:CHECKED_EXE) { try { $shown = [Env]::Of($_.ProcessId) } catch { $shown = 'not read: ' + $_.Exception.Message } }
  @{ pid = $_.ProcessId; parent = $_.ParentProcessId; command = [string]$_.CommandLine; shown = $shown; ours = ($_.ExecutablePath -eq $env:CHECKED_EXE) }
})
ConvertTo-Json -Compress $all`;

function windows(text) {
  const exe = `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const encoded = Buffer.from(WINDOWS, "utf16le").toString("base64");
  const out = execFileSync(exe, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, CHECKED_EXE: process.execPath }, stdio: ["ignore", "pipe", "inherit"] });
  // The framework itself gives a page's process a few of the system's variables only, without PATH.
  return below(JSON.parse(out)).filter((r) => r.ours).map((r) => {
    const type = typeOf(r.command);
    const shown = /(?:^|\0)SystemRoot=/i.test(r.shown);
    return { type: shown ? type : `unread ${type} (${r.shown.split("\0").map((v) => v.split("=", 1)[0]).join(" ")})`, has: r.shown.includes(text) };
  });
}

const look = (text) => (process.platform === "win32" ? windows(text) : process.platform === "darwin" ? unix(macRows, macHas, text) : unix(linuxRows, linuxHas, text));

/**
 * [{ type, has }] of every process below this one, the text being in its environment or not. A process that
 * is just being started shows none yet, so the system is asked until each one shows its own, for 15 s at the
 * most; a type that then starts with "unread" could not be looked at. Whatever had the text at any time counts.
 */
module.exports = async (text) => {
  const had = [];
  for (const end = Date.now() + 15_000; ; await sleep(500)) {
    const now = look(text);
    if (Date.now() > end || !now.some((p) => p.type.startsWith("unread"))) return [...had, ...now];
    had.push(...now.filter((p) => p.has));
  }
};
