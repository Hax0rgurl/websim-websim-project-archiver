import { getAllUserProjectsGenerator } from './api_user.js';
import { upsertProject, getProjectCounts, getAllProjects, getProject, isProjectArchived, initDB, clearDB } from './db.js';
import { appState, SETTINGS, RESUME } from './state.js';
import { batchManager, zipQueue } from './zip_manager.js';
import { processProject } from './processor.js';
import { ELEMENTS, createProjectElement, updateStatus, applyTheme, updateSessionProgress } from './ui.js';
import { formatBytes, withTimeout } from './utils.js';

// --- Global Vars for UI References ---
const usernameInput = document.getElementById('username');
const meBtn = document.getElementById('me-btn');
const scanBtn = document.getElementById('scan-btn');
const downloadBtn = document.getElementById('download-btn');
const stopBtn = document.getElementById('stop-btn');

const selectAllCb = document.getElementById('select-all-cb');
const projectsToolbar = document.getElementById('projects-toolbar');
const selectionStats = document.getElementById('selection-stats');

const dateStartInput = document.getElementById('date-start');
const dateEndInput = document.getElementById('date-end');
const downloadModeInput = document.getElementById('download-mode');
const delayInput = document.getElementById('delay-ms');
const skipForksInput = document.getElementById('skip-forks');
const includeHistoryInput = document.getElementById('include-history');
const skipArchivedInput = document.getElementById('skip-archived');
const themeSelect = document.getElementById('theme-select');
const filterNameInput = document.getElementById('filter-name');
const filterExcludeInput = document.getElementById('filter-exclude');

let cachedCurrentUser = null;

// --- Helper Functions ---

function getSelectedCount() {
    return document.querySelectorAll('.project-select-cb:checked').length;
}

function updateSelectionUI() {
    const allCbs = Array.from(document.querySelectorAll('.project-select-cb'));
    const checkedCbs = allCbs.filter(cb => cb.checked);
    const count = checkedCbs.length;

    // Update Master Checkbox state
    if (allCbs.length > 0) {
        if (checkedCbs.length === 0) {
            selectAllCb.checked = false;
            selectAllCb.indeterminate = false;
        } else if (checkedCbs.length === allCbs.length) {
            selectAllCb.checked = true;
            selectAllCb.indeterminate = false;
        } else {
            selectAllCb.checked = false;
            selectAllCb.indeterminate = true;
        }
    }

    // Update Button & Stats
    downloadBtn.textContent = count > 0 ? `Download Selected (${count})` : 'Download Selected';
    downloadBtn.disabled = count === 0;
    if (selectionStats) selectionStats.textContent = `${count} selected`;
}

function saveSettings() {
    SETTINGS.save({
        username: usernameInput.value,
        dateStart: dateStartInput.value,
        dateEnd: dateEndInput.value,
        downloadMode: downloadModeInput.value,
        promptMode: document.getElementById('prompt-mode').value,
        delay: delayInput.value,
        skipForks: skipForksInput.checked,
        includeHistory: includeHistoryInput.checked,
        skipArchived: skipArchivedInput.checked
    });
}

// --- Auth & Stats ---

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

    if (!cachedCurrentUser) {
        try { 
            cachedCurrentUser = await window.websim.getCurrentUser(); 
        } catch(e) {
            console.warn("Auth check failed:", e);
        }
    }

    if (cachedCurrentUser && cachedCurrentUser.username && cachedCurrentUser.username.toLowerCase() === val.toLowerCase()) {
        usernameInput.classList.add('verified');
        if (meBtn) {
            meBtn.textContent = "Clear";
            meBtn.className = "secondary";
            meBtn.onclick = () => {
                usernameInput.value = '';
                usernameInput.classList.remove('verified');
                checkUserAuth();
            };
        }
        document.getElementById('auth-status').style.display = 'block';
    } else {
        usernameInput.classList.remove('verified');
        if (meBtn) {
            meBtn.textContent = "Me";
            meBtn.className = "secondary";
            meBtn.onclick = handleMeClick;
        }
        document.getElementById('auth-status').style.display = 'none';
    }
}

