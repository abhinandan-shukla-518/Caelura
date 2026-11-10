# Caelura — Full Project Handoff Document
*For use when onboarding a new AI agent on a new machine. Last updated: October 2026.*

---

## 1. What Is Caelura?

Caelura (pronounced **Kay-lura**) is a personal AI assistant built as an **Electron + React desktop app**. The vision is an always-on, semi-transparent AI companion that lives on the user's screen like a holographic secretary — watching, listening, reacting, and taking actions without being explicitly asked.

**Core Philosophy:**
- She should feel like a **friend, not a tool** — proactive, warm, concise.
- **Privacy is paramount.** All user data stays on-device, encrypted. No third party touches it.
- She should work **across the whole OS** — not just inside her own window.
- She is NOT a simple chatbot. She is an **agentic OS-level assistant**.

---

## 2. The Developer

- **Name:** Akshay
- **Location:** India (now migrating to a MacBook — this is the primary new requirement)
- **Previous machine:** Windows laptop (8GB RAM, no GPU)
- **New machine:** MacBook (assume Apple Silicon)

---

## 3. Original Vision

The user's original pitch: An AI agent always on screen, semi-transparent, always watching, responds without being asked, like a friend or secretary. Can do payments, reply to messages, order food — anything. Turns the device into a robot. Data stays on device with encryption. The AI learns the user and grows with them.

Additional ideas discussed:
- **Storage Box** (future): A physical server sold by Caelura team if product succeeds. Stores data separately, connects to all user devices.
- **Privacy Wall**: No API should have raw access to user data.
- **Screenshots for context**: She takes compressed screenshots to understand the screen, but only sends them to vision AI when needed.
- **Background task execution**: She opens apps, creates files — without popping up a UI.
- **Selective vision**: User can "blind" her so she stops watching.

---

## 4. Project File Structure

```
Caelura/
├── electron/
│   ├── main.cjs          <- The brain. All IPC handlers, AI routing, vision tools.
│   ├── preload.cjs       <- Exposes safe Electron APIs to renderer (window.caelura.*)
├── src/
│   ├── App.jsx           <- Entire React frontend. Chat, voice, settings, sphere, pill mode.
│   ├── App.css / index.css
│   ├── LaserOverlay.jsx  <- Transparent overlay window for laser pointer beam.
│   └── main.jsx
├── .env                  <- Contains GROQ_API_KEY=<key>  (DO NOT COMMIT)
├── package.json
└── vite.config.js
```

---

## 5. Tech Stack

| Layer | Technology |
|---|---|
| App Shell | Electron 43 |
| Frontend | React 19 + Vite 8 |
| Styling | Vanilla CSS (no Tailwind) |
| AI Brain (Text) | Groq Cloud API → qwen/qwen3.8-27b (with gpt-oss-20b/120b fallback & failed_generation rescue) |
| AI Eyes (Vision) | Groq Cloud API → qwen/qwen3.8-27b (multimodal) |
| Speech-to-Text | Groq Whisper API (whisper-large-v3) |
| Text-to-Speech | Neural TTS with regional accent options + local speechSynthesis fallback |
| OS Integration | active-win npm package — reads active window title |
| Screen Capture | Electron desktopCapturer — 1920x1080 @ 75% JPEG quality |
| Encrypted Storage | Node.js crypto (AES-256) — stored locally, never sent to cloud |
| PDF Reading | pdf-parse npm package |
| Env Variables | dotenv — reads from .env file in project root |

---

## 6. Architecture

### Three Windows
1. **mainWindow** — The main Caelura UI (React app, frameless, transparent).
2. **overlayWindow** — Always-on-top transparent fullscreen window for laser pointer visual only.
3. **Three display modes:**
   - Sphere mode — Tiny pulsing sphere in corner. Silent standby.
   - Pill mode — Slightly expanded bar with mic, eye, maximize icons.
   - Normal/Full mode — Full chat window, settings, chat history sidebar.

### The Hybrid Text Router (inside ask-ollama IPC handler)
```
User prompt arrives
  -> ATTEMPT 1: Local Ollama at http://127.0.0.1:11434/api/chat (model: llama3, stream: false)
       - Zero API tokens used
       - If offline or fails: catch error, continue
  -> ATTEMPT 2: Groq Cloud → candidate text models [ACTIVE_TEXT_MODEL, llama3-8b-8192, openai/gpt-oss-20b, openai/gpt-oss-120b]
       - max_tokens: 2048, temperature: 0.6
       - reasoning_effort: 'low' on gpt-oss models
       - rescueFailedGeneration() intercepts output_parse_failed and tool_use_failed errors to rescue intended text and [EXEC: capture_screen] commands
       - Automatic fallback across candidate models if one fails
       - NOTE: Qwen is strictly reserved for Vision to prevent exhausting TPM limits!
  -> If all fail: return error message to UI
```

