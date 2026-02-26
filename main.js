import JSZip from 'jszip';
import { getAllUserProjectsGenerator } from './api_user.js';
import { getProjectHtml } from './api_html.js';
import { getAssets, processAssets } from './api_assets.js';
import { getAllProjectRevisions, getProjectById, getRevisionDetails } from './api_project.js';
import { upsertProject, updateProjectStatus, getProjectCounts, getAllProjects, isProjectArchived, initDB, clearDB } from './db.js';

// --- State ---
const SETTINGS_KEY = 'websim_archiver_settings';
let isRunning = false;
let stopRequested = false;
let currentUsername = '';
let processedSessionCount = 0;
let totalProcessedBytes = 0;
const projectSignals = {}; // Map<projectId, { skip: Function }>

// Limits
const CONCURRENCY_LIMIT = 1; // Process one project at a time to ensure stability and completeness
const PROJECT_TIMEOUT_MS = 1000 * 60 * 30; // 30 Minutes max per project (Significantly Increased)
const REVISION_TIMEOUT_MS = 1000 * 120; // 2 Minutes max per revision attempt
const BATCH_SIZE_LIMIT = 900 * 1024 * 1024; // 900MB
// Removed split limit for Individual mode as requested ("ONE folder")
// const PROJECT_SPLIT_LIMIT = 300 * 1024 * 1024; 

