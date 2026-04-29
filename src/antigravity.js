const { exec, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { delay } = require('./utils');

// Write a temporary PowerShell script and execute it
function runPowerShell(script, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const dataDir = path.join(__dirname, '..', 'data');
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

        const tmpFile = path.join(dataDir, `_ps_${Date.now()}.ps1`);
        fs.writeFileSync(tmpFile, script, 'utf-8');

        exec(`powershell -ExecutionPolicy Bypass -File "${tmpFile}"`, { timeout }, (error, stdout, stderr) => {
            try { fs.unlinkSync(tmpFile); } catch (e) { /* ignore */ }

            if (error) {
                reject(new Error(`PowerShell error: ${stderr || error.message}`));
            } else {
                resolve(stdout.trim());
            }
        });
    });
}

class AntigravityAutomation {
    constructor(io) {
        this.io = io;
        this.projectFolder = null;
        this.projectFolderName = null;
    }

    emit(event, data) {
        if (this.io) {
            this.io.emit(event, data);
        }
    }

    // Create project folder on Desktop
    createProjectFolder(taskDescription) {
        // Just use a clean, safe, simple timestamp name to avoid any matching mismatches
        const uniqueId = Math.random().toString(36).substring(2, 8);
        this.projectFolderName = `project_${uniqueId}`;
        this.projectFolder = path.join(
            process.env.USERPROFILE || 'C:\\Users\\OMEN',
            'Desktop',
            this.projectFolderName
        );

        if (!fs.existsSync(this.projectFolder)) {
            fs.mkdirSync(this.projectFolder, { recursive: true });
        }

        this.emit('log', { type: 'success', message: `📁 Created project folder: ${this.projectFolderName}` });
        return this.projectFolder;
    }

    // Launch Antigravity using `antigravity .` in the project folder
    async launchAntigravity() {
        this.emit('log', { type: 'info', message: '🚀 Launching Antigravity with `antigravity .`...' });

        return new Promise((resolve, reject) => {
            // Spawn `antigravity .` in the project folder directory
            // We disable workspace trust modal so it doesn't block inputs
            const child = spawn('antigravity', ['.', '--disable-workspace-trust'], {
                cwd: this.projectFolder,
                shell: true,
                detached: true,
                stdio: 'ignore'
            });

            child.unref(); // Let it run independently

            child.on('error', (err) => {
                this.emit('log', { type: 'warning', message: `⚠️ Antigravity spawn note: ${err.message}` });
            });

            // Don't wait for the process — it stays open
            resolve();
        });
    }

