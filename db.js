import { openDB } from 'https://esm.sh/idb@7.1.1';

const DB_NAME = 'WebSimArchiverDB';
const DB_VERSION = 1;

// Initialize the database
export async function initDB() {
    return openDB(DB_NAME, DB_VERSION, {
        upgrade(db) {
            if (!db.objectStoreNames.contains('projects')) {
                const store = db.createObjectStore('projects', { keyPath: 'id' });
                store.createIndex('username', 'username', { unique: false });
                store.createIndex('status', 'status', { unique: false });
                store.createIndex('timestamp', 'timestamp', { unique: false });
            }
        },
    });
}

// Add or Update a project record
// Returns the updated record
export async function upsertProject(project) {
    const db = await initDB();
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    
    // Normalize user
    const username = project.created_by?.username || project.username || 'unknown';
    
    const existing = await store.get(project.id);
    const now = Date.now();
    
    const record = {
        ...project,
        username, // Ensure top level username for indexing
        last_seen: now,
        // Preserve existing status if we are just re-scanning, unless it was 'processing' (which means it was interrupted)
        status: (existing?.status && existing.status !== 'processing') ? existing.status : 'pending',
        timestamp: existing?.timestamp || now
    };
    
    // Don't overwrite 'done' with 'pending' unless forced (handled elsewhere)
    if (existing && existing.status === 'done') {
        record.status = 'done';
    }

    await store.put(record);
    return record;
}

// Update status of a specific project
export async function updateProjectStatus(id, status, errorMsg = null) {
    const db = await initDB();
    const tx = db.transaction('projects', 'readwrite');
    const store = tx.objectStore('projects');
    
    const record = await store.get(id);
    if (record) {
        record.status = status;
        record.timestamp = Date.now();
        if (errorMsg) record.error = errorMsg;
        // If successful, clear previous errors
        if (status === 'done') delete record.error;
        await store.put(record);
    }
}

// Get stats for a user
export async function getProjectCounts(username) {
    const db = await initDB();
    // Use the index to filter by username first
    const all = await db.getAllFromIndex('projects', 'username', username);
    
    return {
        total: all.length,
        done: all.filter(p => p.status === 'done').length,
        pending: all.filter(p => p.status === 'pending').length,
        error: all.filter(p => p.status === 'error').length,
        skipped: all.filter(p => p.status === 'skipped').length
    };
}

// Get all projects for export
export async function getAllProjects(username = null) {
    const db = await initDB();
    if (username) {
        return db.getAllFromIndex('projects', 'username', username);
    }
    return db.getAll('projects');
}

// Clear database
export async function clearDB() {
     const db = await initDB();
     await db.clear('projects');
}

// Get single project
export async function getProject(id) {
    const db = await initDB();
    return db.get('projects', id);
}

// Check if project exists and is done
export async function isProjectArchived(id) {
    const db = await initDB();
    const record = await db.get('projects', id);
    return record && record.status === 'done';
}