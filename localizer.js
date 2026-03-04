export const WEBSIM_SHIM = `
// WebSim API Shim for Local Execution
(function() {
    console.log("[WebSim Shim] Initializing local environment...");
    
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
            return { url: "https://via.placeholder.com/512?text=AI+Image+Gen" };
        },
        textToSpeech: async (opts) => {
             console.log("[WebSim Shim] TTS mock:", opts);
             return { url: "" }; // Empty audio
        },
        chat: {
            completions: {
                create: async () => ({ content: "AI Chat is not available in local export." })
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