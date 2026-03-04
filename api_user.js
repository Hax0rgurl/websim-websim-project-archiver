import { makeRequest } from './core.js';

export async function getUserProjects(username, cursor = null) {
    const params = new URLSearchParams();
    params.set('first', '100'); // Maximize page size
    if (cursor) params.set('after', cursor);
    
    // Check Authentication
    try {
        const currentUser = await window.websim.getCurrentUser();
        // Check strict equality but case-insensitive
        if (currentUser && username && currentUser.username.toLowerCase() === username.toLowerCase()) {
            params.set('visibility', 'all');
            params.set('include_private', 'true');
            params.set('status', 'all'); 
            // Add extra flag for internal drafts if applicable
            params.set('include_drafts', 'true'); 
            console.log(`[API-User] 🔓 Authenticated as ${currentUser.username}. Including Private & Unlisted projects.`);
        } else {
             console.log(`[API-User] 🔒 Public access only. (Logged in: ${currentUser?.username || 'No'}, Target: ${username})`);
        }
    } catch (e) {
        console.warn("[API-User] Auth check failed, defaulting to public.", e);
    }
    
    console.log(`[API-User] Fetching projects for ${username} with params: ${params.toString()}`);
    return makeRequest(`/users/${username}/projects?${params.toString()}`);
}

export async function* getAllUserProjectsGenerator(username, startCursor = null, onCursorSaved = null, onMeta = null) {
    let hasNext = true;
    let cursor = startCursor;
    let pageCount = 0;
    const MAX_PAGES = 5000;
    
    console.log(`[API-User] Generator started for ${username}. Start Cursor: ${cursor || 'INITIAL'}`);

    let consecutiveFailures = 0;

    while(hasNext && pageCount < MAX_PAGES) {
        console.log(`[API-User] Fetching page ${pageCount + 1} (Cursor: ${cursor})...`);
        
        try {
            const response = await getUserProjects(username, cursor);
            consecutiveFailures = 0;
            
            let rawItems = [];
            let meta = null;

            // Strict adherence to specified structure: response.projects.data
            if (response?.projects?.data) {
                rawItems = response.projects.data;
                meta = response.projects.meta;
            } else if (response?.data) {
                // Fallback for flat structure if API varies
                rawItems = response.data;
                meta = response.meta;
            } else {
                 console.warn("[API-User] Unknown response shape:", response);
            }

            console.log(`[API-User] Page ${pageCount + 1} returned ${rawItems.length} items.`);
            
            if (meta && onMeta) {
                try { onMeta(meta); } catch(e) { console.warn("[API-User] onMeta callback failed", e); }
            }

            // Unwrap items based on Data Structure Note:
            // "Each item in the returned array contains: project: { ... }, site: { ... }"
            const projects = rawItems.map(item => {
                if (item.project && item.project.id) return item.project;
                if (item.id) return item; // Already unwrapped
                return null;
            }).filter(p => p !== null);

            for (const p of projects) {
                // STRICT FILTER: Check ownership
                if (p.created_by && p.created_by.username && username) {
                     if (p.created_by.username.toLowerCase() !== username.toLowerCase()) {
                         console.log(`[API-User] Skipping project ${p.slug} - Created by ${p.created_by.username}, not ${username}`);
                         continue;
                     }
                }
                yield p;
            }

            if (meta && meta.has_next_page && meta.end_cursor) {
                cursor = meta.end_cursor;
                if (onCursorSaved) onCursorSaved(cursor);
            } else {
                console.log(`[API-User] No more pages available.`);
                hasNext = false;
            }

        } catch (e) {
            console.error(`[API-User] Error fetching page ${pageCount + 1}:`, e);
            consecutiveFailures++;
            if (consecutiveFailures > 3) {
                 console.error("[API-User] Too many consecutive failures. Stopping generator.");
                 throw e;
            }
            await new Promise(r => setTimeout(r, 5000));
            continue;
        }
        pageCount++;
    }
}