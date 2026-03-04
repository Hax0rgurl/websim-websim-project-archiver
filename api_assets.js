import { makeRequest, fetchRaw } from './core.js';

// Minimal 1x1 Transparent PNG
const EMPTY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82
]);

// Minimal Silence WAV (44 bytes)
const EMPTY_WAV = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
  0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x44, 0xac, 0x00, 0x00, 0x88, 0x58, 0x01, 0x00,
  0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61, 0x00, 0x00, 0x00, 0x00
]);

// Helper: Process array in chunks to avoid rate limiting
async function mapLimit(items, limit, fn) {
    const results = [];
    const chunks = [];
    for (let i = 0; i < items.length; i += limit) {
        chunks.push(items.slice(i, i + limit));
    }
    for (const chunk of chunks) {
        // Safety race to prevent chunks from hanging indefinitely
        const chunkPromise = Promise.all(chunk.map(fn));
        const chunkTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Asset Chunk Timeout")), 60000));
        
        try {
            const chunkResults = await Promise.race([chunkPromise, chunkTimeout]);
            results.push(...chunkResults);
        } catch(e) {
             console.warn("[WebSimAPI] Asset chunk failed/timed out:", e);
             throw e;
        }
    }
    return results;
}

export async function getAssetMetadata(projectId, version, path) {
    try {
        return await makeRequest(`/projects/${projectId}/revisions/${version}/assets/${encodeURIComponent(path)}`);
    } catch(e) {
        return null;
    }
}

export async function getAssets(projectId, version, signal) {
    // Guard against invalid version
    if (version === undefined || version === null || Number.isNaN(Number(version))) {
        console.warn(`[WebSimAPI] getAssets: Aborted invalid version: ${version}`);
        return [];
    }

    console.log(`[WebSimAPI] getAssets: Project=${projectId}, Version=${version}`);
    let allAssets = [];
    let nextCursor = null;
    let hasNext = true;
    let page = 0;
    
    while(hasNext && page < 50) { // Safety limit
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const params = new URLSearchParams();
        params.set('first', '50');
        if (nextCursor) params.set('after', nextCursor);

        console.log(`[WebSimAPI] 📂 Fetching Assets (Page ${page}) for Rev ${version} cursor=${nextCursor || 'START'}`);

        try {
            const res = await makeRequest(`/projects/${projectId}/revisions/${version}/assets?${params}`, { signal });
            
            let pageData = [];
            let meta = null;

            // Handle various shapes
            if (res.assets?.data) {
                pageData = res.assets.data;
                meta = res.assets.meta;
            } else if (res.data) {
                pageData = res.data;
                meta = res.meta;
            } else if (Array.isArray(res.assets)) {
                pageData = res.assets;
            } else if (Array.isArray(res)) {
                pageData = res;
            }

            console.log(`[WebSimAPI] 📂 Page ${page} found ${pageData.length} assets.`);
            if (pageData.length > 0) allAssets.push(...pageData);

            if (meta?.has_next_page && meta?.end_cursor) {
                nextCursor = meta.end_cursor;
            } else {
                hasNext = false;
            }
        } catch(e) {
            if (e.name === 'AbortError' || signal?.aborted) throw e;
            console.error(`[WebSimAPI] ⚠️ Asset fetch page ${page} failed:`, e);
            // If assets fail, we often want to stop this specific asset collection 
            // but not crash the whole process, so we just break the loop
            hasNext = false;
        }
        page++;
    }

    console.log(`[WebSimAPI] Total assets fetched: ${allAssets.length}`);
    return allAssets;
}

export async function getAssetContent(projectId, version, path) {
    const ab = await fetchRaw(`/projects/${projectId}/revisions/${version}/assets/${encodeURIComponent(path)}/content`);
    try {
        const text = new TextDecoder().decode(ab);
        if (text.trim().startsWith('{')) {
            const json = JSON.parse(text);
            const content = json.content || json.data;
            if (content && typeof content === 'string') {
                return new TextEncoder().encode(content).buffer;
            }
        }
    } catch(e) {}
    return ab;
}

