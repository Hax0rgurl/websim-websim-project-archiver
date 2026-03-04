export const WEBSIM_SHIM = `
// WebSim API Shim for Local Execution with Custom API Keys
(function() {
    console.log("[WebSim Shim] Initializing local environment...");
    
    // UI: Floating Settings Button
    function createSettingsButton() {
        if(document.getElementById('ws-settings-btn')) return;
        const btn = document.createElement('div');
        btn.id = 'ws-settings-btn';
        btn.innerHTML = '⚙️'; 
        Object.assign(btn.style, {
            position: 'fixed', bottom: '20px', right: '20px',
            width: '40px', height: '40px', borderRadius: '50%',
            backgroundColor: 'rgba(30, 41, 59, 0.8)', color: 'white',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            cursor: 'pointer', zIndex: '99998', fontSize: '20px',
            userSelect: 'none', transition: 'all 0.2s',
            boxShadow: '0 4px 6px rgba(0,0,0,0.1)',
            border: '1px solid rgba(255,255,255,0.1)'
        });
        btn.onclick = showSettingsModal;
        btn.onmouseover = () => { btn.style.transform = 'scale(1.1)'; btn.style.backgroundColor = 'rgba(30, 41, 59, 1)'; };
        btn.onmouseout = () => { btn.style.transform = 'scale(1)'; btn.style.backgroundColor = 'rgba(30, 41, 59, 0.8)'; };
        btn.title = 'WebSim Local Settings (API Keys)';
        document.body.appendChild(btn);
    }
    
    // Inject UI on load
    if (document.readyState === 'complete') createSettingsButton();
    else window.addEventListener('load', createSettingsButton);

    // --- UI Helpers for Settings ---
    function showSettingsModal() {
        if(document.getElementById('websim-settings-modal')) return;
        
        const modal = document.createElement('div');
        modal.id = 'websim-settings-modal';
        Object.assign(modal.style, {
            position: 'fixed', top: '0', left: '0', right: '0', bottom: '0',
            backgroundColor: 'rgba(0,0,0,0.8)', zIndex: '99999',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontFamily: 'system-ui, -apple-system, sans-serif'
        });
        
        const content = document.createElement('div');
        Object.assign(content.style, {
            backgroundColor: '#1e293b', color: '#f8fafc', padding: '2rem',
            borderRadius: '12px', maxWidth: '420px', width: '90%',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
            border: '1px solid #334155'
        });
        
        content.innerHTML = \`
            <h2 style="margin-top:0; font-size:1.5rem; margin-bottom:0.5rem;">WebSim Local Settings</h2>
            <p style="font-size:0.9rem; color:#94a3b8; margin-bottom:1.5rem; line-height:1.4;">
                Configure your AI provider to make this project interactive locally.
                Your keys are stored in your browser's LocalStorage.
            </p>
            
            <div style="margin-bottom:1rem;">
                <label style="display:block; font-size:0.75rem; font-weight:600; text-transform:uppercase; color:#94a3b8; margin-bottom:0.4rem;">AI Provider</label>
                <select id="ws-provider" style="width:100%; padding:0.6rem; border-radius:6px; border:1px solid #334155; background:#0f172a; color:white; font-size:0.95rem;">
                    <option value="openai">OpenAI (Default)</option>
                    <option value="anthropic">Anthropic (Requires Proxy)</option>
                    <option value="ollama">Ollama (Local)</option>
                    <option value="custom">Custom (OpenAI Compatible)</option>
                </select>
            </div>

            <div style="margin-bottom:1rem;" id="ws-group-url">
                <label style="display:block; font-size:0.75rem; font-weight:600; text-transform:uppercase; color:#94a3b8; margin-bottom:0.4rem;">API Base URL</label>
                <input type="text" id="ws-api-url" placeholder="https://api.openai.com/v1" style="width:100%; padding:0.6rem; border-radius:6px; border:1px solid #334155; background:#0f172a; color:white; font-size:0.95rem;">
                <div style="font-size:0.75rem; color:#64748b; margin-top:0.4rem; line-height:1.3;" id="ws-ollama-hint">
                    Launch Ollama with <code>OLLAMA_ORIGINS="*"</code> to allow browser access.
                </div>
            </div>

            <div style="margin-bottom:1rem;" id="ws-group-key">
                <label style="display:block; font-size:0.75rem; font-weight:600; text-transform:uppercase; color:#94a3b8; margin-bottom:0.4rem;">API Key</label>
                <input type="password" id="ws-api-key" placeholder="sk-..." style="width:100%; padding:0.6rem; border-radius:6px; border:1px solid #334155; background:#0f172a; color:white; font-size:0.95rem;">
            </div>

            <div style="margin-bottom:1.5rem;">
                <label style="display:block; font-size:0.75rem; font-weight:600; text-transform:uppercase; color:#94a3b8; margin-bottom:0.4rem;">Model Name</label>
                <input type="text" id="ws-model" placeholder="gpt-4o-mini" style="width:100%; padding:0.6rem; border-radius:6px; border:1px solid #334155; background:#0f172a; color:white; font-size:0.95rem;">
            </div>

            <div style="display:flex; justify-content:flex-end; gap:0.75rem; pt-4; border-top:1px solid #334155; padding-top:1rem;">
                <button id="ws-close-btn" style="padding:0.6rem 1rem; border:none; background:transparent; color:#94a3b8; cursor:pointer; font-weight:500;">Cancel</button>
                <button id="ws-save-btn" style="padding:0.6rem 1.2rem; border:none; background:#3b82f6; color:white; border-radius:6px; cursor:pointer; font-weight:600;">Save Configuration</button>
            </div>
        \`;
        
        modal.appendChild(content);
        document.body.appendChild(modal);
        
        // --- State Management ---
        const els = {
            provider: document.getElementById('ws-provider'),
            url: document.getElementById('ws-api-url'),
            key: document.getElementById('ws-api-key'),
            model: document.getElementById('ws-model'),
            hint: document.getElementById('ws-ollama-hint'),
            groupUrl: document.getElementById('ws-group-url'),
            groupKey: document.getElementById('ws-group-key')
        };

        // Load Saved
        els.provider.value = localStorage.getItem('websim_provider') || 'openai';
        els.url.value = localStorage.getItem('websim_api_url') || '';
        els.key.value = localStorage.getItem('websim_openai_key') || ''; 
        els.model.value = localStorage.getItem('websim_model') || '';

        const updateUI = () => {
            const p = els.provider.value;
            if (p === 'openai') {
                els.groupUrl.style.display = 'none';
                els.groupKey.style.display = 'block';
                els.hint.style.display = 'none';
                if(!els.model.value) els.model.placeholder = 'gpt-4o-mini';
            } else if (p === 'ollama') {
                els.groupUrl.style.display = 'block';
                els.groupKey.style.display = 'none'; 
                els.hint.style.display = 'block';
                if(!els.url.value) els.url.value = 'http://localhost:11434/v1';
                if(!els.model.value) els.model.value = 'llama3';
            } else if (p === 'anthropic') {
                els.groupUrl.style.display = 'block';
                els.groupKey.style.display = 'block';
                els.hint.style.display = 'none';
                // Browser can't call Anthropic directly due to CORS usually, warn user?
                els.hint.textContent = "Note: Anthropic API typically requires a CORS proxy for browser usage.";
                els.hint.style.display = 'block';
                if(!els.model.value) els.model.value = 'claude-3-5-sonnet-20240620';
            } else { // Custom
                els.groupUrl.style.display = 'block';
                els.groupKey.style.display = 'block';
                els.hint.style.display = 'none';
            }
        };

        els.provider.onchange = updateUI;
        updateUI();
        
        document.getElementById('ws-close-btn').onclick = () => modal.remove();
        document.getElementById('ws-save-btn').onclick = () => {
            localStorage.setItem('websim_provider', els.provider.value);
            localStorage.setItem('websim_api_url', els.url.value);
            localStorage.setItem('websim_openai_key', els.key.value);
            localStorage.setItem('websim_model', els.model.value);
            location.reload();
        };
    }

    // --- Configuration ---
    const CONFIG = {
        get provider() { return localStorage.getItem('websim_provider') || 'openai'; },
        get apiKey() { return localStorage.getItem('websim_openai_key'); },
        get apiUrl() { 
            let url = localStorage.getItem('websim_api_url');
            if (this.provider === 'openai') return 'https://api.openai.com/v1';
            if (this.provider === 'ollama' && !url) return 'http://localhost:11434/v1';
            return url ? url.replace(/\\/+$/, '') : ''; 
        },
        get model() { 
            const m = localStorage.getItem('websim_model');
            if (m) return m;
            return this.provider === 'openai' ? 'gpt-4o-mini' : 'llama3';
        }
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
                    const provider = CONFIG.provider;
                    
                    // Validate Config
                    if (provider === 'openai' && !CONFIG.apiKey) {
                        showSettingsModal();
                        throw new Error("Missing API Key. Please configure it in the settings.");
                    }
                    
                    const baseUrl = CONFIG.apiUrl;
                    const endpoint = \`\${baseUrl}/chat/completions\`;
                    const model = CONFIG.model;

                    console.log(\`[WebSim Shim] Calling AI (\${provider})...\`, { endpoint, model, params });
                    
                    try {
                        const headers = {
                            'Content-Type': 'application/json'
                        };
                        if (CONFIG.apiKey) headers['Authorization'] = \`Bearer \${CONFIG.apiKey}\`;

                        // Ollama doesn't support 'response_format: { type: "json_object" }' identically in all versions, 
                        // but newer versions match OpenAI. We'll pass it if requested.
                        const body = {
                            model: model, 
                            messages: params.messages,
                            temperature: params.temperature || 0.7,
                            max_tokens: params.max_tokens,
                        };
                        
                        if (params.json) {
                            body.response_format = { type: "json_object" };
                            // Add system prompt hint for JSON if using local models that might need it
                            if (provider !== 'openai') {
                                const hasSystem = body.messages.some(m => m.role === 'system');
                                if (!hasSystem) {
                                    body.messages.unshift({ role: "system", content: "Respond in JSON format." });
                                }
                            }
                        }

                        const res = await fetch(endpoint, {
                            method: 'POST',
                            headers,
                            body: JSON.stringify(body)
                        });

                        if (!res.ok) {
                            const err = await res.text();
                            if (res.status === 401 || res.status === 403) showSettingsModal();
                            throw new Error(\`AI API Error (\${provider}): \${res.status} \${err}\`);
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

export function localizeHtml(html, assetMap) {
    if (!html) return html;
    
    // 1. Inject Shim
    // Try to inject before the first module script or in head
    let output = html;
    const shimTag = '<script src="./websim.js"></script>';
    
    if (output.includes('<head>')) {
        output = output.replace('<head>', `<head>\n    ${shimTag}`);
    } else if (output.includes('<!DOCTYPE html>')) {
        output = output.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${shimTag}`);
    } else {
        output = shimTag + '\n' + output;
    }

    // 2. Replace Assets
    // assetMap is { "https://original.url/foo.png": "assets/foo.png" }
    // Sort by length desc to avoid partial replacements
    const urls = Object.keys(assetMap).sort((a, b) => b.length - a.length);
    
    for (const url of urls) {
        if (!url) continue;
        const localPath = assetMap[url];
        // Global replace of the URL
        // Escape regex special chars in url
        const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escapedUrl, 'g');
        output = output.replace(re, localPath);
    }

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

export function localizeJs(js, assetMap) {
    // Same as CSS/HTML really, just text replacement
    return localizeCss(js, assetMap);
}