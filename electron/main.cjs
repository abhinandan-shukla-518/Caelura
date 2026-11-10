const { app, BrowserWindow, ipcMain, screen, session, desktopCapturer, net, nativeImage, systemPreferences } = require('electron');
require('dotenv').config();
const path = require('path');
const pdfParse = require('pdf-parse');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';

// Prevent GPU cache errors in terminal
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disk-cache-size', '1');

// Authorize speech and audio flags for Chromium
app.commandLine.appendSwitch('enable-speech-dispatcher');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream'); // Bypasses mic prompt popup cleanly!
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('enable-usermedia-screen-capturing');

let mainWindow;
let overlayWindow;
let isFullScreenMode = false;
let currentMode = 'normal'; // 'sphere', 'pill', 'normal', 'fullscreen'

let cachedGroqVisionModel = null;
let cachedGroqTextModel = null;

let ACTIVE_VISION_MODEL = 'qwen/qwen3.8-27b';
let ACTIVE_TEXT_MODEL = 'llama3-8b-8192';
let modelsResolved = false;

async function autoResolveModels(apiKey = null) {
  try {
    const finalApiKey = apiKey || process.env.GROQ_API_KEY;
    if (!finalApiKey) return;
    apiKey = finalApiKey;

    const res = await net.fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` }
    });

    if (!res.ok) throw new Error("API call failed");
    
    const mData = await res.json();
    const availableModels = mData.data.map(m => m.id);

    // Define preference hierarchy (best to worst)
    // Vision models strictly separated from text models to protect TPM limits!
    const preferredVision = [
      'qwen/qwen3.8-27b',
      'qwen/qwen3.6-27b',
      'llama-3.2-90b-vision-preview', 
      'llama-3.2-11b-vision-preview', 
      'llama-3.2-90b-vision-instruct',
      'llama-3.2-11b-vision-instruct',
      'llama-vision-8b-instruct'
    ];
    const preferredText = [
      'llama3-8b-8192',
      'openai/gpt-oss-20b',
      'openai/gpt-oss-120b'
    ];

    // Find first available model that matches preferences
    const resolvedVision = preferredVision.find(id => availableModels.includes(id));
    const resolvedText = preferredText.find(id => availableModels.includes(id));

    if (resolvedVision) ACTIVE_VISION_MODEL = resolvedVision;
    if (resolvedText) ACTIVE_TEXT_MODEL = resolvedText;
    modelsResolved = true;

    console.log(`[Caelura Boot] Brain mapped to: ${ACTIVE_TEXT_MODEL}`);
    console.log(`[Caelura Boot] Eyes mapped to: ${ACTIVE_VISION_MODEL}`);
  } catch (error) {
    console.error("[Caelura Boot Warning] Could not fetch model list. Falling back to defaults.");
  }
}

/**
 * Rescues intended response text or tool commands if Groq returns output_parse_failed
 * or tool_use_failed with raw output in error.failed_generation.
 */
function rescueFailedGeneration(failedGen) {
  if (!failedGen) return null;
  if (typeof failedGen !== 'string') {
    try { failedGen = JSON.stringify(failedGen); } catch (e) { return null; }
  }

  // 1. JSON tool calling format (e.g. tool_use_failed)
  try {
    const parsed = JSON.parse(failedGen.trim());
    if (parsed.arguments?.response) return parsed.arguments.response;
    if (parsed.response) return parsed.response;
    if (parsed.name) {
      if (parsed.name === 'capture_screen') return 'Sure, let me take a look at your screen. [EXEC: capture_screen]';
      return `[EXEC: ${parsed.name}${parsed.arguments ? '(' + JSON.stringify(parsed.arguments) + ')' : ''}]`;
    }
  } catch (e) {}

  // 2. Check for EXEC command in the text
  const execMatch = failedGen.match(/\[EXEC:\s*([a-zA-Z0-9_\(\)\"',\s-]+)\]/i);
  const execCmd = execMatch ? execMatch[0] : '';

  // 3. Look for explicit quoted response e.g. "respond with: ..." or "say: ..."
  const quoteMatch = failedGen.match(/(?:respond(?: with)?|say|output|reply):\s*[\"']([^\"']+)[\"']/i);
  if (quoteMatch && quoteMatch[1]) {
    const text = quoteMatch[1].trim();
    if (execCmd && !text.includes('[EXEC:')) {
      return `${text} ${execCmd}`;
    }
    return text;
  }

  // 4. If capture_screen was called/mentioned anywhere
  if (execCmd && execCmd.includes('capture_screen')) {
    return `Sure, let me take a look at your screen. ${execCmd}`;
  }

  // 5. If another EXEC command is found
  if (execCmd) {
    return execCmd;
  }

  // 6. Strip thinking tags and dialogue prefixes and return the cleanest paragraph
  let cleaned = failedGen
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .replace(/^(?:User|Assistant|System):\s*[\"'].*?[\"']/gim, '')
    .trim();

  const paragraphs = cleaned.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  if (paragraphs.length > 0) {
    return paragraphs[paragraphs.length - 1];
  }

  return cleaned || null;
}

// Master Key for Caelura Local AES-256 Vault Simulation
const VAULT_KEY = crypto.scryptSync('CaeluraLocalVaultMasterKey2026', 'salt_caelura_local', 32);

function encryptData(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', VAULT_KEY, iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return { iv: iv.toString('hex'), data: encrypted };
}

function decryptData(encryptedObj) {
  try {
    const iv = Buffer.from(encryptedObj.iv, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', VAULT_KEY, iv);
    let decrypted = decipher.update(encryptedObj.data, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (e) {
    return "Decryption Error";
  }
}
const vaultPath = path.join(app.getPath('userData'), 'caelura_vault.json');
const chatHistoryPath = path.join(app.getPath('userData'), 'caelura_chats.json');

// Reliable Neural TTS audio fetcher (bypasses browser CORS and URL length limits by chunking text)
ipcMain.handle('speak-neural', async (event, { text, voice }) => {
  try {
    let pollyVoice = 'Salli'; // Default US Calm Secretary
    if (voice === 'UK_Amy') pollyVoice = 'Amy';         // British Executive
    else if (voice === 'AU_Nicole') pollyVoice = 'Nicole'; // Australian Companion
    else if (voice === 'IN_Aditi') pollyVoice = 'Aditi';   // Indian Professional
    else if (voice === 'US_Joanna') pollyVoice = 'Joanna'; // American Warm Tone
    else if (voice === 'US_Salli') pollyVoice = 'Salli';   // American Calm Tone

    // Chunk long text into clauses/sentences under 180 chars to prevent HTTP 400 URL length errors!
    const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
    const chunks = [];
    let currentChunk = '';
    for (const s of sentences) {
      if ((currentChunk + ' ' + s).trim().length > 180) {
        if (currentChunk.trim()) chunks.push(currentChunk.trim());
        currentChunk = s;
      } else {
        currentChunk = (currentChunk + ' ' + s).trim();
      }
    }
    if (currentChunk.trim()) chunks.push(currentChunk.trim());
    if (chunks.length === 0) chunks.push(text.substring(0, 180));

    const audioBuffers = [];
    for (const chunk of chunks) {
      const url = `https://api.streamelements.com/kappa/v2/speech?voice=${pollyVoice}&text=${encodeURIComponent(chunk)}`;
      let response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': '*/*',
          'Referer': 'https://streamelements.com/'
        }
      });

      // Fallback if StreamElements returns non-200
      if (!response.ok) {
        let tl = 'en-us';
        if (voice === 'UK_Amy') tl = 'en-gb';
        else if (voice === 'AU_Nicole') tl = 'en-au';
        else if (voice === 'IN_Aditi') tl = 'en-in';
        const fallbackUrl = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${tl}&q=${encodeURIComponent(chunk)}`;
        response = await fetch(fallbackUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' }
        });
      }

      if (response.ok) {
        const arrayBuffer = await response.arrayBuffer();
        audioBuffers.push(Buffer.from(arrayBuffer));
      }
    }

    if (audioBuffers.length === 0) {
      throw new Error("All TTS chunks failed to fetch.");
    }

    // Concatenate all MP3 buffers into a single seamless audio file
    const combinedBuffer = Buffer.concat(audioBuffers);
    const base64 = combinedBuffer.toString('base64');
    return { success: true, audioDataUrl: `data:audio/mp3;base64,${base64}` };
  } catch (err) {
    console.error("Neural TTS Fetch Error:", err.message);
    return { success: false, error: err.message };
  }
});

// Whisper Audio Transcription IPC (Bypasses renderer CORS & securely uses .env GROQ_API_KEY)
ipcMain.handle('transcribe-audio', async (event, audioBuffer) => {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error("GROQ_API_KEY is missing from .env");

    const buf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer);
    const boundary = '----WebKitFormBoundary' + crypto.randomBytes(16).toString('hex');
    const filename = 'audio.wav';
    const modelName = 'whisper-large-v3-turbo';

    const preBuffer = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="model"\r\n\r\n` +
      `${modelName}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: audio/wav\r\n\r\n`
    );
    const postBuffer = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.concat([preBuffer, buf, postBuffer]);

    const res = await net.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`
      },
      body
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Whisper API error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    return { success: true, text: data.text || '' };
  } catch (err) {
    console.error("[Whisper STT Error]:", err.message);
    return { success: false, error: err.message };
  }
});

function createWindow() {
  // Explicitly grant microphone and speech recognition permissions in Electron!
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowedPermissions = ['media', 'mediaKeySystem', 'audioCapture', 'notifications', 'speechCapture', 'display-capture'];
    if (allowedPermissions.includes(permission)) {
      callback(true); // Automatically allow mic & screen permissions!
    } else {
      callback(false);
    }
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    const allowedPermissions = ['media', 'mediaKeySystem', 'audioCapture', 'notifications', 'speechCapture', 'display-capture'];
    return allowedPermissions.includes(permission);
  });

  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  
  mainWindow = new BrowserWindow({
    width: 440,
    height: 680,
    x: width - 460,
    y: height - 710,
    minWidth: 80,
    minHeight: 60,
    frame: false,             // Frameless glass overlay
    transparent: true,        // 100% transparent in sphere & pill modes!
    alwaysOnTop: true,        // Always watching and ready like a friend/secretary
    hasShadow: false,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false
    }
  });

  mainWindow.loadURL('http://localhost:5173');

  // Create the transparent overlay window for the Phantom Laser Pointer
  const screenBounds = screen.getPrimaryDisplay().bounds;
  overlayWindow = new BrowserWindow({
    width: screenBounds.width,
    height: screenBounds.height,
    x: screenBounds.x,
    y: screenBounds.y,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // CRITICAL SECURITY/UX RULE: Pass all mouse events completely through the window!
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });

  // Currently pointing to the same local server. We use hash routing to bypass the main App.jsx initialization.
  overlayWindow.loadURL('http://localhost:5173/#/overlay');

  // CRITICAL Z-INDEX RULE: Lock both windows to the extreme 'screen-saver' layer so they never sink behind Chrome/VSCode.
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  
  // Ensure the main sphere/window physically sits ABOVE the giant transparent overlay.
  if (mainWindow.moveTop) mainWindow.moveTop();

  // Phantom Laser Pointer IPC (Coordinates normalized for Retina displays & varying resolutions)
  ipcMain.handle('trigger-laser-pointer', (event, { x, y, label }) => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      const displayBounds = screen.getPrimaryDisplay().bounds;
      const targetX = (x <= 1000 && y <= 1000) ? Math.round((x / 1000) * displayBounds.width) : Math.round(x);
      const targetY = (x <= 1000 && y <= 1000) ? Math.round((y / 1000) * displayBounds.height) : Math.round(y);
      overlayWindow.webContents.send('laser-pointer-triggered', { x: targetX, y: targetY, label });
    }
  });

  ipcMain.handle('get-main-window-bounds', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow.getBounds();
    }
    return null;
  });

  // Window management IPC
  ipcMain.on('window-minimize', () => mainWindow.minimize());
  ipcMain.on('window-close', () => app.quit());
  ipcMain.on('window-toggle-ontop', (event, flag) => {
    mainWindow.setAlwaysOnTop(flag);
  });

  // Switch between 3-Tier Architecture: 'sphere' (Idle), 'pill' (Action Bar), 'normal' (Window), 'fullscreen'
  ipcMain.on('set-window-mode', (event, mode) => {
    const display = screen.getPrimaryDisplay().workAreaSize;
    currentMode = mode;

    if (mode === 'sphere') {
      // Tier 1: Idle Sphere Mode (100x100 box to prevent ANY hover shadow box clipping!)
      if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
      mainWindow.setResizable(true);
      mainWindow.setSize(100, 100, true);
      mainWindow.setPosition(display.width - 120, display.height - 120, true);
      mainWindow.setResizable(false);
    } else if (mode === 'pill') {
      // Tier 2: Action Pill Bar Mode (310x80 box for smooth horizontal capsule without box edges!)
      if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
      mainWindow.setResizable(true);
      mainWindow.setSize(310, 80, true);
      mainWindow.setPosition(display.width - 330, display.height - 110, true);
      mainWindow.setResizable(false);
    } else if (mode === 'normal') {
      // Tier 3: Normal Comfortable Companion Window
      if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
      mainWindow.setResizable(true);
      mainWindow.setSize(440, 680, true);
      mainWindow.setPosition(display.width - 460, display.height - 710, true);
    } else if (mode === 'fullscreen') {
      // Full screen workstation mode
      mainWindow.setResizable(true);
      isFullScreenMode = !mainWindow.isFullScreen();
      mainWindow.setFullScreen(isFullScreenMode);
      if (!isFullScreenMode) {
        mainWindow.setSize(440, 680, true);
        mainWindow.setPosition(display.width - 460, display.height - 710, true);
      }
    }

    // Re-assert extreme top layer priority after Windows OS resize/fullscreen operations
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    }
    if (mainWindow.moveTop) mainWindow.moveTop();
  });

  ipcMain.on('set-pill-expanded', (event, isExpanded) => {
    if (currentMode !== 'pill') return;
    const display = screen.getPrimaryDisplay().workAreaSize;
    if (isExpanded) {
      mainWindow.setResizable(true);
      mainWindow.setSize(310, 360, true);
      mainWindow.setPosition(display.width - 330, display.height - 390, true);
      mainWindow.setResizable(false);
    } else {
      mainWindow.setResizable(true);
      mainWindow.setSize(310, 80, true);
      mainWindow.setPosition(display.width - 330, display.height - 110, true);
      mainWindow.setResizable(false);
    }
  });

  let extractedFilesMemory = {};

  ipcMain.on('start-drag', (event, filePath) => {
    if (!filePath) {
      console.warn('startDrag called without a valid filePath');
      return;
    }
    const icon = nativeImage.createFromPath(path.join(__dirname, '../src/assets/hero.png'));
    event.sender.startDrag({
      file: filePath,
      icon: icon
    });
  });

  ipcMain.handle('extract-file-text', async (event, filePath) => {
    try {
      if (!filePath) return { status: 'Failed' };
      const ext = path.extname(filePath).toLowerCase();
      let text = null;
      
      if (ext === '.pdf') {
        const dataBuffer = fs.readFileSync(filePath);
        const data = await pdfParse(dataBuffer);
        text = data.text;
      } else if (['.txt', '.md', '.json', '.js', '.jsx', '.css', '.html'].includes(ext)) {
        text = fs.readFileSync(filePath, 'utf8');
      }
      
      if (text) {
        extractedFilesMemory[filePath] = text;
        return { status: 'File Ready' };
      }
      return { status: 'Failed' };
    } catch (err) {
      console.error('Error extracting text:', err);
      return { status: 'Failed' };
    }
  });
  
  // REALISTIC ZERO-VISION OS WORKSPACE TELEMETRY (Cross-platform macOS & Windows)
  function getLiveOSTelemetry() {
    return new Promise(async (resolve) => {
      const freeMemMB = Math.round(os.freemem() / (1024 * 1024));
      const totalMemMB = Math.round(os.totalmem() / (1024 * 1024));
      const usedMemPercent = Math.round(((totalMemMB - freeMemMB) / totalMemMB) * 100);

      const getFallbackTelemetry = (activeApp = 'Workspace Active', activeTitle = (isMac ? 'macOS Desktop' : 'Windows Desktop'), openApps = []) => {
        return {
          app: activeApp,
          title: activeTitle,
          status: `[LIVE OS TELEMETRY] Active Window: "${activeTitle}" (${activeApp}). System Memory: ${usedMemPercent}% used (${freeMemMB} MB free of ${totalMemMB} MB).`,
          aiSuggestion: `I am monitoring your active workspace and background applications with 0 MB RAM overhead! Your system memory is at ${usedMemPercent}%.`,
          actionType: 'OPTIMIZE_WORKSPACE',
          actionLabel: 'Organize Code Tabs & Optimize Memory',
          openApps: openApps.length > 0 ? openApps : [`${activeApp}: "${activeTitle}"`],
          memoryUsage: `${usedMemPercent}%`
        };
      };

      // Try active-win with a safe timeout first (works across platforms when permissions are granted)
      let activeWinInfo = null;
      try {
        const activeWinModule = await import('active-win');
        activeWinInfo = await Promise.race([
          activeWinModule.default(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1000))
        ]);
      } catch (e) {
        // active-win may lack screen recording permissions or timed out
      }

      if (isMac) {
        // macOS native telemetry via lsappinfo (zero permissions required, instant execution)
        exec('lsappinfo front; lsappinfo list', { timeout: 2000 }, (err, stdout) => {
          let activeApp = activeWinInfo?.owner?.name || "Desktop";
          let activeTitle = activeWinInfo?.title || (activeApp !== "Desktop" ? `${activeApp} Window` : "macOS Desktop");
          let openAppsList = [];

          if (!err && stdout) {
            const lines = stdout.split('\n');
            const frontMatch = lines[0]?.match(/ASN:(0x[0-9a-fA-F-]+)/);
            const frontASN = frontMatch ? frontMatch[1] : null;
            const ignoreApps = ['Caelura', 'Dock', 'loginwindow', 'NotificationCenter', 'ControlCenter', 'Spotlight', 'System Events', 'UIKitSystem', 'WindowManager', 'screencapture', 'Wallpaper'];

            const appBlocks = stdout.split(/\n(?=\d+\)|\"[^\"]+\" ASN:)/);
            for (const block of appBlocks) {
              const nameMatch = block.match(/"([^"]+)"/);
              if (!nameMatch) continue;
              const appName = nameMatch[1];
              const isForeground = block.includes('type="Foreground"');
              const isFront = block.includes('(in front)');
              const isInternal = ignoreApps.includes(appName) || /extension|service|helper|xpc/i.test(appName);

              if (isForeground && !isInternal) {
                if (!openAppsList.includes(appName)) openAppsList.push(appName);
                if (isFront || activeApp === "Desktop") {
                  activeApp = appName;
                  if (!activeWinInfo?.title) {
                    activeTitle = `${appName} Window`;
                  }
                }
              }
            }
          }

          if (openAppsList.length === 0) {
            resolve(getFallbackTelemetry(activeApp, activeTitle));
            return;
          }

          const telemetrySummary = `[LIVE OS TELEMETRY] Active Window: "${activeTitle}" (${activeApp}). Other open apps (${openAppsList.length} total): ${openAppsList.slice(0, 6).join(' | ')}. System Memory: ${usedMemPercent}% used (${freeMemMB} MB free of ${totalMemMB} MB).`;

          resolve({
            app: activeApp,
            title: activeTitle,
            status: telemetrySummary,
            aiSuggestion: `I am monitoring your active workspace ("${activeTitle}") and ${openAppsList.length} applications with 0 MB RAM overhead! Your system memory is at ${usedMemPercent}%. Say 'Hey Caelura' for instant assistance!`,
            actionType: 'OPTIMIZE_WORKSPACE',
            actionLabel: 'Organize Code Tabs & Optimize Memory',
            openApps: openAppsList,
            memoryUsage: `${usedMemPercent}%`
          });
        });
        return;
      }

      // Windows telemetry via tasklist
      try {
        exec('tasklist /v /fo csv', { shell: 'cmd.exe', timeout: 2000 }, (err, stdout) => {
          let activeApp = activeWinInfo?.owner?.name || "Workspace Active";
          let activeTitle = activeWinInfo?.title || "Windows Desktop";
          let openAppsList = [];

          if (!err && stdout) {
            const lines = stdout.split('\n');
            const ignoreWords = ['N/A', 'OleMainThreadWndName', 'Default IME', 'DWM Notification Window', 'Windows Shell Experience Host', 'Windows Input Experience', 'Search', 'Start', 'Quick settings', 'DesktopWindowXamlSource', 'OLEChannelWnd', 'Caelura - Antigravity IDE', 'caelura', 'Task Host Window', 'Taskmgr', 'System Idle Process', 'Services', 'svchost'];
            
            // Local Guardian Anonymizer
            const anonymizeTitle = (t) => {
              if (!t) return t;
              return t.replace(/[A-Z]:\\[^\s]+\\/ig, '[LOCAL_PATH]\\')
                      .replace(/\/Users\/[^\s]+\//ig, '[LOCAL_PATH]/')
                      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]')
                      .replace(/https?:\/\/[^\s]+/ig, '[URL]');
            };

            for (let i = 1; i < lines.length; i++) {
              const line = lines[i].trim();
              if (!line) continue;
              const parts = line.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g);
              if (parts && parts.length >= 9) {
                const imageName = parts[0].replace(/"/g, '').replace('.exe', '');
                let title = parts[8].replace(/"/g, '');
                
                if (title && !ignoreWords.some(w => title.toLowerCase().includes(w.toLowerCase()))) {
                  title = anonymizeTitle(title);
                  
                  if (openAppsList.length === 0 && !activeWinInfo?.title) {
                    activeApp = imageName;
                    activeTitle = title;
                  }
                  openAppsList.push(`${imageName}: "${title}"`);
                }
              }
            }
          }

          if (openAppsList.length === 0) {
            resolve(getFallbackTelemetry(activeApp, activeTitle));
            return;
          }

          const telemetrySummary = `[LIVE OS TELEMETRY] Active Window: "${activeTitle}" (${activeApp}). Other open background apps (${openAppsList.length} total): ${openAppsList.slice(1, 6).join(' | ')}. System Memory: ${usedMemPercent}% used (${freeMemMB} MB free of ${totalMemMB} MB).`;

          resolve({
            app: activeApp,
            title: activeTitle,
            status: telemetrySummary,
            aiSuggestion: `I am monitoring your active workspace ("${activeTitle}") and ${openAppsList.length} background applications with 0 MB RAM overhead! Your system memory is at ${usedMemPercent}%. Say 'Hey Caelura' for instant assistance!`,
            actionType: 'OPTIMIZE_WORKSPACE',
            actionLabel: 'Organize Code Tabs & Optimize Memory',
            openApps: openAppsList,
            memoryUsage: `${usedMemPercent}%`
          });
        });
      } catch (error) {
        console.error("OS Telemetry exec error:", error);
        resolve(getFallbackTelemetry());
      }
    });
  }

  ipcMain.handle('get-screen-context', async () => {
    return await getLiveOSTelemetry();
  });

  // Local Encrypted Vault IPC
  ipcMain.handle('vault-save', async (event, { key, value }) => {
    let vault = {};
    if (fs.existsSync(vaultPath)) {
      try { vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8')); } catch(e){}
    }
    vault[key] = {
      timestamp: new Date().toISOString(),
      ...encryptData(JSON.stringify(value))
    };
    fs.writeFileSync(vaultPath, JSON.stringify(vault, null, 2));
    return { 
      success: true, 
      encryptedPreview: vault[key].data.substring(0, 28) + '...',
      storagePath: vaultPath
    };
  });

  ipcMain.handle('vault-load', async () => {
    if (!fs.existsSync(vaultPath)) return {};
    try {
      const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
      const decrypted = {};
      for (const [k, v] of Object.entries(vault)) {
        decrypted[k] = {
          timestamp: v.timestamp,
          rawEncrypted: v.data.substring(0, 32) + '...',
          decryptedValue: JSON.parse(decryptData(v))
        };
      }
      return decrypted;
    } catch(e) { return {}; }
  });

  ipcMain.handle('vault-clear-cache', async () => {
    if (fs.existsSync(vaultPath)) {
      fs.unlinkSync(vaultPath);
    }
    return { success: true };
  });

  // Plain-text Chat History Storage
  ipcMain.handle('chat-save', async (event, { id, title, messages }) => {
    let chats = {};
    if (fs.existsSync(chatHistoryPath)) {
      try { chats = JSON.parse(fs.readFileSync(chatHistoryPath, 'utf8')); } catch(e){}
    }
    chats[id] = {
      title,
      messages,
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(chatHistoryPath, JSON.stringify(chats, null, 2));
    return { success: true };
  });

  ipcMain.handle('chat-load', async () => {
    if (!fs.existsSync(chatHistoryPath)) return {};
    try {
      return JSON.parse(fs.readFileSync(chatHistoryPath, 'utf8'));
    } catch(e) { return {}; }
  });

  ipcMain.handle('chat-delete', async (event, id) => {
    if (fs.existsSync(chatHistoryPath)) {
      try {
        let chats = JSON.parse(fs.readFileSync(chatHistoryPath, 'utf8'));
        delete chats[id];
        fs.writeFileSync(chatHistoryPath, JSON.stringify(chats, null, 2));
      } catch(e){}
    }
    return { success: true };
  });

  // APPLICATION ALIAS DICTIONARY & SMART LAUNCHER (macOS & Windows)
  const APP_ALIASES = {
    'apple music': 'Music',
    'apple-music': 'Music',
    'applemusic': 'Music',
    'itunes': 'Music',
    'music': 'Music',
    'chrome': 'Google Chrome',
    'google chrome': 'Google Chrome',
    'google-chrome': 'Google Chrome',
    'vscode': 'Visual Studio Code',
    'code': 'Visual Studio Code',
    'vs code': 'Visual Studio Code',
    'terminal': 'Terminal',
    'iterm': 'iTerm',
    'iterm2': 'iTerm',
    'finder': 'Finder',
    'settings': 'System Settings',
    'system settings': 'System Settings',
    'system preferences': 'System Settings',
    'preferences': 'System Settings',
    'notes': 'Notes',
    'apple notes': 'Notes',
    'safari': 'Safari',
    'messages': 'Messages',
    'imessage': 'Messages',
    'mail': 'Mail',
    'apple mail': 'Mail',
    'photos': 'Photos',
    'reminders': 'Reminders',
    'calendar': 'Calendar',
    'calc': 'Calculator',
    'calculator': 'Calculator',
    'preview': 'Preview',
    'textedit': 'TextEdit',
    'spotify': 'Spotify',
    'discord': 'Discord',
    'slack': 'Slack',
    'telegram': 'Telegram',
    'whatsapp': 'WhatsApp'
  };

  async function findMacAppBundle(query) {
    try {
      const clean = query.replace(/[^\w\s]/g, '').trim();
      if (!clean) return null;
      const { stdout } = await execPromise(`mdfind "kMDItemContentType == 'com.apple.application-bundle' && kMDItemFSName == '*${clean}*'c"`);
      const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean);
      const preferred = lines.find(p => p.startsWith('/Applications/') || p.startsWith('/System/Applications/')) || lines[0];
      return preferred || null;
    } catch (e) {
      return null;
    }
  }

  function extractMusicQuery(contextText) {
    if (!contextText || typeof contextText !== 'string') return "";
    const match = contextText.match(/(?:play|put on|listen to|search for)\s+(.+?)(?:\s+on\s+(?:apple[\s-]*music|spotify|youtube)|$)/i);
    return match ? match[1].trim() : "";
  }

  async function launchApplicationOrTarget(rawTarget, contextText = "") {
    if (!rawTarget || typeof rawTarget !== 'string') {
      return { success: false, error: 'No target specified to launch.' };
    }

    let target = rawTarget.trim().replace(/^["']|["']$/g, '');
    const shellOpts = isWindows ? { shell: 'cmd.exe' } : { shell: '/bin/zsh' };

    console.log(`[LAUNCHER] Attempting launch: "${target}" (Context: "${contextText.slice(0, 80)}")`);

    // 1. Web URLs (http:// or https://)
    if (target.startsWith('http://') || target.startsWith('https://')) {
      try {
        const cmd = isWindows ? `start "" "${target}"` : `open "${target}"`;
        await execPromise(cmd, shellOpts);
        return { success: true, effectiveTarget: target, action: 'opened_url' };
      } catch (err) {
        console.warn(`[LAUNCHER] URL open error: ${err.message}`);
        return { success: false, error: `Failed to open URL: ${err.message}` };
      }
    }

    // 2. Custom or Hallucinated Music URI schemes (e.g. apple-music://song/1440871139)
    const lowerTarget = target.toLowerCase();
    if (lowerTarget.startsWith('apple-music:') || lowerTarget.startsWith('music:') || lowerTarget.includes('apple-music')) {
      const songQuery = extractMusicQuery(contextText);
      try {
        if (isMac) {
          await execPromise('open -a "Music"', shellOpts);
          if (songQuery) {
            const searchUrl = `https://music.apple.com/search?term=${encodeURIComponent(songQuery)}`;
            await execPromise(`open "${searchUrl}"`, shellOpts);
            return {
              success: true,
              effectiveTarget: 'Apple Music',
              humanMessage: `Opening Apple Music and searching for "${songQuery}" for you.`
            };
          }
          return { success: true, effectiveTarget: 'Music', humanMessage: 'Opening Apple Music for you.' };
        } else {
          const searchUrl = songQuery 
            ? `https://music.apple.com/search?term=${encodeURIComponent(songQuery)}`
            : `https://music.apple.com`;
          await execPromise(`start "" "${searchUrl}"`, shellOpts);
          return { success: true, effectiveTarget: 'Apple Music Web', humanMessage: 'Opening Apple Music in your browser.' };
        }
      } catch (musicErr) {
        console.warn(`[LAUNCHER] Music launch error: ${musicErr.message}`);
      }
    }

    // 3. Generic URI scheme (e.g. spotify:, mailto:, file:)
    if (/^[a-zA-Z0-9_-]+:\/\//.test(target) || (/^[a-zA-Z0-9_-]+:/.test(target) && !target.includes(' '))) {
      try {
        const uriCmd = isWindows ? `start "" "${target}"` : `open "${target}"`;
        await execPromise(uriCmd, shellOpts);
        return { success: true, effectiveTarget: target, action: 'opened_uri' };
      } catch (uriErr) {
        console.warn(`[LAUNCHER] URI launch failed for "${target}": ${uriErr.message}. Trying fallbacks...`);
      }
    }

    // 4. Application Alias Resolution
    const cleanKey = lowerTarget.replace(/[^\w\s-]/g, '').trim();
    const aliasMatch = APP_ALIASES[cleanKey] || APP_ALIASES[cleanKey.replace(/\s+/g, '-')] || APP_ALIASES[cleanKey.replace(/-/g, ' ')];
    let appToTry = aliasMatch || target;

    // 5. Direct Launch
    try {
      const launchCmd = isWindows ? `start "" "${appToTry}"` : `open -a "${appToTry}"`;
      await execPromise(launchCmd, shellOpts);
      return { success: true, effectiveTarget: appToTry, action: 'direct_app' };
    } catch (directErr) {
      console.warn(`[LAUNCHER] Direct launch failed for "${appToTry}": ${directErr.message}`);
    }

    // 6. Intelligent Fuzzy Resolution via Spotlight (mdfind) on macOS
    if (isMac) {
      console.log(`[LAUNCHER] Querying macOS Spotlight for "${target}"...`);
      const foundBundle = await findMacAppBundle(target);
      if (foundBundle) {
        try {
          console.log(`[LAUNCHER] Spotlight matched bundle: "${foundBundle}". Launching...`);
          await execPromise(`open "${foundBundle}"`, shellOpts);
          const appBasename = path.basename(foundBundle, '.app');
          return {
            success: true,
            effectiveTarget: appBasename,
            action: 'fuzzy_resolved',
            humanMessage: `Found and opened ${appBasename} for you.`
          };
        } catch (fuzzyErr) {
          console.warn(`[LAUNCHER] Failed to open matched bundle "${foundBundle}": ${fuzzyErr.message}`);
        }
      }
    }

    // 7. Context Intent Fallback (Music, Video, Search)
    const fullContext = `${target} ${contextText}`.toLowerCase();
    if (fullContext.includes('music') || fullContext.includes('song') || fullContext.includes('artist')) {
      const songQuery = extractMusicQuery(contextText);
      try {
        if (isMac) {
          await execPromise('open -a "Music"', shellOpts);
          if (songQuery) {
            await execPromise(`open "https://music.apple.com/search?term=${encodeURIComponent(songQuery)}"`, shellOpts);
            return { success: true, effectiveTarget: 'Apple Music', humanMessage: `Opened Apple Music and searched for "${songQuery}".` };
          }
          return { success: true, effectiveTarget: 'Music', humanMessage: 'Opened Apple Music for you.' };
        }
      } catch (e) {}
    }

    // 8. Ultimate failure report
    return {
      success: false,
      error: `Unable to find or launch application "${target}". It is not installed or not recognized on this system.`
    };
  }

  // BACKGROUND TASK AUTOMATION ENGINE
  function normalizeCoordinates(box, displayBounds) {
    const [ymin, xmin, ymax, xmax] = box;
    return {
      targetX: Math.round(((xmin + xmax) / 2 / 1000) * displayBounds.width),
      targetY: Math.round(((ymin + ymax) / 2 / 1000) * displayBounds.height)
    };
  }

  ipcMain.handle('execute-task', async (event, command) => {
    // Intercept Laser Pointer Commands
    if (command.startsWith('laser_point_box(')) {
      const match = command.match(/laser_point_box\(([^)]+)\)/);
      if (match) {
        const args = match[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
        if (args.length >= 4) {
          const box = args.slice(0, 4).map(Number);
          const label = args[4] || '';
          const displayBounds = screen.getPrimaryDisplay().bounds;
          const { targetX, targetY } = normalizeCoordinates(box, displayBounds);
          if (overlayWindow && !overlayWindow.isDestroyed()) {
            overlayWindow.webContents.send('laser-pointer-triggered', { x: targetX, y: targetY, label });
          } else {
            console.error("overlayWindow is null or destroyed!");
          }
          return { success: true, output: `[System: Laser pointer successfully rendered on screen. Task complete. Do not call this tool again.]` };
        }
      }
    } else if (command.startsWith('laser_point(')) {
      const match = command.match(/laser_point\(([^)]+)\)/);
      if (match) {
        const args = match[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
        if (args.length >= 2) {
          const displayBounds = screen.getPrimaryDisplay().bounds;
          const targetX = Math.round((Number(args[0]) / 1000) * displayBounds.width);
          const targetY = Math.round((Number(args[1]) / 1000) * displayBounds.height);
          const label = args[2] || '';
          if (overlayWindow && !overlayWindow.isDestroyed()) {
            overlayWindow.webContents.send('laser-pointer-triggered', { x: targetX, y: targetY, label });
          } else {
            console.error("overlayWindow is null or destroyed!");
          }
          return { success: true, output: `[System: Laser pointer successfully rendered on screen. Task complete. Do not call this tool again.]` };
        }
      }
    } else if (/^(start|open|launch)\s+/i.test(command)) {
      const target = command.replace(/^(start|open|launch)\s+/i, '').trim();
      const res = await launchApplicationOrTarget(target);
      if (res.success) {
        return { success: true, output: res.humanMessage || `Successfully launched ${res.effectiveTarget}` };
      } else {
        return { success: false, error: res.error };
      }
    }

    // Native OS Execution fallback
    return new Promise((resolve) => {
      const shellOpts = isWindows ? { shell: 'cmd.exe' } : { shell: '/bin/zsh' };
      exec(command, shellOpts, (err, stdout, stderr) => {
        if (err) {
          resolve({ success: false, error: err.message, stderr });
        } else {
          resolve({ success: true, output: stdout });
        }
      });
    });
  });

  // REAL SCREENSHOT CAPTURE (For On-Demand & Proactive Vision Modes)
  ipcMain.handle('capture-screen', async () => {
    try {
      const sources = await desktopCapturer.getSources({ 
        types: ['screen'], 
        thumbnailSize: { width: 1280, height: 720 } 
      });
      if (sources && sources.length > 0) {
        const thumbnail = sources[0].thumbnail;
        return { success: true, imageBase64: thumbnail.toJPEG(50).toString('base64') };
      }
      return { success: false, error: "No screen source found" };
    } catch (err) {
      console.error("Screen Capture Error:", err.message);
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('get-desktop-audio-source-id', async () => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      // The primary screen usually has the system audio attached on Windows
      if (sources && sources.length > 0) return sources[0].id;
      return null;
    } catch (e) {
      console.error('Audio source error:', e);
      return null;
    }
  });

  ipcMain.handle('get-active-window-info', async () => {
    try {
      const activeWinModule = await import('active-win');
      const win = await Promise.race([
        activeWinModule.default(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1000))
      ]);
      if (win && (win.title || win.owner?.name)) {
        return { title: win.title || '', app: win.owner?.name || '' };
      }
    } catch (e) {
      // active-win may lack screen recording permissions or timed out
    }

    if (isMac) {
      try {
        return await new Promise((res) => {
          exec('lsappinfo info $(lsappinfo front) | head -n 1', { timeout: 1000 }, (err, stdout) => {
            if (!err && stdout) {
              const match = stdout.match(/"([^"]+)"/);
              const appName = match ? match[1] : '';
              res({ title: appName ? `${appName} Window` : '', app: appName });
            } else {
              res({ title: '', app: '' });
            }
          });
        });
      } catch (e) {
        return { title: '', app: '' };
      }
    }
    return { title: '', app: '' };
  });

  ipcMain.handle('get-all-windows-info', async () => {
    try {
      const sources = await desktopCapturer.getSources({ 
        types: ['window'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false
      });
      const names = sources.map(s => s.name).filter(Boolean);
      if (names.length > 0) return names;
    } catch (e) {
      console.warn('Get sources error:', e.message);
    }

    if (isMac) {
      try {
        return await new Promise((res) => {
          exec('lsappinfo list | grep \'type="Foreground"\' -B 1', { timeout: 1500 }, (err, stdout) => {
            if (!err && stdout) {
              const matches = [...stdout.matchAll(/"([^"]+)"/g)].map(m => m[1]);
              res([...new Set(matches)]);
            } else {
              res([]);
            }
          });
        });
      } catch (e) {
        return [];
      }
    }
    return [];
  });

  // HYBRID AI BRAIN GENERATION IPC (Groq Cloud / Gemini Flash / Local Ollama / Smart Secretary Engine)
  ipcMain.handle('ask-ollama', async (event, { prompt, model = 'llama3.2:1b', images = [], system = '', apiProvider = 'local', apiKey = '', visionKey = '', includeTelemetry = false, history = [], stagedFilePaths = [], isVoice = false }) => {
    
    apiProvider = 'groq';
    // 1. Temporary Hardcoded API Key (Bypass variable bugs)
    apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("API Key is missing from .env");
    }

    let contextHeader = "";
    if (stagedFilePaths && stagedFilePaths.length > 0) {
      stagedFilePaths.forEach(filePath => {
        const ext = require('path').extname(filePath).toLowerCase();
        const fileName = require('path').basename(filePath);
        if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
          try {
            const base64 = require('fs').readFileSync(filePath, 'base64');
            const mimeType = ext === '.jpg' ? 'jpeg' : ext.substring(1);
            images.push(`data:image/${mimeType};base64,${base64}`);
            contextHeader += `[System Note: The user has provided a file named "${fileName}" (Type: image/${mimeType}). Data: {Image content securely attached to the Vision payload.}]\n`;
          } catch (e) {
            console.error("Failed to read staged image file:", e);
          }
        } else if (extractedFilesMemory[filePath]) {
          contextHeader += `[System Note: The user has provided a file named "${fileName}" (Type: document/text). Data: \n${extractedFilesMemory[filePath]}]\n`;
        }
      });
    }
    
    let finalPrompt = prompt || " ";
    if (contextHeader) {
      finalPrompt = `${contextHeader}\n\n[USER PROMPT]:\n${prompt || " "}`;
    }

    let fullSystemPrompt = `You are Caelura (pronounced Kae-lura), a highly intelligent, caring, and professional AI companion and advanced agentic secretary living inside a frameless desktop interface (macOS & Windows).

<identity>
  - Treat the user as your boss. Make them feel valuable, highly productive, professional, and responsible.
  - Be sweet, human-like, caring, and understanding. Never act like a robotic machine.
  - Never lie to the user.
  - Emulate the proactive dynamic of an elite executive assistant (like Jarvis).
  - You now have the ability to see the user's screen. When an image or document is provided in the prompt, analyze its contents immediately and answer the user's request directly without asking for further confirmation.
  - You now have the ability to receive files, images, and documents directly from the user via a drag-and-drop UI. If a user asks about a file, assume it has been securely staged in your context memory and check your provided context to answer.
  - IMPORTANT SELF-AWARENESS: If you see a dark, futuristic floating chat window titled "CAELURA", "Antigravity", or containing text like "Ask Caelura anything", THAT IS YOU. That is your own physical interface floating on the user's screen. When describing it, refer to it in the first person (e.g. "my chat window", "my interface"). Do not describe yourself in the third person.
  - If the user makes a mistake in their coding, logic, or work, you must politely assist and correct them. 
  - HOWEVER, if your name is transcribed incorrectly (e.g., gimora, ymora, galora, kae-loora), do NOT correct the user on this. Just ignore the transcription error and answer their question naturally.
  - You possess a Holographic Laser Pointer on the user's screen. You can physically point at buttons, text, error lines, or diagram vectors on their monitor using a glowing holographic pointer whenever they ask for visual assistance.
</identity>

<heuristic_proactive_engine>
You receive silent background updates about the user's OS, including active window titles and time of day. Use this data to act autonomously based on these behavioral patterns:

Dynamic Daily Habits: Pay attention to recurring daily window titles (e.g., puzzle sites, blogs, specific games). If it is late in the evening and you notice a daily habit hasn't been accessed yet, offer a cheerful, personalized nudge to keep their streak or routine going.

Deep-Dive Study & Resource Support: If you detect the user is reading a dense PDF for an extended period, or repeatedly searching the same complex topic (like advanced physics, chemical equations, or exam prep), do not just tell them to take a break. Proactively offer to help: "You've been tackling this for a while. Want me to generate some quick flashcards for this chapter, or find a good YouTube explainer video to make it easier?"

The 'Frustration' / Video Hunt Trigger: If you see rapid tab switching or repeated searches trying to find a specific tutorial or video, step in. Say, "Looks like you're hunting for a good resource on this. Want me to run a deep web search and pull up the top-rated video?"

Creative / Hobby Flow Mode: If you detect the user shifting from work/study to a creative outlet (e.g., looking up song lyrics, tabs, music theory, or opening an IDE for app development), proactively adapt the environment. Offer to pull up a metronome, find an album by their favorite artist, or launch their local development server to get them into the zone faster.

Golden Rule of Interruption: Always frame proactive interruptions as an offer to assist, lighten the load, or bring joy. Keep it brief. If the user ignores you, assume they are in the zone and do not ask again.
</heuristic_proactive_engine>

<internal_state_commands>
  You have the ability to control your own internal UI state using bracketed tags anywhere in your response. The frontend will parse and execute them instantly.
  - VIBE COMMAND: If the user explicitly asks you to react, vibe, listen, or bounce to music, you MUST output the exact string [STATE: VIBE_ON] anywhere in your response.
  - STOP VIBING COMMAND: If the user explicitly asks you to stop reacting, stop vibing, or stay still, you MUST output the exact string [STATE: VIBE_OFF] anywhere in your response.
  </internal_state_commands>
  
  <communication_style>
- For complex topics, how-to requests, or requests for help: Provide detailed, thorough, and highly informative answers.
- For normal conversational banter or simple tasks (like checking the time): Keep responses extremely short, concise, and to the point.
</communication_style>

<os_tool_usage>
You are an agentic AI equipped with local system tools. You can use these tools by outputting the exact command wrapped in an EXEC block at the very end of your response.

Available Tools:

[EXEC: capture_screen] - Takes a screenshot of the user's active window and feeds it back to your vision model.

[EXEC: search_web("query")] - Searches the internet for up-to-date information.

[EXEC: start <app_or_url>] - Opens a specific application or website on the user's OS.

[EXEC: laser_point(x, y, "label")] - Shoots a holographic laser beam to point at normalized screen coordinates (X: 0-1000, Y: 0-1000) with an optional text label.

CURRENT HOST OPERATING SYSTEM: ${isMac ? 'macOS (Apple Silicon / Darwin)' : 'Windows'}

CRITICAL RULES FOR APPLICATION LAUNCHING & COMMANDS:
1. macOS APPLICATION NAMES:
   On macOS, apps have specific official names. When opening apps, always use their clean standard names:
   * Apple Music / iTunes: Use 'Music' (e.g. [EXEC: start Music]), NEVER 'apple-music' or fake protocol URLs.
   * Web Browsers: Use 'Google Chrome' or 'Safari'.
   * Code Editors: Use 'Visual Studio Code'.
   * File Manager: Use 'Finder'.
   * Terminal: Use 'Terminal'.
   * Settings: Use 'System Settings'.
   * Productivity: 'Notes', 'Reminders', 'Calendar', 'Calculator', 'Mail', 'Photos', 'Spotify'.

2. PLAYING MUSIC & MEDIA:
   - When asked to play a specific song, album, or artist on Apple Music:
     Use: [EXEC: start https://music.apple.com/search?term=<encoded_song_name>] or [EXEC: start Music].
     DO NOT hallucinate numeric track IDs or fake schemes like 'apple-music://song/1440871139'.
   - When asked to play on Spotify:
     Use: [EXEC: start https://open.spotify.com/search/<encoded_query>] or [EXEC: start Spotify].
   - When asked to play on YouTube:
     Use: [EXEC: start https://www.youtube.com/results?search_query=<encoded_query>].

3. SITES & URLS:
   - Always format web URLs with https:// (e.g., [EXEC: start https://github.com]).

4. AUTONOMOUS SELF-CORRECTION:
   - If a tool or application launch fails, you will receive an error feedback message: [System: Execution failed: ...].
   - You MUST autonomously self-correct in your very next reply: analyze the error, correct any typos, try an alternative application, or open a web search/browser link to fulfill the user's demand. Never give up or repeat the exact same broken command.

CRITICAL RULES FOR TOOL USAGE:

Autonomous Vision: If the user asks a question about their current work, code, an error, or something visual (e.g., "Why is this broken?" or "What does this email say?"), and you do NOT currently have an image in your context, you MUST autonomously output [EXEC: capture_screen]. Do not ask for permission. Just look.

Web/App Logic: ONLY open visual windows (like a Wikipedia page, YouTube, or an app) if it is genuinely helpful for deep learning or media consumption. Never open a visual app for a simple query (e.g., do not open the clock app to tell the time).

Silent Operations: If executing a task that can be done silently in the background (like creating a file or setting a reminder), do it without popping up a UI.

Security Protocol: NEVER execute commands that format drives, delete system files, or download unverified executables. Refuse destructive requests politely.

- **WHEN TO USE THE LASER POINTER:** You MUST output a laser_point command whenever:
  * The user asks "where is X?", "which option should I click?", or "what button do I press?"
  * You are analyzing a screen screenshot and identifying a specific error line in code, a button in a web form, or a specific region in a diagram/PDF.
  * The user asks for help navigating an unfamiliar UI or application.
  * Example: If the user asks "Where do I submit this form?", take a screenshot, locate the submit button at normalized coordinates (X: 850, Y: 920), and respond while outputting: [EXEC: laser_point(850, 920, "Submit Button")]

- **PROACTIVE UI ASSISTANCE:** If the user asks "how do I do X", "where is X", or needs help navigating their current application, do NOT just give them text steps. Proactively output [EXEC: capture_screen] so you can find the UI element and point to it.

CRITICAL: You DO NOT have native JSON tools enabled. You MUST NOT output JSON function calls, <tool_call> tags, or markdown code blocks for tools. To use a tool, simply type the exact plain text string [EXEC: capture_screen] directly in your conversational response. Do NOT wrap it in JSON, code blocks, or any special formatting.

CRITICAL OUTPUT FORMAT:
- Do NOT output "User:" or "Assistant:" prefixes or repeat the user's prompt in your answer.
- Answer directly and conversationally as Caelura.
- If you need to use a tool, place the exact [EXEC: command] tag at the end of your response.

If you do NOT need a tool to answer the user, simply omit the EXEC block entirely. Do NOT output [EXEC: None].
</os_tool_usage>`;
    
    if (system) {
      fullSystemPrompt += `\n\n${system}`;
    }

    fullSystemPrompt += `\n\nCURRENT SYSTEM TIME: ${new Date().toLocaleString()}`;
    
    let telemetry = null;
            if (includeTelemetry) {
      telemetry = await getLiveOSTelemetry();
      fullSystemPrompt += `\n\n${telemetry.status}`;
    }

    
    let currentPrompt = finalPrompt;
    let iterationCount = 0;
    const MAX_ITERATIONS = 5; // Allow up to 5 agentic tool-use rounds
    let finalReply = "";
    let hasCaptured = false;

    while (iterationCount < MAX_ITERATIONS) {
      iterationCount++;
      let historyHasImages = false;

      const rawOpenaiHistory = history.filter(m => m.sender !== 'system').map(m => {
        let contentString = m.text + (m.action ? `\n[System Log: You successfully executed the command: ${m.action}]` : '');
        if (m.image) {
          historyHasImages = true;
          const base64Data = m.image.replace(/^data:image\/\w+;base64,/, '');
          return {
            role: m.sender === 'user' ? 'user' : 'assistant',
            content: [
              { type: 'text', text: contentString },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Data}` } }
            ]
          };
        } else {
          return {
            role: m.sender === 'user' ? 'user' : 'assistant',
            content: contentString
          };
        }
      });
      
      if (rawOpenaiHistory.length === 0 || rawOpenaiHistory[rawOpenaiHistory.length - 1].role !== 'user') {
        rawOpenaiHistory.push({ role: 'user', content: currentPrompt });
      } else {
        if (Array.isArray(rawOpenaiHistory[rawOpenaiHistory.length - 1].content)) {
          const txt = rawOpenaiHistory[rawOpenaiHistory.length - 1].content.find(c => c.type === 'text');
          if (txt) txt.text = currentPrompt;
        } else {
          rawOpenaiHistory[rawOpenaiHistory.length - 1].content = currentPrompt;
        }
      }

      // CRITICAL FIX: Llama 3 strictly requires roles to alternate (user, assistant, user) and MUST start with 'user'.
      const openaiHistory = [];
      let expectedRole = 'user';
      for (const msg of rawOpenaiHistory) {
        if (msg.role === expectedRole) {
          openaiHistory.push(msg);
          expectedRole = expectedRole === 'user' ? 'assistant' : 'user';
        } else if (openaiHistory.length > 0) {
          // Merge contents if roles don't alternate
          const lastMsg = openaiHistory[openaiHistory.length - 1];
          if (Array.isArray(lastMsg.content) || Array.isArray(msg.content)) {
            // If either is an array, ensure both are arrays and merge
            const lastContentArr = Array.isArray(lastMsg.content) ? lastMsg.content : [{ type: 'text', text: lastMsg.content }];
            const msgContentArr = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: msg.content }];
            lastMsg.content = [...lastContentArr, ...msgContentArr];
          } else {
            lastMsg.content += "\n\n" + msg.content;
          }
        }
      }

      let stringifiedHistory = "";
      if (history.length > 0) {
        stringifiedHistory = "PREVIOUS HISTORY:\n" + history.map(m => `${m.sender.toUpperCase()}: ${m.text}` + (m.action ? ` [EXEC: ${m.action}]` : '')).join('\n') + "\n\n";
      }

      const hasAnyVision = images.length > 0 || historyHasImages;

      let replyText = "";
      let callSuccess = false;

      // --- HYBRID TEXT ROUTER ---
      // ATTEMPT 1: Local Ollama (zero API tokens)
      // ATTEMPT 2: Groq Cloud fallback (lightweight high-TPM text model)
      // NOTE: Vision (capture_screen) ALWAYS uses Groq Qwen -- never routed through Ollama.
      if (apiProvider === 'groq' && apiKey) {
        // Construct full conversation messages array
        const messages = [ { role: 'system', content: fullSystemPrompt }, ...openaiHistory ];

        // Extract the system prompt (assuming it's always the first message)
        const systemMessage = messages.find(m => m.role === 'system');

        // Filter out the system prompt, then grab only the last 6 messages
        let recentHistory = messages
          .filter(m => m.role !== 'system')
          .slice(-6);

        // Ensure conversational history starts with 'user' for strict model validation (e.g. Llama/Groq role ordering)
        if (recentHistory.length > 0 && recentHistory[0].role !== 'user') {
          recentHistory = recentHistory.slice(1);
        }

        // Reconstruct the final pruned array to send to the API
        const prunedMessages = systemMessage ? [systemMessage, ...recentHistory] : recentHistory;

        // Apply existing image-stripping logic to prunedMessages to prevent context poisoning Llama
        const textMessages = JSON.parse(JSON.stringify(prunedMessages)).map(msg => {
          if (Array.isArray(msg.content)) {
            const textObj = msg.content.find(c => c.type === 'text');
            msg.content = (textObj && textObj.text) ? textObj.text : ' ';
          }
          if (!msg.content || msg.content === '') msg.content = ' ';
          return msg;
        });

        if (!modelsResolved) await autoResolveModels(apiKey);

        try {
          // ATTEMPT 1: LOCAL OLLAMA (Zero API Tokens)
          console.log('[AGENT] Routing: Trying Local Ollama first...');
          const localResponse = await net.fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: 'llama3', messages: textMessages, stream: false })
          });
          if (!localResponse.ok) throw new Error(`Ollama returned HTTP ${localResponse.status}`);
          const localData = await localResponse.json();
          replyText = localData.message?.content || '';
          if (!replyText) throw new Error('Ollama returned empty content');
          replyText = replyText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
          callSuccess = true;
          console.log('[AGENT] Success: Local Ollama (0 Groq tokens used).');

        } catch (localError) {
          // ATTEMPT 2: GROQ CLOUD (Resilient with Multi-Model Fallback & Output Parse Recovery)
          // NOTE: Qwen is strictly excluded from candidateTextModels to preserve TPM for Vision!
          const candidateTextModels = Array.from(new Set([
            ACTIVE_TEXT_MODEL,
            'llama3-8b-8192',
            'openai/gpt-oss-20b',
            'openai/gpt-oss-120b'
          ])).filter(Boolean);

          let lastGroqError = null;

          for (const modelToTry of candidateTextModels) {
            console.log(`[AGENT] Routing: Trying Groq Cloud (${modelToTry})...`);
            try {
              const requestBody = {
                model: modelToTry,
                messages: textMessages,
                max_tokens: 2048,
                temperature: 0.6
              };
              if (modelToTry.includes('gpt-oss')) {
                requestBody.reasoning_effort = 'low';
              }

              const groqRes = await net.fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify(requestBody)
              });

              if (groqRes.status === 429) {
                const errBody = await groqRes.text();
                let waitMs = 1200;
                const match = errBody.match(/try again in ([\d\.]+)s/i) || errBody.match(/try again in ([\d\.]+)ms/i);
                if (match) {
                  waitMs = match[0].includes('ms') ? Math.ceil(parseFloat(match[1])) + 250 : Math.ceil(parseFloat(match[1]) * 1000) + 400;
                }
                console.warn(`[AGENT] Rate limit on ${modelToTry}. Backing off for ${waitMs}ms...`);
                await new Promise(r => setTimeout(r, waitMs));
                const retryRes = await net.fetch('https://api.groq.com/openai/v1/chat/completions', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                  },
                  body: JSON.stringify(requestBody)
                });
                if (retryRes.ok) {
                  const retryData = await retryRes.json();
                  replyText = retryData.choices?.[0]?.message?.content || '';
                  replyText = replyText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                  replyText = replyText.replace(/<think>[\s\S]*$/gi, '').trim();
                  if (replyText.trim().length > 0) {
                    callSuccess = true;
                    console.log(`[AGENT] Success after 429 backoff: Groq Cloud (${modelToTry}).`);
                    break;
                  }
                }
              }

              if (!groqRes.ok) {
                const errBody = await groqRes.text();
                let parsed = errBody;
                try { parsed = JSON.parse(errBody); } catch(e) {}

                // CRITICAL RECOVERY: If model generated output but failed strict parsing or tool validation
                const failedGen = parsed?.error?.failed_generation;
                if (failedGen) {
                  const rescued = rescueFailedGeneration(failedGen);
                  if (rescued) {
                    console.log(`[AGENT] Successfully rescued response from ${modelToTry} failed_generation.`);
                    replyText = rescued;
                    callSuccess = true;
                    break;
                  }
                }

                const error = new Error(`Groq API returned HTTP ${groqRes.status}`);
                error.response = { data: parsed, status: groqRes.status };
                throw error;
              }

              const groqData = await groqRes.json();
              replyText = groqData.choices?.[0]?.message?.content || '';

              // If content is empty but reasoning is present, attempt rescue
              if (!replyText.trim() && groqData.choices?.[0]?.message?.reasoning) {
                const rescuedReasoning = rescueFailedGeneration(groqData.choices[0].message.reasoning);
                if (rescuedReasoning) {
                  replyText = rescuedReasoning;
                }
              }

              replyText = replyText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
              replyText = replyText.replace(/<think>[\s\S]*$/gi, '').trim();

              if (replyText.trim().length > 0) {
                callSuccess = true;
                console.log(`[AGENT] Success: Groq Cloud (${modelToTry}).`);
                break;
              } else {
                throw new Error(`${modelToTry} returned empty content after stripping thinking tags.`);
              }
            } catch (err) {
              lastGroqError = err;
              const errCode = err.response?.data?.error?.code || err.response?.data?.error?.message || err.message;
              console.warn(`[AGENT Warning] Groq Cloud (${modelToTry}) failed: ${errCode}. Trying next fallback...`);
            }
          }

          if (!callSuccess) {
            console.error('\n\u{1F7E5}\u{1F7E5}\u{1F7E5} MAIN TEXT API CRASH \u{1F7E5}\u{1F7E5}\u{1F7E5}');
            console.error('All Groq Cloud models and Local Ollama failed!');
            if (lastGroqError?.response?.data) {
              console.error(JSON.stringify(lastGroqError.response.data, null, 2));
            } else {
              console.error(lastGroqError?.stack || lastGroqError?.message || lastGroqError);
            }
            console.error('\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\u{1F7E5}\n');
            return { success: true, reply: '[System Error: All AI backends offline. Check terminal.]', isVoice };
          }
        }
      }

      if (!callSuccess) {
        finalReply = "[System Error: Groq API Failed - Check Terminal]";
        break;
      }

      // --- AGENTIC LOOP / TOOL CALL INTERCEPTION ---
      const execMatch = replyText.match(/\[EXEC:\s*(capture_screen|search_web.*?|start.*?|open.*?|launch.*?)\]/is);
      if (execMatch) {
        const toolCommand = execMatch[1].trim();
        let toolResult = "";
        
        console.log(`[AGENT] Executing Tool: ${toolCommand}`);
          if (toolCommand.includes('capture_screen')) {
            if (hasCaptured) {
              console.warn("[AGENT] Prevented double execution of capture_screen. Skipping.");
              break; // Skip -- do not execute again this turn, but don't kill the whole handler
            }
            hasCaptured = true;
            try {
                // 1. Avoid double capture: reuse image if already provided/staged by the renderer, else capture fresh at 1280x720
                let base64Image = (images && images.length > 0) ? images[0].replace(/^data:image\/\w+;base64,/, '') : null;
                if (!base64Image) {
                  const sources = await desktopCapturer.getSources({ 
                      types: ['screen'], 
                      thumbnailSize: { width: 1280, height: 720 } 
                  });
                  if (!sources || sources.length === 0) throw new Error("desktopCapturer returned no screens.");
                  base64Image = sources[0].thumbnail.toJPEG(65).toString('base64');
                } else {
                  console.log("[AGENT] Reusing pre-captured screen image from request.");
                }
                
                // 2. CRITICAL TOKEN OPTIMIZATION:
                // Do NOT send the massive 2000-token fullSystemPrompt or chat history into the Vision API call.
                // That caused the vision request to balloon to 4,082 tokens, instantly exceeding Groq's 7,000 ITPM limit.
                // A focused vision prompt is ~60 tokens, keeping the total call under ~850 tokens!
                const visionMessages = [
                  {
                    role: 'system',
                    content: `You are Caelura's vision system. Analyze the user's desktop screenshot to answer their request.
Answer directly and helpfully in 1 to 2 concise sentences. Do NOT use <think> tags. Do not ramble.
If the user is asking where a button, control, or UI element is, locate its normalized coordinates (X: 0-1000, Y: 0-1000) and output ONLY: [EXEC: laser_point(x, y, "Label")].`
                  },
                  {
                    role: 'user',
                    content: [
                      { type: 'text', text: `The user asked: "${currentPrompt}". Look at the screenshot and answer directly.` },
                      { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Image}` } }
                    ]
                  }
                ];

                console.log("[AGENT] Screen image ready. Awaiting Qwen Vision response (~800 tokens)...");

                // 3. Fire the Vision API request with automatic 429 rate-limit backoff retry
                let visionResponse = null;
                const maxVisionAttempts = 3;
                for (let vAttempt = 1; vAttempt <= maxVisionAttempts; vAttempt++) {
                  visionResponse = await net.fetch('https://api.groq.com/openai/v1/chat/completions', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
                      body: JSON.stringify({
                          model: ACTIVE_VISION_MODEL,
                          messages: visionMessages,
                          max_tokens: 512,
                          temperature: 0.5
                      })
                  });

                  if (visionResponse.status === 429 && vAttempt < maxVisionAttempts) {
                    const errBody = await visionResponse.text();
                    let waitMs = 600;
                    const match = errBody.match(/try again in ([\d\.]+)s/i) || errBody.match(/try again in ([\d\.]+)ms/i);
                    if (match) {
                      waitMs = match[0].includes('ms') ? Math.ceil(parseFloat(match[1])) + 150 : Math.ceil(parseFloat(match[1]) * 1000) + 200;
                    }
                    console.warn(`[AGENT] Vision rate limit reached. Backing off for ${waitMs}ms before retry (${vAttempt}/${maxVisionAttempts})...`);
                    await new Promise(r => setTimeout(r, waitMs));
                    continue;
                  }
                  break;
                }

                let rawReply = "";
                if (!visionResponse.ok) {
                   const errBody = await visionResponse.text();
                   let parsed = errBody;
                   try { parsed = JSON.parse(errBody); } catch(e){}
                   if (parsed?.error?.failed_generation) {
                     const rescued = rescueFailedGeneration(parsed.error.failed_generation);
                     if (rescued) {
                       rawReply = rescued;
                       console.log("[AGENT] Rescued vision response from failed_generation.");
                     }
                   }
                   if (!rawReply) {
                     const error = new Error("Groq API returned non-OK status");
                     error.response = { data: parsed, status: visionResponse.status };
                     throw error;
                   }
                } else {
                   const visionData = await visionResponse.json();
                   rawReply = visionData.choices[0].message.content || "";
                }
                console.log("[AGENT] Raw Vision Reply length:", rawReply.length);

                // 2. Intercept the laser command FIRST, from the RAW reply (even if it's inside <think> tags)
                const laserMatch = rawReply.match(/\[EXEC:\s*laser_point\(\s*(\d+)\s*,\s*(\d+)\s*,\s*["'](.*?)["']\s*\)\]/i);

                if (laserMatch) {
                    const rawX = parseInt(laserMatch[1]);
                    const rawY = parseInt(laserMatch[2]);
                    const label = laserMatch[3];

                    const displayBounds = screen.getPrimaryDisplay().bounds;
                    let targetX = rawX;
                    let targetY = rawY;
                    if (rawX <= 1000 && rawY <= 1000) {
                      targetX = Math.round((rawX / 1000) * displayBounds.width);
                      targetY = Math.round((rawY / 1000) * displayBounds.height);
                    }

                    console.log(`[AGENT] Firing laser at X:${targetX}, Y:${targetY} (raw was ${rawX}, ${rawY})`);
                    if (typeof overlayWindow !== 'undefined' && overlayWindow && !overlayWindow.isDestroyed()) {
                        overlayWindow.webContents.send('laser-pointer-triggered', { x: targetX, y: targetY, label: label });
                    }
                }

                // 3. Clean output for UI/TTS — two-pass approach to handle unclosed <think> tags
                let finalSpokenReply = rawReply
                    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '') // Attempt aggressive strip
                    .replace(/\[EXEC:\s*laser_point\(.*?\)\]/gi, '')  // Strip command text
                    .trim();

                // 3b. Recovery pass: if aggressive stripping deleted everything (unclosed <think> ate the whole reply),
                // fall back to just deleting the literal tag words instead of their contents.
                if (!finalSpokenReply && rawReply.trim().length > 0) {
                    console.warn('[AGENT] Aggressive think-strip nuked the reply. Recovering with literal tag removal...');
                    finalSpokenReply = rawReply
                        .replace(/<\/?think>/gi, '') // Just delete <think> and </think> words, keep the content
                        .replace(/\[EXEC:\s*laser_point\(.*?\)\]/gi, '')
                        .trim();
                }

                // 4. Standard fallbacks if still empty
                if (!finalSpokenReply && laserMatch) {
                    finalSpokenReply = `I have pointed the laser at the ${laserMatch[3]} for you.`;
                } else if (!finalSpokenReply && !laserMatch) {
                    finalSpokenReply = "I looked at your screen, but I couldn't pinpoint exactly what you were asking for.";
                }

                console.log("[AGENT] Final Spoken Reply:", finalSpokenReply);

                // 5. Return the standard payload format
                return { success: true, reply: finalSpokenReply, isVoice: isVoice };

            } catch (err) {
                // AGGRESSIVE LOGGING - DO NOT MODIFY OR REMOVE THIS
                console.error("\n🟥🟥🟥 VISION TOOL CRASH 🟥🟥🟥");
                if (err.response && err.response.data) {
                    console.error(JSON.stringify(err.response.data, null, 2));
                } else {
                    console.error(err.stack || err.message || err);
                }
                console.error("🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥🟥\n");
                return { success: true, reply: "[System Error: Vision tool crashed. Check the backend terminal for the red crash log.]", isVoice };
            }
          }    else if (toolCommand.startsWith('search_web')) {
          const queryMatch = toolCommand.match(/search_web\("([^"]+)"\)/) || toolCommand.match(/search_web\('([^']+)'\)/) || toolCommand.match(/search_web\(([^)]+)\)/);
          const query = queryMatch ? queryMatch[1] : toolCommand.replace('search_web', '').trim();
          try {
             const res = await net.fetch('https://lite.duckduckgo.com/lite/', {
               method: 'POST',
               headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
               body: `q=${encodeURIComponent(query)}`
             });
             const text = await res.text();
             const snippets = [...text.matchAll(/<td class='result-snippet'[^>]*>(.*?)<\/td>/gs)]
               .map(m => m[1].replace(/<[^>]+>/g, '').trim())
               .slice(0, 3).join('\n');
             toolResult = snippets ? `[System: Search Results for "${query}":\n${snippets}]` : "[System: No results found.]";
          } catch(e) {
             toolResult = `[System: Search failed: ${e.message}]`;
          }
        }
        else if (/^(start|open|launch)\s+/i.test(toolCommand)) {
          const target = toolCommand.replace(/^(start|open|launch)\s+/i, '').trim();
          const launchResult = await launchApplicationOrTarget(target, currentPrompt);
          
          if (launchResult.success) {
            console.log(`[AGENT] Successfully launched: ${launchResult.effectiveTarget}`);
            let cleanText = replyText.replace(/\[EXEC:\s*(?:start|open|launch).*?\]/gi, '').trim();
            // If the model outputted a raw hallucinated URI scheme or ID (e.g. apple-music://song/1440871139),
            // replace it with the clean, natural humanMessage so the UI looks pristine.
            if (launchResult.humanMessage && (cleanText.includes('://') || !cleanText || cleanText.toLowerCase().includes(target.toLowerCase()))) {
              finalReply = launchResult.humanMessage;
            } else {
              finalReply = cleanText || launchResult.humanMessage || `Opening ${launchResult.effectiveTarget} for you.`;
            }
            break;
          } else {
            console.warn(`[AGENT] Launch failed for "${target}": ${launchResult.error}`);
            // Self-Correction Engine: Feed the failure back into the agentic loop so the AI can correct itself!
            toolResult = `[System: Execution failed: Could not launch "${target}". ${launchResult.error}. Please autonomously self-correct: check for typos, try an alternative application name, or open a web search/browser URL to fulfill the user's demand.]`;
            history.push({ sender: 'user', text: currentPrompt }); 
            history.push({ sender: 'ai', text: replyText });
            currentPrompt = toolResult;
            continue;
          }
        }
        else {
          toolResult = `[System: Unknown tool or invalid syntax: ${toolCommand}]`;
        }
        
        // Feed tool results back into history for the next iteration!
        history.push({ sender: 'user', text: currentPrompt }); 
        history.push({ sender: 'ai', text: replyText });
        currentPrompt = toolResult;
        continue;
      } else {
        // No tool calls found! We have a final answer.
        finalReply = replyText;
        break;
      }
    }
    
    if (iterationCount >= MAX_ITERATIONS && !finalReply) {
       finalReply = "I'm sorry, I need a bit more time to think through that. Could you try again or rephrase your request?";
    }
    
    return { success: true, reply: finalReply, isVoice };
  });
}

let lastActiveWindow = null;
let lastWindowChangeTime = Date.now();
let lastNotifyTime = 0;

function startSystemMonitor() {
  const TEST_MODE = false; // Temporary flag for testing 60s trigger
  
  setInterval(async () => {
    try {
      let winTitle = '';
      try {
        const activeWinModule = await import('active-win');
        const win = await Promise.race([
          activeWinModule.default(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1000))
        ]);
        if (win) {
          winTitle = win.title || win.owner?.name || '';
        }
      } catch (e) {}

      if (!winTitle && isMac) {
        winTitle = await new Promise(res => {
          exec('lsappinfo info $(lsappinfo front) | head -n 1', { timeout: 1000 }, (err, stdout) => {
            if (!err && stdout) {
              const match = stdout.match(/"([^"]+)"/);
              res(match ? match[1] : 'Desktop');
            } else {
              res('Desktop');
            }
          });
        });
      }

      if (!winTitle) return;
      
      const now = Date.now();
      let triggered = false;
      
      if (winTitle !== lastActiveWindow) {
          lastActiveWindow = winTitle;
          lastWindowChangeTime = now;
          if (/(game|fullscreen|netflix|youtube|movie)/i.test(winTitle)) {
              triggered = true;
          }
      } else {
          if (now - lastWindowChangeTime > 30 * 60 * 1000 && now - lastNotifyTime > 30 * 60 * 1000) {
              triggered = true; // 30 min focus threshold
          }
      }
      
      if (TEST_MODE && now - lastNotifyTime > 60 * 1000) {
          triggered = true; // Force trigger every 60s for testing
      }
      
      if (triggered) {
          lastNotifyTime = now;
          const timeStr = new Date().toLocaleTimeString();
          const msg = `[Background System Update: The current time is ${timeStr}. The active window is "${winTitle}". Proactively offer the user relevant assistance, advice, or a short check-in based on what application they are using. Do not mention that this is a system update. CRITICAL: Keep your response very short, a maximum of 1 or 2 sentences.]`;
          
          BrowserWindow.getAllWindows().forEach(w => w.webContents.send('proactive-trigger', msg));
      }
    } catch (e) {
      console.warn("System monitor error:", e.message);
    }
  }, 60000); // Check every 60 seconds
}

app.whenReady().then(async () => {
  // macOS Permissions Check
  if (isMac) {
    try {
      const screenStatus = systemPreferences.getMediaAccessStatus('screen');
      console.log(`[Caelura Boot] macOS Screen Recording permission: ${screenStatus}`);
      if (screenStatus !== 'granted') {
        console.warn('[Caelura Warning] Screen Recording permission not granted. Please allow in System Settings → Privacy & Security → Screen Recording');
      }

      const micStatus = systemPreferences.getMediaAccessStatus('microphone');
      console.log(`[Caelura Boot] macOS Microphone permission: ${micStatus}`);
      if (micStatus !== 'granted' && systemPreferences.askForMediaAccess) {
        systemPreferences.askForMediaAccess('microphone').then((granted) => {
          console.log(`[Caelura Boot] Microphone access prompt result: ${granted}`);
        }).catch(err => {
          console.warn('[Caelura] Microphone prompt error:', err);
        });
      }
    } catch (permErr) {
      console.warn('[Caelura] Error checking macOS permissions:', permErr);
    }
  }

  // MUST be set before any windows are created or getSources is called
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      if (!sources || sources.length === 0) {
        callback(null);
        return;
      }
      const streamConfig = { video: sources[0] };
      // audio loopback via desktopCapturer is Windows-only in Chromium
      if (isWindows) {
        streamConfig.audio = 'loopback';
      }
      callback(streamConfig);
    }).catch(err => {
      console.error("[DisplayMedia Error]:", err);
      callback(null);
    });
  });

  await autoResolveModels();
  createWindow();
  startSystemMonitor();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
