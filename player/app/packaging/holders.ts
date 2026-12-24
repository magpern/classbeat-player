// What still runs, and what holds a file, as the system itself says it: for packaging/ended.ts.
import { execFileSync } from "node:child_process";

/** How long one question to the system may take. */
export const CALL_MS = 30_000;

/** What a program of the system says. One that hangs is ended at the limit, and that is an error. */
export const run = (file: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env, limitMs = CALL_MS): string =>
  execFileSync(file, args, { encoding: "utf8", maxBuffer: 1 << 26, env, timeout: limitMs, killSignal: "SIGKILL" });

const powershell = (args: readonly string[], env?: NodeJS.ProcessEnv): string => run("powershell.exe", ["-NoProfile", "-NonInteractive", ...args], env);

/**
 * One line for each running process: its number and its command line, on Windows its name and its program
 * between the two. A process that is just ending on Windows has only the first two.
 */
export function processes(): string[] {
  const listed =
    process.platform === "win32"
      ? powershell(["-Command", "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.Name, $_.ExecutablePath, $_.CommandLine }"])
      : run("ps", ["-axww", "-o", "pid=,args="]);
  return listed.split(/\r?\n/).map((line) => line.trim());
}

// Windows' own answer to "who uses this file", as an installer asks it (the Restart Manager).
const WINDOWS = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Started;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session; public int Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint session, uint files, string[] names, uint apps, IntPtr app, uint services, IntPtr service);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmGetList(uint session, out uint needed, ref uint got, [In, Out] Info[] all, ref uint reasons);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
  static void Check(int result) { if (result != 0) throw new Exception("the system answered " + result); }
  public static void Say(string file) {
    uint session, needed, got = 64, reasons = 0; Info[] all = new Info[64];
    Check(RmStartSession(out session, 0, new StringBuilder(33)));
    try {
      Check(RmRegisterResources(session, 1, new string[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero));
      Check(RmGetList(session, out needed, ref got, all, ref reasons));
      for (int i = 0; i < got; i++) Console.WriteLine(all[i].Pid + " " + all[i].Name);
    } finally { RmEndSession(session); }
  }
}
'@
[Holders]::Say($env:HELD_FILE)`;

/** The processes that hold `file`, each by its number and name. Only Windows is asked: elsewhere only a program that runs holds its file, and `processes` has it. */
export function holders(file: string): string[] {
  if (process.platform !== "win32") return [];
  const said = powershell(["-EncodedCommand", Buffer.from(WINDOWS, "utf16le").toString("base64")], { ...process.env, HELD_FILE: file });
  return said.split(/\r?\n/).filter((line) => line !== "");
}
