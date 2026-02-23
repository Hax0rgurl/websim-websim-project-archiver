import { makeRequest } from './core.js';

export async function getUserProjects(username, cursor = null) {
    const params = new URLSearchParams();
    params.set('first', '50'); // Increased batch size
    if (cursor) params.set('after', cursor);
    
    // Check Authentication - Force this check to ensure we get private/unlisted
    try {
        const currentUser = await window.websim.getCurrentUser();
        // Check strict equality but case-insensitive
        if (currentUser && username && currentUser.username.toLowerCase() === username.toLowerCase()) {
            params.set('visibility', 'all');
            params.set('include_private', 'true');
            // 'all' status includes published, draft, etc.
            params.set('status', 'all'); 
            console.log(`[API-User] 🔒 Authenticated request for ${username}`);
        }
    } catch (e) {
        console.warn("[API-User] Auth check failed/skipped:", e);
    }
    
    return makeRequest(`/users/${username}/projects?${params.toString()}`);
}

export async function* getAllUserProjectsGenerator(username, startCursor = null, onCursorSaved = null) {
    let hasNext = true;
    let cursor = startCursor;
    let pageCount = 0;
    const MAX_PAGES = 5000; // significantly increased
    
    console.log(`[API-User] Generator started for ${username}. Start Cursor: ${cursor || 'INITIAL'}`);

    while(hasNext && pageCount < MAX_PAGES) {
        console.log(`[API-User] 🔄 Fetching page ${pageCount + 1}, cursor: ${cursor || 'START'}`);
        try {
            const response = await getUserProjects(username, cursor);
            
            let projects = [];
            let meta = null;

            // Handle various API return shapes
            if (response.projects) {
                projects = response.projects.data || [];
                meta = response.projects.meta;
            } else if (response.data) {
                projects = response.data;
                meta = response.meta;
            }

            console.log(`[API-User] ✅ Page ${pageCount + 1} returned ${projects.length} projects.`);

            if (projects.length > 0) {
                // Unwrapping logic if the API returns wrapped objects
                if (!projects[0].id && projects[0].project) {
                    projects = projects.map(p => p.project);
                }
            }

            // Yield found projects individually
            for (const p of projects) {
                if (p) yield p;
            }

            if (meta && meta.has_next_page && meta.end_cursor) {
                cursor = meta.end_cursor;
                // Notify main app to save this cursor for resume capability
                if (onCursorSaved) onCursorSaved(cursor);
            } else {
                console.log(`[API-User] 🏁 No more pages available. (Next: ${meta?.has_next_page}, Cursor: ${meta?.end_cursor})`);
                hasNext = false;
            }

        } catch (e) {
            console.error(`[API-User] ❌ Error fetching page ${pageCount + 1}:`, e);
            // Retry logic: wait 5s and try one more time for this page?
            // For now, allow the error to bubble up, but log it clearly.
            throw new Error(`Failed to fetch project list page ${pageCount + 1}: ${e.message}`);
        }
        pageCount++;
    }
}