// --- Batch Management ---
// Handles thread-safe access to the shared zip for Batch Mode
const batchManager = {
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
        // Simple Mutex to prevent race conditions during size checks/splitting
        while(this.locked) await new Promise(r => setTimeout(r, 100));
        this.locked = true;

        try {
            let addedSize = 0;
            for(const c of Object.values(files)) addedSize += c.byteLength;

            // Check Split
            if (this.currentSize + addedSize > BATCH_SIZE_LIMIT) {
                await this.flush();
            }

            // Write
            const folder = this.zip.folder(pathPrefix);
            for(const [path, content] of Object.entries(files)) {
                folder.file(path, content);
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
            const content = await this.zip.generateAsync({ type: "blob" });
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
        
        // Brief pause to let UI/Browser catch up
        await new Promise(r => setTimeout(r, 1000));
    },

    async finish(statElement) {
        if (this.currentSize === 0) return;
        while(this.locked) await new Promise(r => setTimeout(r, 100));
        this.locked = true;
        
        if (this.btnRef) this.btnRef.textContent = "Saving Final Zip...";
        try {
            const content = await this.zip.generateAsync({ type: "blob" }, (meta) => {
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

// --- Zip Queue (Background Processing for Individual Mode) ---
const zipQueue = {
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
            // Short delay to allow UI updates and GC
            setTimeout(() => this.process(), 50);
        }
    }
};

// --- DOM Elements ---
const usernameInput = document.getElementById('username');
const meBtn = document.getElementById('me-btn');
const startBtn = document.getElementById('start-btn');

// --- Auth / User State ---
let cachedCurrentUser = null;

async function checkUserAuth() {
    const val = usernameInput.value.trim().replace(/^@/, '');
    if (!val) {
        usernameInput.classList.remove('verified');
        if (meBtn) {
            meBtn.textContent = "Me";
            meBtn.className = "secondary";
            meBtn.onclick = handleMeClick;
        }
        return;
    }

    // Lazy load user
    if (!cachedCurrentUser) {
        try {
            cachedCurrentUser = await window.websim.getCurrentUser();
        } catch(e) { /* ignore */ }
    }

    if (cachedCurrentUser && cachedCurrentUser.username.toLowerCase() === val.toLowerCase()) {
        // Verified
        usernameInput.classList.add('verified');
        if (meBtn) {
            meBtn.textContent = "Clear";
            meBtn.className = "secondary"; // Keep secondary but maybe distinct style?
            meBtn.onclick = () => {
                usernameInput.value = '';
                usernameInput.readOnly = false;
                usernameInput.classList.remove('verified');
                usernameInput.focus();
                checkUserAuth();
            };
        }
        // "Lock it in" logic requested by user:
        // We don't want to interrupt typing "Adamant" if user is "Adam", 
        // but the user explicitly asked to "lock it in".
        // A compromise: We only visually lock it. 
        // If they keep typing, it unlocks (handled by next input event).
    } else {
        // Not verified or mismatch
        usernameInput.classList.remove('verified');
        if (meBtn) {
            meBtn.textContent = "Me";
            meBtn.className = "secondary";
            meBtn.onclick = handleMeClick;
        }
    }
    
    // Update Global Auth Banner
    const authBanner = document.getElementById('auth-status');
    if (usernameInput.classList.contains('verified')) {
        authBanner.style.display = 'block';
    } else {
        authBanner.style.display = 'none';
    }
}

async function handleMeClick() {
    try {
        const user = await window.websim.getCurrentUser();
        if (user && user.username) {
            usernameInput.value = user.username;
            usernameInput.dispatchEvent(new Event('change'));
            usernameInput.dispatchEvent(new Event('input'));
        } else {
            alert("Could not detect logged in user.");
        }
    } catch(e) {
        console.warn("Me-button error:", e);
    }
}

usernameInput.addEventListener('input', checkUserAuth);
const resumeBtn = document.getElementById('resume-btn');
const stopBtn = document.getElementById('stop-btn');
const projectListEl = document.getElementById('project-list');
const statDbTotal = document.getElementById('stat-db-total');
const statDbArchived = document.getElementById('stat-db-archived');
const statDbPending = document.getElementById('stat-db-pending');
const statSize = document.getElementById('stat-size');
const downloadDbBtn = document.getElementById('download-db-btn');
const clearCacheBtn = document.getElementById('clear-cache-btn');

// Settings Elements
const dateStartInput = document.getElementById('date-start');
const dateEndInput = document.getElementById('date-end');
const downloadModeInput = document.getElementById('download-mode');
const delayInput = document.getElementById('delay-ms');
const skipForksInput = document.getElementById('skip-forks');
const includeHistoryInput = document.getElementById('include-history');
const skipArchivedInput = document.getElementById('skip-archived');

// History UI
const historyBtn = document.getElementById('history-btn');
const historyPanel = document.getElementById('history-panel');
const closeHistoryBtn = document.getElementById('close-history-btn');
const clearHistoryBtn = document.getElementById('clear-history-btn');
const historyListEl = document.getElementById('history-list');
const historyStatsEl = document.getElementById('history-stats');

// --- History/DB Logic ---
const updateDbStats = async () => {
    if (!currentUsername) return;
    const counts = await getProjectCounts(currentUsername);
    statDbTotal.textContent = counts.total;
    statDbArchived.textContent = counts.done;
    statDbPending.textContent = `${counts.pending} (${counts.error} Err)`;
    
    // Also update history panel stats text if open
    historyStatsEl.textContent = `${counts.done} / ${counts.total} archived`;
};

const renderHistory = async () => {
    const items = await getAllProjects(currentUsername || undefined);
    // Sort by timestamp desc
    items.sort((a,b) => b.timestamp - a.timestamp);
    
    historyStatsEl.textContent = `${items.length} projects in DB`;
    historyListEl.innerHTML = items.length === 0 
        ? '<div style="padding:2rem; text-align:center; color:var(--text-dim)">Database is empty.</div>' 
        : '';
    
    // Limit render to last 100 to avoid freezing
    const renderLimit = 100;
    
    items.slice(0, renderLimit).forEach(item => {
        const div = document.createElement('div');
        div.className = 'history-item';
        const dateStr = new Date(item.timestamp).toLocaleString();
        const statusClass = item.status === 'done' ? 'done' : (item.status === 'error' ? 'error' : 'pending');
        div.innerHTML = `
            <div class="history-item-info">
                <strong>${item.title || item.slug}</strong>
                <span class="history-item-date">${item.username} / ${item.slug} • ${item.status.toUpperCase()} • ${dateStr}</span>
            </div>
            <div class="status-icon ${statusClass}" style="width:20px; height:20px; font-size:0.7rem;">
                ${item.status === 'done' ? '✓' : (item.status === 'error' ? '!' : '●')}
            </div>
        `;
        historyListEl.appendChild(div);
    });
    
    if (items.length > renderLimit) {
         const more = document.createElement('div');
         more.style.padding = '1rem';
         more.style.textAlign = 'center';
         more.style.color = 'var(--text-dim)';
         more.textContent = `...and ${items.length - renderLimit} more`;
         historyListEl.appendChild(more);
    }
};

historyBtn.addEventListener('click', () => {
    renderHistory();
    historyPanel.classList.remove('hidden');
});

closeHistoryBtn.addEventListener('click', () => {
    historyPanel.classList.add('hidden');
});

clearHistoryBtn.addEventListener('click', async () => {
    if(confirm('Clear the entire database? This forgets which projects you have already archived.')) {
        await clearDB();
        await updateDbStats();
        renderHistory();
    }
});

const downloadDatabase = async () => {
    const all = await getAllProjects();
    if (all.length === 0) {
        alert("Database is empty.");
        return;
    }
    const blob = new Blob([JSON.stringify(all, null, 2)], {type : 'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `websim_archive_db_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
};

if (downloadDbBtn) downloadDbBtn.addEventListener('click', downloadDatabase);

const clearCache = async () => {
    if (!confirm("Are you sure you want to clear the entire Project Database and Resume Cache?\n\nThis will reset your 'Archived' status for all projects.")) {
        return;
    }
    
    // 1. Clear IndexedDB
    await clearDB();
    
    // 2. Clear LocalStorage Resume Keys
    const username = usernameInput.value.trim().replace('@', '');
    if (username) clearResumeState(username);
    
    // 3. Reset UI
    projectListEl.innerHTML = '';
    processedSessionCount = 0;
    totalProcessedBytes = 0;
    statSize.textContent = '0 Bytes';
    
    await updateDbStats();
    alert("Cache cleared.");
};

if (clearCacheBtn) clearCacheBtn.addEventListener('click', clearCache);

// Initialize Me Button
if (meBtn) {
    meBtn.onclick = handleMeClick;
}

// --- Resume Helper ---
const getResumeKey = (user) => `websim_archiver_resume_${user}`;

const checkResumeState = () => {
    const user = usernameInput.value.trim().replace('@', '');
    if (!user) {
        resumeBtn.style.display = 'none';
        return;
    }
    const raw = localStorage.getItem(getResumeKey(user));
    if (raw) {
        try {
            const data = JSON.parse(raw);
            if (data.cursor) {
                resumeBtn.style.display = 'inline-block';
                resumeBtn.textContent = `Resume (${data.processedCount || '?'} Done)`;
                return;
            }
        } catch(e) {}
    }
    resumeBtn.style.display = 'none';
};

const saveResumeState = (user, cursor, count) => {
    if (!user || !cursor) return;
    localStorage.setItem(getResumeKey(user), JSON.stringify({
        cursor,
        processedCount: count,
        totalBytes: totalProcessedBytes,
        timestamp: Date.now()
    }));
};

const clearResumeState = (user) => {
    localStorage.removeItem(getResumeKey(user));
    checkResumeState();
};

usernameInput.addEventListener('input', checkResumeState);
usernameInput.addEventListener('change', checkResumeState);

// --- Helpers ---
const generateReadme = (title, count) => {
    return `# ${title || 'WebSim Project'}

## Archive Info
- **Project Title:** ${title}
- **Total Versions:** ${count}
- **Archived on:** ${new Date().toLocaleString()}

## How to restore Git History

This folder contains the raw data needed to reconstruct the git history of your project.
A script \`restore_git.sh\` is included in this directory.

### Quick Start (Mac/Linux/Git Bash)
1. Open a terminal in this folder.
2. Run:
   \`\`\`bash
   ./restore_git.sh
   \`\`\`
   *(If you get a permission error, run \`chmod +x restore_git.sh\` first)*
3. A \`.git\` directory will be created with your full commit history.

### Next Steps
Once restored, you can push to GitHub:
\`\`\`bash
git remote add origin <your-repo-url>
git push -u origin main
\`\`\`

### Notes
- The \`revisions/\` folder contains the raw snapshots used to build the history.
- \`commit_log.txt\` contains the metadata for each version.
- You can safely delete \`revisions/\`, \`commit_log.txt\`, and \`restore_git.sh\` after running the script.
`;
};

const generateGitRestoreScript = () => {
    return `#!/bin/bash
set -e

# WebSim Project Restoration Script
# Generated by WebSim Archiver

# Safety Check
if [ -d ".git" ]; then
    echo "Error: .git directory already exists."
    echo "Please run this in a new, empty folder to avoid overwriting existing repositories."
    exit 1
fi

echo "Initializing Git Repository..."
git init -b main

# Check for commit log
if [ ! -f "commit_log.txt" ]; then
    echo "Error: commit_log.txt not found. Make sure you extracted all files."
    exit 1
fi

TOTAL_VERSIONS=$(wc -l < commit_log.txt)
CURRENT=0

echo "Found $TOTAL_VERSIONS versions to restore."

# Loop through commit log (Format: Version|Date|Author|Message)
while IFS="|" read -r ver date author msg; do
    CURRENT=$((CURRENT+1))
    echo "[git-restore] Processing Version \${ver} (\${CURRENT}/\${TOTAL_VERSIONS})..."
    
    # 1. Clean working directory safely to reflect the state of this specific revision
    # Removes everything except .git, revisions source, scripts, and documentation
    find . -maxdepth 1 \
        -not -name '.git' \
        -not -name 'revisions' \
        -not -name 'restore_git.sh' \
        -not -name 'commit_log.txt' \
        -not -name 'README.md' \
        -not -name '.gitignore' \
        -not -name '.' \
        -not -name '..' \
        -exec rm -rf {} +
    
    # 2. Copy files from revision snapshot
    if [ -d "revisions/\${ver}" ]; then
        # Copy hidden files too if they exist, suppress error if empty
        cp -a "revisions/\${ver}/." . 2>/dev/null || true
    else
        echo "Warning: Revision \${ver} data not found, skipping files..."
    fi
    
    # 3. Git Commit
    git add .
    
    # Handle empty commits (e.g. metadata only updates)
    if git diff --cached --quiet; then
        GIT_AUTHOR_DATE="\${date}" GIT_COMMITTER_DATE="\${date}" git commit --allow-empty -m "Version \${ver}: \${msg} (No Changes)" --author="\${author} <\${author}@websim.ai>" --quiet
    else
        GIT_AUTHOR_DATE="\${date}" GIT_COMMITTER_DATE="\${date}" git commit -m "Version \${ver}: \${msg}" --author="\${author} <\${author}@websim.ai>" --quiet
    fi
    
done < commit_log.txt

echo "----------------------------------------"
echo "Restoration Complete!"
echo "1. Run 'git log' to verify history."
echo "2. You can now delete 'revisions/', 'commit_log.txt', and 'restore_git.sh'."
echo "3. Add your remote and push: 'git remote add origin ... && git push -u origin main'"
`;
};

const formatBytes = (bytes, decimals = 2) => {
    if (!+bytes) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
};

const createProjectElement = (project) => {
    // Robust fallback for project properties
    const safeTitle = project.title || project.name || project.slug || project.id || 'Untitled';
    const safeSlug = project.slug || project.id;
    const safeId = project.id;

    const el = document.createElement('div');
    el.className = 'project-item';
    el.id = `proj-${safeId}`;
    // Flex-direction column to accommodate logs
    el.style.flexDirection = 'column';
    el.style.alignItems = 'stretch';
    
    el.innerHTML = `
        <div style="display:flex; align-items:center; gap:1rem;">
            <div class="status-icon pending" id="icon-${safeId}">●</div>
            <div class="project-info">
                <span class="project-name">${safeTitle}</span>
                <div class="project-meta">
                    <span>/${safeSlug}</span>
                    <span id="log-${safeId}" class="log-msg">Waiting...</span>
                </div>
                <progress id="progress-${safeId}" value="0" max="100" style="display:none; width:100%;"></progress>
            </div>
            <div class="project-actions">
                <button id="debug-toggle-${safeId}" class="secondary" style="font-size:0.7rem; padding:0.25rem 0.5rem;">Debug</button>
                <button id="skip-rev-${safeId}" class="skip-btn" style="display:none;">Skip Rev</button>
                <button id="skip-proj-${safeId}" class="skip-btn danger" style="display:none;">Skip Proj</button>
            </div>
        </div>
        <div id="debug-panel-${safeId}" class="debug-panel">
            <div id="verbose-${safeId}" class="verbose-log"></div>
        </div>
    `;

    // Bind Toggle
    const toggle = el.querySelector(`#debug-toggle-${safeId}`);
    const panel = el.querySelector(`#debug-panel-${safeId}`);
    toggle.onclick = () => {
        panel.classList.toggle('active');
        toggle.style.background = panel.classList.contains('active') ? 'var(--surface)' : 'transparent';
    };

    return el;
};

const logToUI = (projectId, message, type = 'info') => {
    const container = document.getElementById(`verbose-${projectId}`);
    if (!container) return;
    
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    const time = new Date().toLocaleTimeString().split(' ')[0];
    entry.textContent = `[${time}] ${message}`;
    
    container.appendChild(entry);
    container.scrollTop = container.scrollHeight;

    // Auto-open on error
    if (type === 'error') {
        const panel = document.getElementById(`debug-panel-${projectId}`);
        const toggle = document.getElementById(`debug-toggle-${projectId}`);
        if (panel && toggle && !panel.classList.contains('active')) {
            panel.classList.add('active');
            toggle.style.background = 'var(--surface)';
        }
    }
};

const updateStatus = (projectId, status, msg) => {
    const icon = document.getElementById(`icon-${projectId}`);
    const log = document.getElementById(`log-${projectId}`);
    if (!icon || !log) return;

    // Reset classes
    icon.className = 'status-icon';
    if (status === 'loading') icon.classList.add('loading');
    else if (status === 'done') icon.classList.add('done');
    else if (status === 'error') icon.classList.add('error');
    else if (status === 'warning') icon.classList.add('warning');
    else icon.classList.add('pending');

    icon.textContent = status === 'done' ? '✓' : (status === 'error' ? '!' : (status === 'warning' ? '⚠' : '●'));
    log.textContent = msg;
    
    // Also log to verbose
    if (status === 'error') logToUI(projectId, msg, 'error');
    else if (status === 'warning') logToUI(projectId, msg, 'warn');
};

// --- Core Logic ---

// Helper: Timeout Wrapper
const withTimeout = (promise, ms) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), ms))
]);

async function processProject(project, username, options) {
    if (stopRequested) return;
    
    const { mode, includeHistory, promptMode } = options;
    const uiId = project.id; 

    // Update DB status to processing
    await updateProjectStatus(project.id, 'processing');
    updateStatus(uiId, 'loading', 'Starting...');

    const skipAssets = (promptMode === 'only');
    const savePrompts = (promptMode !== 'none');

    // Writer setup
    let writer;
    let localZip = new JSZip();

    if (mode === 'batch') {
        writer = {
            add: async (pathPrefix, files) => {
                let added = 0;
                for(const f of Object.values(files)) added += f.byteLength;
                totalProcessedBytes += added;
                statSize.textContent = formatBytes(totalProcessedBytes);
                await batchManager.addFiles(`${username}/${pathPrefix}`, files);
            },
            finalize: async () => {} 
        };
    } else {
        writer = {
            add: async (pathPrefix, files) => {
                const folder = localZip.folder(pathPrefix);
                let addedSize = 0;
                for (const [p, c] of Object.entries(files)) {
                    folder.file(p, c);
                    addedSize += c.byteLength;
                }
                totalProcessedBytes += addedSize;
                statSize.textContent = formatBytes(totalProcessedBytes);
            },
            finalize: async (projectPath, commitLogData, restoreScript) => {
                const target = projectPath ? localZip.folder(projectPath) : localZip;
                if (commitLogData) target.file("commit_log.txt", commitLogData);
                if (restoreScript) target.file("restore_git.sh", restoreScript, { unixPermissions: "755" });
                
                zipQueue.add(async () => {
                    logToUI(uiId, "Generating ZIP...", "success");
                    const blob = await localZip.generateAsync({ type: "blob" });
                    logToUI(uiId, `Saving ZIP (${formatBytes(blob.size)})...`, "success");
                    
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = `${username}_${project.slug || project.id}.zip`;
                    a.click();
                    URL.revokeObjectURL(a.href);
                }, uiId);
            }
        };
    }

    console.log(`[Main] Processing project: ${project.id} (slug: ${project.slug})`);
    
    try {
        const projectFolderName = project.slug || project.id || `project_${project.id}`;

        // 1. DETERMINE REVISIONS
        let revisions = [];
        let isLatestOnly = false;

        if (includeHistory) {
             updateStatus(uiId, 'loading', 'Fetching history...');
             try {
                revisions = await getAllProjectRevisions(project.id);
             } catch(e) {
                logToUI(uiId, "Failed to fetch history list. Falling back to latest.", "warn");
             }
        }

        // If no revisions found or not including history, construct 'Latest' entry
        if (revisions.length === 0) {
            isLatestOnly = true;
            let v = project.current_version ?? project.latest_version?.version;
            if (v === undefined) v = project.revision_number;
            
            if (v === undefined) {
                 try {
                     // Try getting full meta if version missing
                     const meta = await getProjectById(project.id);
                     v = meta.current_version;
                 } catch(e) {}
            }
            if (v === undefined) v = 1;

            revisions = [{
                version: v,
                created_at: project.created_at || new Date().toISOString(),
                created_by: project.created_by,
                _isLatest: true
            }];
        } else {
             // Dedupe and Sort
             const uniqueRevisions = [];
             const seenVersions = new Set();
             for (const r of revisions) {
                if (!seenVersions.has(r.version)) {
                    seenVersions.add(r.version);
                    uniqueRevisions.push(r);
                }
             }
             revisions = uniqueRevisions.sort((a, b) => (a.version || 0) - (b.version || 0));
        }

        console.log(`[Main] Targeted revisions for ${project.slug}: ${revisions.length} (History Mode: ${includeHistory})`);

        // 2. UI SETUP
        const skipRevBtn = document.getElementById(`skip-rev-${uiId}`);
        const skipProjBtn = document.getElementById(`skip-proj-${uiId}`);
        const progBar = document.getElementById(`progress-${uiId}`);
        
        if (skipRevBtn) {
            skipRevBtn.style.display = 'inline-block';
            skipRevBtn.onclick = (e) => {
                e.stopPropagation();
                if (projectSignals[uiId]?.skipRev) {
                    updateStatus(uiId, 'warning', 'Skipping...');
                    projectSignals[uiId].skipRev();
                }
            };
        }
        if (skipProjBtn) {
            skipProjBtn.style.display = 'inline-block';
            skipProjBtn.onclick = (e) => {
                e.stopPropagation();
                if (confirm("Skip project?")) {
                     if (projectSignals[uiId]?.skipProj) {
                         updateStatus(uiId, 'warning', 'Skipping Proj...');
                         projectSignals[uiId].skipProj();
                     }
                }
            };
        }
        if (progBar) {
            progBar.style.display = 'block';
            progBar.max = revisions.length;
            progBar.value = 0;
        }

        // Save Project Meta
        if (savePrompts) {
             const metaFiles = {};
             // Only save full history list if we actually have history
             if (!isLatestOnly) {
                metaFiles['project_history.json'] = new TextEncoder().encode(JSON.stringify(revisions, null, 2));
             }
             try {
                const fullMeta = await getProjectById(project.id);
                metaFiles['project_meta.json'] = new TextEncoder().encode(JSON.stringify(fullMeta || project, null, 2));
             } catch(e) { 
                metaFiles['project_meta.json'] = new TextEncoder().encode(JSON.stringify(project, null, 2));
             }
             await writer.add(`${projectFolderName}`, metaFiles);
        }

        let commitLog = "";
        let successCount = 0;

        // 3. UNIFIED PROCESSING LOOP
        for (let i = 0; i < revisions.length; i++) {
            if (stopRequested) throw new Error("Stopped by user");
            
            const rev = revisions[i];
            const vNum = rev.version;
            
            // If Latest Only mode, put files in root. If History mode, put in revisions/vNum
            const targetPath = (isLatestOnly) 
                ? `${projectFolderName}` 
                : `${projectFolderName}/revisions/${vNum}`;

            const progressMsg = `Rev ${vNum} (${i+1}/${revisions.length})`;
            updateStatus(uiId, 'loading', progressMsg);
            logToUI(uiId, `Processing ${progressMsg}...`);
            if (progBar) progBar.value = i;

            let success = false;
            let attempts = 0;
            const MAX_ATTEMPTS = 5;

            while (!success && attempts < MAX_ATTEMPTS) {
                attempts++;
                const controller = new AbortController();

                // Signal Setup
                const skipRevPromise = new Promise((_, reject) => {
                    projectSignals[uiId] = { 
                        skipRev: () => reject(new Error("USER_SKIP_REV")),
                        skipProj: () => reject(new Error("USER_SKIP_PROJ"))
                    };
                });
                const timeoutPromise = new Promise((_, reject) => 
                    setTimeout(() => reject(new Error("REV_TIMEOUT")), REVISION_TIMEOUT_MS)
                );

                try {
                    // Wrapped Task
                    const taskPromise = (async () => {
                        try {
                            const files = {};
                            const signal = controller.signal;
                            if (signal.aborted) throw new Error("Aborted before start");

                            // 1. Fetch Revision Metadata
                            if (savePrompts) {
                                try {
                                    const revDetails = await getRevisionDetails(project.id, vNum);
                                    const revData = revDetails.revision || revDetails;
                                    files['revision_meta.json'] = new TextEncoder().encode(JSON.stringify(revData, null, 2));
                                    const pText = revData.prompt || revData.ui_prompt;
                                    if (typeof pText === 'string') {
                                        files['prompt.txt'] = new TextEncoder().encode(pText);
                                    }
                                } catch(e) {
                                    if (!isLatestOnly) files['meta_error.txt'] = new TextEncoder().encode(e.message);
                                }
                            }

                            // 2. Fetch Assets
                            if (!skipAssets) {
                                logToUI(uiId, `Rev ${vNum}: Fetching asset list...`);
                                
                                // Fetch List
                                let assetList = [];
                                try {
                                    assetList = await getAssets(project.id, vNum, signal);
                                } catch(err) {
                                    if (signal.aborted) throw err;
                                    console.warn(`[Main] Asset fetch error rev ${vNum}:`, err);
                                    // If asset list fetch fails, we should probably fail the rev unless 404
                                    throw err; 
                                }

                                const htmlContent = await getProjectHtml(project.id, vNum, signal);
                                
                                if (assetList.length > 0) logToUI(uiId, `Rev ${vNum}: Downloading ${assetList.length} assets...`);
                                
                                // Process Assets
                                const assetFiles = await processAssets(assetList, project.id, vNum, signal);
                                Object.assign(files, assetFiles);
                                
                                if (htmlContent) {
                                    files['index.html'] = new TextEncoder().encode(htmlContent);
                                } else {
                                    // Create placeholder if missing, but only if we expected it
                                    if (!files['index.html']) {
                                        files['index.html'] = new TextEncoder().encode(`<!-- Version ${vNum}: HTML Source Missing -->`);
                                    }
                                }
                            } else {
                                if (Object.keys(files).length === 0) {
                                    files['README.txt'] = new TextEncoder().encode(`Assets skipped.`);
                                }
                            }

                            // Verify we got something
                            if (Object.keys(files).length === 0) {
                                throw new Error("No files recovered for this revision.");
                            }

                            await writer.add(targetPath, files);
                            return { ok: true };

                        } catch (e) {
                            // Check for abort
                            if (signal.aborted || e.name === 'AbortError') {
                                return { ok: false, error: new Error('Aborted') };
                            }
                            return { ok: false, error: e };
                        }
                    })();

                    // Race
                    const raceResult = await Promise.race([taskPromise, skipRevPromise, timeoutPromise]);
                    if (raceResult && !raceResult.ok) throw raceResult.error;

                    // Success
                    const date = rev.created_at || new Date().toISOString();
                    const author = rev.created_by?.username || username || 'unknown';
                    const msg = (rev.title || rev.note || rev.description || `Version ${vNum}`).replace(/[\r\n|]+/g, ' ');
                    commitLog += `${vNum}|${date}|${author}|${msg}\n`;
                    success = true;
                    successCount++;

                } catch (revError) {
                    controller.abort();
                    
                    const isSkipRev = revError.message === "USER_SKIP_REV";
                    const isSkipProj = revError.message === "USER_SKIP_PROJ";
                    
                    if (isSkipProj) {
                        logToUI(uiId, "Project skipped by user.", "warn");
                        commitLog += `${vNum}|${new Date().toISOString()}|system|PROJECT_ABORTED\n`;
                        i = revisions.length; // Break loop
                        success = true;
                    } else if (isSkipRev) {
                        logToUI(uiId, `Rev ${vNum} skipped by user.`, "warn");
                        commitLog += `${vNum}|${new Date().toISOString()}|system|SKIPPED\n`;
                        success = true;
                    } else {
                         console.error(`[Main] Rev ${vNum} fail attempt ${attempts}:`, revError);
                         
                         if (attempts >= MAX_ATTEMPTS || revError.message === 'REV_TIMEOUT') {
                             logToUI(uiId, `❌ Failed Rev ${vNum}: ${revError.message}`, "error");
                             commitLog += `${vNum}|${new Date().toISOString()}|system|FAILED: ${revError.message}\n`;
                             // If this is Latest Only mode and we failed, we should probably fail the project
                             if (isLatestOnly) throw revError;
                             
                             // In history mode, we skip to next revision
                             success = true; 
                         } else {
                             logToUI(uiId, `⚠️ Retry ${vNum} (${attempts}/${MAX_ATTEMPTS}): ${revError.message}`, "warn");
                             await new Promise(r => setTimeout(r, 2000 * attempts));
                         }
                    }
                } finally {
                    delete projectSignals[uiId];
                }
            }
        }

        // 4. FINALIZE
        if (skipRevBtn) skipRevBtn.style.display = 'none';
        if (skipProjBtn) skipProjBtn.style.display = 'none';
        if (progBar) progBar.value = revisions.length;

        // Generate Git Helper Files (Always, for consistency)
        if (!isLatestOnly) {
             const readme = generateReadme(project.title || project.slug, revisions.length);
             const gitignore = `revisions/\nrestore_git.sh\ncommit_log.txt\n.DS_Store\n`;
             await writer.add(`${projectFolderName}`, {
                 'README.md': new TextEncoder().encode(readme),
                 '.gitignore': new TextEncoder().encode(gitignore)
             });
        }

        if (mode === 'individual') {
            // Only create restore script if we have history
            const script = (!isLatestOnly) ? generateGitRestoreScript() : null;
            await writer.finalize(projectFolderName, commitLog, script);
        } else {
            // Batch mode: add logs
            const metaFiles = {};
            if (commitLog) metaFiles['commit_log.txt'] = new TextEncoder().encode(commitLog);
            if (!isLatestOnly) metaFiles['restore_git.sh'] = new TextEncoder().encode(generateGitRestoreScript());
            await writer.add(projectFolderName, metaFiles);
            updateStatus(uiId, 'done', 'Packaged');
        }

        processedSessionCount++;
        await updateProjectStatus(project.id, 'done');
        await updateDbStats();

    } catch (e) {
        console.error(`[Main] Project Failed ${project.slug}:`, e);
        updateStatus(uiId, 'error', 'Failed');
        logToUI(uiId, `CRITICAL: ${e.message}`, 'error');
        await updateProjectStatus(project.id, 'error', e.message);
        await updateDbStats();
        // Don't rethrow if we want to continue other projects in the pool
    } finally {
        delete projectSignals[uiId];
    }
}

function saveSettings() {
    const settings = {
        username: usernameInput.value,
        dateStart: dateStartInput.value,
        dateEnd: dateEndInput.value,
        downloadMode: downloadModeInput.value,
        promptMode: document.getElementById('prompt-mode').value,
        delay: delayInput.value,
        skipForks: skipForksInput.checked,
        includeHistory: includeHistoryInput.checked,
        skipArchived: skipArchivedInput.checked
    };
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch(e){}
}

function loadSettings() {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (!raw) return;
        const s = JSON.parse(raw);
        if (s.username) usernameInput.value = s.username;
        if (s.dateStart) dateStartInput.value = s.dateStart;
        if (s.dateEnd) dateEndInput.value = s.dateEnd;
        if (s.downloadMode) downloadModeInput.value = s.downloadMode;
        if (s.promptMode) document.getElementById('prompt-mode').value = s.promptMode;
        if (s.delay) delayInput.value = s.delay;
        // Default to false (unchecked) so we include user's own forks by default
        if (s.skipForks !== undefined) skipForksInput.checked = s.skipForks;
        else skipForksInput.checked = false;
        if (s.includeHistory !== undefined) includeHistoryInput.checked = s.includeHistory;
        if (s.skipArchived !== undefined) skipArchivedInput.checked = s.skipArchived;
    } catch(e) {
        console.warn("Failed to load settings", e);
    }
}

