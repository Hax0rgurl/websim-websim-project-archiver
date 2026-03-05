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
        // Check for JSON wrapper { "content": "..." } commonly used by API for text files
        // Increased limit to 5MB to handle large source files (like the app.jsx in logs)
        if (ab.byteLength < 5 * 1024 * 1024) { 
            const view = new Uint8Array(ab);
            // Check for '{' (0x7B) allowing for some whitespace at start
            let start = 0;
            while(start < 10 && start < view.length && view[start] <= 32) start++;
            
            if (start < view.length && view[start] === 0x7B) {
                const text = new TextDecoder().decode(ab);
                // Heuristic to avoid parsing every binary file that starts with {
                if (text.includes('"content"') || text.includes('"data"')) {
                    try {
                        const json = JSON.parse(text);
                        const content = json.content || json.data;
                        if (typeof content === 'string') {
                            return new TextEncoder().encode(content).buffer;
                        }
                    } catch(e) { /* Ignore parse errors on binaries */ }
                }
            }
        }
    } catch(e) {
        console.warn("[WebSimAPI] Asset unwrap check failed", e);
    }
    return ab;
}

export function discoverAssets(content) {
    const assets = new Set();
    if (!content) return [];
    
    // Regex to find potential asset URLs
    // 1. WebSim CDNs
    const cdnRegex = /(https?:\/\/(?:c\.websim\.com|images\.websim\.ai|mediaproxy\.websim\.ai|websim\.ai\/avatars)[^"'\s\(\)]+)/gi;
    
    // 2. Generic media extensions in URLs (loose matching for things hotlinked)
    const mediaRegex = /(https?:\/\/[^"'\s\(\)]+\.(?:png|jpg|jpeg|gif|webp|svg|mp3|wav|ogg|glb|gltf|bin))/gi;

    const text = typeof content === 'string' ? content : new TextDecoder().decode(content);

    let match;
    while ((match = cdnRegex.exec(text)) !== null) {
        assets.add(match[1]);
    }
    while ((match = mediaRegex.exec(text)) !== null) {
        assets.add(match[1]);
    }

    return Array.from(assets);
}

// Rewriting processAssets to include discovered assets
export async function processAssets(assetList, projectId, version, signal, extraContent = []) {
    console.log(`[WebSimAPI] processAssets: Processing ${assetList?.length || 0} listed items`);
    const files = {};
    const urlMap = {}; 
    const encoder = new TextEncoder();
    
    // 1. Merge explicitly listed assets with discovered ones
    const assetMap = new Map();
    
    // Add standard assets
    if (Array.isArray(assetList)) {
        assetList.forEach(a => {
            if (a.path) assetMap.set(a.path, a);
        });
    }

    // Scan extra content (HTML/CSS/JS) for hotlinked assets
    if (extraContent && extraContent.length) {
        extraContent.forEach(c => {
            const discovered = discoverAssets(c);
            discovered.forEach(url => {
                // Generate a path if we don't have one
                const filename = url.split('/').pop().split('?')[0] || `asset_${Date.now()}`;
                // Avoid overwriting existing known paths or duplicate URLs
                const existing = Array.from(assetMap.values()).find(a => a.url === url || a.src === url);
                if (!existing) {
                    const cleanPath = `assets/scraped/${filename}`;
                    if (!assetMap.has(cleanPath)) {
                        assetMap.set(cleanPath, {
                            path: cleanPath,
                            url: url,
                            _isScraped: true
                        });
                        console.log(`[WebSimAPI] 🕵️ Scraped Asset: ${url} -> ${cleanPath}`);
                    }
                }
            });
        });
    }

    const mergedList = Array.from(assetMap.values());
    console.log(`[WebSimAPI] Total assets (listed + scraped): ${mergedList.length}`);

    const processItem = async (asset) => {
      if (signal?.aborted) return;
      try {
        if (!asset.path) return;
        
        const path = asset.path.replace(/^(\.|\/)+/, ''); 
        if (path.endsWith('/')) return; 

        // 1. Embedded Content
        if (typeof asset.content === 'string' && asset.content.length > 0) {
            files[path] = encoder.encode(asset.content);
            return;
        }
        if (asset.content && typeof asset.content === 'object') {
            files[path] = encoder.encode(JSON.stringify(asset.content));
            return;
        }

        const isText = /\.(html|js|mjs|jsx|ts|tsx|css|json|txt|md|xml|svg|csv)$/i.test(path);
        
        // 2. Identify URL
        let url = asset.url || asset.src || asset.uri || asset.download_url;
        
        if (!url && !isText && projectId && version && !asset._isScraped) {
            const filename = path.split('/').pop();
            if (filename) {
                const ts = Date.now();
                url = `https://${projectId}.c.websim.com/${encodeURIComponent(filename)}?v=${version}&t=${ts}`;
            }
        }
        
        if (!url && !isText && !asset._isScraped) {
             const meta = await getAssetMetadata(projectId, version, path);
             if (meta) url = meta.url || meta.src || meta.download_url;
        }

        // Record URL mapping
        if (url && typeof url === 'string') {
            urlMap[url] = path;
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

        if (isText && !asset._isScraped) {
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
                
                // Content Type Checks (skip for scraped as we trust regex for now)
                if (!asset._isScraped && /\.(mp3|wav|ogg|glb|gltf|png|jpg|jpeg|gif)$/i.test(path)) {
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

        if (!files[path] && !isText && !asset._isScraped) {
             const content = await tryFetchContent();
             if (content) {
                 files[path] = content;
                 return;
             }
        }

        if (isText && !asset._isScraped) {
             files[path] = encoder.encode(`// Missing file: ${path}\n// Failed to download from WebSim.`);
        }

        if (!asset._isScraped) {
            if (/\.(mp3|wav|ogg)$/i.test(path)) {
                files[path] = EMPTY_WAV;
            } else if (/\.(png|jpg|jpeg|gif)$/i.test(path)) {
                files[path] = EMPTY_PNG;
            }
        }
      } catch (err) {
          console.error(`[WebSimAPI] Safe catch in processItem for ${asset.path}:`, err);
      }
    };

    try {
        await mapLimit(mergedList, 5, processItem);
    } catch (e) {
        console.error(`[WebSimAPI] Asset processing batch error:`, e);
    }
    return { files, urlMap };
}