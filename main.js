import { getAllUserProjectsGenerator } from './api_user.js';
import { upsertProject, getProjectCounts, getAllProjects, isProjectArchived, initDB, clearDB } from './db.js';
import { appState, SETTINGS, RESUME } from './state.js';
import { batchManager, zipQueue } from './zip_manager.js';
import { processProject } from './processor.js';
import { ELEMENTS, createProjectElement, updateStatus, applyTheme, updateSessionProgress } from './ui.js';
import { formatBytes, withTimeout } from './utils.js';

// --- Global Vars for UI References ---
const usernameInput = document.getElementById('username');
const meBtn = document.getElementById('me-btn');
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const resumeBtn = document.getElementById('resume-btn');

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

// --- Logic ---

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

const checkResumeState = () => {
    const user = usernameInput.value.trim().replace('@', '');
    if (!user) { resumeBtn.style.display = 'none'; return; }
    const data = RESUME.get(user);
    if (data.cursor) {
        resumeBtn.style.display = 'inline-block';
        resumeBtn.textContent = `Resume (${data.processedCount || '?'} Done)`;
    } else {
        resumeBtn.style.display = 'none';
    }
};

async function startBackup(isResume = false) {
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

    let username = usernameInput.value.trim().replace('@', '');
    if (!username) return alert('Please enter a username');
    if (username.toLowerCase() === 'me') {
        try { const u = await window.websim.getCurrentUser(); if(u) username = u.username; } catch(e){}
    }

    appState.currentUsername = username;
    await initDB();

    const mode = downloadModeInput.value;
    const skipForks = skipForksInput.checked;
    const promptMode = document.getElementById('prompt-mode').value;
    const includeHistory = includeHistoryInput.checked || promptMode === 'only'; 
    const skipArchived = skipArchivedInput.checked;
    const nameFilter = filterNameInput.value.trim();
    const excludeFilter = filterExcludeInput.value.trim();
    
    const startDate = dateStartInput.value ? new Date(dateStartInput.value) : null;
    const endDate = dateEndInput.value ? new Date(dateEndInput.value) : null;

    appState.isRunning = true;
    appState.stopRequested = false;
    
    let startCursor = null;

    if (isResume) {
        const resumeData = RESUME.get(username);
        if (resumeData.cursor) {
            startCursor = resumeData.cursor;
            appState.processedSessionCount = resumeData.processedCount || 0;
            appState.totalProcessedBytes = resumeData.totalBytes || 0;
            ELEMENTS.statSize.textContent = formatBytes(appState.totalProcessedBytes);
        }
    } else {
        appState.processedSessionCount = 0;
        appState.totalProcessedBytes = 0;
        RESUME.clear(username);
        ELEMENTS.projectList.innerHTML = '';
        ELEMENTS.statSize.textContent = '0 Bytes';
    }
    
    await updateDbStats();

    if (mode === 'batch') batchManager.init(username, startBtn);

    startBtn.disabled = true;
    resumeBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.textContent = (mode === 'batch') ? "Stop & Save" : "Stop";
    usernameInput.disabled = true;

    const activeTasks = new Set();
    let estimatedTotal = 0;
    let totalProcessed = appState.processedSessionCount;
    const sessionStartTime = Date.now();

    try {
        const projectQueue = [];
        let scannedCount = 0;

        // --- Phase 1: Scan ---
        if (ELEMENTS.sessionProgress) {
            ELEMENTS.sessionProgress.style.display = 'flex';
            ELEMENTS.progressText.textContent = "Phase 1: Scanning project list...";
            ELEMENTS.progressFill.style.width = '100%';
            // Add stripe animation for indeterminate/scanning state
            ELEMENTS.progressFill.style.animation = 'progress-stripe 1s linear infinite';
            ELEMENTS.progressPercent.textContent = '';
        }

        const onCursorSaved = (nextCursor) => {
             // We are scanning everything upfront, so we don't aggressively save cursor here 
             // to allow 'Resume' to function as 'Retry' if stopped early.
        };
        
        const onMeta = (meta) => {
            if (meta && meta.total_count) {
                estimatedTotal = meta.total_count;
                // Update Total UI immediately
                ELEMENTS.statDbTotal.textContent = estimatedTotal;
                if (ELEMENTS.progressText) ELEMENTS.progressText.textContent = `Scanning... Found ${scannedCount} / ${estimatedTotal}`;
            }
        };

        const generator = getAllUserProjectsGenerator(username, startCursor, onCursorSaved, onMeta);
        
        // Scan Loop - Fetch All First
        for await (const project of generator) {
            if (appState.stopRequested) break;

            // Include Filter
            if (nameFilter) {
                try {
                    const re = new RegExp(nameFilter, 'i');
                    if (!re.test(project.slug || '') && !re.test(project.title || '')) continue;
                } catch(e) {
                     const n = (project.slug + " " + project.title).toLowerCase();
                     if (!n.includes(nameFilter.toLowerCase())) continue;
                }
            }

            // Exclude Filter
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

            if (skipForks && project.parent_id) continue;

            await upsertProject(project);
            
            // Add to UI immediately
            const el = createProjectElement(project);
            ELEMENTS.projectList.appendChild(el);
            
            // Queue for processing
            projectQueue.push(project);
            scannedCount++;
            
            // Update Scanning UI
            if (ELEMENTS.progressText) {
                const totalStr = estimatedTotal ? `/ ${estimatedTotal}` : '';
                ELEMENTS.progressText.textContent = `Scanning... Found ${scannedCount} ${totalStr}`;
            }

            // Yield to UI
            if (scannedCount % 5 === 0) await new Promise(r => setTimeout(r, 0));
        }

        await updateDbStats();

        if (scannedCount === 0) {
            ELEMENTS.projectList.innerHTML = `
                <div style="text-align:center; padding:2rem; color:var(--text-dim);">
                    <h3>No projects found</h3>
                    <p>Could not find any projects for user <strong>${username}</strong>.</p>
                    <p style="font-size:0.8rem">Check the username, privacy settings, or your filters.</p>
                </div>
            `;
            if (ELEMENTS.sessionProgress) ELEMENTS.sessionProgress.style.display = 'none';
        }

        if (appState.stopRequested) {
            console.log("Scan stopped by user.");
        } else if (scannedCount > 0) {
            // --- Phase 2: Process ---
            console.log(`[Backup] Scan complete. Starting processing of ${projectQueue.length} items.`);
            
            // Remove scanning animation
            ELEMENTS.progressFill.style.animation = 'none';
            ELEMENTS.progressFill.style.width = '0%';
            
            // Update total to actual queue size (filters might have reduced it)
            estimatedTotal = projectQueue.length;
            totalProcessed = 0;
            
            ELEMENTS.progressText.textContent = `Starting Backup... (0/${estimatedTotal})`;

            for (const project of projectQueue) {
                if (appState.stopRequested) break;

                // Auto-scroll to current item
                const el = document.getElementById(`proj-${project.id}`);
                if (el) {
                     // Keep UI view relevant
                     // el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }

                if (!project.id) continue;

                const isDone = await isProjectArchived(project.id);
                if (skipArchived && isDone) {
                    updateStatus(project.id, 'done', 'Skipped (In DB)');
                    totalProcessed++;
                    updateSessionProgress(totalProcessed, estimatedTotal, sessionStartTime, appState.totalProcessedBytes);
                    continue;
                }

                while (zipQueue.queue.length > 3) await new Promise(r => setTimeout(r, 1000));
                while (activeTasks.size >= appState.concurrency) await Promise.race(activeTasks);
                
                const taskPromise = (async () => {
                    try {
                        await withTimeout(
                            processProject(project, username, { mode, includeHistory, promptMode }), 
                            1000 * 60 * 30
                        );
                    } catch (err) {
                        updateStatus(project.id, 'error', err.message.includes('Timeout') ? 'Timeout' : 'Failed');
                    } finally {
                        totalProcessed++;
                        updateSessionProgress(totalProcessed, estimatedTotal, sessionStartTime, appState.totalProcessedBytes);
                        await updateDbStats();
                    }
                })();

                activeTasks.add(taskPromise);
                taskPromise.finally(() => activeTasks.delete(taskPromise));
                
                // Allow UI to breathe
                await new Promise(r => setTimeout(r, 100));
            }
            
            if (activeTasks.size > 0) await Promise.allSettled(activeTasks);
        }

    } catch (e) {
        console.error("Main loop error:", e);
        const errDiv = document.createElement('div');
        errDiv.className = 'project-item';
        errDiv.style.borderColor = 'var(--error)';
        errDiv.innerHTML = `<div class="status-icon error">!</div> <div><strong>Scan Stopped</strong><br>${e.message}</div>`;
        ELEMENTS.projectList.prepend(errDiv);
    } finally {
        finishBackup(mode);
    }
}

async function finishBackup(mode) {
    appState.isRunning = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    stopBtn.textContent = "Stop";
    usernameInput.disabled = false;

    if (mode === 'individual') {
        alert(`Done! Processed ${appState.processedSessionCount} projects in this session.`);
        return;
    }

    if (mode === 'batch') {
        startBtn.textContent = "Finalizing...";
        startBtn.disabled = true;
        await batchManager.finish(ELEMENTS.statSize);
        startBtn.textContent = "Start Backup";
        startBtn.disabled = false;
    }
}

// --- Init Listeners ---

usernameInput.addEventListener('input', () => { checkUserAuth(); checkResumeState(); });
if (meBtn) meBtn.onclick = handleMeClick;
startBtn.addEventListener('click', () => startBackup(false));
resumeBtn.addEventListener('click', () => startBackup(true));
stopBtn.addEventListener('click', () => {
    if (appState.isRunning) {
        appState.stopRequested = true;
        stopBtn.textContent = "Stopping...";
        stopBtn.disabled = true;
    }
});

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

// Init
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

checkResumeState();
initDB();