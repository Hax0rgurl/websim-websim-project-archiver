export const WEBSIM_SHIM = `
// WebSim API Shim for Local Execution with Custom API Keys
(function() {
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
            <h2 style="margin-top:0;">WebSim Local Settings</h2>
            <p style="font-size:0.9rem; color:#94a3b8; margin-bottom:1rem;">
                This project uses AI features. To enable them locally, please provide your own API keys. 
                Keys are stored in your browser's LocalStorage.
            </p>
            <div style="margin-bottom:1rem;">
                <label style="display:block; font-size:0.8rem; margin-bottom:0.3rem;">OpenAI API Key</label>
                <input type="password" id="ws-openai-key" style="width:100%; padding:0.5rem; border-radius:4px; border:1px solid #334155; background:#0f172a; color:white;">
            </div>
            <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
                <button id="ws-close-btn" style="padding:0.5rem 1rem; border:none; background:transparent; color:#94a3b8; cursor:pointer;">Close</button>
                <button id="ws-save-btn" style="padding:0.5rem 1rem; border:none; background:#3b82f6; color:white; border-radius:4px; cursor:pointer;">Save & Reload</button>
            </div>
        \`;
        
        modal.appendChild(content);
        document.body.appendChild(modal);
        
        const savedKey = localStorage.getItem('websim_openai_key') || '';
        document.getElementById('ws-openai-key').value = savedKey;
        
        document.getElementById('ws-close-btn').onclick = () => modal.remove();
        document.getElementById('ws-save-btn').onclick = () => {
            const key = document.getElementById('ws-openai-key').value.trim();
            if(key) localStorage.setItem('websim_openai_key', key);
            else localStorage.removeItem('websim_openai_key');
            location.reload();
        };
    }

    // --- Configuration ---
    const CONFIG = {
        get openaiKey() { return localStorage.getItem('websim_openai_key'); }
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
                    if (!CONFIG.openaiKey) {
                        showSettingsModal();
                        throw new Error("Missing API Key. Please configure it in the settings.");
                    }

                    console.log("[WebSim Shim] Calling OpenAI...", params);
                    try {
                        const res = await fetch('https://api.openai.com/v1/chat/completions', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': \`Bearer \${CONFIG.openaiKey}\`
                            },
                            body: JSON.stringify({
                                model: "gpt-4o-mini", // Force a cheaper model for safety/speed
                                messages: params.messages,
                                temperature: params.temperature || 0.7,
                                max_tokens: params.max_tokens,
                                response_format: params.json ? { type: "json_object" } : undefined
                            })
                        });

                        if (!res.ok) {
                            const err = await res.text();
                            throw new Error(\`OpenAI API Error: \${res.status} \${err}\`);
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
                        alert("AI Chat Error: " + e.message);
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
    
    // 1. Inject Shim
    // Try to inject before the first module script or in head
    const shimTag = '<script src="./websim.js"></script>';
    
    // Inject Import Map if missing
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
        if (output.includes('<head>')) {
            output = output.replace('<head>', `<head>${defaultMap}`);
        } else {
             output = defaultMap + '\n' + output;
        }
    }

    if (output.includes('<head>')) {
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

    // 4. Remove Babel CDN if present (since we compile locally now)
    output = output.replace(/<script\s+[^>]*src=["'][^"']*babel(?:\.min)?\.js[^"']*["'][^>]*>\s*<\/script>/gi, '');

    // 5. Fix Script Tags (JSX -> JS, remove text/babel, ensure type=module)
    // First, rename extensions in src attributes for .jsx/.tsx
    output = output.replace(/(src=["'])([^"']+\.[jt]sx)(["'])/gi, (match, prefix, url, suffix) => {
        return prefix + url.replace(/\.[jt]sx$/i, '.js') + suffix;
    });

    // Then, clean up attributes on script tags
    output = output.replace(/<script\s+([^>]+)>/gi, (match, attrs) => {
        let newAttrs = attrs;
        let modified = false;

        // Change type="text/babel" to type="module"
        if (newAttrs.match(/type=["']text\/babel["']/i)) {
            newAttrs = newAttrs.replace(/type=["']text\/babel["']/i, 'type="module"');
            modified = true;
        }
        
        // Remove data-type="module"
        if (newAttrs.match(/data-type=["']module["']/i)) {
            newAttrs = newAttrs.replace(/\s*data-type=["']module["']/i, '');
            modified = true;
        }

        // If it's a JS file and lacks type attribute, force module (assuming it was likely ESM/JSX)
        if (newAttrs.match(/src=["'][^"']+\.js["']/i) && !newAttrs.match(/type=["']/i)) {
             newAttrs = 'type="module" ' + newAttrs;
             modified = true;
        }

        return modified ? `<script ${newAttrs.trim()}>` : match;
    });

    return output;
}

export function localizeCss(css, assetMap) {
    if (!css) return css;
    let output = css;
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
    
    // Rewrite imports to point to compiled JS files (e.g. import ... from "./App.jsx" -> "./App.js")
    // Static imports/exports
    output = output.replace(/(?:from|import)\s+(['"])([^'"]+)\1/g, (match, quote, url) => {
        // Only touch if it looks like a local file import with extension
        if ((url.startsWith('.') || url.startsWith('/')) && /\.[jt]sx$/i.test(url)) {
             return match.replace(url, url.replace(/\.[jt]sx$/i, '.js'));
        }
        return match;
    });
    
    // Dynamic imports
    output = output.replace(/import\((['"])([^'"]+)\1\)/g, (match, quote, url) => {
        if (/\.[jt]sx$/i.test(url)) {
             return match.replace(url, url.replace(/\.[jt]sx$/i, '.js'));
        }
        return match;
    });

    return output;
}