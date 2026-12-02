param([Parameter(Mandatory = $true)][string]$Executable)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class HTMLReviewDesktopSmoke {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct ShellExecuteInfo {
        public int Size;
        public uint Mask;
        public IntPtr Window;
        public string Verb, File, Parameters, Directory;
        public int Show;
        public IntPtr Instance, ItemList;
        public string ClassName;
        public IntPtr ClassKey;
        public uint HotKey;
        public IntPtr Icon, Process;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool ShellExecuteEx(ref ShellExecuteInfo info);
    [DllImport("kernel32.dll")]
    private static extern int GetProcessId(IntPtr process);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out int process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, IntPtr lParam,
        uint flags, uint timeout, out IntPtr result);

    public static Process OpenWith(string file, string progId) {
        // Use the registered class and open verb without changing the user's default app.
        var info = new ShellExecuteInfo {
            Size = Marshal.SizeOf(typeof(ShellExecuteInfo)), Mask = 0x41,
            Verb = "open", File = file, ClassName = progId, Show = 1
        };
        if (!ShellExecuteEx(ref info)) throw new Win32Exception(Marshal.GetLastWin32Error());
        if (info.Process == IntPtr.Zero) throw new InvalidOperationException("Open With did not start a process.");
        try { return Process.GetProcessById(GetProcessId(info.Process)); }
        finally { CloseHandle(info.Process); }
    }

    public static bool IsDialog(IntPtr window, int expectedProcess) {
        int owner;
        GetWindowThreadProcessId(window, out owner);
        var name = new StringBuilder(256);
        GetClassName(window, name, name.Capacity);
        return owner == expectedProcess && name.ToString() == "#32770";
    }

    public static string Title(IntPtr window) {
        var title = new StringBuilder(512);
        GetWindowText(window, title, title.Capacity);
        return title.ToString();
    }

    public static bool HasWindowIcon(IntPtr window) {
        // WM_GETICON requests the HICON assigned to this specific window.
        foreach (int size in new[] {1, 0, 2}) {
            IntPtr icon;
            if (SendMessageTimeout(window, 0x7f, new IntPtr(size), IntPtr.Zero, 2, 1000, out icon) != IntPtr.Zero
                && icon != IntPtr.Zero) return true;
        }
        return false;
    }
}
'@

function Wait-ForWindow([System.Diagnostics.Process]$Application, [string]$Document) {
    $timeout = [Diagnostics.Stopwatch]::StartNew()
    while ($timeout.Elapsed.TotalSeconds -lt 20) {
        $Application.Refresh()
        if ($Application.HasExited) { throw 'HTML Review exited before showing the document window.' }
        if ($Application.MainWindowHandle -ne [IntPtr]::Zero -and $Application.MainWindowTitle.Contains($Document)) {
            return $Application.MainWindowHandle
        }
        Start-Sleep -Milliseconds 100
    }
    throw "HTML Review did not show a window for $Document."
}