### The Vision Tool (capture_screen)
When AI outputs [EXEC: capture_screen] in its text reply:
1. desktopCapturer.getSources() → 1920x1080 JPEG 75% quality → base64
2. Second separate API call to Groq using ACTIVE_VISION_MODEL (qwen/qwen3.8-27b)
3. Vision prompt includes the user's original question as context
4. Regex order of operations (CRITICAL — was a major bug):
   - Parse laserMatch from RAW reply FIRST (before stripping think tags)
   - Then strip think blocks for clean UI text
   - Recovery pass: if aggressive stripping nukes entire reply, do literal tag word removal only
   - Fallback if still empty

### Sliding Context Window & Context Poisoning Prevention
Before every text API call:
1. Context Pruning: Only the system prompt (index 0) and the last 6 conversational messages are retained (`recentHistory.slice(-6)`). This prevents context bloat from triggering 429 TPM rate limits.
2. Context Sanitization: All image_url arrays are flattened to their text portions only. This prevents vision-model image_url objects from crashing text models on subsequent turns.

### TTS Flow
- Voice requests: isVoice: true is passed to backend, echoed back in response
- Frontend checks res.isVoice → only calls speakAI() if true
- Text/typed requests: response appears in chat, no auto-TTS

---

## 7. AI Model Configuration (main.cjs)

```javascript
let ACTIVE_VISION_MODEL = 'qwen/qwen3.8-27b';
let ACTIVE_TEXT_MODEL = 'llama3-8b-8192'; // Auto-resolves to highest-TPM active model (e.g. openai/gpt-oss-20b)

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
```

**CRITICAL: gpt-oss-20b tends to use native JSON function calling or output_parse_failed if not managed.**
The system prompt contains strict instructions and the backend features `rescueFailedGeneration` to recover raw tool calls and text from `failed_generation`.

**Groq Model Deprecation History:**
- llama-3.3-70b-versatile — decommissioned
- llama-3.1-8b-instant — decommissioned Aug 16, 2026
- llama3-8b-8192 — decommissioned 2025
- qwen/qwen3.8-27b — currently active (multimodal & text)
- openai/gpt-oss-20b / 120b — active with low reasoning effort

---

## 8. The Agentic Tool System

Plain-text command parsing, NOT native JSON tool calling.

Available Tools:
- [EXEC: capture_screen] — Takes 1080p screenshot, sends to vision model, returns description or fires laser
- [EXEC: laser_point(x, y, "label")] — Fires holographic laser beam on overlay window
- [EXEC: search_web("query")] — Scrapes DuckDuckGo Lite for results
- [EXEC: start <app>] — Opens an application (Windows: start "", Mac: open -a)

Double-execution guard: hasCaptured = false before the tool loop. Second occurrence hits break (not return) and is silently skipped.

---

## 9. Features Currently Working

- UI Modes: Sphere → Pill → Normal → Fullscreen with animated transitions
- Chat with memory: Multi-turn conversation with history passed to API
- Chat history sidebar: Multiple chats, saved locally, renameable
- Voice wake word: "Hey Caelura" activates listening mode
- Voice STT: Groq Whisper API transcribes audio in renderer
- Voice TTS: Neural TTS with regional accent options + local fallback
- TTS isVoice flag: Auto-speak only on voice-initiated queries
- Screen capture (Vision): Captures screen, sends to Qwen for analysis
- Laser pointer: Fires visual beam on overlay window at detected coordinates
- OS app launching: Can open apps like Notepad
- Web search: DuckDuckGo Lite scraping
- Local encrypted vault: AES-256 local storage for preferences/memories
- Active window telemetry: Reads current app title (Windows only — needs macOS fix)
- PDF reading: Can parse and respond to PDF content
- Proactive monitor: Background timer that nudges user after long focus sessions
- Hybrid router: Tries local Ollama first, falls back to Groq Cloud
- Context poisoning prevention: Strips image_url from history before text-model calls
- Think-tag recovery: Two-pass regex that recovers content from unclosed think blocks
- Command Guardian: Safe commands auto-allowed, dangerous ones need confirmation

---

## 10. CRITICAL: macOS Compatibility Fixes Needed

The application is Windows-only in its current form. Fix these for MacBook:

### Fix 1: OS Telemetry in getLiveOSTelemetry() in main.cjs
PROBLEM: Uses 'tasklist /v /fo csv' with { shell: 'cmd.exe' }
FIX:
```javascript
const isWindows = process.platform === 'win32';
if (isWindows) {
  exec('tasklist /v /fo csv', { shell: 'cmd.exe', timeout: 2000 }, callback);
} else {
  exec('ps -A -o comm= | sort -u', { timeout: 2000 }, callback);
}
```

