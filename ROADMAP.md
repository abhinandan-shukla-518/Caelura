# 🌌 CAELURA: The Proactive AI Companion & Local-First OS Robot
**Master Roadmap & Architecture Specification (2026–2027)**

> *"A personal assistant and companion that is always on your screen, semi-transparent, observing your digital life, giving proactive ideas, and automating tasks—all while keeping 100% of your data encrypted locally on your device."*

---

## 💎 1. Core Philosophy & The "Girlfriend / Secretary" UX Paradigm
Caelura is designed to feel like a living digital companion—loyal, attentive, highly capable, and deeply respectful of user privacy and screen real estate. Unlike traditional clunky chatbots that demand attention, Caelura operates on ambient intelligence:

* **Non-Intrusive Presence**: She lives quietly in the corner of your screen as a dim glowing holographic sphere.
* **Proactive & Anticipatory**: She watches your workflow (coding, shopping, browsing, emailing) and offers timely suggestions without waiting to be asked.
* **Instant Privacy Control**: A single click on her Eye icon instantly "blinds" her vision, guaranteeing zero observation during banking, password entry, or private moments.
* **The "Fresher AI" Personality Evolution**: Every instance of Caelura starts fresh and learns your unique speech patterns, daily schedule, emotional tone, and preferences over time. Your Caelura becomes uniquely yours.

---

## 📐 2. The 3-Tier UI/UX Architecture (Implemented ✅)
To prevent blocking the user's workspace, Caelura uses a sleek, morphing 3-tier window system:

```
Tier 1 (Idle Sphere)  ---> [Click Sphere]  ---> Tier 2 (Action Pill Bar)
Tier 2 (Action Pill)  ---> [Click Cross ❌] ---> Tier 1 (Idle Sphere)
Tier 2 (Action Pill)  ---> [Click Maximize 🗖] -> Tier 3 (Workstation Window)
Tier 3 (Workstation)  ---> [Click Minimize 🗕] -> Tier 1 (Idle Sphere)
```

1. **Tier 1: Idle Sphere Mode (`sphere`)**: 50x50px dim sphere in bottom right, 35% opacity when idle, breathing softly.
2. **Tier 2: Action Pill Bar (`pill`)**: 240x56px glass capsule with Cross button to collapse, Mic mute/unmute, Eye blind/unblind for instant privacy, and Maximize to expand.
3. **Tier 3: Companion Workstation Window (`normal`)**: 440x680px glassmorphic window with proactive ideas, conversation feed, and AES-256 local vault drawer.

---

## 🗺️ 3. Master Development Roadmap

### Phase 1: Foundation & Ambient UI (Current Status: Completed ✅)
- [x] **Frameless Glassmorphic Overlay**: Electron + Vite + React desktop overlay with custom opacity slider.
- [x] **3-Tier Window Architecture**: Morphing transitions between Idle Sphere, Action Pill Bar, and Workstation Window.
- [x] **Instant Vision Blind (Privacy Eye Toggle)**: One-click toggle to pause screen observation and grayscale the holographic orb.
- [x] **Local AES-256 Memory Vault Simulator**: Encrypted disk storage (`caelura_vault.json`) using Node Crypto (`scrypt` + `aes-256-cbc`).
- [x] **Rolling Storage Cache Controls**: UI selection for 3, 7, and 30-day auto-expiry of stored screen observations to save SSD space and RAM.

---

### Phase 2: True OS Awareness & Voice Engine (Next Up 🚀)
- [ ] **Electron Microphone & Media Permission Handlers**: Explicitly grant Chromium media permissions in `main.cjs` so Web Speech API / microphone capture operates seamlessly without Windows silent-denials.
- [ ] **Live Audio Visualizer**: Connect the microphone audio stream to Web Audio API analyzer nodes so the Idle Sphere's glowing rings dynamically pulse to the frequencies of your voice in real time.
- [ ] **Native Windows Screen OCR & Window Title Hooks**: Integrate `active-win` or Windows UI Automation APIs to detect the *exact* currently active desktop application and window title in real-time.
- [ ] **Local-First LLM / NPU Integration**: Connect Caelura's reasoning engine to local models (e.g., Llama 3 / Mistral via `Ollama` or Windows DirectML / NPU acceleration). Ensure zero telemetry!

---

### Phase 3: Autonomous Desktop Actions ("Robot Mode") 🤖
- [ ] **OS Macro & Execution Engine**: Implement safe, user-approved computer control using tools like `robotjs` or `nut.js` (mouse clicking, keyboard typing, window navigation).
- [ ] **Real-Life Task Automations**:
  - **Email & Messaging**: Draft and send replies in Outlook, Slack, or Discord based on screen context.
  - **Food Ordering & Checkout**: Navigate delivery apps, select user favorites from local memory, and prepare checkout carts for user one-click confirmation.
  - **Payment & Invoice Assistant**: Auto-fill payment details securely from the AES-256 vault when checkout screens are detected.

---

### Phase 4: Personality Evolution ("The Fresher AI") 🧬
- [ ] **Dynamic Emotional Profiling**: Track user interaction frequency, response speed, and time of day in the SQLite local vault. Adjust Caelura's tone (formal secretary vs. casual companion vs. energetic motivator) dynamically.
- [ ] **Long-Term Relationship & Empathy Memory**: Store key milestones, project deadlines, and personal preferences in a local semantic graph. Proactively remind users to take breaks, drink water, or celebrate milestones!

---

### Phase 5: The "Server Box" Hardware & Sync Ecosystem 📦💰
- [ ] **The Physical Personal AI Server Hub**: Design a plug-and-play home hardware appliance (e.g., custom mini-PC / ARM NPU box with a 2TB or 4TB NVMe SSD) sold directly to privacy-conscious users.
- [ ] **Zero-Knowledge Wi-Fi Sync**: Allow Caelura on laptops, desktops, and mobile phones to sync encrypted memory vaults locally over home Wi-Fi or WireGuard VPN directly to the user's personal Server Box. Eliminates cloud storage costs while providing unlimited local memory!
