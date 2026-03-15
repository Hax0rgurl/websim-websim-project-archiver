import JSZip from 'jszip';
import { getProjectHtml } from './api_html.js';
import { getAssets, processAssets } from './api_assets.js';
import { getAllProjectRevisions, getProjectById, getRevisionDetails } from './api_project.js';
import { updateProjectStatus } from './db.js';
import { appState } from './state.js';
import { updateStatus, logToUI, ELEMENTS } from './ui.js';
import { batchManager, zipQueue, generateReadme, generateGitRestoreScript, generateWindowsServerScript, generateMacServerScript } from './zip_manager.js';
import { formatBytes } from './utils.js';
import { WEBSIM_SHIM, localizeHtml, localizeJs, localizeCss } from './localizer.js';

const REVISION_TIMEOUT_MS = 1000 * 120; // 2 Min

export async function processProject(project, username, options) {
    if (appState.stopRequested) return;
    
    const { mode, includeHistory, promptMode } = options;
    const uiId = project.id; 

    // Update DB status
    await updateProjectStatus(project.id, 'processing');
    updateStatus(uiId, 'loading', 'Starting...');

    const skipAssets = (promptMode === 'only');
    const savePrompts = (promptMode !== 'none');

    // Writer setup
    let writer;
    let localZip = new JSZip();

    if (mode === 'batch') {
        writer = {
            add: async (pathPrefix, files) => {
                let added = 0;
                for(const f of Object.values(files)) added += f.byteLength;
                appState.totalProcessedBytes += added;
                ELEMENTS.statSize.textContent = formatBytes(appState.totalProcessedBytes);
                await batchManager.addFiles(`${username}/${pathPrefix}`, files);
            },
            finalize: async () => {} 
        };
    } else {
        writer = {
            add: async (pathPrefix, files) => {
                const folder = localZip.folder(pathPrefix);
                let addedSize = 0;
                for (const [p, c] of Object.entries(files)) {
                    const isExecutable = p.endsWith('.sh') || p.endsWith('.command') || p.endsWith('.bat');
                    const options = isExecutable ? { unixPermissions: "755" } : {};
                    folder.file(p, c, options);
                    addedSize += c.byteLength;
                }
                appState.totalProcessedBytes += addedSize;
                ELEMENTS.statSize.textContent = formatBytes(appState.totalProcessedBytes);
            },
            finalize: async (projectPath, commitLogData, restoreScript) => {
                const target = projectPath ? localZip.folder(projectPath) : localZip;
                if (commitLogData) target.file("commit_log.txt", commitLogData);
                if (restoreScript) target.file("restore_git.sh", restoreScript, { unixPermissions: "755" });
                
                zipQueue.add(async () => {
                    logToUI(uiId, "Generating ZIP...", "success");
                    const blob = await localZip.generateAsync({ type: "blob", platform: "UNIX" });
                    logToUI(uiId, `Saving ZIP (${formatBytes(blob.size)})...`, "success");
                    
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    
                    // Theme-based Naming
                    const theme = localStorage.getItem('websim_archiver_theme');
                    let suffix = '';
                    if (theme === 'retro') suffix = '_retro';
                    else if (theme === 'midnight') suffix = '_dark';
                    
                    a.download = `${username}_${project.slug || project.id}${suffix}.zip`;
                    a.click();
                    URL.revokeObjectURL(a.href);
                }, uiId);
            }
        };
    }

    console.log(`[Processor] Processing project: ${project.id} (slug: ${project.slug})`);
    
    try {
        const projectFolderName = project.slug || project.id || `project_${project.id}`;

        // 1. DETERMINE REVISIONS
        let revisions = [];
        let isLatestOnly = false;

        if (includeHistory) {
             updateStatus(uiId, 'loading', 'Fetching history...');
             try {
                revisions = await getAllProjectRevisions(project.id);
             } catch(e) {
                console.error(`[Processor] History fetch failed for ${project.id}:`, e);
                logToUI(uiId, "Failed to fetch history list. Falling back to latest.", "warn");
             }
        }

        if (revisions.length === 0) {
            isLatestOnly = true;
            let v = project.current_version ?? project.latest_version?.version;
            if (v === undefined) v = project.revision_number;
            
            if (v === undefined) {
                 try {
                     // Extra safety for API call
                     const meta = await getProjectById(project.id);
                     if (meta) v = meta.current_version;
                 } catch(e) {
                     console.warn(`[Processor] Failed to recover version for project ${project.id}:`, e);
                 }
            }
            if (v === undefined) v = 1;

            revisions = [{
                version: v,
                created_at: project.created_at || new Date().toISOString(),
                created_by: project.created_by,
                _isLatest: true
            }];
        } else {
             // Dedupe and Sort
             const uniqueRevisions = [];
             const seenVersions = new Set();
             for (const r of revisions) {
                if (!seenVersions.has(r.version)) {
                    seenVersions.add(r.version);
                    uniqueRevisions.push(r);
                }
             }
             revisions = uniqueRevisions.sort((a, b) => (a.version || 0) - (b.version || 0));
        }

        console.log(`[Processor] Targeted revisions for ${project.slug}: ${revisions.length} (History Mode: ${includeHistory})`);

        // UI Updates for Buttons
        const skipRevBtn = document.getElementById(`skip-rev-${uiId}`);
        const skipProjBtn = document.getElementById(`skip-proj-${uiId}`);
        const progBar = document.getElementById(`progress-${uiId}`);
        
        if (skipRevBtn) skipRevBtn.style.display = 'inline-block';
        if (skipProjBtn) skipProjBtn.style.display = 'inline-block';
        if (progBar) {
            progBar.style.display = 'block';
            progBar.max = revisions.length;
            progBar.value = 0;
        }

        // Save Project Meta
        if (savePrompts) {
             const metaFiles = {};
             if (!isLatestOnly) {
                metaFiles['project_history.json'] = new TextEncoder().encode(JSON.stringify(revisions, null, 2));
             }
             try {
                // Safely fetch full meta
                const fullMeta = await getProjectById(project.id);
                metaFiles['project_meta.json'] = new TextEncoder().encode(JSON.stringify(fullMeta || project, null, 2));
             } catch(e) { 
                console.warn(`[Processor] Failed to fetch full project meta for ${project.id}:`, e);
                metaFiles['project_meta.json'] = new TextEncoder().encode(JSON.stringify(project, null, 2));
             }
             await writer.add(`${projectFolderName}`, metaFiles);
        }

        let commitLog = "";

        // PROCESSING LOOP
        for (let i = 0; i < revisions.length; i++) {
            if (appState.stopRequested) throw new Error("Stopped by user");
            
            const rev = revisions[i];
            const vNum = rev.version;
            
            const targetPath = (isLatestOnly) 
                ? `${projectFolderName}` 
                : `${projectFolderName}/revisions/${vNum}`;

            const progressMsg = `Rev ${vNum} (${i+1}/${revisions.length})`;
            updateStatus(uiId, 'loading', progressMsg);
            logToUI(uiId, `Processing ${progressMsg}...`);
            if (progBar) progBar.value = i;

            let success = false;
            let attempts = 0;
            const MAX_ATTEMPTS = 5;

            while (!success && attempts < MAX_ATTEMPTS) {
                attempts++;
                const controller = new AbortController();

                const skipSignalPromise = new Promise((_, reject) => {
                    appState.projectSignals[uiId] = { 
                        skipRev: () => reject(new Error("USER_SKIP_REV")),
                        skipProj: () => reject(new Error("USER_SKIP_PROJ"))
                    };
                });
                const timeoutPromise = new Promise((_, reject) => 
                    setTimeout(() => reject(new Error("REV_TIMEOUT")), REVISION_TIMEOUT_MS)
                );

                try {
                    const taskPromise = (async () => {
                        try {
                            const files = {};
                            const signal = controller.signal;
                            if (signal.aborted) throw new Error("Aborted before start");

                            // Fetch Revision Details (Always needed for source code files in metadata)
                            let revDetails = null;
                            try {
                                revDetails = await getRevisionDetails(project.id, vNum);
                            } catch(e) {
                                console.warn(`[Processor] Failed to get revision details for ${vNum}`, e);
                            }

                            if (revDetails && savePrompts) {
                                const revData = revDetails.revision || revDetails;
                                files['revision_meta.json'] = new TextEncoder().encode(JSON.stringify(revData, null, 2));
                                const pText = revData.prompt || revData.ui_prompt;
                                if (typeof pText === 'string') {
                                    files['prompt.txt'] = new TextEncoder().encode(pText);
                                }
                            }

                            // Extract Source Files from Metadata (common in React/multi-file projects)
                            if (revDetails) {
                                const revData = revDetails.revision || revDetails;
                                if (revData.files) {
                                    for (const [filename, fileData] of Object.entries(revData.files)) {
                                        if (filename === 'index.html') continue; // Handled specially later to allow scraping
                                        const content = typeof fileData === 'string' ? fileData : fileData.content;
                                        if (content) {
                                            files[filename] = new TextEncoder().encode(content);
                                        }
                                    }
                                }
                                // Also check for flat css/js fields
                                if (revData.css && !files['style.css']) files['style.css'] = new TextEncoder().encode(revData.css);
                                if (revData.js && !files['script.js']) files['script.js'] = new TextEncoder().encode(revData.js);
                            }

                            if (!skipAssets) {
                                logToUI(uiId, `Rev ${vNum}: Fetching data...`);
                                
                                // 1. Fetch HTML First (so we can scrape it)
                                let htmlContent = await getProjectHtml(project.id, vNum, signal);

                                // If HTML wasn't found via endpoints, check the revision files we just fetched
                                if (!htmlContent && revDetails) {
                                    const revData = revDetails.revision || revDetails;
                                    if (revData.files && revData.files['index.html']) {
                                        const f = revData.files['index.html'];
                                        htmlContent = typeof f === 'string' ? f : f.content;
                                    } else if (revData.html) {
                                        htmlContent = revData.html;
                                    }
                                }
                                
                                // 2. Fetch Listed Assets
                                const assetList = await getAssets(project.id, vNum, signal);
                                
                                // 3. Process Assets (Download + Scrape from HTML)
                                // We pass htmlContent in an array for scanning
                                const scanTargets = [htmlContent].filter(Boolean);
                                
                                if (assetList.length > 0 || scanTargets.length > 0) {
                                    logToUI(uiId, `Rev ${vNum}: Processing assets (List: ${assetList.length})...`);
                                }
                                
                                const { files: assetFiles, urlMap } = await processAssets(assetList, project.id, vNum, signal, scanTargets);
                                Object.assign(files, assetFiles);
                                
                                // 4. Pre-process: Compile JSX/TSX to JS
                                const renameMap = {}; 
                                if (window.Babel) {
                                    const filePaths = Object.keys(files);
                                    for (const path of filePaths) {
                                        if (/\.[jt]sx$/i.test(path)) {
                                            try {
                                                logToUI(uiId, `Compiling ${path}...`);
                                                let raw = new TextDecoder().decode(files[path]);
                                                
                                                // Fallback: Unwrap JSON if API wrapper leaked through (double safety)
                                                // More aggressive check: if it looks like JSON, try to unwrap it
                                                const trimmed = raw.trim();
                                                if (trimmed.startsWith('{')) {
                                                    try {
                                                        const json = JSON.parse(raw);
                                                        // Only unwrap if it's clearly a wrapper object (has content/data field and nothing else important)
                                                        if (json.content && typeof json.content === 'string') {
                                                            raw = json.content;
                                                            logToUI(uiId, `Unwrapped JSON content for ${path}`);
                                                        } else if (json.data && typeof json.data === 'string') {
                                                            raw = json.data;
                                                            logToUI(uiId, `Unwrapped JSON data for ${path}`);
                                                        }
                                                        // If parse succeeds but structure doesn't match, keep original (it's valid JS/JSON code)
                                                    } catch(e) {
                                                        // Parse failed, it's raw code that starts with { (valid JS module/object)
                                                    }
                                                }

                                                // Transform JSX -> JS
                                                // Use simple preset names for Babel standalone compatibility
                                                const presets = ['react'];
                                                if (/\.tsx$/i.test(path)) {
                                                    presets.push('typescript');
                                                }

                                                const compiled = window.Babel.transform(raw, {
                                                    presets: presets,
                                                    filename: path,
                                                    sourceType: 'module'
                                                }).code;
                                                
                                                const newPath = path.replace(/\.[jt]sx$/i, '.js');
                                                files[newPath] = new TextEncoder().encode(compiled);
                                                renameMap[path] = newPath;
                                                
                                                logToUI(uiId, `✓ Compiled ${path} -> ${newPath}`);

                                                // Delete original JSX file
                                                if (newPath !== path) delete files[path];
                                                
                                            } catch (err) {
                                                console.warn(`[Processor] Babel compilation skipped for ${path}:`, err);
                                                logToUI(uiId, `⚠ Babel skipped ${path} (source preserved)`, 'warn');
                                                // Keep the original .jsx file since compilation failed
                                                // The file will work in a bundler-based environment
                                            }
                                        }
                                    }
                                }

                                // 5. Localize Content (HTML, JS, CSS)
                                // We iterate the text files to replace asset URLs & fix imports
                                for (const [path, content] of Object.entries(files)) {
                                    const pathLower = path.toLowerCase();
                                    const isText = /\.(html|js|css|json)$/.test(pathLower);
                                    if (isText && content) {
                                        try {
                                            let str = new TextDecoder().decode(content);
                                            let localized = str;
                                            
                                            if (pathLower.endsWith('.html')) localized = localizeHtml(str, urlMap, renameMap);
                                            else if (pathLower.endsWith('.css')) localized = localizeCss(str, urlMap);
                                            else if (pathLower.endsWith('.js')) localized = localizeJs(str, urlMap, renameMap);
                                            
                                            if (localized !== str) {
                                                files[path] = new TextEncoder().encode(localized);
                                            }
                                        } catch(e) { /* Ignore decoding errors */ }
                                    }
                                }

                                if (htmlContent) {
                                    const localizedHtml = localizeHtml(htmlContent, urlMap, renameMap);
                                    files['index.html'] = new TextEncoder().encode(localizedHtml);
                                } else if (!files['index.html']) {
                                    // Fallback: Check if we have a main script and create a skeleton
                                    const jsFiles = Object.keys(files).filter(f => f.endsWith('.js') && !f.includes('websim.js'));
                                    if (jsFiles.length > 0) {
                                        const mainJs = jsFiles.find(f => f.includes('main') || f.includes('index') || f.includes('game')) || jsFiles[0];
                                        const skeleton = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Restored Project</title>
    <script type="importmap">
    {
        "imports": {
            "react": "https://esm.sh/react@18.2.0",
            "react-dom/client": "https://esm.sh/react-dom@18.2.0/client",
            "react-dom": "https://esm.sh/react-dom@18.2.0",
            "three": "https://esm.sh/three@0.160.0",
            "lucide-react": "https://esm.sh/lucide-react@0.294.0"
        }
    }
    </script>
    <script src="./websim.js"></script>
</head>
<body>
    <div id="root"></div>
    <script type="module" src="./${mainJs}"></script>
</body>
</html>`;
                                        files['index.html'] = new TextEncoder().encode(skeleton);
                                        logToUI(uiId, `Generated skeleton HTML linking to ${mainJs}`, 'warn');
                                    } else {
                                        files['index.html'] = new TextEncoder().encode(`<!-- Version ${vNum}: HTML Source Missing and no JS found -->`);
                                    }
                                }
                                
                                // Add WebSim Shim
                                files['websim.js'] = new TextEncoder().encode(WEBSIM_SHIM);

                            } else if (Object.keys(files).length === 0) {
                                files['README.txt'] = new TextEncoder().encode(`Assets skipped.`);
                            }

                            if (Object.keys(files).length === 0) throw new Error("No files recovered.");
                            
                            // Write to revision folder
                            await writer.add(targetPath, files);
                            
                            // ROOT EXPORT: If this is the latest version, write to root as well
                            // If isLatestOnly is true, targetPath is already root (projectFolderName).
                            // If !isLatestOnly, targetPath is .../revisions/X. We want to duplicate to .../
                            if (!isLatestOnly && (i === revisions.length - 1)) {
                                console.log(`[Processor] Copying Revision ${vNum} to Project Root...`);
                                await writer.add(`${projectFolderName}`, files);
                            }

                            return { ok: true };
                        } catch (e) {
                            if (signal.aborted || e.name === 'AbortError') return { ok: false, error: new Error('Aborted') };
                            return { ok: false, error: e };
                        }
                    })();

                    const raceResult = await Promise.race([taskPromise, skipSignalPromise, timeoutPromise]);
                    if (raceResult && !raceResult.ok) throw raceResult.error;

                    const date = rev.created_at || new Date().toISOString();
                    const author = rev.created_by?.username || username || 'unknown';
                    const msg = (rev.title || rev.note || rev.description || `Version ${vNum}`).replace(/[\r\n|]+/g, ' ');
                    commitLog += `${vNum}|${date}|${author}|${msg}\n`;
                    success = true;

                } catch (revError) {
                    controller.abort();
                    
                    if (revError.message === "USER_SKIP_PROJ") {
                        logToUI(uiId, "Project skipped by user.", "warn");
                        commitLog += `${vNum}|${new Date().toISOString()}|system|PROJECT_ABORTED\n`;
                        i = revisions.length; // Break loop
                        success = true;
                    } else if (revError.message === "USER_SKIP_REV") {
                        logToUI(uiId, `Rev ${vNum} skipped by user.`, "warn");
                        commitLog += `${vNum}|${new Date().toISOString()}|system|SKIPPED\n`;
                        success = true;
                    } else {
                         console.error(`[Processor] Rev ${vNum} fail attempt ${attempts}:`, revError);
                         if (attempts >= MAX_ATTEMPTS || revError.message === 'REV_TIMEOUT') {
                             logToUI(uiId, `❌ Failed Rev ${vNum}: ${revError.message}`, "error");
                             commitLog += `${vNum}|${new Date().toISOString()}|system|FAILED: ${revError.message}\n`;
                             if (isLatestOnly) throw revError;
                             success = true; 
                         } else {
                             logToUI(uiId, `⚠️ Retry ${vNum} (${attempts}/${MAX_ATTEMPTS}): ${revError.message}`, "warn");
                             await new Promise(r => setTimeout(r, 2000 * attempts));
                         }
                    }
                } finally {
                    delete appState.projectSignals[uiId];
                }
            }
        }

        if (skipRevBtn) skipRevBtn.style.display = 'none';
        if (skipProjBtn) skipProjBtn.style.display = 'none';
        if (progBar) progBar.value = revisions.length;

        if (!isLatestOnly) {
             const readme = generateReadme(project.title || project.slug, revisions.length);
             const gitignore = `revisions/\nrestore_git.sh\ncommit_log.txt\n.DS_Store\n`;
             await writer.add(`${projectFolderName}`, {
                 'README.md': new TextEncoder().encode(readme),
                 '.gitignore': new TextEncoder().encode(gitignore)
             });
        }

        // Add easy-start server scripts to the root of every project
        await writer.add(`${projectFolderName}`, {
            'start_server.bat': new TextEncoder().encode(generateWindowsServerScript()),
            'start_server.command': new TextEncoder().encode(generateMacServerScript())
        });

        if (mode === 'individual') {
            const script = (!isLatestOnly) ? generateGitRestoreScript() : null;
            await writer.finalize(projectFolderName, commitLog, script);
        } else {
            const metaFiles = {};
            if (commitLog) metaFiles['commit_log.txt'] = new TextEncoder().encode(commitLog);
            if (!isLatestOnly) metaFiles['restore_git.sh'] = new TextEncoder().encode(generateGitRestoreScript());
            await writer.add(projectFolderName, metaFiles);
            updateStatus(uiId, 'done', 'Packaged');
        }

        appState.processedSessionCount++;
        await updateProjectStatus(project.id, 'done');

    } catch (e) {
        console.error(`[Processor] Project Failed ${project.slug}:`, e);
        updateStatus(uiId, 'error', 'Failed');
        logToUI(uiId, `CRITICAL: ${e.message}`, 'error');
        await updateProjectStatus(project.id, 'error', e.message);
    } finally {
        delete appState.projectSignals[uiId];
    }
}