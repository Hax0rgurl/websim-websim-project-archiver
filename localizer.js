export const WEBSIM_SHIM = `
// WebSim API Shim for Local Execution with Custom API Keys (OpenAI/Ollama Compatible)
(function() {
    // ⚠️ BLOCK FILE PROTOCOL (CORS Security)
    if (window.location.protocol === 'file:') {
        const msg = \`
            <div style="font-family:sans-serif; color:white; background:#0f172a; position:fixed; inset:0; z-index:99999; display:flex; flex-direction:column; align-items:center; justify-content:center; padding:2rem; text-align:center; overflow-y:auto;">
                <h1 style="color:#ef4444; font-size:2rem; margin-bottom:1rem; margin-top:2rem;">⚠️ Local Server Required</h1>
                <p style="max-width:600px; line-height:1.6; color:#cbd5e1; margin-bottom:1.5rem; font-size:1.1rem;">
                    Browsers block modern web apps from loading directly from folders (<code>file://</code>) for security reasons.
                    <br><br>
                    To view this project, you must open it through a <strong>Local Web Server</strong>.
                </p>

                <div style="display:grid; grid-template-columns: 1fr; gap:1rem; max-width:600px; width:100%; text-align:left; margin-bottom:2rem;">
                    
                    <div style="background:#1e293b; padding:1.5rem; border-radius:8px; border:1px solid #334155;">
                        <h3 style="margin-top:0; color:#38bdf8; font-size:1.1rem;">Option 1: Easy Double-Click (Windows & Mac)</h3>
                        <p style="margin:0.5rem 0; color:#94a3b8; font-size:0.9rem;">
                            Go to the extracted folder and simply double-click the start script:
                            <br><br>
                            <strong>Windows:</strong> Double-click <strong><code>start_server.bat</code></strong><br>
                            <strong>Mac:</strong> Double-click <strong><code>start_server.command</code></strong>
                            <br><br>
                            <em style="color:#64748b; font-size:0.8rem;">(Note for Mac: If you receive a warning about an unidentified developer, right-click the file and select "Open")</em>
                        </p>
                    </div>

                    <div style="background:#1e293b; padding:1.5rem; border-radius:8px; border:1px solid #334155;">
                        <h3 style="margin-top:0; color:#38bdf8; font-size:1.1rem;">Option 2: Terminal / Command Prompt</h3>
                        <div style="margin:0.5rem 0; color:#94a3b8; font-size:0.9rem;">
                            <p style="margin-top:0; color:#f8fafc; font-weight:bold;">CRITICAL: You MUST navigate to the extracted folder first!</p>
                            <ol style="padding-left:1.2rem; margin-bottom:0.5rem; line-height:1.5;">
                                <li>Open your Terminal or Command Prompt.</li>
                                <li>Type <code>cd </code> (make sure there is a space after cd)</li>
                                <li><strong>Drag and drop the extracted project folder</strong> into the terminal window, then press Enter.</li>
                                <li>Once inside the correct folder, run:</li>
                            </ol>
                        </div>
                        <code style="display:block; background:#0f172a; padding:0.75rem; border-radius:4px; color:#e2e8f0; margin-top:0.5rem; user-select:all; font-family:monospace;">python3 -m http.server 8000</code>
                        <p style="margin:0.5rem 0 0 0; color:#94a3b8; font-size:0.9rem;">Then open <a href="http://localhost:8000" style="color:#38bdf8;">http://localhost:8000</a> in your browser.</p>
                    </div>
                    
                    <div style="background:#1e293b; padding:1.5rem; border-radius:8px; border:1px solid #334155;">
                        <h3 style="margin-top:0; color:#38bdf8; font-size:1.1rem;">Option 3: VS Code</h3>
                        <p style="margin:0.5rem 0; color:#94a3b8; font-size:0.9rem;">If you use Visual Studio Code, install the <strong>Live Server</strong> extension. Right-click <code>index.html</code> and select "Open with Live Server".</p>
                    </div>

                </div>
            </div>
        \`;
        // Nuke the page
        document.documentElement.innerHTML = msg;
        throw new Error("Execution stopped: file:// protocol detected. Please use a local server.");
    }

    console.log("[WebSim Shim] Initializing local environment...");
    
    // --- UI Helpers for Settings ---
    function showSettingsModal() {
        if(document.getElementById('websim-settings-modal')) return;
        
        const modal = document.createElement('div');
        modal.id = 'websim-settings-modal';
        Object.assign(modal.style, {
            position: 'fixed', top: '0', left: '0', right: '0', bottom: '0',
            backgroundColor: 'rgba(0,0,0,0.8)', zIndex: '99999',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'sans-serif'
        });
        
        const content = document.createElement('div');
        Object.assign(content.style, {
            backgroundColor: '#1e293b', color: '#f8fafc', padding: '2rem',
            borderRadius: '8px', maxWidth: '400px', width: '90%',
            boxShadow: '0 4px 6px rgba(0,0,0,0.3)'
        });
        
        content.innerHTML = \`
            <h2 style="margin-top:0;">WebSim Local AI Settings</h2>
            <p style="font-size:0.9rem; color:#94a3b8; margin-bottom:1rem;">
                Configure your LLM provider (OpenAI, Ollama, LM Studio, etc).
                Settings are saved in your browser.
            </p>
            
            <div style="margin-bottom:1rem;">
                <label style="display:block; font-size:0.8rem; margin-bottom:0.3rem;">API Base URL</label>
                <input type="text" id="ws-api-base" placeholder="http://localhost:11434/v1" style="width:100%; padding:0.5rem; border-radius:4px; border:1px solid #334155; background:#0f172a; color:white; box-sizing:border-box;">
                <div style="font-size:0.7rem; color:#64748b; margin-top:2px;">Default: http://localhost:11434/v1 (Ollama)</div>
            </div>

            <div style="margin-bottom:1rem;">
                <label style="display:block; font-size:0.8rem; margin-bottom:0.3rem;">Model Name</label>
                <input type="text" id="ws-model" placeholder="llama3" style="width:100%; padding:0.5rem; border-radius:4px; border:1px solid #334155; background:#0f172a; color:white; box-sizing:border-box;">
            </div>

            <div style="margin-bottom:1rem;">
                <label style="display:block; font-size:0.8rem; margin-bottom:0.3rem;">API Key (Optional)</label>
                <input type="password" id="ws-api-key" placeholder="sk-..." style="width:100%; padding:0.5rem; border-radius:4px; border:1px solid #334155; background:#0f172a; color:white; box-sizing:border-box;">
            </div>

            <div style="margin-bottom:1.5rem; padding:0.75rem; background:rgba(239,68,68,0.1); border:1px solid #ef4444; border-radius:4px; font-size:0.8rem; color:#f8fafc; line-height:1.4;">
                <strong style="color:#fca5a5;">⚠️ OLLAMA USERS (CORS ERROR)</strong><br>
                If the AI is not responding, your browser is blocking the connection. You MUST restart Ollama with CORS enabled. Open a new terminal and run:<br>
                <code style="display:block; margin-top:0.4rem; background:#0f172a; padding:0.4rem; color:#38bdf8; border-radius:4px;">OLLAMA_ORIGINS="*" ollama serve</code>
            </div>

            <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
                <button id="ws-close-btn" style="padding:0.5rem 1rem; border:none; background:transparent; color:#94a3b8; cursor:pointer;">Close</button>
                <button id="ws-save-btn" style="padding:0.5rem 1rem; border:none; background:#3b82f6; color:white; border-radius:4px; cursor:pointer;">Save & Reload</button>
            </div>
        \`;
        
        modal.appendChild(content);
        document.body.appendChild(modal);
        
        // Load Saved or Defaults
        document.getElementById('ws-api-base').value = localStorage.getItem('websim_api_base') || 'http://localhost:11434/v1';
        document.getElementById('ws-model').value = localStorage.getItem('websim_model') || 'llama3';
        document.getElementById('ws-api-key').value = localStorage.getItem('websim_api_key') || '';
        
        document.getElementById('ws-close-btn').onclick = () => modal.remove();
        document.getElementById('ws-save-btn').onclick = () => {
            const base = document.getElementById('ws-api-base').value.trim();
            const model = document.getElementById('ws-model').value.trim();
            const key = document.getElementById('ws-api-key').value.trim();
            
            if(base) localStorage.setItem('websim_api_base', base);
            if(model) localStorage.setItem('websim_model', model);
            if(key) localStorage.setItem('websim_api_key', key);
            else localStorage.removeItem('websim_api_key');
            
            location.reload();
        };
    }

    // --- Configuration ---
    const CONFIG = {
        get apiBase() { return localStorage.getItem('websim_api_base') || 'http://localhost:11434/v1'; },
        get model() { return localStorage.getItem('websim_model') || 'llama3'; },
        get apiKey() { return localStorage.getItem('websim_api_key'); }
    };

    // --- Mocks ---
    const LOCAL_USER = {
        id: "local-user-" + Math.random().toString(36).substr(2, 9),
        username: "LocalUser",
        avatarUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=="
    };

    const CREATOR = {
        id: "creator-id",
        username: "ProjectCreator",
        avatarUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    };

    class WebsimSocket {
        constructor() {
            this.roomState = {};
            this.presence = {};
            this.peers = {};
            this.clientId = LOCAL_USER.id;
        }
        async initialize() { console.log("[WebsimSocket] Mock initialized"); }
        subscribePresence(cb) { 
            if(typeof cb === 'function') setTimeout(() => cb(this.presence), 0);
            return () => {}; 
        }
        subscribeRoomState(cb) { 
            if(typeof cb === 'function') setTimeout(() => cb(this.roomState), 0);
            return () => {}; 
        }
        subscribePresenceUpdateRequests(cb) { return () => {}; }
        updatePresence(data) { Object.assign(this.presence, data); }
        updateRoomState(data) { Object.assign(this.roomState, data); }
        requestPresenceUpdate() {}
        send() {}
        collection(name) {
            const collectionData = [];
            const mockCollection = {
                subscribe: (cb) => {
                    if (typeof cb === 'function') setTimeout(() => cb(collectionData), 0);
                    return () => {};
                },
                getList: () => collectionData,
                create: async (data) => ({ ...data, id: Date.now().toString(), created_at: new Date().toISOString() }),
                update: async () => {},
                delete: async () => {},
                filter: () => mockCollection
            };
            return mockCollection;
        }
        query(sql, params) {
            console.log("[WebsimSocket] Mock query:", sql, params);
            const col = this.collection("mock_query");
            // Allow await room.query(...) to return the list directly, while keeping collection methods
            col.then = (resolve) => resolve(col.getList());
            return col;
        }
    }
    window.WebsimSocket = WebsimSocket;

    window.websim = {
        getCreatedBy: async () => CREATOR,
        getCurrentUser: async () => LOCAL_USER,
        upload: async (file) => {
            console.log("[WebSim Shim] Upload mock:", file.name);
            return URL.createObjectURL(file);
        },
        imageGen: async (opts) => {
            console.log("[WebSim Shim] ImageGen mock:", opts);
            return { url: "https://via.placeholder.com/1024x1024?text=AI+Image+Generation+Placeholder" };
        },
        textToSpeech: async (opts) => {
             console.log("[WebSim Shim] TTS mock:", opts);
             return { url: "" }; // Empty audio
        },
        chat: {
            completions: {
                create: async (params) => {
                    const url = \`\${CONFIG.apiBase.replace(/\\/+$/, '')}/chat/completions\`;
                    
                    console.log("[WebSim Shim] Calling AI...", { url, model: CONFIG.model });
                    
                    try {
                        const res = await fetch(url, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': \`Bearer \${CONFIG.apiKey || 'dummy'}\`
                            },
                            body: JSON.stringify({
                                model: CONFIG.model,
                                messages: params.messages,
                                temperature: params.temperature || 0.7,
                                max_tokens: params.max_tokens,
                                response_format: params.json ? { type: "json_object" } : undefined
                            })
                        });

                        if (!res.ok) {
                            const err = await res.text();
                            // If user hasn't configured anything and it fails, show settings
                            if (res.status === 401 || res.status === 404 || res.status === 403) {
                                showSettingsModal();
                            }
                            throw new Error(\`AI API Error: \${res.status} \${err}\`);
                        }

                        const data = await res.json();
                        const choice = data.choices[0];
                        
                        return {
                            id: data.id,
                            created: data.created,
                            content: choice.message.content,
                            role: choice.message.role,
                            choices: data.choices
                        };
                    } catch (e) {
                        console.error("[WebSim Shim] Chat Error:", e);
                        // If network error (Ollama not running or wrong port), show settings
                        if (e.message.includes('Failed to fetch') || e.message.includes('NetworkError')) {
                             alert("Connection to AI failed! \\n\\nIf using Ollama, this is usually a CORS error. You must enable CORS for browsers to connect.\\n\\nRestart Ollama in your terminal with:\\nOLLAMA_ORIGINS='*' ollama serve");
                             showSettingsModal();
                        } else {
                             alert("AI Chat Error: " + e.message);
                        }
                        throw e;
                    }
                }
            }
        }
    };
})();
`;

