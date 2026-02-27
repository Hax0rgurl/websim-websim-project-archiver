export const appState = {
    isRunning: false,
    stopRequested: false,
    currentUsername: '',
    processedSessionCount: 0,
    skippedSessionCount: 0,
    totalProcessedBytes: 0,
    projectSignals: {}, // Map<projectId, { skipRev: Function, skipProj: Function }>
    concurrency: 1
};

export const SETTINGS = {
    key: 'websim_archiver_settings',
    get() {
        try { return JSON.parse(localStorage.getItem(this.key) || '{}'); } catch(e){ return {}; }
    },
    save(data) {
        localStorage.setItem(this.key, JSON.stringify(data));
    }
};

export const RESUME = {
    getKey: (user) => `websim_archiver_resume_${user}`,
    get(user) {
        try { return JSON.parse(localStorage.getItem(this.getKey(user)) || '{}'); } catch(e){ return {}; }
    },
    save(user, cursor, count, bytes) {
        localStorage.setItem(this.getKey(user), JSON.stringify({
            cursor,
            processedCount: count,
            totalBytes: bytes,
            timestamp: Date.now()
        }));
    },
    clear(user) {
        localStorage.removeItem(this.getKey(user));
    }
};