    // Find ONLY the Antigravity window matching our project folder
    async findProjectWindow() {
        const folderName = this.projectFolderName;
        const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32AG {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@

# Look specifically for a window with our project folder name in the title
$procs = Get-Process | Where-Object { 
    $_.MainWindowTitle -like '*${folderName}*'
} | Where-Object { $_.MainWindowHandle -ne 0 }

if ($procs) {
    $hwnd = $procs[0].MainWindowHandle
    [Win32AG]::ShowWindow($hwnd, 9) | Out-Null
    Start-Sleep -Milliseconds 500
    [Win32AG]::SetForegroundWindow($hwnd) | Out-Null
    Write-Output "FOCUSED"
} else {
    Write-Output "NOT_FOUND"
}
`;
        return await runPowerShell(script);
    }

    // Wait until the Antigravity window for our project appears
    async waitForAntigravityWindow(maxWaitMs = 60000) {
        this.emit('log', { type: 'info', message: '⏳ Waiting for Antigravity window to appear...' });

        const startTime = Date.now();
        const checkInterval = 3000;

        while (Date.now() - startTime < maxWaitMs) {
            const result = await this.findProjectWindow();
            if (result === 'FOCUSED') {
                this.emit('log', { type: 'success', message: '✅ Antigravity window found and focused!' });
                return true;
            }

            const elapsed = Math.round((Date.now() - startTime) / 1000);
            this.emit('log', { type: 'info', message: `🔍 Waiting for Antigravity window... (${elapsed}s)` });
            await delay(checkInterval);
        }

        return false;
    }

    // Set clipboard from a file (avoids all escaping issues)
    async setClipboard(text) {
        const tmpTextFile = path.join(__dirname, '..', 'data', `_clip_${Date.now()}.txt`);
        fs.writeFileSync(tmpTextFile, text, 'utf-8');

        const escapedPath = tmpTextFile.replace(/\\/g, '\\\\');
        const script = `
$text = Get-Content -Path "${escapedPath}" -Raw -Encoding UTF8
Set-Clipboard -Value $text
Remove-Item -Path "${escapedPath}" -Force -ErrorAction SilentlyContinue
Write-Output "CLIPBOARD_SET"
`;
        await runPowerShell(script);
    }

    // Send a prompt to the Antigravity chat via clipboard paste in one solid block
    async sendPrompt(prompt) {
        this.emit('log', { type: 'info', message: `⚡ Sending prompt to Antigravity (${prompt.substring(0, 60)}...)` });

        // Save prompt directly to the temp clipboard file
        const tmpTextFile = path.join(__dirname, '..', 'data', `_clip_${Date.now()}.txt`);
        fs.writeFileSync(tmpTextFile, prompt, 'utf-8');
        const escapedPath = tmpTextFile.replace(/\\/g, '\\\\');

        const folderName = this.projectFolderName;

        // Perform everything in one tight script so the user clicking doesn't steal focus
        const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32AG {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@

# 1. Read file to clipboard
$text = Get-Content -Path "${escapedPath}" -Raw -Encoding UTF8
Set-Clipboard -Value $text

# 2. Find the window
$procs = Get-Process | Where-Object { $_.MainWindowTitle -like '*${folderName}*' } | Where-Object { $_.MainWindowHandle -ne 0 }

if (!$procs) {
    Write-Output "ERROR: Window not found"
    Exit
}

$hwnd = $procs[0].MainWindowHandle

# 3. Focus the window
[Win32AG]::ShowWindow($hwnd, 9) | Out-Null
Start-Sleep -Milliseconds 200
[Win32AG]::SetForegroundWindow($hwnd) | Out-Null
Start-Sleep -Milliseconds 500

# Extra safety: use AppActivate with the exact Process ID just before sending keys
$wshell = New-Object -ComObject wscript.shell
$wshell.AppActivate($procs[0].Id) | Out-Null
Start-Sleep -Milliseconds 500

Add-Type -AssemblyName System.Windows.Forms

# 4. Send keys (Ctrl+V to paste, Enter to send)
# We use SendWait as it interacts directly with the active message loop
# (Removed Ctrl+L because it toggles the panel closed if it's already open)
Start-Sleep -Milliseconds 1500

[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 1000

[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')

# Clean up
Remove-Item -Path "${escapedPath}" -Force -ErrorAction SilentlyContinue

Write-Output "SENT"
`;

        const result = await runPowerShell(script, 15000);

        if (result.includes("ERROR")) {
            throw new Error(`Antigravity window for "${folderName}" could not be found or kept focus.`);
        }

        this.emit('log', { type: 'success', message: '📤 Prompt sent to Antigravity!' });
    }

    // Wait for Antigravity to process the prompt
    async waitForResponse(timeout = 120000) {
        this.emit('log', { type: 'info', message: `⏳ Waiting for Antigravity to process (${Math.round(timeout / 1000)}s)...` });
        await delay(timeout);
        this.emit('log', { type: 'info', message: '📋 Antigravity processing time elapsed.' });
        return 'Response processing completed.';
    }

    // Full initialization: create folder, launch antigravity, wait for window
    async initialize(taskDescription, isSelfImprove = false) {
        this.emit('log', { type: 'info', message: '🏗️ Setting up Antigravity workspace...' });

        // Step 1: Create project folder
        this.createProjectFolder(taskDescription);

        // Step 1.5: If auto-improving, clone this actual codebase into the folder
        if (isSelfImprove) {
            this.emit('log', { type: 'info', message: '🤖 Auto-Improve Mode: Cloning AI codebase into workspace...' });
            try {
                const sourceDir = path.join(__dirname, '..');
                // Robocopy is extremely fast and natively supports multi-directory exclusions on Windows
                // /XD excludes directories, /XF excludes files
                const cmd = `robocopy "${sourceDir}" "${this.projectFolder}" /E /XD node_modules .git .gemini "data\\results" /XF session_state.json`;
                const { execSync } = require('child_process');

                // Robocopy returns exit codes < 8 for successful executions (0-7 means copied, skipped, matched etc)
                execSync(cmd, { stdio: 'ignore' });
            } catch (error) {
                // If status > 7, it's a real failure. Otherwise it's normal robocopy exit behavior.
                if (error.status >= 8) {
                    this.emit('log', { type: 'error', message: '❌ Error cloning codebase for auto-improvement.' });
                    console.error('Robocopy failed:', error);
                }
            }
        }

        // Step 2: Launch Antigravity in that folder
        await this.launchAntigravity();

        // Step 3: Wait for the Antigravity window to appear (up to 60 seconds)
        this.emit('log', { type: 'info', message: '⏳ Waiting for Antigravity to fully start (this may take 30-60s)...' });
        await delay(10000); // Initial wait for process to start

        const windowFound = await this.waitForAntigravityWindow(60000);
        if (!windowFound) {
            throw new Error(
                `Antigravity window did not appear for folder "${this.projectFolderName}". ` +
                `Please ensure Antigravity is installed and the "antigravity" command works in your terminal.`
            );
        }

        // Step 4: Wait a bit more for the chat interface to fully load
        this.emit('log', { type: 'info', message: '⏳ Waiting for Antigravity chat to initialize...' });
        await delay(10000);

        this.emit('log', { type: 'success', message: '✅ Antigravity workspace ready!' });
    }
}

module.exports = AntigravityAutomation;
