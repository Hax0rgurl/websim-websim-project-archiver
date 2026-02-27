import { makeRequest } from './core.js';

export async function getUserProjects(username, cursor = null) {
    const params = new URLSearchParams();
    params.set('first', '50'); // Increased batch size to 50
    if (cursor) params.set('after', cursor);
    
    // Check Authentication
    try {
        const currentUser = await window.websim.getCurrentUser();
        // Check strict equality but case-insensitive
        if (currentUser && username && currentUser.username.toLowerCase() === username.toLowerCase()) {
            // params.set('visibility', 'all'); // REMOVED: 'all' can trigger strict API filtering or 400s
            params.set('include_private', 'true');
            params.set('include_unlisted', 'true'); // Explicitly request unlisted
            // params.set('status', 'all'); // REMOVED: Let API default to active/valid to avoid trash/corrupt entries
            params.set('include_drafts', 'true'); 
            console.log(`[API-User] 🔓 Authenticated as ${currentUser.username}. Including Private, Unlisted & Draft projects.`);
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
    const MAX_PAGES = 5000; // Increased safety cap significantly for 1000+ projects
    const PAGE_SIZE = 50; // Maximize page size
    
    console.log(`[API-User] Generator started for ${username}. Start Cursor: ${cursor || 'INITIAL'}`);

    // Determine authentication status once at start of generator
    let isMe = false;
    try {
        const u = await window.websim.getCurrentUser();
        if (u && u.username && username && u.username.toLowerCase() === username.toLowerCase()) {
            isMe = true;
        }
    } catch(e) {}

    // Add robustness against single page failures
    let consecutiveFailures = 0;

    while(hasNext && pageCount < MAX_PAGES) {
        console.log(`[API-User] Fetching page ${pageCount + 1}...`);
        
        try {
            // Modify params to use larger page size inside getUserProjects if possible, 
            // but we can't easily change the import params. 
            // Let's just trust the getUserProjects default or updated one.
            const response = await getUserProjects(username, cursor);
            consecutiveFailures = 0; // Reset failures on success
            
            let projects = [];
            let meta = null;

            // Handle various API return shapes
            if (response.projects) {
                projects = response.projects.data || [];
                meta = response.projects.meta;
            } else if (response.data) {
                projects = response.data;
                meta = response.meta;
            } else {
                 console.warn("[API-User] Unknown response shape:", response);
            }

            console.log(`[API-User] Page ${pageCount + 1} returned ${projects.length} projects.`);
            
            if (meta && onMeta) {
                try { onMeta(meta); } catch(e) { console.warn("[API-User] onMeta callback failed", e); }
            }

            if (projects.length > 0) {
                // Unwrap logic
                if (!projects[0].id && projects[0].project) {
                    projects = projects.map(p => p.project);
                }
            }

            // Yield found projects individually
            for (const p of projects) {
                if (p) {
                    // STRICT FILTER: Only yield projects created by the user if we are browsing publicly.
                    // If we are authenticated as 'Me', we trust the API to return relevant projects (including forks/private).
                    if (!isMe && p.created_by && p.created_by.username && username) {
                         if (p.created_by.username.toLowerCase() !== username.toLowerCase()) {
                             console.log(`[API-User] Skipping project ${p.slug} - Created by ${p.created_by.username}, not ${username}`);
                             continue;
                         }
                    }
                    yield p;
                }
            }

            if (meta && meta.has_next_page && meta.end_cursor) {
                cursor = meta.end_cursor;
                // Notify main app to save this cursor for resume capability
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
            // Wait and retry the SAME cursor/page
            await new Promise(r => setTimeout(r, 5000));
            continue; // Retry loop
        }
        pageCount++;
    }
}