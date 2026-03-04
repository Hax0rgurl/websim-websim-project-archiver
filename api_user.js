import { makeRequest } from './core.js';

export async function getUserProjects(username, cursor = null) {
    const params = new URLSearchParams();
    params.set('first', '100'); // Maximize page size
    if (cursor) params.set('after', cursor);
    
    // Check Authentication (Context-aware enhancement to the basic pattern)
    try {
        const currentUser = await window.websim.getCurrentUser();
        // Check strict equality but case-insensitive
        if (currentUser && username && currentUser.username.toLowerCase() === username.toLowerCase()) {
            params.set('visibility', 'all');
            params.set('include_private', 'true');
            // params.set('status', 'all'); // Removed to strictly follow standard fetch pattern unless necessary
            params.set('include_drafts', 'true'); 
            console.log(`[API-User] 🔓 Authenticated as ${currentUser.username}. Including Private & Unlisted projects.`);
        }
    } catch (e) {
        console.warn("[API-User] Auth check failed, defaulting to public.", e);
    }
    
    console.log(`[API-User] Fetching projects for ${username} with params: ${params.toString()}`);
    return makeRequest(`/users/${encodeURIComponent(username)}/projects?${params.toString()}`);
}

export async function* getAllUserProjectsGenerator(username, startCursor = null, onCursorSaved = null, onMeta = null) {
    let hasNextPage = true;
    let afterCursor = startCursor;
    let pageCount = 0;
    const MAX_PAGES = 5000;
    
    console.log(`[API-User] Generator started for ${username}. Start Cursor: ${afterCursor || 'INITIAL'}`);

    while(hasNextPage && pageCount < MAX_PAGES) {
        console.log(`[API-User] Fetching page ${pageCount + 1} (Cursor: ${afterCursor})...`);
        
        try {
            const response = await getUserProjects(username, afterCursor);
            
            // 3. Process the page
            if (response?.projects?.data) {
                const rawItems = response.projects.data;
                const meta = response.projects.meta;
                
                console.log(`[API-User] Page ${pageCount + 1} returned ${rawItems.length} items.`);

                if (meta && onMeta) {
                    try { onMeta(meta); } catch(e) { console.warn("[API-User] onMeta callback failed", e); }
                }

                // Process items
                for (const item of rawItems) {
                    // Structure Note: Each item contains: project: { ... }, site: { ... }
                    if (item.project) {
                        const p = item.project;
                        // Ensure context if missing (API snippet doesn't list created_by, but we need it for DB/UI)
                        if (!p.created_by && !p.username) {
                            p.created_by = { username: username };
                        }
                        yield p;
                    } else if (item.id) {
                        // Fallback if structure is already unwrapped
                        // Allow items without title (will be handled by UI/DB defaults)
                        if (!item.created_by) item.created_by = { username: username };
                        yield item;
                    }
                }

                // 4. Update cursor for next iteration
                if (meta) {
                    hasNextPage = meta.has_next_page;
                    afterCursor = meta.end_cursor;
                    if (onCursorSaved && afterCursor) onCursorSaved(afterCursor);
                } else {
                    hasNextPage = false;
                }
            } else {
                console.warn("[API-User] Response missing 'projects.data'. Stopping.");
                hasNextPage = false;
            }

        } catch (e) {
            console.error(`[API-User] Error fetching page ${pageCount + 1}:`, e);
            // Stop on error to avoid infinite loops in generator
            hasNextPage = false; 
            throw e;
        }
        pageCount++;
    }
}