const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

let mainWindow;

// Master Key for Caelura Local AES-256 Vault Simulation (Zero Third-Party Cloud Access)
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

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  
  mainWindow = new BrowserWindow({
    width: 440,
    height: 720,
    x: width - 460,
    y: height - 750,
    minWidth: 360,
    minHeight: 520,
    frame: false,             // Frameless for futuristic OS overlay
    transparent: true,        // Semi-transparent glassmorphism!
    alwaysOnTop: true,        // Always watching and ready like a friend/secretary
    hasShadow: false,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  // In development, wait-on starts localhost:5173 before Electron launches
  mainWindow.loadURL('http://localhost:5173');

  // Window management IPC
  ipcMain.on('window-minimize', () => mainWindow.minimize());
  ipcMain.on('window-close', () => app.quit());
  ipcMain.on('window-toggle-ontop', (event, flag) => {
    mainWindow.setAlwaysOnTop(flag);
  });
  
  // Simulate intelligent screen monitoring without third-party cloud API
  ipcMain.handle('get-screen-context', async () => {
    const liveContexts = [
      { 
        app: 'Visual Studio Code', 
        title: 'App.js - VocalMatch (Line 4196)', 
        status: 'Active coding session. Audio buffer processing detected.',
        aiSuggestion: 'I noticed you have been debugging audio sync for 45 minutes. Should I run a local memory profiler and order your favorite coffee?'
      },
      { 
        app: 'Google Chrome', 
        title: 'Checkout - Amazon.com: Sony WH-1000XM5 Noise Canceling Headphones', 
        status: 'E-commerce checkout detected ($398.00).',
        aiSuggestion: 'I found a verified 15% discount code (AUDIO2026) in our local savings cache. Would you like me to auto-apply it and complete the payment using your encrypted card?'
      },
      { 
        app: 'Zoom Workplace', 
        title: 'Weekly Engineering Sprint Sync', 
        status: 'Active video call. Mute status: UNMUTED.',
        aiSuggestion: 'Meeting is discussing Q3 roadmap. I am silently taking encrypted action-item notes in your local vault. Should I draft the follow-up email to Sarah?'
      },
      { 
        app: 'Windows Terminal', 
        title: 'npm start --c (running 56h 10m)', 
        status: 'Long-running background dev process detected.',
        aiSuggestion: 'Your Node dev server has been running for over 56 hours and is consuming 1.4 GB RAM. Would you like me to gracefully restart it to free up system memory?'
      }
    ];
    return liveContexts[Math.floor(Math.random() * liveContexts.length)];
  });

  // Local Encrypted Vault IPC (Zero Third-Party Cloud Access)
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
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