export async function processAssets(assetList, projectId, version, signal) {
    console.log(`[WebSimAPI] processAssets: Processing ${assetList?.length || 0} items`);
    const files = {};
    const urlMap = {}; // Map of original URL -> local path
    const encoder = new TextEncoder();

    if (!assetList || !Array.isArray(assetList)) {
        console.warn("[WebSimAPI] Invalid assetList provided to processAssets");
        return { files, urlMap };
    }

    const processItem = async (asset) => {
      if (signal?.aborted) return;
      try {
        if (!asset.path) return;
        
        const path = asset.path.replace(/^(\.|\/)+/, ''); // Clean path
        if (path.endsWith('/')) return; // Skip explicitly marked directories

        // 1. Embedded Content (String/JSON)
        if (typeof asset.content === 'string' && asset.content.length > 0) {
            files[path] = encoder.encode(asset.content);
            return;
        }
        if (asset.content && typeof asset.content === 'object') {
            files[path] = encoder.encode(JSON.stringify(asset.content));
            return;
        }

        const isText = /\.(html|js|mjs|jsx|ts|tsx|css|json|txt|md|xml|svg|csv)$/i.test(path);
        
        // 2. Identify URL & Metadata Recovery
        let url = asset.url || asset.src || asset.uri || asset.download_url;
        
        if (!url && !isText && projectId && version) {
            const filename = path.split('/').pop();
            if (filename) {
                const ts = Date.now();
                url = `https://${projectId}.c.websim.com/${encodeURIComponent(filename)}?v=${version}&t=${ts}`;
            }
        }
        
        if (!url && !isText) {
             const meta = await getAssetMetadata(projectId, version, path);
             if (meta) url = meta.url || meta.src || meta.download_url;
        }

        // Record the URL mapping for localization
        if (url && typeof url === 'string') {
            // Strip query params for cleaner matching if needed, but strict matching is safer for replacement
            urlMap[url] = path;
            
            // Also map the base CDN url if it has params we might miss in HTML
            if (url.includes('?')) {
                urlMap[url.split('?')[0]] = path;
            }
        }

        const isAbsolute = url && url.startsWith('http');
        
        const tryFetchContent = async () => {
             if (!projectId || !version) return null;
             try {
                 const ab = await getAssetContent(projectId, version, path);
                 if (ab && ab.byteLength > 0) return new Uint8Array(ab);
             } catch(e) {}
             return null;
        };

        if (isText) {
            const content = await tryFetchContent();
            if (content) {
                files[path] = content;
                return;
            }
        }

        if (isAbsolute) {
            try {
                await new Promise(r => setTimeout(r, Math.random() * 50));
                
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 25000); 
                
                if (signal) {
                    signal.addEventListener('abort', () => controller.abort());
                    if (signal.aborted) controller.abort();
                }

                const res = await fetch(url, { signal: controller.signal });
                clearTimeout(timeoutId);

                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                
                const blob = await res.arrayBuffer();

                if (/\.(mp3|wav|ogg|glb|gltf|png|jpg|jpeg|gif)$/i.test(path)) {
                    const contentType = res.headers.get('content-type');
                    if (contentType && (contentType.includes('text/html') || contentType.includes('application/json'))) {
                         throw new Error(`Invalid content-type: ${contentType}`);
                    }
                    if (blob.byteLength > 0) {
                        const header = new Uint8Array(blob.slice(0, 100));
                        const textHeader = new TextDecoder().decode(header).trim().toLowerCase();
                        if (textHeader.startsWith('<!doctype') || textHeader.startsWith('<html')) {
                             throw new Error(`Content sniffer detected HTML signature in binary file`);
                        }
                    }
                }
                
                files[path] = new Uint8Array(blob);
                return;

            } catch(e) {
                console.warn(`[WebSimAPI] ${path} -> CDN load failed: ${e.message}`);
            }
        }

        if (!files[path] && !isText) {
             const content = await tryFetchContent();
             if (content) {
                 files[path] = content;
                 return;
             }
        }

        if (isText) {
             files[path] = encoder.encode(`// Missing file: ${path}\n// Failed to download from WebSim.`);
        }

        if (/\.(mp3|wav|ogg)$/i.test(path)) {
            files[path] = EMPTY_WAV;
        } else if (/\.(png|jpg|jpeg|gif)$/i.test(path)) {
            files[path] = EMPTY_PNG;
        } else if (isText) {
             if (path === 'index.html') console.error("Critical: Failed to fetch index.html");
        }
      } catch (err) {
          console.error(`[WebSimAPI] Safe catch in processItem for ${asset.path}:`, err);
      }
    };

    try {
        await mapLimit(assetList, 5, processItem);
    } catch (e) {
        console.error(`[WebSimAPI] Asset processing batch error:`, e);
    }
    return { files, urlMap };
}