async function handleMeClick() {
    try {
        const user = await window.websim.getCurrentUser();
        if (user && user.username) {
            usernameInput.value = user.username;
            usernameInput.dispatchEvent(new Event('input'));
        } else {
            alert("Could not detect logged in user.");
        }
    } catch(e) { console.warn(e); }
}

const updateDbStats = async () => {
    if (!appState.currentUsername) return;
    const counts = await getProjectCounts(appState.currentUsername);
    ELEMENTS.statDbTotal.textContent = counts.total;
    ELEMENTS.statDbArchived.textContent = counts.done;
    ELEMENTS.statDbPending.textContent = `${counts.pending} (${counts.error} Err)`;
    ELEMENTS.historyStats.textContent = `${counts.done} / ${counts.total} archived`;
};

const renderHistory = async () => {
    const items = await getAllProjects(appState.currentUsername || undefined);
    items.sort((a,b) => b.timestamp - a.timestamp);
    ELEMENTS.historyStats.textContent = `${items.length} projects in DB`;
    ELEMENTS.historyList.innerHTML = items.length === 0 ? '<div style="padding:2rem;">DB Empty</div>' : '';
    
    items.slice(0, 100).forEach(item => {
        const div = document.createElement('div');
        div.className = 'history-item';
        const dateStr = new Date(item.timestamp).toLocaleString();
        const statusClass = item.status === 'done' ? 'done' : (item.status === 'error' ? 'error' : 'pending');
        div.innerHTML = `
            <div class="history-item-info">
                <strong>${item.title || item.slug}</strong>
                <span class="history-item-date">${item.username} / ${item.slug} • ${item.status.toUpperCase()} • ${dateStr}</span>
            </div>
            <div class="status-icon ${statusClass}" style="width:20px; height:20px;">
                ${item.status === 'done' ? '✓' : (item.status === 'error' ? '!' : '●')}
            </div>
        `;
        ELEMENTS.historyList.appendChild(div);
    });
};

// --- Scanning Logic ---

