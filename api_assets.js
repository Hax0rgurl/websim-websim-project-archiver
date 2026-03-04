import { API_BASE, makeRequest } from './core.js';

// Get list of assets from the dedicated API endpoint
export async function getAssets(projectId, version, signal) {
    try {
        console.log(`[API-Assets] Fetching asset list for ${projectId} v${version}...`);
        // Note: The specific endpoint for assets might vary. 
        // We'll rely on scraping if the API returns nothing or 404s, 
        // but we'll try to support a hypothetical endpoint for future proofing.
        return []; 
    } catch (e) {
        console.warn(`[API-Assets] Failed to list assets:`, e);
        return [];
    }
}

export async function processAssets(assetList, projectId, version, signal, extraContent = []) {
    const assetMap = new Map(); // url -> { path, url, blob }
    const files = {}; // path -> Uint8Array

    // Helper to generate clean paths
    const getCleanPath = (url) => {
        try {
            const u = new URL(url);
            let name = u.pathname.split('/').pop();
            if (!name || name.length > 50) name = 'asset_' + Math.random().toString(36).substr(2, 6);
            
            // Extension preservation
            let ext = '';
            if (name.includes('.')) {
                const parts = name.split('.');
                ext = '.' + parts.pop();
                name = parts.join('.');
            } else {
                // Try to guess from url path if possible, or default
                if (url.includes('.png')) ext = '.png';
                else if (url.includes('.jpg')) ext = '.jpg';
                else if (url.includes('.js')) ext = '.js';
                else if (url.includes('.css')) ext = '.css';
            }
            
            // Simple sanitization
            const cleanName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
            return 'assets/' + cleanName + ext;
        } catch {
            return 'assets/' + Math.random().toString(36).substr(2, 9) + '.bin';
        }
    };

    // 1. Process Listed Assets from API
    if (assetList && Array.isArray(assetList)) {
        for (const asset of assetList) {
            if (!asset.url) continue;
            const cleanPath = getCleanPath(asset.url);
            assetMap.set(asset.url, {
                path: cleanPath,
                url: asset.url,
                _isApiListed: true
            });
        }
    }

    // 2. Discover Assets in Content (Regex Scraping)
    const discoverAssets = (content) => {
        if (typeof content !== 'string') return [];
        const matches = new Set();
        
        // Generic SRC/HREF matching for common media/script types
        const patterns = [
            /src=["'](https?:\/\/[^"']+\.(?:png|jpg|jpeg|gif|svg|webp|mp3|wav|ogg|glb|gltf|js))["']/gi,
            /href=["'](https?:\/\/[^"']+\.(?:css|png|jpg|jpeg|gif|svg|webp|ico))["']/gi,
            /url\(["']?(https?:\/\/[^"')]+(?:\.png|\.jpg|\.jpeg|\.gif|\.svg|\.webp))["']?\)/gi,
            // Specific WebSim asset bucket handling
            /["'](https:\/\/images\.websim\.ai\/[^"']+)["']/gi
        ];

        for (const pattern of patterns) {
            let match;
            while ((match = pattern.exec(content)) !== null) {
                matches.add(match[1]);
            }
        }

        return Array.from(matches);
    };

    // Scan the HTML/Content provided
    if (extraContent && extraContent.length) {
        extraContent.forEach(c => {
            const discovered = discoverAssets(c);
            discovered.forEach(url => {
                // Avoid scraping navigation links, only target likely assets
                const isLikelyAsset = /\.(png|jpg|jpeg|gif|svg|webp|mp3|wav|ogg|glb|gltf|js|css|ico)$/i.test(url) || 
                                      url.includes('images.websim.ai') || 
                                      url.includes('esm.sh'); 
                
                if (isLikelyAsset) {
                     if (!assetMap.has(url)) {
                         assetMap.set(url, {
                             path: getCleanPath(url),
                             url: url,
                             _isScraped: true
                         });
                     }
                }
            });
        });
    }

    // 3. Download Loop
    const processedMap = {}; // originalUrl -> localPath
    const uniquePaths = new Set();
    const mapKeys = Array.from(assetMap.keys());
    
    // Concurrency limit
    const CONCURRENCY = 5;
    
    for (let i = 0; i < mapKeys.length; i += CONCURRENCY) {
        if (signal && signal.aborted) break;
        const batch = mapKeys.slice(i, i + CONCURRENCY);
        
        await Promise.all(batch.map(async (url) => {
            if (signal && signal.aborted) return;
            const item = assetMap.get(url);
            
            // Ensure unique local path
            let safePath = item.path;
            let counter = 1;
            while (uniquePaths.has(safePath)) {
                const parts = item.path.split('.');
                if (parts.length > 1) {
                    const ext = parts.pop();
                    safePath = `${parts.join('.')}_${counter}.${ext}`;
                } else {
                    safePath = `${item.path}_${counter}`;
                }
                counter++;
            }
            uniquePaths.add(safePath);
            processedMap[url] = safePath;

            try {
                // Fetch
                const res = await fetch(url, { signal });
                if (res.ok) {
                    const blob = await res.arrayBuffer();
                    files[safePath] = new Uint8Array(blob);
                } else {
                    console.warn(`[API-Assets] Failed to download ${url} (${res.status})`);
                }
            } catch (e) {
                console.warn(`[API-Assets] Error downloading ${url}:`, e);
            }
        }));
    }

    return {
        files,
        urlMap: processedMap
    };
}