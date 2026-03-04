import { appState } from './state.js';

export const ELEMENTS = {
    get projectList() { return document.getElementById('project-list'); },
    get statSize() { return document.getElementById('stat-size'); },
    get statDbTotal() { return document.getElementById('stat-db-total'); },
    get statDbArchived() { return document.getElementById('stat-db-archived'); },
    get statDbPending() { return document.getElementById('stat-db-pending'); },
    get historyStats() { return document.getElementById('history-stats'); },
    get historyList() { return document.getElementById('history-list'); },
    get historyPanel() { return document.getElementById('history-panel'); },
    get sessionProgress() { return document.getElementById('session-progress'); },
    get progressFill() { return document.getElementById('progress-fill'); },
    get progressText() { return document.getElementById('progress-text'); },
    get progressPercent() { return document.getElementById('progress-percent'); },
    get statSpeed() { return document.getElementById('stat-speed'); },
    get statEta() { return document.getElementById('stat-eta'); }
};

export function applyTheme(themeName) {
    document.documentElement.setAttribute('data-theme', themeName);
    localStorage.setItem('websim_archiver_theme', themeName);
}

export function updateSessionProgress(processed, total, startTime, currentBytes) {
    if (!ELEMENTS.sessionProgress) return;
    ELEMENTS.sessionProgress.style.display = 'flex';
    
    // Progress Bar
    if (total > 0) {
        const pct = Math.min(100, (processed / total) * 100).toFixed(1);
        ELEMENTS.progressFill.style.width = `${pct}%`;
        ELEMENTS.progressPercent.textContent = `${pct}%`;
        ELEMENTS.progressText.textContent = `Processed ${processed} / ${total}`;
    } else {
        ELEMENTS.progressFill.style.width = '100%';
        ELEMENTS.progressPercent.textContent = '';
        ELEMENTS.progressText.textContent = `Processed ${processed} ...`;
    }

    // Speed & ETA
    if (startTime && currentBytes > 0) {
        const elapsedSeconds = (Date.now() - startTime) / 1000;
        if (elapsedSeconds > 1) {
            const bytesPerSec = currentBytes / elapsedSeconds;
            // Format Speed
            const speedStr = bytesPerSec > 1024 * 1024 
                ? `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s` 
                : `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
            
            if (ELEMENTS.statSpeed) ELEMENTS.statSpeed.textContent = speedStr;

            // Calc ETA
            if (total > 0 && processed > 0) {
                const avgTimePerItem = elapsedSeconds / processed;
                const remainingItems = total - processed;
                const remainingSeconds = remainingItems * avgTimePerItem;
                
                let etaStr = '--:--';
                if (remainingSeconds < 60) etaStr = `${Math.ceil(remainingSeconds)}s`;
                else if (remainingSeconds < 3600) etaStr = `${Math.floor(remainingSeconds/60)}m ${Math.ceil(remainingSeconds%60)}s`;
                else etaStr = `${(remainingSeconds/3600).toFixed(1)}h`;

                if (ELEMENTS.statEta) ELEMENTS.statEta.textContent = `ETA: ${etaStr}`;
            }
        }
    }
}

export function logToUI(projectId, message, type = 'info') {
    const container = document.getElementById(`verbose-${projectId}`);
    if (!container) return;
    
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    const time = new Date().toLocaleTimeString().split(' ')[0];
    entry.textContent = `[${time}] ${message}`;
    
    container.appendChild(entry);
    container.scrollTop = container.scrollHeight;

    if (type === 'error') {
        const panel = document.getElementById(`debug-panel-${projectId}`);
        const toggle = document.getElementById(`debug-toggle-${projectId}`);
        if (panel && toggle && !panel.classList.contains('active')) {
            panel.classList.add('active');
            toggle.style.background = 'var(--surface)';
        }
    }
}

export function updateStatus(projectId, status, msg) {
    const icon = document.getElementById(`icon-${projectId}`);
    const log = document.getElementById(`log-${projectId}`);
    if (!icon || !log) return;

    icon.className = 'status-icon';
    if (status === 'loading') icon.classList.add('loading');
    else if (status === 'done') icon.classList.add('done');
    else if (status === 'error') icon.classList.add('error');
    else if (status === 'warning') icon.classList.add('warning');
    else icon.classList.add('pending');

    icon.textContent = status === 'done' ? '✓' : (status === 'error' ? '!' : (status === 'warning' ? '⚠' : '●'));
    log.textContent = msg;
    
    if (status === 'error') logToUI(projectId, msg, 'error');
    else if (status === 'warning') logToUI(projectId, msg, 'warn');
}

export function createProjectElement(project) {
    const safeTitle = project.title || project.name || project.slug || project.id || 'Untitled';
    const safeSlug = project.slug || project.id;
    const safeId = project.id;

    const el = document.createElement('div');
    el.className = 'project-item';
    el.id = `proj-${safeId}`;
    el.dataset.id = safeId;
    el.style.flexDirection = 'column';
    el.style.alignItems = 'stretch';
    
    // Check if already done in DB to visually distinguish? 
    // Handled by updateStatus later, but initially let's assume pending.

    el.innerHTML = `
        <div style="display:flex; align-items:center; gap:1rem;">
            <input type="checkbox" class="project-select-cb" id="cb-${safeId}" checked>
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
                <button id="dl-btn-${safeId}" class="secondary action-btn" title="Download ZIP">Download</button>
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

    // Bind Skips (Logic injected via state signals)
    const skipRevBtn = el.querySelector(`#skip-rev-${safeId}`);
    const skipProjBtn = el.querySelector(`#skip-proj-${safeId}`);
    
    skipRevBtn.onclick = (e) => {
        e.stopPropagation();
        if (appState.projectSignals[safeId]?.skipRev) {
            updateStatus(safeId, 'warning', 'Skipping...');
            appState.projectSignals[safeId].skipRev();
        }
    };
    
    skipProjBtn.onclick = (e) => {
        e.stopPropagation();
        if (confirm("Skip project?")) {
             if (appState.projectSignals[safeId]?.skipProj) {
                 updateStatus(safeId, 'warning', 'Skipping Proj...');
                 appState.projectSignals[safeId].skipProj();
             }
        }
    };

    return el;
}