async function startScan(isResume = false) {
    saveSettings();

    let username = usernameInput.value.trim().replace('@', '');
    if (!username) return alert('Please enter a username');
    if (username.toLowerCase() === 'me') {
        try { const u = await window.websim.getCurrentUser(); if(u) username = u.username; } catch(e){}
    }

    appState.currentUsername = username;
    await initDB();

    appState.isScanning = true;
    appState.stopRequested = false;
    
    // UI Reset
    if (!isResume) {
        ELEMENTS.projectList.innerHTML = '';
        RESUME.clear(username);
    }
    
    scanBtn.disabled = true;
    downloadBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.textContent = "Stop Scan";
    usernameInput.disabled = true;
    if (projectsToolbar) projectsToolbar.style.display = 'none';

    // Filters
    const nameFilter = filterNameInput.value.trim();
    const excludeFilter = filterExcludeInput.value.trim();
    const skipForks = skipForksInput.checked;
    const startDate = dateStartInput.value ? new Date(dateStartInput.value) : null;
    const endDate = dateEndInput.value ? new Date(dateEndInput.value) : null;

    let startCursor = null;
    if (isResume) {
        const resumeData = RESUME.get(username);
        startCursor = resumeData.cursor || null;
    }

    try {
        if (ELEMENTS.sessionProgress) {
            ELEMENTS.sessionProgress.style.display = 'flex';
            ELEMENTS.progressText.textContent = "Scanning project list...";
            ELEMENTS.progressFill.style.width = '100%';
            ELEMENTS.progressFill.style.animation = 'progress-stripe 1s linear infinite';
            ELEMENTS.progressPercent.textContent = '';
        }

        let scannedCount = document.querySelectorAll('.project-item').length;
        let estimatedTotal = 0;

        const onCursorSaved = (nextCursor) => {
            RESUME.save(username, nextCursor, scannedCount, 0);
        };
        
        const onMeta = (meta) => {
            if (meta && meta.total_count) {
                estimatedTotal = meta.total_count;
                ELEMENTS.statDbTotal.textContent = estimatedTotal;
                if (ELEMENTS.progressText) ELEMENTS.progressText.textContent = `Scanning... Found ${scannedCount} / ${estimatedTotal}`;
            }
        };

        const generator = getAllUserProjectsGenerator(username, startCursor, onCursorSaved, onMeta);
        
        for await (const project of generator) {
            if (appState.stopRequested) break;

            // Apply Filters (Skip if filtered out)
            if (skipForks && project.parent_id) continue;
            
            if (nameFilter) {
                try {
                    const re = new RegExp(nameFilter, 'i');
                    if (!re.test(project.slug || '') && !re.test(project.title || '')) continue;
                } catch(e) {
                     const n = (project.slug + " " + project.title).toLowerCase();
                     if (!n.includes(nameFilter.toLowerCase())) continue;
                }
            }
            if (excludeFilter) {
                try {
                    const re = new RegExp(excludeFilter, 'i');
                    if (re.test(project.slug || '') || re.test(project.title || '')) continue;
                } catch(e) {
                     const n = (project.slug + " " + project.title).toLowerCase();
                     if (n.includes(excludeFilter.toLowerCase())) continue;
                }
            }
            if (startDate || endDate) {
                const pDate = new Date(project.created_at);
                if (startDate && pDate < startDate) continue;
                if (endDate && pDate > endDate) continue;
            }

            await upsertProject(project);
            
            const el = createProjectElement(project);
            
            // Re-bind click listener for checkbox
            const cb = el.querySelector('.project-select-cb');
            if(cb) cb.addEventListener('change', updateSelectionUI);

            // Bind Individual Download Button
            const dlBtn = el.querySelector(`#dl-btn-${project.id}`);
            if(dlBtn) {
                dlBtn.onclick = (e) => {
                    e.stopPropagation();
                    // Force individual mode and ignore skipArchived flag for explicit clicks
                    runDownloadSession([project.id], { mode: 'individual', ignoreSkipArchived: true });
                };
            }

            ELEMENTS.projectList.appendChild(el);
            scannedCount++;
            
            // Update UI periodically
            if (ELEMENTS.progressText) {
                const totalStr = estimatedTotal ? `/ ${estimatedTotal}` : '';
                ELEMENTS.progressText.textContent = `Scanning... Found ${scannedCount} ${totalStr}`;
            }
            if (scannedCount % 5 === 0) await new Promise(r => setTimeout(r, 0));
        }

        if (scannedCount === 0 && !appState.stopRequested) {
             ELEMENTS.projectList.innerHTML = `
                <div style="text-align:center; padding:2rem; color:var(--text-dim);">
                    <h3>No projects found</h3>
                    <p>Check filters/username.</p>
                </div>`;
        }

    } catch(e) {
        console.error("Scan Error:", e);
        alert("Scan Error: " + e.message);
    } finally {
        appState.isScanning = false;
        scanBtn.disabled = false;
        stopBtn.disabled = true;
        stopBtn.textContent = "Stop";
        usernameInput.disabled = false;
        
        if (ELEMENTS.sessionProgress) ELEMENTS.sessionProgress.style.display = 'none';
        
        // Show selection controls
        if (projectsToolbar) projectsToolbar.style.display = 'flex';
        
        updateSelectionUI();
        await updateDbStats();
    }
}

// --- Download Logic ---

