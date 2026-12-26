# Runs a program that can only change one folder: sandbox.ps1 <folder> <program> <arguments>...
# An AppContainer, the sandbox of Store apps: Windows itself keeps it off the network and out of every folder that doesn't
# name it. It may read the program's own folder. Everything it started ends with this script.
$ErrorActionPreference = 'Stop'
$folder, $program, $rest = $args
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class Sandbox {
  [StructLayout(LayoutKind.Sequential)] struct Capabilities { public IntPtr Sid, List; public int Count, Reserved; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup {
    public int Size; public string Reserved, Desktop, Title; public int X, Y, Width, Height, Columns, Rows, Fill, Flags; public short Show, Reserved2;
    public IntPtr Reserved3, Input, Output, Error, Attributes; }
  [StructLayout(LayoutKind.Sequential)] struct Started { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
  [StructLayout(LayoutKind.Sequential)] struct Limits {
    public long ProcessTime, JobTime; public int Flags; public UIntPtr MinSet, MaxSet; public int Active; public UIntPtr Affinity; public int Priority, Scheduling;
    public ulong A, B, C, D, E, F; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }
  [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int CreateAppContainerProfile(string name, string title, string about, IntPtr caps, int count, out IntPtr sid);
  [DllImport("userenv.dll", CharSet = CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr a, IntPtr b);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string program, System.Text.StringBuilder line, IntPtr a, IntPtr b, bool inherit, int flags, IntPtr env, string cwd, ref Startup startup, out Started started);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
  [DllImport("kernel32.dll")] static extern bool SetHandleInformation(IntPtr handle, int mask, int flags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr a, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern int ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr handle, int ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out int code);
  static IntPtr sid;
  static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
  public static string Sid(string name) {
    if (CreateAppContainerProfile(name, name, name, IntPtr.Zero, 0, out sid) != 0) Marshal.ThrowExceptionForHR(DeriveAppContainerSidFromAppContainerName(name, out sid));
    return new System.Security.Principal.SecurityIdentifier(sid).Value;
  }
  public static int Run(string program, string line, string cwd) {
    var caps = new Capabilities { Sid = sid };
    var capsAt = Marshal.AllocHGlobal(Marshal.SizeOf(caps));
    Marshal.StructureToPtr(caps, capsAt, false);
    var size = IntPtr.Zero;
    InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
    var startup = new Startup { Flags = 0x100, Input = GetStdHandle(-10), Output = GetStdHandle(-11), Error = GetStdHandle(-12), Attributes = Marshal.AllocHGlobal(size) };
    startup.Size = Marshal.SizeOf(startup);
    foreach (var handle in new[] { startup.Input, startup.Output, startup.Error }) SetHandleInformation(handle, 1, 1);
    Check(InitializeProcThreadAttributeList(startup.Attributes, 1, 0, ref size));
    Check(UpdateProcThreadAttribute(startup.Attributes, 0, (IntPtr)0x20009, capsAt, (IntPtr)Marshal.SizeOf(caps), IntPtr.Zero, IntPtr.Zero));
    var job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    var limits = new Limits { Flags = 0x2000 };
    Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)));
    Started started;
    // suspended, no window, extended startup info
    Check(CreateProcessW(program, new System.Text.StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, 0x08080004, IntPtr.Zero, cwd, ref startup, out started));
    Check(AssignProcessToJobObject(job, started.Process));
    ResumeThread(started.Thread);
    WaitForSingleObject(started.Process, -1);
    int code;
    GetExitCodeProcess(started.Process, out code);
    return code;
  }
}
'@
$sid = [Sandbox]::Sid('Supplydrop.Blender')
function Allow($path, $rights) {
  icacls $path /grant "*${sid}:$rights" /T /Q | Out-Null
  if ($LASTEXITCODE) { throw "Could not let the sandbox use $path" }
}
function Allowed($path) {
  (Get-Acl -LiteralPath $path).Access | Where-Object { $_.IdentityReference.Value -eq $sid -or $_.IdentityReference.Value -like '*Supplydrop.Blender' }
}
$blender = Split-Path $program
if (-not (Allowed $blender)) {
  # Each file by itself, because uv links files from its cache and those inherit nothing here. The folder
  # comes last: its permission says that the rest is done.
  Allow "$blender\*" 'RX'
  Allow $blender '(OI)(CI)RX'
}
if (-not (Allowed $folder)) { Allow $folder '(OI)(CI)M' }
$env:TEMP = $env:TMP = $env:BLENDER_USER_RESOURCES = $folder
$line = (@($program) + $rest | ForEach-Object { '"' + $_ + '"' }) -join ' '
exit [Sandbox]::Run($program, $line, $folder)