async function startBackup(isResume = false) {
    saveSettings();
    let username = usernameInput.value.trim().replace('@', '');
    if (!username) return alert('Please enter a username');
    
    // Handle 'me' alias dynamically
    if (username.toLowerCase() === 'me') {
         try {
            const user = await window.websim.getCurrentUser();
            if (user) username = user.username;
        } catch(e) {}
    }

    currentUsername = username;
    await initDB();

    // Read Settings
    const mode = downloadModeInput.value;
    const skipForks = skipForksInput.checked;
    const promptMode = document.getElementById('prompt-mode').value;
    // Force history if "Only Prompt History" is selected
    const includeHistory = includeHistoryInput.checked || promptMode === 'only'; 
    const skipArchived = skipArchivedInput.checked;
    
    const startDate = dateStartInput.value ? new Date(dateStartInput.value) : null;
    const endDate = dateEndInput.value ? new Date(dateEndInput.value) : null;

    console.log(`[Main] Backup config: User=${username}, Mode=${mode}, Concurrency=${CONCURRENCY_LIMIT}`);

    // Reset UI & Resume Logic
    isRunning = true;
    stopRequested = false;
    
    let startCursor = null;

    if (isResume) {
        const resumeData = JSON.parse(localStorage.getItem(getResumeKey(username)) || '{}');
        if (resumeData.cursor) {
            startCursor = resumeData.cursor;
            processedSessionCount = resumeData.processedCount || 0;
            totalProcessedBytes = resumeData.totalBytes || 0;
            statSize.textContent = formatBytes(totalProcessedBytes);
            console.log(`[Main] Resuming from cursor: ${startCursor} (Previously processed: ${processedSessionCount})`);
        }
    } else {
        // FULL RESET for non-resume start
        processedSessionCount = 0;
        totalProcessedBytes = 0;
        clearResumeState(username);
        projectListEl.innerHTML = '';
        statSize.textContent = '0 Bytes';
        
        // Also clear 'processed' status in memory if any
        // If user unchecked 'Skip Archived', we need to make sure we don't skip in DB check
        console.log("[Main] Starting FRESH backup.");
    }
    
    // Initial Stat Load
    await updateDbStats();

    if (mode === 'batch') {
        batchManager.init(username, startBtn);
    }

    startBtn.disabled = true;
    resumeBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.textContent = (mode === 'batch') ? "Stop & Save" : "Stop";
    usernameInput.disabled = true;

    // Concurrency Pool
    const activeTasks = new Set();
    
    try {
        const onCursorSaved = (nextCursor) => {
            saveResumeState(username, nextCursor, processedSessionCount);
        };

        const generator = getAllUserProjectsGenerator(username, startCursor, onCursorSaved);
        
        for await (const project of generator) {
            if (stopRequested) break;

            // --- FILTERING ---
            if (startDate || endDate) {
                const pDate = new Date(project.created_at);
                if (startDate && pDate < startDate) continue;
                if (endDate && pDate > endDate) continue;
            }

            if (skipForks && project.parent_id) {
                continue;
            }

            // Sync with DB immediately
            await upsertProject(project);
            await updateDbStats();
            
            const el = createProjectElement(project);
            projectListEl.appendChild(el);

            if (!project.id) {
                updateStatus('unknown', 'error', 'Missing ID');
                continue;
            }

            // Check DB status for skipping
            const isDone = await isProjectArchived(project.id);

            if (skipArchived && isDone) {
                updateStatus(project.id, 'done', 'Skipped (In DB)');
                continue;
            }

            // --- BACKPRESSURE (Zip Queue) ---
            // If zipping is lagging behind downloading, pause downloads
            while (zipQueue.queue.length > 3) {
                if (!document.getElementById('backlog-msg')) {
                   console.log("[Main] Zipping backlog detected. Pausing downloads...");
                }
                await new Promise(r => setTimeout(r, 1000));
            }

            // --- CONCURRENCY CONTROL ---
            while (activeTasks.size >= CONCURRENCY_LIMIT) {
                // Wait for at least one task to finish
                await Promise.race(activeTasks);
            }
            
            // Start Task
            const taskPromise = (async () => {
                try {
                    await withTimeout(
                        processProject(project, username, { mode, includeHistory, promptMode }), 
                        PROJECT_TIMEOUT_MS
                    );
                } catch (err) {
                    console.error(`Task failed for ${project.slug}:`, err);
                    // UI update handled in processProject usually, but ensure fallback
                    updateStatus(project.id, 'error', err.message.includes('Timeout') ? 'Timeout' : 'Failed');
                }
            })();

            // Track the promise
            activeTasks.add(taskPromise);
            taskPromise.finally(() => {
                activeTasks.delete(taskPromise);
            });
            
            // Small jitter so we don't hammer API instantly with 3 requests
            await new Promise(r => setTimeout(r, 200));
        }

        // Wait for remaining
        if (activeTasks.size > 0) {
            await Promise.allSettled(activeTasks);
        }

    } catch (e) {
        console.error("[Main] Loop error:", e);
        const errDiv = document.createElement('div');
        errDiv.className = 'project-item';
        errDiv.style.borderColor = 'var(--error)';
        errDiv.innerHTML = `<div class="status-icon error">!</div> <div><strong>Scan Stopped</strong><br>Error: ${e.message}</div>`;
        projectListEl.prepend(errDiv);
    } finally {
        finishBackup(mode);
    }
}

resumeBtn.addEventListener('click', () => startBackup(true));

async function finishBackup(mode) {
    isRunning = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    stopBtn.textContent = "Stop";
    usernameInput.disabled = false;

    if (mode === 'individual') {
        alert(`Done! Processed ${processedSessionCount} projects in this session.`);
        return;
    }

    // Batch Mode Finalization
    if (mode === 'batch') {
        startBtn.textContent = "Finalizing...";
        startBtn.disabled = true;
        await batchManager.finish(statSize);
        startBtn.textContent = "Start Backup";
        startBtn.disabled = false;
    }
}

startBtn.addEventListener('click', startBackup);
stopBtn.addEventListener('click', () => {
    if (isRunning) {
        stopRequested = true;
        stopBtn.textContent = "Stopping...";
        stopBtn.disabled = true;
    }
});

loadSettings();
checkResumeState();
initDB();