async function runDownloadSession(projectIds, options = {}) {
    if (appState.isDownloading) return alert("A download session is already in progress.");
    if (projectIds.length === 0) return alert("No projects specified.");

    saveSettings();
    const username = appState.currentUsername;
    
    // Options / Defaults
    const mode = options.mode || downloadModeInput.value;
    const ignoreSkipArchived = options.ignoreSkipArchived || false;
    
    const includeHistory = includeHistoryInput.checked || document.getElementById('prompt-mode').value === 'only'; 
    const promptMode = document.getElementById('prompt-mode').value;
    const skipArchived = skipArchivedInput.checked;

    appState.isDownloading = true;
    appState.stopRequested = false;
    
    // UI State
    scanBtn.disabled = true;
    downloadBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.textContent = (mode === 'batch') ? "Stop & Save" : "Stop";
    usernameInput.disabled = true;
    
    // Disable individual buttons
    document.querySelectorAll('.action-btn').forEach(b => b.disabled = true);

    // Reset Progress Stats
    appState.processedSessionCount = 0;
    appState.totalProcessedBytes = 0;
    const totalToProcess = projectIds.length;
    const startTime = Date.now();
    
    if (ELEMENTS.sessionProgress) {
        ELEMENTS.sessionProgress.style.display = 'flex';
        ELEMENTS.progressFill.style.animation = 'none';
        updateSessionProgress(0, totalToProcess, startTime, 0);
    }

    if (mode === 'batch') batchManager.init(username, downloadBtn);

    const activeTasks = new Set();
    let processedCount = 0;

    try {
        for (const pid of projectIds) {
            if (appState.stopRequested) break;
            
            // Retrieve full project data from DB
            const project = await getProject(pid);
            if (!project) {
                console.warn(`Project ${pid} not found in DB?`);
                continue;
            }

            // Check Archive Status (unless ignored for explicit single downloads)
            if (!ignoreSkipArchived && skipArchived) {
                const isDone = await isProjectArchived(pid);
                if (isDone) {
                     updateStatus(pid, 'done', 'Skipped (In DB)');
                     processedCount++;
                     updateSessionProgress(processedCount, totalToProcess, startTime, appState.totalProcessedBytes);
                     continue;
                }
            }

            // Concurrency Control
            while (zipQueue.queue.length > 3) await new Promise(r => setTimeout(r, 1000));
            while (activeTasks.size >= appState.concurrency) await Promise.race(activeTasks);

            const task = (async () => {
                try {
                    await withTimeout(
                        processProject(project, username, { mode, includeHistory, promptMode }), 
                        1000 * 60 * 30
                    );
                } catch(err) {
                    updateStatus(pid, 'error', err.message.includes('Timeout') ? 'Timeout' : 'Failed');
                } finally {
                    processedCount++;
                    updateSessionProgress(processedCount, totalToProcess, startTime, appState.totalProcessedBytes);
                    await updateDbStats();
                }
            })();

            activeTasks.add(task);
            task.finally(() => activeTasks.delete(task));
            await new Promise(r => setTimeout(r, 50)); // Small yield
        }

        if (activeTasks.size > 0) await Promise.allSettled(activeTasks);

    } catch (e) {
        console.error("Download Loop Error:", e);
        alert("Download interrupted: " + e.message);
    } finally {
        if (mode === 'batch' && processedCount > 0) {
            downloadBtn.textContent = "Finalizing Batch...";
            await batchManager.finish(ELEMENTS.statSize);
        }
        
        appState.isDownloading = false;
        scanBtn.disabled = false;
        stopBtn.disabled = true;
        stopBtn.textContent = "Stop";
        usernameInput.disabled = false;
        
        // Re-enable individual buttons
        document.querySelectorAll('.action-btn').forEach(b => b.disabled = false);

        updateSelectionUI(); 
    }
}

async function startBatchDownload() {
    // Identify Selected Items
    const selectedCheckboxes = document.querySelectorAll('.project-select-cb:checked');
    if (selectedCheckboxes.length === 0) return alert("Select at least one project.");

    const projectIds = Array.from(selectedCheckboxes).map(cb => cb.closest('.project-item').dataset.id);
    
    // Batch uses the dropdown setting for mode, and respects skipArchived
    await runDownloadSession(projectIds);
}