function Invoke-Shortcut([IntPtr]$Window, [int]$ApplicationId, [string]$Keys) {
    [void][HTMLReviewDesktopSmoke]::SetForegroundWindow($Window)
    Write-Host "Waiting for the Windows foreground app before $Keys."
    $foregroundTimeout = [Diagnostics.Stopwatch]::StartNew()
    while ([HTMLReviewDesktopSmoke]::GetForegroundWindow() -ne $Window -and $foregroundTimeout.Elapsed.TotalSeconds -lt 90) {
        Start-Sleep -Milliseconds 100
    }
    if ([HTMLReviewDesktopSmoke]::GetForegroundWindow() -ne $Window) {
        $other = [HTMLReviewDesktopSmoke]::Title([HTMLReviewDesktopSmoke]::GetForegroundWindow())
        throw "HTML Review is not the foreground window for $Keys. Foreground window: $other"
    }
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
    $dialog = [IntPtr]::Zero
    $timeout = [Diagnostics.Stopwatch]::StartNew()
    while ($timeout.Elapsed.TotalSeconds -lt 10) {
        $candidate = [HTMLReviewDesktopSmoke]::GetForegroundWindow()
        if ($candidate -ne $Window -and [HTMLReviewDesktopSmoke]::IsDialog($candidate, $ApplicationId)) {
            $dialog = $candidate
            break
        }
        Start-Sleep -Milliseconds 100
    }
    if ($dialog -eq [IntPtr]::Zero) { throw "$Keys did not open a native HTML Review file dialog." }
    $title = [HTMLReviewDesktopSmoke]::Title($dialog)
    if (!$title) { throw "The native dialog for $Keys did not have a title." }
    [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
    $timeout.Restart()
    while ([HTMLReviewDesktopSmoke]::IsWindow($dialog) -and $timeout.Elapsed.TotalSeconds -lt 10) {
        Start-Sleep -Milliseconds 100
    }
    if ([HTMLReviewDesktopSmoke]::IsWindow($dialog)) { throw "Escape did not cancel the dialog for $Keys." }
    return $title
}

function Close-SmokeApplication([System.Diagnostics.Process]$Application) {
    if (!$Application -or $Application.HasExited) { return }
    [void]$Application.CloseMainWindow()
    if (!$Application.WaitForExit(10000)) {
        $Application.Kill()
        $Application.WaitForExit()
        throw 'The installed HTML Review window did not close normally.'
    }
}

# ShellExecuteEx uses exactly the registered command, so its separate cold launch
# uses the normal profile. Protect any existing data and clean only the profiles
# created by this run.
$appData = [Environment]::GetFolderPath('ApplicationData')
$defaultProfiles = @('HTML Review', 'html-review') | ForEach-Object { Join-Path $appData $_ }
foreach ($defaultProfile in $defaultProfiles) {
    if (Test-Path -LiteralPath $defaultProfile) {
        throw "Run the interactive Open With check in a fresh Windows profile. Existing app data: $defaultProfile"
    }
}

$directory = Join-Path ([IO.Path]::GetTempPath()) ("HTML Review GUI " + [guid]::NewGuid())
$documentName = "$([char]0x4e2d)$([char]0x6587) desktop smoke.html"
$document = Join-Path $directory $documentName
$profile = Join-Path $directory 'profile'
$application = $null
try {
    [void](New-Item -Path $directory -ItemType Directory)
    Set-Content -LiteralPath $document -Value '<!doctype html><h1>Installed GUI smoke</h1>' -Encoding UTF8
    $application = Start-Process -FilePath $Executable -ArgumentList @(
        ('"--user-data-dir={0}"' -f $profile), ('"{0}"' -f $document)
    ) -PassThru
    $window = Wait-ForWindow $application $documentName
    if (![HTMLReviewDesktopSmoke]::HasWindowIcon($window)) { throw 'The installed application window has no assigned HICON.' }

    $open = Invoke-Shortcut $window $application.Id '^o'
    $openNew = Invoke-Shortcut $window $application.Id '^n'
    $save = Invoke-Shortcut $window $application.Id '^+s'
    if ($open -ne $openNew -or $open -eq $save) {
        throw "The shortcut dialog types did not match open/open/save: $open / $openNew / $save."
    }
    Write-Output "PASS window HICON and native keyboard dialogs: Ctrl+O ($open), Ctrl+N ($openNew), Ctrl+Shift+S ($save). Escape closed each dialog."
    Close-SmokeApplication $application
    $application = $null

    $application = [HTMLReviewDesktopSmoke]::OpenWith($document, 'HTMLReview.HTML')
    [void](Wait-ForWindow $application $documentName)
    Write-Output 'PASS Windows ShellExecuteEx Open With launched the installed application with the Unicode document.'
}
finally {
    try { Close-SmokeApplication $application }
    finally {
        foreach ($temporaryPath in @($directory) + $defaultProfiles) {
            if (Test-Path -LiteralPath $temporaryPath) { Remove-Item -LiteralPath $temporaryPath -Recurse -Force }
        }
    }
}