export function localizeHtml(html, assetMap, renameMap = {}) {
    if (!html) return html;
    let output = html;
    
    // 1. Inject Import Map FIRST (at top of <head>, before any module scripts)
    if (!output.includes('<script type="importmap">')) {
        const defaultMap = `
    <script type="importmap">
    {
        "imports": {
            "react": "https://esm.sh/react@18.2.0",
            "react-dom/client": "https://esm.sh/react-dom@18.2.0/client",
            "react-dom": "https://esm.sh/react-dom@18.2.0",
            "three": "https://esm.sh/three@0.160.0",
            "lucide-react": "https://esm.sh/lucide-react@0.294.0",
            "framer-motion": "https://esm.sh/framer-motion@10.16.4"
        }
    }
    </script>`;
        
        // Inject after <title> if present, otherwise immediately after <head>
        if (output.includes('</title>')) {
            output = output.replace('</title>', `</title>${defaultMap}`);
        } else if (output.includes('<head>')) {
            output = output.replace('<head>', `<head>${defaultMap}`);
        } else {
             output = defaultMap + '\n' + output;
        }
    }
    
    // 2. Inject websim.js Shim LAST (at bottom of <head>, after importmap)
    const shimTag = '<script src="./websim.js"></script>';
    
    if (output.includes('</head>')) {
        // Inject before closing </head> tag to ensure it comes after importmap
        output = output.replace('</head>', `    ${shimTag}\n</head>`);
    } else if (output.includes('<head>')) {
        // Fallback if no closing </head> found
        output = output.replace('<head>', `<head>\n    ${shimTag}`);
    } else if (output.includes('<!DOCTYPE html>')) {
        output = output.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${shimTag}`);
    } else {
        output = shimTag + '\n' + output;
    }

    // 2. Replace Assets
    const urls = Object.keys(assetMap).sort((a, b) => b.length - a.length);
    for (const url of urls) {
        if (!url) continue;
        const localPath = assetMap[url];
        const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escapedUrl, 'g');
        output = output.replace(re, localPath);
    }

    // 3. Fix Root-Relative Paths
    output = output.replace(/(src|href)=["']\/([^/'"][^"']*)["']/gi, (match, attr, path) => {
        return `${attr}="./${path}"`;
    });

    // 4. Remove Babel CDN if present
    output = output.replace(/<script\s+[^>]*src=["'][^"']*babel(?:\.min)?\.js[^"']*["'][^>]*>\s*<\/script>/gi, '');

    // 5. Fix Script Tags (JSX -> JS, remove text/babel, ensure type=module)
    
    // A. Rename extensions in script src attributes specifically
    output = output.replace(/(<script[^>]+src=["'])([^"']+\.[jt]sx)(["'])/gi, (match, prefix, url, suffix) => {
        return prefix + url.replace(/\.[jt]sx$/i, '.js') + suffix;
    });

    // B. Clean up <script> tags
    output = output.replace(/<script(\s+[^>]*?)>/gi, (match, attrs) => {
        let newAttrs = attrs;
        
        // Remove text/babel
        newAttrs = newAttrs.replace(/\s*type=["']text\/babel["']/gi, '');
        // Remove data-type="module"
        newAttrs = newAttrs.replace(/\s*data-type=["']module["']/gi, '');
        
        // Remove text/javascript (standardize to module or nothing)
        newAttrs = newAttrs.replace(/\s*type=["']text\/javascript["']/gi, '');

        // Ensure type="module" for any script that was likely JSX/ESM
        // If it has a src, we default to module to support import/export
        // EXCEPTION: websim.js must remain a blocking synchronous script (no type=module)
        if (/src=["']/i.test(newAttrs) && !newAttrs.includes('websim.js')) {
             if (!/type=["']/i.test(newAttrs)) {
                 newAttrs = ' type="module"' + newAttrs;
             }
        }

        // Clean up double spaces
        newAttrs = newAttrs.replace(/\s+/g, ' ');
        
        return `<script${newAttrs}>`;
    });

    return output;
}

export function localizeCss(css, assetMap) {
    if (!css) return css;
    let output = css;
    
    // Fix absolute root paths in CSS (e.g., url("/img.png"))
    output = output.replace(/url\(['"]?\/([^/'"][^"'\)]*)['"]?\)/gi, (match, path) => {
        return `url("./${path}")`;
    });
    
    const urls = Object.keys(assetMap).sort((a, b) => b.length - a.length);
    for (const url of urls) {
        if (!url) continue;
        const localPath = assetMap[url];
        const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escapedUrl, 'g');
        output = output.replace(re, localPath);
    }
    return output;
}

export function localizeJs(js, assetMap, renameMap = {}) {
    let output = localizeCss(js, assetMap); // Base asset URL replacement
    
    // 0. Fix Root-Relative Imports in JS
    // Changes: import x from "/file.js" -> import x from "./file.js"
    output = output.replace(/(from|import)(\s+)(['"])\/([^'"]+)(['"])/g, (match, kw, space, q, path, q2) => {
        return `${kw}${space}${q}./${path}${q2}`;
    });
    output = output.replace(/(import\()(['"])\/([^'"]+)(['"])/g, (match, prefix, q, path, q2) => {
        return `${prefix}${q}./${path}${q2}`;
    });

    // 1. Static Imports/Exports: look for 'from "..."' or 'import "..."'
    // Matches: from "./App.jsx" | import "./styles.css"
    // Captures: 1=keyword, 2=space, 3=quote, 4=path, 5=ext, 6=quote
    output = output.replace(/(from|import)(\s+)(['"])([^'"]+)(\.[jt]sx)(['"])/g, (match, kw, space, q, path, ext, q2) => {
        return `${kw}${space}${q}${path}.js${q2}`;
    });

    // 2. Dynamic Imports: import("./App.jsx")
    output = output.replace(/(import\()(['"])([^'"]+)(\.[jt]sx)(['"])/g, (match, prefix, q, path, ext, q2) => {
        return `${prefix}${q}${path}.js${q2}`;
    });

    return output;
}