### Fix 2: App Launching & Self-Correction (COMPLETED)
PROBLEM: Naive `open -a "${app}"` failed on macOS for URI schemes (e.g. `apple-music://...`), app aliases (`chrome`, `vscode`, `apple-music`), or typos, and silently failed without self-correcting.
FIX: Implemented `launchApplicationOrTarget()` in `electron/main.cjs`:
- Alias normalization dictionary (`apple-music`/`itunes` -> `Music`, `chrome` -> `Google Chrome`, `vscode` -> `Visual Studio Code`).
- Media query extraction: Automatically routes song/artist playback requests to `Music.app` and search URLs (`https://music.apple.com/search?term=...`).
- Spotlight fuzzy resolution via `mdfind` for installed `.app` bundles when names differ or have typos.
- Agentic feedback loop: Tool execution failures are fed back to Qwen/Ollama as `[System: Execution failed: ...]` so the AI autonomously self-corrects on the next iteration.

### Fix 3: Shell for exec()
PROBLEM: All exec(command, { shell: 'cmd.exe' }) calls fail on macOS
FIX:
```javascript
const shellOpts = process.platform === 'win32'
  ? { shell: 'cmd.exe' }
  : { shell: '/bin/zsh' };
exec(command, shellOpts, callback);
```

### Fix 4: macOS Screen Recording Permission
PROBLEM: macOS requires explicit Screen Recording permission or desktopCapturer returns empty array silently
FIX: Add to app.whenReady():
```javascript
if (process.platform === 'darwin') {
  const { systemPreferences } = require('electron');
  const status = systemPreferences.getMediaAccessStatus('screen');
  if (status !== 'granted') {
    console.warn('[Caelura] Screen Recording permission not granted. Grant it in System Settings → Privacy & Security → Screen Recording');
  }
}
```

### Fix 5: Retina Display / Laser Coordinates
PROBLEM: macOS Retina displays have 2x pixel density. Laser coordinates from Qwen (which sees a 1920x1080 image) will be halved vs actual screen pixels.
FIX: When firing the laser, multiply coordinates by screen.getPrimaryDisplay().scaleFactor

### Fix 7: WebRTC Echo Cancellation & Mid-Sentence Interruption (Barge-In) (COMPLETED)
PROBLEM: On macOS, `getUserMedia({ audio: true })` delivers raw CoreAudio without DSP. Caelura's TTS output from MacBook speakers caused an audio feedback loop. A crude software mute (`isSpeakingRef.current`) was added which stopped feedback but completely broke the ability to interrupt Caelura mid-sentence (barge-in), which worked natively on Windows.
FIX:
1. Pass full WebRTC audio constraints:
   ```javascript
   navigator.mediaDevices.getUserMedia({
     audio: {
       echoCancellation: true,   // Cancels Caelura's speaker output from mic feed
       noiseSuppression: true,   // Filters ambient room noise
       autoGainControl: true     // Automatically levels whisper vs loud speech
     }
   });
   ```
2. Implemented `stopSpeaking()` to cleanly abort TTS and reset audio states.
3. Removed the blunt software mute in `processor.onaudioprocess`. When user speech is detected above `interruptThreshold` while Caelura is speaking, `stopSpeaking()` immediately cuts off her voice mid-sentence and smoothly captures the user's interruption into the audio buffer.

### Fix 8: Audio Device Hot-Swapping & False-Wake Elimination (COMPLETED)
PROBLEM:
1. False wakes: Wake-words array contained generic words (`hello`, `listen`, `camera`, `color`, `taylor`, `hey k`). Any room chatter or TV audio woke Caelura 3-4 times in a row. Additionally, toggling sleep verbally announced "Entering silent standby mode", which triggered another immediate wake-up loop.
2. Silent mic death on unplugging earphones: Unplugging headphones caused CoreAudio to switch devices. Chromium's `MediaStreamTrack` ended and `AudioContext` suspended, silently killing the mic pipeline.
3. Laptop speaker interruption failure: High `interruptThreshold` (0.024) blocked speech because WebRTC AEC attenuated the mic during laptop speaker playback.
FIX:
1. Replaced fuzzy substring array with strict word-boundary regex (`WAKE_REGEX`) covering only intentional phonetic variants of "Caelura" and "wake up".
2. Made sleep mode completely silent (no audio output to loop back).
3. Added `navigator.mediaDevices.ondevicechange`, track `onended`, and `audioContext.onstatechange` auto-recovery listeners so unplugging/plugging headphones seamlessly reconnects the active mic.
4. Calibrated `interruptThreshold` to `Math.max(baselineNoise + 0.006, 0.015)` for MacBook built-in speakers under AEC.
5. Added `speechSynthesis.resume()` after `.cancel()` to prevent Chromium macOS speech queue freeze.

---

## 11. Known Remaining Bugs / To-Do

