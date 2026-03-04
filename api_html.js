import { API_BASE } from './core.js';

export async function getProjectHtml(projectId, version, signal) {
    // Guard against invalid version
    if (version === undefined || version === null || Number.isNaN(Number(version))) {
        console.warn(`[API] getProjectHtml: Aborted invalid version: ${version}`);
        return null;
    }

    // Helper: Recursive Search for HTML content
    const findHtmlRecursively = (obj, depth = 0) => {
        if (!obj || depth > 4) return null;
        if (typeof obj === 'string') {
            const trimmed = obj.trim();
            if (trimmed.length > 50 && (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html'))) return obj;
            return null;
        }
        if (typeof obj !== 'object') return null;
        const keys = ['html', 'index.html', 'content', 'source', 'code'];
        for (const key of keys) {
            if (obj[key]) {
                const val = obj[key];
                if (typeof val === 'string') {
                    if (val.trim().startsWith('<!DOCTYPE') || val.trim().startsWith('<html')) return val;
                    if (val.trim().startsWith('{')) {
                         try {
                             const parsed = JSON.parse(val);
                             const found = findHtmlRecursively(parsed, depth + 1);
                             if (found) return found;
                         } catch(e) {}
                    }
                } else if (typeof val === 'object') {
                    const found = findHtmlRecursively(val, depth + 1);
                    if (found) return found;
                }
            }
        }
        return null;
    };

    // Combine signals helper
    const createSignal = (timeoutMs) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        if (signal) {
            signal.addEventListener('abort', () => controller.abort());
            if (signal.aborted) controller.abort();
        }
        return { controller, timeoutId };
    };

    // 1. Priority: Fetch Revision Data (Metadata + potential content)
    // This is more reliable as the dedicated /html endpoint often returns 403
    try {
        console.log(`[API] Fetching revision metadata for HTML...`);
        const { controller, timeoutId } = createSignal(20000);
        
        const response = await fetch(`${API_BASE}/projects/${projectId}/revisions/${version}`, {
            signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (response.ok) {
            const data = await response.json();
            const rev = data.revision || data; // Handle nested or flat return
            
            // Debug logs to find where HTML is hiding
            console.log(`[API] Revision Metadata Keys: [${Object.keys(rev).join(', ')}]`);
            if (rev.content) console.log(`[API] rev.content keys/type: ${typeof rev.content === 'object' ? JSON.stringify(Object.keys(rev.content)) : typeof rev.content}`);
            
            // Use recursive finder to locate HTML in the mess of API responses
            const foundHtml = findHtmlRecursively(rev);
            if (foundHtml) {
                console.log(`[API] 🎯 Found HTML via recursive search (len: ${foundHtml.length})`);
                return foundHtml;
            }
        }
    } catch (e) {
        console.warn("[API] Revision metadata fetch error:", e);
    }


    
    // 3. Fallback: Dedicated HTML Endpoint
    try {
        console.log(`[API] Attempting fallback to direct HTML endpoint...`);
        // Remove Content-Type header to avoid 403 on some endpoints
        const { controller, timeoutId } = createSignal(20000);

        const response = await fetch(`${API_BASE}/projects/${projectId}/revisions/${version}/html`, {
            signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (response.ok) {
            const text = await response.text();
            if (text.trim().startsWith('{')) {
                try {
                    const json = JSON.parse(text);
                    if (json.content) return json.content;
                    if (json.html) return json.html;
                } catch(e) {
                    console.warn("[API] Failed to parse JSON response for HTML:", e);
                    // If it looks like JSON but failed to parse, it's likely corrupt metadata, NOT valid HTML.
                    // Return null to trigger fallback reconstruction rather than returning raw JSON string.
                    return null;
                }
                // If it parses as JSON but lacks content/html keys, it's not the HTML we want.
                return null; 
            }
            return text;
        }
        // 403 is common for direct endpoint, we rely on metadata fallback in that case.
        if (!response.ok) {
            // Lower log level for expected 403s
            if (response.status === 403) {
                console.log(`[API] Direct HTML access restricted (403). Relied on metadata/assets.`);
            } else {
                console.warn(`[API] Direct HTML fetch status: ${response.status}`);
            }
        }
    } catch (e) {
        console.warn("[API] HTML fetch error:", e);
    }

    return null;
}