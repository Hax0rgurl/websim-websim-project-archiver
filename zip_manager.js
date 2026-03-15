import JSZip from 'jszip';
import { updateStatus, logToUI } from './ui.js';
import { formatBytes } from './utils.js';

export const BATCH_SIZE_LIMIT = 900 * 1024 * 1024; // 900MB

export const batchManager = {
    zip: null,
    currentSize: 0,
    part: 1,
    locked: false,
    username: 'backup',
    btnRef: null,

    init(username, btnElement) {
        this.zip = new JSZip();
        this.currentSize = 0;
        this.part = 1;
        this.locked = false;
        this.username = username;
        this.btnRef = btnElement;
    },

    async addFiles(pathPrefix, files) {
        while(this.locked) await new Promise(r => setTimeout(r, 100));
        this.locked = true;

        try {
            let addedSize = 0;
            for(const c of Object.values(files)) addedSize += c.byteLength;

            if (this.currentSize + addedSize > BATCH_SIZE_LIMIT) {
                await this.flush();
            }

            const folder = this.zip.folder(pathPrefix);
            for(const [path, content] of Object.entries(files)) {
                const isExecutable = path.endsWith('.sh') || path.endsWith('.command') || path.endsWith('.bat');
                const options = isExecutable ? { unixPermissions: "755" } : {};
                folder.file(path, content, options);
            }
            this.currentSize += addedSize;
        } finally {
            this.locked = false;
        }
    },

    async flush() {
        console.log(`[Batch] 📦 Splitting Batch Part ${this.part}...`);
        if (this.btnRef) this.btnRef.textContent = `Saving Part ${this.part}...`;
        
        try {
            const content = await this.zip.generateAsync({ type: "blob", platform: "UNIX" });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(content);
            a.download = `${this.username}_part${this.part}.zip`;
            a.click();
            URL.revokeObjectURL(a.href);
        } catch(e) {
            console.error("[Batch] Flush failed:", e);
        }

        this.part++;
        this.zip = new JSZip();
        this.currentSize = 0;
        await new Promise(r => setTimeout(r, 1000));
    },

    async finish(statElement) {
        if (this.currentSize === 0) return;
        while(this.locked) await new Promise(r => setTimeout(r, 100));
        this.locked = true;
        
        if (this.btnRef) this.btnRef.textContent = "Saving Final Zip...";
        try {
            const content = await this.zip.generateAsync({ type: "blob", platform: "UNIX" }, (meta) => {
                if (statElement) statElement.textContent = `Zipping: ${meta.percent.toFixed(1)}%`;
            });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(content);
            a.download = `${this.username}_final_part${this.part}.zip`;
            a.click();
            URL.revokeObjectURL(a.href);
        } finally {
            this.locked = false;
        }
    }
};

export const zipQueue = {
    queue: [],
    processing: false,
    add: function(task, uiId) {
        this.queue.push({ task, uiId });
        this.process();
    },
    process: async function() {
        if (this.processing || this.queue.length === 0) return;
        this.processing = true;
        const { task, uiId } = this.queue.shift();
        
        try {
            if (uiId) updateStatus(uiId, 'loading', 'Zipping (BG)...');
            await task();
            if (uiId) updateStatus(uiId, 'done', 'Saved');
        } catch (e) {
            console.error("Background zip task failed", e);
            if (uiId) updateStatus(uiId, 'error', 'Zip Error');
        } finally {
            this.processing = false;
            setTimeout(() => this.process(), 50);
        }
    }
};

export const generateReadme = (title, count) => `# ${title || 'WebSim Project'}
## Archive Info
- **Project Title:** ${title}
- **Total Versions:** ${count}
- **Archived on:** ${new Date().toLocaleString()}

## Setting up Local AI (Ollama)
By default, web browsers block web apps from talking to local servers due to strict CORS (Cross-Origin Resource Sharing) security policies. 
To use Ollama with this exported app, you **MUST** restart Ollama to allow local browser connections.

**Mac / Linux:**
Open a new terminal window and run:
\`OLLAMA_ORIGINS="*" ollama serve\`

**Windows (Command Prompt):**
Open Command Prompt and run:
\`set OLLAMA_ORIGINS="*" && ollama serve\`

## Local Execution
To run this project, you MUST use a local web server because browsers block modern JavaScript imports via the \`file://\` protocol.

**Easiest way:**
1. Open this folder in **VS Code**.
2. Install the **Live Server** extension.
3. Right-click \`index.html\` and select "Open with Live Server".

**Command Line alternatives (run in this folder):**
- **Python:** \`python -m http.server 8000\` (then open http://localhost:8000)
- **Node.js:** \`npx serve\`

*Note: A \`websim.js\` shim has been included to mock basic WebSim APIs (user auth, image gen, database).*

## How to restore Git History
This folder contains the raw data needed to reconstruct the git history of your project.
Run the included \`restore_git.sh\` script in a terminal (Bash/Git Bash).
`;

export const generateWindowsServerScript = () => `@echo off
cd /d "%~dp0"
echo Starting local web server...
echo Please leave this window open.
echo Open http://localhost:8000 in your browser.
python -m http.server 8000
if %errorlevel% neq 0 (
    echo Python not found, trying npx...
    npx serve
)
pause
`;

export const generateMacServerScript = () => `#!/bin/bash
cd "$(dirname "$0")"
echo "Starting local web server..."
echo "Please leave this window open."
echo "Open http://localhost:8000 in your browser."
python3 -m http.server 8000 || python -m http.server 8000 || npx serve
`;

export const generateGitRestoreScript = () => `#!/bin/bash
set -e
if [ -d ".git" ]; then echo "Error: .git directory already exists."; exit 1; fi
echo "Initializing Git Repository..."
git init -b main
if [ ! -f "commit_log.txt" ]; then echo "Error: commit_log.txt not found."; exit 1; fi
TOTAL_VERSIONS=$(wc -l < commit_log.txt)
CURRENT=0
while IFS="|" read -r ver date author msg; do
    CURRENT=$((CURRENT+1))
    echo "[git-restore] Processing Version \${ver} (\${CURRENT}/\${TOTAL_VERSIONS})..."
    find . -maxdepth 1 -not -name '.git' -not -name 'revisions' -not -name 'restore_git.sh' -not -name 'commit_log.txt' -not -name 'README.md' -not -name '.gitignore' -not -name '.' -not -name '..' -exec rm -rf {} +
    if [ -d "revisions/\${ver}" ]; then cp -a "revisions/\${ver}/." . 2>/dev/null || true; fi
    git add .
    if git diff --cached --quiet; then
        GIT_AUTHOR_DATE="\${date}" GIT_COMMITTER_DATE="\${date}" git commit --allow-empty -m "Version \${ver}: \${msg} (No Changes)" --author="\${author} <\${author}@websim.ai>" --quiet
    else
        GIT_AUTHOR_DATE="\${date}" GIT_COMMITTER_DATE="\${date}" git commit -m "Version \${ver}: \${msg}" --author="\${author} <\${author}@websim.ai>" --quiet
    fi
done < commit_log.txt
echo "Restoration Complete!"
`;