| Priority | Issue |
|---|---|
| HIGH | macOS cross-platform port (Section 10 above) |
| HIGH | Owner Voice Recognition & Per-Wake Adaptive Noise Gate (Section 14) |
| HIGH | Continuous Circular Audio Ring Buffer (Onset Clipping Prevention) |
| HIGH | openai/gpt-oss-20b model may deprecate — check https://console.groq.com/docs/deprecations |
| MED | Groq Whisper STT hits CORS in renderer — should be proxied through main process via IPC |
| MED | active-win may not work on Apple Silicon |
| LOW | TTS accent still sounds robotic — investigate ElevenLabs free tier |
| LOW | Retina display laser coordinate offset (see Fix 5 above) |

---

## 12. Environment Setup (New MacBook)

```bash
# 1. Install Node.js v20+
brew install node

# 2. Navigate to project
cd /path/to/Caelura

# 3. Install dependencies
npm install

# 4. Create .env file in Caelura root
echo "GROQ_API_KEY=your_key_here" > .env

# 5. Grant macOS permissions (do this BEFORE running)
#    - System Settings → Privacy & Security → Microphone → allow Terminal/Electron
#    - System Settings → Privacy & Security → Screen Recording → allow Electron
#    - System Settings → Privacy & Security → Accessibility → allow Electron

# 6. Run
npm run dev
```

Groq API key: https://console.groq.com/keys (free account)

---

## 13. System Prompt Philosophy

Caelura's AI persona is built into fullSystemPrompt inside main.cjs. Key traits:
- Warm, concise, secretary-like
- Proactive — if user asks "how do I do X?", she captures screen and points at it
- Short replies for voice, longer only when user clearly needs more detail
- Never announces going to sleep — just goes quietly
- Never executes destructive commands
- Uses plain text [EXEC: ...] commands, never JSON function calls
- Has access to: OS telemetry, web search, screen capture, laser pointer, app launching

---

## 14. Roadmap

Phase 1 — Core (DONE):
- Electron shell + transparent overlay
- Sphere/Pill/Normal UI modes
- Chat with Groq API + memory
- Voice wakeword + STT (Groq Whisper)
- TTS with neural voice options
- Local vault encryption
- Screen capture + Vision model
- Laser pointer overlay
- Chat history with local storage

Phase 2 — Intelligence & Voice Architecture (IN PROGRESS):
- [x] Context poisoning prevention
- [x] Think-tag recovery
- [x] isVoice TTS flag
- [x] Hybrid Ollama→Groq router
- [x] macOS application launching & self-correction loop (COMPLETED)
- [x] WebRTC Echo Cancellation & Mid-Sentence Interruption (Barge-In) (COMPLETED)
- [ ] Continuous Circular Audio Ring Buffer (Onset Clipping Prevention)
  - Replace threshold cold-start with a ~500ms continuous circular FIFO audio buffer
  - Prevents clipping the first phonemes ("Hey", "Kae-") of wake commands
- [ ] Owner Voice Recognition (Voice Biometrics / Speaker Verification)
  - Offline, 100% private speaker identification (ECAPA-TDNN ONNX)
  - One-time enrollment: Owner speaks 2-3 sample phrases to extract 192-float voiceprint embedding into local encrypted `vault.json`
  - Immediate deletion of raw audio sample; zero external server transmission
  - Wake command verified against owner voiceprint (cosine similarity >= 0.78)
- [ ] Adaptive Per-Wake-Up Dynamic Noise Gate
  - On every verified wake utterance ("Hey Caelura"), measure the exact volume ($V_{\text{wake}}$) at user's current distance/environment
  - Set active conversation noise gate to $70\% - 80\%$ of $V_{\text{wake}}$
  - Automatically filters out room hum, keyboard typing, fans, and distant chatter below that level
  - Resets on standby; recalibrates dynamically on every single wake interaction
- [ ] Streaming responses (show text as it generates)
- [ ] Background task queue
- [ ] Calendar/reminder integration
- [ ] Clipboard awareness

Phase 3 — Business (Future):
- App store installer packaging
- User accounts + sync
- Storage Box hardware product
- Plugin marketplace

---

## 15. Key Decisions & Reminders for the New Agent

1. No local AI models — Ollama/LLaVa failed on 8GB RAM. All AI is Groq cloud.
2. No third-party data exposure — Chat history and vault never leave device. Only window title + user queries go to Groq.
3. Plain-text tool syntax — The [EXEC: ...] pattern is intentional. Do NOT use native JSON tool_choice arrays.
4. Groq models deprecate fast — Always check https://console.groq.com/docs/deprecations before hardcoding model names.
5. Vision always uses Qwen — capture_screen has its own isolated API call. Never route through Ollama.
6. This is a real product vision — Treat it like a startup's production codebase, not a demo.

working on new features