// --- Listeners ---

usernameInput.addEventListener('input', () => { checkUserAuth(); });
if (meBtn) meBtn.onclick = handleMeClick;

scanBtn.addEventListener('click', () => startScan(false));
// Check if resume button exists (it was removed in HTML replace above? No, I kept it in HTML, but removed logic in main.js?
// Ah, I removed resume button from main.js logic for simplicity in this refactor, but it's still in HTML.
// Let's hook it up to Scan Resume.
const resumeBtn = document.getElementById('resume-btn'); // Needs re-fetching if I overwrote main.js variables
if(resumeBtn) {
    resumeBtn.onclick = () => startScan(true);
    // Logic to show/hide resume button
    const checkResume = () => {
        const u = usernameInput.value.trim().replace('@','');
        const r = RESUME.get(u);
        resumeBtn.style.display = r.cursor ? 'inline-block' : 'none';
        if(r.cursor) resumeBtn.textContent = "Resume Scan";
    };
    usernameInput.addEventListener('input', checkResume);
    checkResume();
}

downloadBtn.addEventListener('click', startBatchDownload);

stopBtn.addEventListener('click', () => {
    appState.stopRequested = true;
    stopBtn.textContent = "Stopping...";
    stopBtn.disabled = true;
});

// Selection Helpers
if (selectAllCb) {
    selectAllCb.addEventListener('change', (e) => {
        const checked = e.target.checked;
        document.querySelectorAll('.project-select-cb').forEach(cb => cb.checked = checked);
        updateSelectionUI();
    });
}

// History Panel
document.getElementById('history-btn').addEventListener('click', () => {
    renderHistory();
    ELEMENTS.historyPanel.classList.remove('hidden');
});
document.getElementById('close-history-btn').addEventListener('click', () => ELEMENTS.historyPanel.classList.add('hidden'));
document.getElementById('clear-history-btn').addEventListener('click', async () => {
    if(confirm('Clear DB?')) { await clearDB(); await updateDbStats(); renderHistory(); }
});

// DB Controls
document.getElementById('download-db-btn')?.addEventListener('click', async () => {
    const all = await getAllProjects();
    const blob = new Blob([JSON.stringify(all, null, 2)], {type : 'application/json'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `websim_archive_db_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
});

document.getElementById('clear-cache-btn')?.addEventListener('click', async () => {
    if (!confirm("Clear Database & Resume Cache?")) return;
    await clearDB();
    const username = usernameInput.value.trim().replace('@', '');
    if (username) RESUME.clear(username);
    ELEMENTS.projectList.innerHTML = '';
    appState.processedSessionCount = 0;
    appState.totalProcessedBytes = 0;
    ELEMENTS.statSize.textContent = '0 Bytes';
    await updateDbStats();
});

// Theme Init
themeSelect.addEventListener('change', (e) => applyTheme(e.target.value));
const savedTheme = localStorage.getItem('websim_archiver_theme') || 'default';
applyTheme(savedTheme);
themeSelect.value = savedTheme;

// Init Settings
const s = SETTINGS.get();
if (s.username) usernameInput.value = s.username;
if (s.dateStart) dateStartInput.value = s.dateStart;
if (s.dateEnd) dateEndInput.value = s.dateEnd;
if (s.downloadMode) downloadModeInput.value = s.downloadMode;
if (s.promptMode) document.getElementById('prompt-mode').value = s.promptMode;
if (s.delay) delayInput.value = s.delay;
if (s.skipForks !== undefined) skipForksInput.checked = s.skipForks;
if (s.includeHistory !== undefined) includeHistoryInput.checked = s.includeHistory;
if (s.skipArchived !== undefined) skipArchivedInput.checked = s.skipArchived;

initDB();
checkUserAuth();