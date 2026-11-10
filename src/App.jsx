import React, { useState, useEffect, useRef } from 'react';
import { 
  Sparkles, Zap, Lock, RefreshCw, Send, Settings, Aperture,
  Pin, PinOff, Minimize2, Maximize2, X, Eye, EyeOff,
  ShieldCheck, HardDrive, CheckCircle2, Sliders, Mic, MicOff, Volume2, Activity, AlertTriangle, Radio, Globe, 
  Laptop, Moon, Sun, Menu, Plus, MessageSquare, Trash2, Edit2, Folder, FileUp, File
} from 'lucide-react';

const encodeWAV = (samples, sampleRate = 16000) => {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (view, offset, string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    let s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    offset += 2;
  }
  return new Blob([view], { type: 'audio/wav' });
};

// WebRTC Digital Signal Processing Constraints for macOS/Windows
// Enables hardware/Chromium Acoustic Echo Cancellation & Noise Suppression
// autoGainControl is explicitly FALSE to prevent gain spiking in quiet rooms and causing false wakes
const AUDIO_CONSTRAINTS = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: false // CRITICAL: Prevents gain spiking and false wake-ups
  },
  video: false
};

export default function App() {
  const [windowMode, setWindowMode] = useState('normal'); // 'sphere' (Tier 1), 'pill' (Tier 2), 'normal' (Tier 3), 'fullscreen'
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [bgOpacity, setBgOpacity] = useState(0.82);
  const [showOpacitySlider, setShowOpacitySlider] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [currentChatId, setCurrentChatId] = useState(`chat_${Date.now()}`);
  const [chatHistoryList, setChatHistoryList] = useState({});
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  
  const [isListening, setIsListening] = useState(true); // Mic hardware ON by default
  const [isAwake, setIsAwake] = useState(false);        // FALSE = Silent Standby (No green ring when typing!). TRUE = Active Conversation!
  const [isBlinded, setIsBlinded] = useState(false);    // Eye toggle for instant privacy
  const isBlindedRef = useRef(false);
  const [codewordPulse, setCodewordPulse] = useState(false);

  // Live Audio & Voice Diagnostics (Web Audio API)
  const [micLevel, setMicLevel] = useState(0); // 0 to 100
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [micStatusText, setMicStatusText] = useState('Initializing Microphone...');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micError, setMicError] = useState(null);
  
  // VOICE STUDIO: Cloud Neural Voices (Distinct Regional Accents!) vs Local System Voices
  const [voiceEngine, setVoiceEngine] = useState(localStorage.getItem('caelura_voiceengine') || 'local'); // 'neural' or 'local'
  const [neuralVoiceName, setNeuralVoiceName] = useState(localStorage.getItem('caelura_neuralvoice') || 'en-GB-SoniaNeural');
  const [availableVoices, setAvailableVoices] = useState([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState(localStorage.getItem('caelura_voice') || '');
  const [voicePitch, setVoicePitch] = useState(1.2); 
  const [voiceRate, setVoiceRate] = useState(1.05);   

  const audioContextRef = useRef(null);        // Analyzer context (visual level meter)
  const analyserRef = useRef(null);
  const transcriptionContextRef = useRef(null); // Whisper pipeline context (NEVER killed by stopAllAudio!)
  const transcriptionStreamRef = useRef(null);  // Whisper pipeline mic stream
  const isTranscribingRef = useRef(false);       // Concurrency lock: prevents overlapping Whisper API calls
  const hasMountedRef = useRef(false);           // Guard: prevents isListening effect from double-init on mount
  const systemAudioContextRef = useRef(null);
  const systemAnalyserRef = useRef(null);
  const musicGateRef = useRef(false);
  const vibeOverrideRef = useRef(null);
  const streamRef = useRef(null);
  const animFrameRef = useRef(null);
  const recognitionRef = useRef(null);
  const neuralAudioRef = useRef(null);
  const speakSessionIdRef = useRef(0);
  const currentSpeakResolveRef = useRef(null);
  const isSpeakingRef = useRef(false);
  const speechCooldownUntilRef = useRef(0);
  const standbyTimerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const pendingDropTimerRef = useRef(null);
  const isWaitingForDropCommandRef = useRef(false);
  const synthKeepAliveRef = useRef(null); // macOS speechSynthesis keep-alive timer
  const speechWatchdogRef = useRef(null);      // Watchdog: ensures microphone is never stuck muted
  const transcriptionWatchdogRef = useRef(null); // Watchdog: ensures transcription lock is never stuck
  const [screenContext, setScreenContext] = useState({
    app: 'Visual Studio Code',
    title: 'App.jsx — Caelura AI Companion',
    status: 'Active editing session in D:\\Caelura.',
    aiSuggestion: 'I have enabled Wake-Word Standby Mode! While I am in Standby (💤), typing on your keyboard will NEVER trigger my green ring. Say "Hey Caelura" or "Kae-lura" to wake me up!',
    actionLabel: 'Organize Code Tabs & Optimize Memory'
  });

  const [vaultData, setVaultData] = useState({});
  const [actionFeedback, setActionFeedback] = useState(null);
  const [chatInput, setChatInput] = useState('');
  const [chatLog, setChatLog] = useState([]);
  const chatLogRef = useRef([]);

  // Sync chatLog to ref to avoid stale closures in Web Worker / Audio callbacks, and autoscroll to newest chat
  useEffect(() => {
    chatLogRef.current = chatLog;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog]);
  const [cacheDays, setCacheDays] = useState(7);
  const [isScanning, setIsScanning] = useState(false);
  const [showStagingArea, setShowStagingArea] = useState(false);
  const [stagedFiles, setStagedFiles] = useState([]);
  const stagedFilesRef = useRef([]);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const isParsingFilesRef = useRef(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isConsuming, setIsConsuming] = useState(false);
  const [ghostFiles, setGhostFiles] = useState([]);

  useEffect(() => {
    stagedFilesRef.current = stagedFiles;
  }, [stagedFiles]);

  // CLOUD AI ENGINE SETTINGS
  const [apiProvider, setApiProvider] = useState(localStorage.getItem('caelura_provider') || 'local');
  const [apiKey, setApiKey] = useState(localStorage.getItem('caelura_apikey') || '');
  const [visionKey, setVisionKey] = useState(localStorage.getItem('caelura_visionkey') || '');

  useEffect(() => {
    // Only run these once on mount
    loadVault();
    startAudioAnalyzer();
    initSpeechRecognition(); // Start the Whisper transcription pipeline
    initVoices();
    handleScanScreen();
    hasMountedRef.current = true; // Mark as mounted so isListening effect can react safely

    const telemetryInterval = setInterval(() => {
      if (!isBlinded && window.caelura) {
        window.caelura.getScreenContext().then(newContext => {
          if (newContext) setScreenContext(newContext);
        }).catch(() => {});
      }
    }, 4000);

    if (window.speechSynthesis && window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = initVoices;
    }

    const handleDeviceChange = () => {
      console.log('[Caelura Mic] Audio device change detected (headphones plugged/unplugged). Refreshing mic streams...');
      if (isListeningRef.current) {
        startAudioAnalyzer();
        stopTranscriptionPipeline();
        initSpeechRecognition();
      }
    };
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    }

    window.addEventListener('beforeunload', stopAllAudio);

    return () => {
      clearInterval(telemetryInterval);
      if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
        navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      }
      window.removeEventListener('beforeunload', stopAllAudio);
      stopAllAudio();
      stopTranscriptionPipeline();
    };
  }, []); // Empty dependency array ensures this runs strictly ONCE on mount

  useEffect(() => {
    // Timer is managed manually to avoid falling asleep while generating/speaking
    return () => {
      if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
    };
  }, []);

  const initVoices = () => {
    if (!window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices();
    setAvailableVoices(voices);
    
    if (!selectedVoiceName && voices.length > 0) {
      const best = voices.find(v => 
        (v.name.includes('Natural') && (v.name.includes('Jenny') || v.name.includes('Aria') || v.name.includes('Sonia') || v.name.includes('Natasha') || v.name.includes('Neerja'))) ||
        v.name.includes('Google US English') ||
        v.name.includes('Google UK English Female') ||
        v.name.includes('Zira') ||
        v.name.includes('Heera') ||
        v.name.includes('Neerja') ||
        v.name.includes('Kalpana') ||
        v.name.includes('Hazel') ||
        v.name.includes('Susan') ||
        v.name.includes('Female')
      ) || voices[0];
      if (best) setSelectedVoiceName(best.name);
    }
  };

  // Stop ONLY the Whisper transcription pipeline (separate from the visual analyser)
  const stopTranscriptionPipeline = () => {
    if (processorRef.current) {
      try { processorRef.current.disconnect(); } catch(e){}
      processorRef.current = null;
    }
    if (transcriptionStreamRef.current) {
      transcriptionStreamRef.current.getTracks().forEach(t => t.stop());
      transcriptionStreamRef.current = null;
    }
    if (transcriptionContextRef.current && transcriptionContextRef.current.state !== 'closed') {
      try { transcriptionContextRef.current.close(); } catch(e){}
      transcriptionContextRef.current = null;
    }
  };

  // macOS Chromium fix: speechSynthesis pauses after ~15s of silence.
  // This keep-alive ping prevents the premature pause that cuts off mid-word.
  const startSynthKeepAlive = () => {
    if (synthKeepAliveRef.current) clearInterval(synthKeepAliveRef.current);
    synthKeepAliveRef.current = setInterval(() => {
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.pause();
        window.speechSynthesis.resume();
      }
    }, 10000); // Every 10s while speaking
  };

  const stopSynthKeepAlive = () => {
    if (synthKeepAliveRef.current) {
      clearInterval(synthKeepAliveRef.current);
      synthKeepAliveRef.current = null;
    }
  };

  // INSTANT SPEECH CANCELLATION & MID-SENTENCE INTERRUPTION (BARGE-IN)
  const stopSpeaking = () => {
    if (speechWatchdogRef.current) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    stopSynthKeepAlive();
    if (window.speechSynthesis) {
      try { 
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume(); // Fixes Chromium macOS speech queue freeze!
      } catch(e){}
    }
    // CRITICAL: Immediately reset isSpeakingRef & React state synchronously right after .cancel()!
    // Do NOT rely exclusively on utterance.onend as Chromium silently drops onend when canceled.
    isSpeakingRef.current = false;
    setIsSpeaking(false);
    window._caeluraCurrentUtterance = null;
    if (neuralAudioRef.current) {
      try {
        neuralAudioRef.current.pause();
        neuralAudioRef.current.currentTime = 0;
      } catch(e){}
      neuralAudioRef.current = null;
    }
    isSpeakingRef.current = false;
    speechCooldownUntilRef.current = 0;
    if (currentSpeakResolveRef.current) {
      currentSpeakResolveRef.current();
      currentSpeakResolveRef.current = null;
    }
  };

  // COMPLETE CLEANUP OF VISUAL ANALYSER + TTS ON MUTE OR UNMOUNT
  // NOTE: Does NOT touch the Whisper transcription pipeline!
  const stopAllAudio = () => {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try { audioContextRef.current.close(); } catch(e){}
      audioContextRef.current = null;
    }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch(e){}
      recognitionRef.current = null;
    }
    stopSpeaking();
  };

  // 1. LIVE WEB AUDIO ANALYZER (HOLY GRAIL: Green ring ONLY appears if she is AWAKE!)
  const startAudioAnalyzer = async () => {
    stopAllAudio();

    if (!isListening) {
      setMicLevel(0);
      setIsVoiceActive(false);
      setMicStatusText('Microphone Muted (Hardware Released)');
      return;
    }

    try {
      setMicStatusText(isAwake ? '🟢 Active Listening & Ready for Commands' : '💤 Silent Standby (Listening for "Hey Caelura")');
      const stream = await navigator.mediaDevices.getUserMedia(AUDIO_CONSTRAINTS);
      streamRef.current = stream;
      
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = audioCtx.createAnalyser();
      const source = audioCtx.createMediaStreamSource(stream);
      
      analyser.fftSize = 256;
      source.connect(analyser);
      
      audioContextRef.current = audioCtx;
      analyserRef.current = analyser;
      setMicError(null);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const updateLevel = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const average = sum / bufferLength;
        const normalized = Math.min(100, Math.round((average / 128) * 100));
        
        setMicLevel(normalized);
        
        // Green ring lights up when USER is speaking (WebRTC AEC cancels Caelura's speaker audio)
        const isUserSpeaking = normalized > 12 && (!isSpeakingRef.current || normalized > 22);
        setIsVoiceActive(isUserSpeaking && isAwakeRef.current);

        animFrameRef.current = requestAnimationFrame(updateLevel);
      };

      updateLevel();
    } catch (err) {
      console.error("Mic Access Error:", err);
      setMicError(`Microphone Error: ${err.message || 'Permission Denied'}. Check System Settings -> Privacy & Security -> Microphone.`);
      setMicStatusText('⚠️ Microphone Permission Denied');
    }
  };

  // HELPER: INTELLIGENT LOCAL REPLY ENGINE (Rich responses while neural models download or when offline)
  const getSmartReply = (userText) => {
    return "[System Error: Groq API Failed - Check Terminal]";
  };

  // HELPER: SUMMARIZER ENGINE
  const summarizeChat = async (id, messages) => {
    if (!messages || messages.length < 2) return;
    const stringifiedLog = messages.map(m => `${m.sender.toUpperCase()}: ${m.text}`).join('\n');
    const prompt = `Read the following chat log and provide a highly compressed 1-sentence summary of the conversation's topic and what was discussed. Do NOT include any filler text. Just the 1 sentence summary.\n\n${stringifiedLog}`;
    try {
      const res = await window.caelura.askOllama(prompt, {
        model: 'llama3.2:1b',
        apiProvider: 'local', // Forced Local to preserve Cloud API rate limits
        apiKey: '',
        system: "You are a professional summarization AI. Output nothing but the 1 sentence summary.",
        includeTelemetry: false,
        history: []
      });
      if (res.success && res.reply) {
        const summary = res.reply.trim();
        await window.caelura.saveToVault(`chat_summary_${id}`, summary);
      }
    } catch(e) { console.error("Summary failed", e); }
  };

  const getInterchatMemory = () => {
    let context = "";
    // Strict Limit: Only include the last 10 chats in her memory context to prevent blowing past Groq's strict Tokens-Per-Minute limit!
    const otherKeys = Object.keys(chatHistoryList).filter(id => id !== currentChatId).slice(-10);
    if (otherKeys.length > 0) {
      context = "<interchat_memory>\nCONTEXT FROM PREVIOUS CHATS WITH THIS USER (Do not reference these unless relevant):\n";
      otherKeys.forEach(id => {
        const chat = chatHistoryList[id];
        const summaryKey = `chat_summary_${id}`;
        if (vaultData[summaryKey]) {
          context += `- ${vaultData[summaryKey]}\n`;
        } else {
          const firstMsg = chat.messages.find(m => m.sender === 'user')?.text || "";
          if (firstMsg) context += `- Past Chat Topic: "${firstMsg.substring(0, 50)}..."\n`;
        }
      });
      context += "</interchat_memory>";
    }
    return context;
  };

  // Ensure mic hardware properly releases or restarts when mute button is toggled.
  // CRITICAL: hasMountedRef guard prevents this from double-firing on initial mount,
  // which would immediately kill and restart the pipeline we just created above.
  useEffect(() => {
    if (!hasMountedRef.current) return; // Skip the initial render — mount effect handles it
    startAudioAnalyzer();
    stopTranscriptionPipeline();
    if (isListening) {
      initSpeechRecognition();
    }
  }, [isListening]);

  // 2. SPEECH RECOGNITION (Wake-Word Standby vs Active Conversation Engine via Offline Whisper)
  const isAwakeRef = useRef(isAwake);
  const isListeningRef = useRef(isListening);
  const processorRef = useRef(null);

  useEffect(() => {
    isAwakeRef.current = isAwake;
    isListeningRef.current = isListening;
  }, [isAwake, isListening]);

  const processTranscription = (text) => {
    // If Caelura is actively speaking and was NOT interrupted, discard incoming mic audio
    if (isSpeakingRef.current) {
      return;
    }

    let transcript = text.trim().toLowerCase();
    // Remove all hallucinated tags like [Silence], (wind blowing), *breathing*
    transcript = transcript.replace(/\[.*?\]/g, '').replace(/\(.*?\)/g, '').replace(/\*.*?\*/g, '').trim(); 
    
    // Clean trailing/leading punctuation
    const stripped = transcript.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '').trim();

    // Ignore single letters, breaths, and micro noise fragments (e.g. "i", "i.", "i...", "a", "um", "uh", "you")
    const noiseWords = ['i', 'a', 'the', 'oh', 'ah', 'um', 'uh', 'you', 'so', 'and', 'but', 'it', 'to'];
    if (stripped.length < 3 || noiseWords.includes(stripped)) return; 
    
    const hallucinations = ['thank you.', 'thank you', 'thanks for watching.', 'subscribe.', 'you', 'i', 'i...'];
    if (hallucinations.includes(transcript)) return;
    
    if (!isAwakeRef.current) {
      // STANDBY MODE: Listening ONLY for true wake codewords!
      // Uses word boundaries (\b) so random words like "hello", "color", "camera", "listen", "they know" NEVER trigger a wake-up!
      const WAKE_REGEX = /\b(?:hey|hi|ok|okay)?\s*(?:caelura|kaelura|kae\s*lura|kyloora|kylaura|kylura|kayloora|kaylora|calura|kalura|kelura|kailura|celura|sailura|cylura)\b|\b(?:wake\s+up(?:\s+caelura|\s+kaelura)?)\b/i;
      const heardWake = WAKE_REGEX.test(transcript);

      if (heardWake) {
        setIsAwake(true);
        isAwakeRef.current = true;
        setCodewordPulse(true);
        if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
        standbyTimerRef.current = setTimeout(() => {
          setIsAwake(false);
          isAwakeRef.current = false;
        }, 15000);
        
        let command = transcript.replace(WAKE_REGEX, '').trim();
        command = command.replace(/^[,.\s?!-]+/, '').trim();
        
        if (command.length > 3) {
          setChatLog(prev => [...prev, { sender: 'ai', text: `✨ [Waking up to handle command...]` }]);
          handleSendMessage(command);
        } else {
          setChatLog(prev => [...prev, { sender: 'ai', text: `✨ [Listening...]` }]);
        }
        setTimeout(() => setCodewordPulse(false), 1500);
      }
    } else {
      // AWAKE MODE: Listening for sleep commands or active conversation!
      const sleepWords = ['bye', 'goodbye', 'thanks', 'thank you', 'stop', 'go to sleep', "that's all", 'no thanks', 'never mind', 'standby', 'sleep', 'quiet', 'shut up', 'silence'];
      const heardSleep = sleepWords.some(sw => transcript.includes(sw));

      if (heardSleep) {
        setIsAwake(false);
        isAwakeRef.current = false;
        if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
        stopSpeaking();
        setChatLog(prev => [...prev, { sender: 'ai', text: `💤 [Sleep Command]: Silently returning to standby.` }]);
        setMicStatusText('💤 Silent Standby (Say "Hey Caelura")');
      } else {
        handleSendMessage(transcript);
      }
    }
  };

  const initSpeechRecognition = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      // Use a dedicated stream & context for Whisper with WebRTC Echo Cancellation & Auto Gain!
      const stream = await navigator.mediaDevices.getUserMedia(AUDIO_CONSTRAINTS);
      transcriptionStreamRef.current = stream;

      // Guard against silent hardware disconnects (e.g. unplugging headphones)
      stream.getAudioTracks().forEach(track => {
        track.onended = () => {
          console.warn('[Caelura Mic] Stream track ended. Reconnecting mic...');
          if (isListeningRef.current) {
            stopTranscriptionPipeline();
            initSpeechRecognition();
          }
        };
      });

      const audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }
      audioContext.onstatechange = () => {
        if (audioContext.state === 'suspended' && isListeningRef.current) {
          audioContext.resume().catch(() => {});
        }
      };
      transcriptionContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      // 1024 sample buffer @ 16kHz = 64ms per process tick (fast, responsive VAD & barge-in detection)
      const processor = audioContext.createScriptProcessor(1024, 1, 1);
      processorRef.current = processor; // Store reference to prevent V8 garbage collection!
      
      let audioBuffer = [];
      let isRecording = false;
      let silenceFrames = 0;
      let bargeInConsecutiveTicks = 0; // Tracks sustained human voice during TTS playback
      
      let calibrationSamples = [];
      let isCalibrated = false;
      let baselineNoise = 0.015;

      processor.onaudioprocess = (e) => {
        if (!isListeningRef.current) {
           isRecording = false;
           audioBuffer = [];
           bargeInConsecutiveTicks = 0;
           return;
        }
        
        const input = e.inputBuffer.getChannelData(0);
        let sumSquare = 0;
        for (let i = 0; i < input.length; i++) {
          sumSquare += input[i] * input[i];
        }
        const rms = Math.sqrt(sumSquare / input.length);
        
        if (!isCalibrated) {
          calibrationSamples.push(rms);
          if (calibrationSamples.length >= 24) { // 24 frames * 64ms = ~1.53s fast calibration
            const sorted = [...calibrationSamples].sort((a, b) => a - b);
            const floorSamples = sorted.slice(0, Math.max(2, Math.floor(sorted.length * 0.4)));
            const avgNoise = floorSamples.reduce((a, b) => a + b, 0) / floorSamples.length;
            baselineNoise = Math.min(Math.max(avgNoise, 0.003), 0.015);
            isCalibrated = true;
            console.log(`[Caelura Mic] Calibrated. Baseline: ${baselineNoise.toFixed(4)}`);
          }
          return;
        }

        // TWO-TIER BARGE-IN DUCKING THRESHOLD:
        // Tier 1: NORMAL_SPEECH_THRESHOLD (when isSpeakingRef.current === false)
        // Baseline threshold for normal listening & wake-word detection
        const NORMAL_SPEECH_THRESHOLD = Math.max(baselineNoise + 0.008, 0.014);

        // Tier 2: BARGE_IN_THRESHOLD (when isSpeakingRef.current === true)
        // Set to 2.8x higher than NORMAL_SPEECH_THRESHOLD (2.5x - 3.0x range).
        // Requires volume to stay above this threshold for >= 180ms (3 consecutive 64ms ticks = 192ms).
        // This completely filters out her own speaker audio while allowing the user's direct voice to barge in.
        const BARGE_IN_THRESHOLD = NORMAL_SPEECH_THRESHOLD * 2.8;

        if (isSpeakingRef.current) {
          if (rms > BARGE_IN_THRESHOLD) {
            bargeInConsecutiveTicks++;
            if (bargeInConsecutiveTicks >= 3) { // 3 consecutive ticks * 64ms = 192ms (>= 180ms)
              bargeInConsecutiveTicks = 0;
              console.log(`[Caelura Barge-In] Sustained voice detected (${3 * 64}ms, RMS: ${rms.toFixed(4)} > ${BARGE_IN_THRESHOLD.toFixed(4)}). Canceling speech & capturing user voice!`);
              stopSpeaking();
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              setIsAwake(true);
              isAwakeRef.current = true;
              if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
              standbyTimerRef.current = setTimeout(() => {
                setIsAwake(false);
                isAwakeRef.current = false;
              }, 15000);
              isRecording = true;
              silenceFrames = 0;
              audioBuffer = [new Float32Array(input)];
              setMicStatusText('⚡ Interrupted! Listening...');
              return;
            }
          } else {
            bargeInConsecutiveTicks = 0;
          }
          // While Caelura is speaking and voice is below barge-in threshold, drop speaker audio
          isRecording = false;
          audioBuffer = [];
          return;
        } else {
          bargeInConsecutiveTicks = 0;
        }

        // Brief speaker decay cooldown (allow firm voice to bypass)
        if (Date.now() < speechCooldownUntilRef.current && rms <= BARGE_IN_THRESHOLD) {
          isRecording = false;
          audioBuffer = [];
          return;
        }

        if (rms > NORMAL_SPEECH_THRESHOLD) { 
          isRecording = true;
          silenceFrames = 0;
        } else {
          silenceFrames++;
        }

        if (isRecording) {
          audioBuffer.push(new Float32Array(input));
          
          const maxSilence = isAwakeRef.current ? 16 : 20; // 16 * 64ms = ~1.02s; 20 * 64ms = ~1.28s
          const maxFrames = isAwakeRef.current ? 160 : 100; // 160 * 64ms = ~10.2s max speech
          
          if (silenceFrames > maxSilence || audioBuffer.length >= maxFrames) {
            isRecording = false;
            silenceFrames = 0;
            
            // Min 8 frames (~512ms) to capture quick wake commands like "Hey Caelura" or "Wake up"
            if (audioBuffer.length >= 8) {
              // CONCURRENCY LOCK: don't send a new chunk if one is already in-flight
              if (isTranscribingRef.current) {
                audioBuffer = [];
                return;
              }

              const totalLength = audioBuffer.reduce((acc, b) => acc + b.length, 0);
              const merged = new Float32Array(totalLength);
              let offset = 0;
              for (const b of audioBuffer) {
                merged.set(b, offset);
                offset += b.length;
              }
              const wavBlob = encodeWAV(merged, 16000);
              audioBuffer = []; // Reset immediately

              const restoreStatus = () => {
                setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
              };

              isTranscribingRef.current = true;
              setIsTranscribing(true);
              setMicStatusText('✨ Transcribing...');

              // STT Watchdog: ensure lock is never permanently held
              if (transcriptionWatchdogRef.current) clearTimeout(transcriptionWatchdogRef.current);
              transcriptionWatchdogRef.current = setTimeout(() => {
                if (isTranscribingRef.current) {
                  console.warn('[Caelura STT] Watchdog released stuck transcription lock.');
                  isTranscribingRef.current = false;
                  setIsTranscribing(false);
                  restoreStatus();
                }
              }, 10000);

              const finishTranscribing = () => {
                if (transcriptionWatchdogRef.current) {
                  clearTimeout(transcriptionWatchdogRef.current);
                  transcriptionWatchdogRef.current = null;
                }
                isTranscribingRef.current = false;
                setIsTranscribing(false);
                restoreStatus();
              };

              if (window.caelura?.transcribeAudio) {
                wavBlob.arrayBuffer().then(arrayBuffer => {
                  window.caelura.transcribeAudio(arrayBuffer)
                    .then(res => {
                      finishTranscribing();
                      if (res && res.success && res.text) {
                        if (!isSpeakingRef.current) {
                          processTranscription(res.text);
                        }
                      } else if (res && !res.success) {
                        console.warn('[Caelura STT]', res.error);
                      }
                    })
                    .catch(err => {
                      finishTranscribing();
                      console.error('Whisper STT failed:', err);
                    });
                });
              } else {
                const currentApiKey = localStorage.getItem('caelura_apikey') || '';
                if (currentApiKey) {
                  const formData = new FormData();
                  formData.append('file', wavBlob, 'audio.wav');
                  formData.append('model', 'whisper-large-v3-turbo');
                  fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${currentApiKey}` },
                    body: formData
                  })
                  .then(r => r.json())
                  .then(data => {
                    finishTranscribing();
                    if (data.text && !isSpeakingRef.current) processTranscription(data.text);
                  })
                  .catch(err => {
                    finishTranscribing();
                    console.error('Groq Whisper API failed:', err);
                  });
                } else {
                  finishTranscribing();
                  console.error('No API key configured for transcription.');
                }
              }
            } else {
              audioBuffer = [];
            }
          }
        }
      };

      source.connect(processor);
      processor.connect(audioContext.destination);
    } catch (e) { console.error("Mic init error:", e); }
  };

  // 3. VOICE SYNTHESIS ENGINE (Node.js IPC for 100% Guaranteed Distinct Regional Accents!)
  const speakAI = (text) => {
    return new Promise(async (resolve) => {
      stopSpeaking();
      currentSpeakResolveRef.current = resolve;
      
      // Strip markdown characters before TTS
      const cleanText = text.replace(/\*\*/g, '').replace(/\*/g, '').replace(/#/g, '').replace(/_/g, '').replace(/`/g, '');
      
      // Force correct phonetic pronunciation for TTS engines
      const phoneticText = cleanText.replace(/Caelura/gi, 'Kylyora');
      
      speakSessionIdRef.current += 1;
      const currentSession = speakSessionIdRef.current;

      // Safety Watchdog: auto-release microphone after 12s so it can NEVER get stuck
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = setTimeout(() => {
        if (isSpeakingRef.current) {
          console.warn('[Caelura TTS] Watchdog timeout: restoring mic availability.');
          isSpeakingRef.current = false;
          setIsSpeaking(false);
          window._caeluraCurrentUtterance = null;
          setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
        }
      }, 12000);

      if (voiceEngine === 'neural' && window.caelura && window.caelura.speakNeural) {
        try {
          setMicStatusText(`✨ Downloading Regional Voice (${neuralVoiceName})...`);
          const result = await window.caelura.speakNeural(phoneticText, neuralVoiceName);
          
          // If a new speech session started while we were downloading, abort this one!
          if (speakSessionIdRef.current !== currentSession) {
            resolve();
            return;
          }

          if (result && result.success && result.audioDataUrl) {
            const audio = new Audio(result.audioDataUrl);
            neuralAudioRef.current = audio;
            audio.onplay = () => {
              isSpeakingRef.current = true;
              setIsSpeaking(true);
            };
            audio.onended = () => {
              if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              speechCooldownUntilRef.current = Date.now() + 100;
              setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
              if (isListening && recognitionRef.current) try { recognitionRef.current.start(); } catch(e){}
              if (isAwakeRef.current) {
                if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
                standbyTimerRef.current = setTimeout(() => setIsAwake(false), 15000);
              }
              resolve();
            };
            audio.onerror = () => {
              if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              speechCooldownUntilRef.current = 0;
              setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
              resolve();
            };
            try {
              await audio.play();
            } catch (e) {
              console.error("Audio playback blocked/failed:", e);
              if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              speechCooldownUntilRef.current = 0;
              setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
              resolve();
            }
            setMicStatusText(`✨ Speaking Regional Accent: ${neuralVoiceName}`);
            return;
          }
        } catch (e) { 
          console.error("Neural TTS failed:", e); 
          isSpeakingRef.current = false;
          setIsSpeaking(false);
        }
      }

      // FALLBACK TO LOCAL TTS
      speakLocalTTS(phoneticText, resolve);
    });
  };

  const speakLocalTTS = (text, resolve) => {
    if (!window.speechSynthesis) {
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      if (isListening && recognitionRef.current) try { recognitionRef.current.start(); } catch(e){}
      if (resolve) resolve();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    // CRITICAL: Prevent V8 GC bug that pauses/cuts speech off mid-word on macOS!
    window._caeluraCurrentUtterance = utterance;

    const voices = window.speechSynthesis.getVoices();
    const chosenVoice = voices.find(v => v.name === selectedVoiceName) || voices[0];
    if (chosenVoice) utterance.voice = chosenVoice;
    utterance.rate = voiceRate; 
    utterance.pitch = voicePitch;
    
    utterance.onstart = () => {
      isSpeakingRef.current = true;
      setIsSpeaking(true);
      startSynthKeepAlive(); // macOS fix: prevent mid-word pause
    };
    utterance.onend = () => {
      stopSynthKeepAlive();
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      window._caeluraCurrentUtterance = null;
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      speechCooldownUntilRef.current = Date.now() + 100;
      setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
      if (isListening && recognitionRef.current) try { recognitionRef.current.start(); } catch(e){}
      if (isAwakeRef.current) {
        if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
        standbyTimerRef.current = setTimeout(() => setIsAwake(false), 15000);
      }
      if (resolve) resolve();
    };
    utterance.onerror = (e) => {
      stopSynthKeepAlive();
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      window._caeluraCurrentUtterance = null;
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      speechCooldownUntilRef.current = 0;
      setMicStatusText(isAwakeRef.current ? '🟢 Active Listening & Ready' : '💤 Silent Standby (Say "Hey Caelura")');
      if (isAwakeRef.current) {
        if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
        standbyTimerRef.current = setTimeout(() => setIsAwake(false), 15000);
      }
      if (resolve) resolve();
    };

    try {
      window.speechSynthesis.resume(); // Unfreeze Chromium speech synthesis queue
    } catch(e){}
    window.speechSynthesis.speak(utterance);
  };

  const toggleListening = () => {
    const next = !isListening;
    setIsListening(next);
  };

  const toggleStagingArea = () => {
    const next = !showStagingArea;
    setShowStagingArea(next);
    if (window.caelura) window.caelura.setPillExpanded(next);
  };

  const toggleAwakeMode = () => {
    const next = !isAwake;
    setIsAwake(next);
    isAwakeRef.current = next;
    if (standbyTimerRef.current) {
      clearTimeout(standbyTimerRef.current);
      standbyTimerRef.current = null;
    }
    if (next) {
      setMicStatusText('🟢 Active Listening & Ready');
      speakAI("I am awake and listening for your commands.");
    } else {
      stopSpeaking();
      setMicStatusText('💤 Silent Standby (Say "Hey Caelura")');
      setChatLog(prev => [...prev, { sender: 'ai', text: `💤 Entering silent standby mode.` }]);
    }
  };

  const toggleBlinded = () => {
    const next = !isBlinded;
    setIsBlinded(next);
    isBlindedRef.current = next;
    if (next) {
      setScreenContext(prev => ({
        ...prev,
        status: '🙈 Vision Paused by User (Private Mode Active). No screen data observed.',
        aiSuggestion: 'Vision is blinded for your privacy. I am standing by on standby without observing your screen.'
      }));
    } else {
      handleScanScreen();
    }
  };

  const loadVault = async () => {
    if (window.caelura) {
      const data = await window.caelura.loadVault();
      setVaultData(data || {});
    }
  };

  const handleScanScreen = async () => {
    if (isBlinded) return;
    setIsScanning(true);
    setActionFeedback(null);
    if (window.caelura) {
      const newContext = await window.caelura.getScreenContext();
      setScreenContext(newContext);
    }
    setTimeout(() => setIsScanning(false), 500);
  };

  const handleExecuteAction = async () => {
    setActionFeedback(`Executing: ${screenContext.actionLabel}...`);
    if (window.caelura) {
      await window.caelura.saveToVault(`action_${Date.now()}`, {
        type: 'AUTONOMOUS_TASK',
        details: screenContext.actionLabel,
        appContext: screenContext.app,
        status: 'COMPLETED_AUTOMATICALLY'
      });
      await loadVault();
    }
    setTimeout(() => {
      setActionFeedback(`✅ Completed! Saved encrypted log to your Local Vault.`);
    }, 1000);
  };

  const handleToggleTop = () => {
    const nextState = !alwaysOnTop;
    setAlwaysOnTop(nextState);
    if (window.caelura) window.caelura.toggleAlwaysOnTop(nextState);
  };

  const handleSwitchMode = (targetMode) => {
    setWindowMode(targetMode);
    if (targetMode !== 'pill') {
      setShowStagingArea(false);
    }
    if (window.caelura) window.caelura.setWindowMode(targetMode);
  };

  useEffect(() => {
    const handleBlur = () => {
      if (windowMode === 'pill') {
        handleSwitchMode('sphere');
      }
    };
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, [windowMode]);
  const loadChatHistory = async () => {
    if (window.caelura?.loadChats) {
      const history = await window.caelura.loadChats();
      setChatHistoryList(history || {});
    }
  };

  useEffect(() => {
    loadChatHistory();
    loadVault();
  }, []);

  useEffect(() => {
    if (window.caelura?.saveChat && chatLog.length > 1) {
      const firstUserMsg = chatLog.find(m => m.sender === 'user');
      if (firstUserMsg) {
        const title = firstUserMsg.text.substring(0, 30) + (firstUserMsg.text.length > 30 ? '...' : '');
        window.caelura.saveChat(currentChatId, title, chatLog);
        
        // Update history silently without re-running loadChatHistory (which triggers the summarizer loop)
        if (window.caelura.loadChats) {
          window.caelura.loadChats().then(hist => setChatHistoryList(hist || {}));
        }
      }
    }
  }, [chatLog, currentChatId]);

  const handleNewChat = () => {
    // Before switching, summarize the chat we are leaving
    summarizeChat(currentChatId, chatLog).then(() => loadVault());
    
    setChatLog([]);
    setCurrentChatId(`chat_${Date.now()}`);
    setIsSidebarOpen(false);
  };

  const loadPastChat = (id, historyItem) => {
    // Before switching, summarize the chat we are leaving
    summarizeChat(currentChatId, chatLog).then(() => loadVault());

    setCurrentChatId(id);
    setChatLog(historyItem.messages);
    setIsSidebarOpen(false);
  };

  const handleDeleteChat = async (e, id) => {
    e.stopPropagation();
    if (window.caelura?.deleteChat) {
      await window.caelura.deleteChat(id);
      loadChatHistory();
      if (currentChatId === id) {
        handleNewChat();
      }
    }
  };

  const handleStartRename = (e, id, currentTitle) => {
    e.stopPropagation();
    setEditingChatId(id);
    setEditingTitle(currentTitle);
  };

  const handleSaveRename = async (e, id) => {
    e.stopPropagation();
    if (editingTitle.trim() && window.caelura?.saveChat) {
      const messages = chatHistoryList[id].messages;
      await window.caelura.saveChat(id, editingTitle.trim(), messages);
      loadChatHistory();
    }
    setEditingChatId(null);
  };

  // PROACTIVE CONVERSATIONAL BRAIN (With Real Local Ollama + Multimodal Vision Support!)
  useEffect(() => {
    if (window.caelura?.onProactiveTrigger) {
      window.caelura.onProactiveTrigger(async (text) => {
        try {
          setIsScanning(true);
          const currentProvider = localStorage.getItem('caelura_provider') || 'local';
          const currentApiKey = localStorage.getItem('caelura_apikey') || '';
          const currentVisionKey = localStorage.getItem('caelura_visionkey') || '';
          const res = await window.caelura.askOllama(text, { 
            model: 'llama3.2:1b',
            images: [],
            apiProvider: currentProvider,
            apiKey: currentApiKey,
            visionKey: currentVisionKey,
            includeTelemetry: false,
            history: chatLogRef.current
          });
          setIsScanning(false);
          
          if (res.success && res.reply) {
            let cleanReply = res.reply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
            const execMatch = cleanReply.match(/\[EXEC:\s*(.*?)\]/is);
            let execCommand = null;
            if (execMatch) {
              execCommand = execMatch[1].trim();
              cleanReply = cleanReply.replace(execMatch[0], '').trim();
            }

            const stateMatch = cleanReply.match(/\[STATE:\s*(.*?)\]/is);
            if (stateMatch) {
              const rawState = stateMatch[1].trim().toUpperCase();
              if (rawState === 'VIBE_ON') vibeOverrideRef.current = 'force_on';
              if (rawState === 'VIBE_OFF') vibeOverrideRef.current = 'force_off';
              cleanReply = cleanReply.replace(stateMatch[0], '').trim();
            }
            setChatLog(prev => [...prev, { sender: 'ai', text: cleanReply }]);
            speakAI(cleanReply);
            setIsAwake(true);
            
            if (execCommand && window.caelura?.executeTask) {
              window.caelura.executeTask(execCommand);
            }
          }
        } catch(err) {
          setIsScanning(false);
        }
      });
    }
  }, []);

  const handleSendMessage = async (textParam = null) => {
    const isVoice = typeof textParam === 'string';
    const userText = isVoice ? textParam : chatInput;
    if (!userText.trim()) return;
    const currentInput = userText;
    if (!isVoice) setChatInput('');
    
    // Pause standby timer while she is thinking so she doesn't fall asleep!
    if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
    
    if (isWaitingForDropCommandRef.current) {
      isWaitingForDropCommandRef.current = false;
      if (pendingDropTimerRef.current) clearTimeout(pendingDropTimerRef.current);
      const lowerText = userText.toLowerCase();
      if (lowerText.includes('nothing') || lowerText.includes('just hold it') || lowerText.includes('nevermind') || lowerText === 'no') {
        const confirmText = "Got it, holding it in your clipboard.";
        setChatLog(prev => [...prev, { sender: 'user', text: currentInput }]);
        setChatLog(prev => [...prev, { sender: 'ai', text: confirmText }]);
        speakAI(confirmText);
        return;
      }
    }

    // Context Firewall: Only attach telemetry if explicitly requested
    const lower = userText.toLowerCase();

    if (lower.includes('vibe to this')) {
      vibeOverrideRef.current = 'force_on';
      const msg = "I got you. Vibing to the music now.";
      setChatLog(prev => [...prev, { sender: 'user', text: currentInput }]);
      setChatLog(prev => [...prev, { sender: 'ai', text: msg }]);
      speakAI(msg);
      return;
    }
    if (lower.includes('stop reacting') || lower.includes('stop vibing')) {
      vibeOverrideRef.current = 'force_off';
      const msg = "Stopping visual reactivity.";
      setChatLog(prev => [...prev, { sender: 'user', text: currentInput }]);
      setChatLog(prev => [...prev, { sender: 'ai', text: msg }]);
      speakAI(msg);
      return;
    }

    const requiresContext = lower.includes('describe') || lower.includes('what is this') || lower.includes('check the file') || lower.includes('summarize');
    const needsContext = lower.includes('this window') || lower.includes('what am i doing') || lower.includes('close this') || requiresContext;
    const needsVision = !isBlindedRef.current && (lower.includes('screenshot') || lower.includes('look at') || lower.includes('look on') || lower.includes('examine') || lower.includes('take a picture') || lower.includes('what is on my screen') || lower.includes('what am i looking at') || lower.includes('see this') || lower.includes('check if it') || lower.includes('is this right') || lower.includes('am i doing it right') || lower.includes('look again') || lower.includes('read this') || lower.includes('what do you see') || lower.includes('describe my screen') || lower.includes('analyze') || lower.includes('can you see'));

    if (requiresContext && isParsingFilesRef.current) {
      console.log("DEBUG: Context-dependent intent detected while files are parsing. Pausing for file parser...");
      while (isParsingFilesRef.current) {
         await new Promise(resolve => setTimeout(resolve, 100));
      }
      console.log("DEBUG: Resuming after pause. Staged files are now:", stagedFilesRef.current);
    }
    
    let images = [];
    let capturedImage = null;
    if (needsVision && window.caelura?.captureScreen) {
      try {
        const snap = await window.caelura.captureScreen();
        if (snap.success && snap.imageBase64) {
          images.push(snap.imageBase64);
          capturedImage = snap.imageBase64;
        }
      } catch (e) { console.warn("Screen capture failed:", e); }
    }

    setChatLog(prev => [...prev, { sender: 'user', text: currentInput, image: capturedImage }]);

    if (window.caelura?.askOllama) {
      try {
        const currentProvider = localStorage.getItem('caelura_provider') || 'local';
        const currentApiKey = localStorage.getItem('caelura_apikey') || '';
        const currentVisionKey = localStorage.getItem('caelura_visionkey') || '';
        
        const res = await window.caelura.askOllama(userText, { 
          model: 'llama3.2:1b',
          images: images,
          apiProvider: currentProvider,
          apiKey: currentApiKey,
          visionKey: currentVisionKey,
          system: getInterchatMemory(),
          includeTelemetry: needsContext || needsVision,
          history: chatLogRef.current,
          stagedFilePaths: stagedFilesRef.current.map(f => f.path).filter(Boolean),
          isVoice: isVoice  // Pass the voice flag so the backend can echo it back
        });
        if (res.success && res.reply) {
          let cleanReply = res.reply;
          let execCommand = null;
          const execMatch = cleanReply.match(/\[EXEC:\s*(.*?)\]/i);
          if (execMatch) {
            const rawCmd = execMatch[1].trim();
            if (rawCmd.toLowerCase() !== 'none' && rawCmd !== '') {
              execCommand = rawCmd;
            }
            cleanReply = cleanReply.replace(execMatch[0], '').trim();
          }

          const stateMatch = cleanReply.match(/\[STATE:\s*(.*?)\]/i);
          if (stateMatch) {
            const rawState = stateMatch[1].trim().toUpperCase();
            if (rawState === 'VIBE_ON') vibeOverrideRef.current = 'force_on';
            if (rawState === 'VIBE_OFF') vibeOverrideRef.current = 'force_off';
            cleanReply = cleanReply.replace(stateMatch[0], '').trim();
          }
          setChatLog(prev => [...prev, { sender: 'ai', text: cleanReply }]);
          // TTS: Only auto-speak if the request originated from voice input.
          if (res.isVoice) {
            speakAI(cleanReply);
          }
          if (execCommand && window.caelura?.executeTask) {
            const SAFE_COMMANDS = /^(start|open|launch|calc|notepad|dir|time|date|echo|ping|laser_point)/i;
            if (SAFE_COMMANDS.test(execCommand) || window.confirm(`⚠️ COMMAND GUARDIAN ⚠️\n\nCaelura wants to execute:\n${execCommand}\n\nAllow execution?`)) {
              setActionFeedback(`Executing OS Task: ${execCommand}...`);
              window.caelura.executeTask(execCommand).then(taskRes => {
                if (taskRes.success) setActionFeedback(`✅ Task Completed: ${execCommand}`);
                else setActionFeedback(`❌ Task Failed: ${taskRes.error}`);
              });
            } else {
              setActionFeedback(`🛑 Task Blocked by Guardian: ${execCommand}`);
            }
          }
          return;
        }
      } catch (err) {
        console.log("AI Brain fallback activated:", err);
      }
    }

    // Fallback rule engine while Ollama is downloading
    let aiReply = getSmartReply(userText);

    setChatLog(prev => [...prev, { sender: 'ai', text: aiReply }]);
  };

  const handleClearVault = async () => {
    if (window.caelura) {
      await window.caelura.clearVault();
      setVaultData({});
      setActionFeedback("🗑️ Local vault memory cleared.");
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const files = Array.from(e.dataTransfer.files);
    if (!files || files.length === 0) return;

    const newStagedFiles = [];
    const dropX = e.clientX;
    const dropY = e.clientY;
    const centerX = window.innerWidth / 2;
    const centerY = window.innerHeight / 2;

    const newGhosts = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const extractedPath = (window.caelura && window.caelura.getPathForFile) 
        ? window.caelura.getPathForFile(file) 
        : file.path;
        
      const fileData = {
        id: Date.now() + Math.random(),
        name: file.name,
        type: file.type || 'unknown',
        size: (file.size / 1024 / 1024).toFixed(2) + ' MB',
        path: extractedPath
      };
      newStagedFiles.push(fileData);
      newGhosts.push({
        id: fileData.id,
        name: file.name,
        startX: dropX + (i * 15) - 24 + 'px',
        startY: dropY + (i * 15) - 32 + 'px',
        endX: centerX - 24 + 'px',
        endY: centerY - 32 + 'px'
      });
    }
    
    setGhostFiles(newGhosts);
    setIsConsuming(true);
    
    setTimeout(async () => {
      setIsConsuming(false);
      setGhostFiles([]);
      
      setStagedFiles(prev => [...prev, ...newStagedFiles]);
      stagedFilesRef.current = [...stagedFilesRef.current, ...newStagedFiles];
      setShowStagingArea(true);
      setIsParsingFiles(true);
      isParsingFilesRef.current = true;

      for (const fileData of newStagedFiles) {
        if (!fileData.type.startsWith('image/') && !fileData.type.startsWith('video/') && !fileData.type.startsWith('audio/')) {
          try {
            const result = await window.caelura.parseFile(fileData.path);
            if (result.success && result.text) {
              setStagedFiles(prev => prev.map(f => f.id === fileData.id ? { ...f, parsedText: result.text } : f));
              stagedFilesRef.current = stagedFilesRef.current.map(f => f.id === fileData.id ? { ...f, parsedText: result.text } : f);
            }
          } catch(e) { console.error("Parse failed", e); }
        }
      }

      setIsParsingFiles(false);
      isParsingFilesRef.current = false;
      
      const reactionText = "I have the file. What should I do with it?";
      setChatLog(prev => [...prev, { sender: 'ai', text: reactionText }]);
      setIsAwake(true); // Wake her up instantly so barge-in is possible!
      
      // Wait for her to finish speaking the reaction text before starting the 5s timer
      await speakAI(reactionText);
      
      isWaitingForDropCommandRef.current = true;
      if (pendingDropTimerRef.current) clearTimeout(pendingDropTimerRef.current);
      pendingDropTimerRef.current = setTimeout(() => {
        if (isWaitingForDropCommandRef.current) {
          isWaitingForDropCommandRef.current = false;
          const confirmText = "Got it, holding it in your clipboard.";
          setChatLog(prev => [...prev, { sender: 'ai', text: confirmText }]);
          speakAI(confirmText);
        }
      }, 5000);
      
      if (standbyTimerRef.current) clearTimeout(standbyTimerRef.current);
      standbyTimerRef.current = setTimeout(() => setIsAwake(false), 15000);
    }, 500); // Wait 500ms for ingestion animation
  };

  // Music Gate Polling
  useEffect(() => {
    if (!window.caelura?.getAllWindowsInfo) return;
    const interval = setInterval(async () => {
      if (vibeOverrideRef.current === 'force_on') {
        musicGateRef.current = true;
        return;
      }
      if (vibeOverrideRef.current === 'force_off') {
        musicGateRef.current = false;
        return;
      }

      try {
        if (!window.caelura?.getAllWindowsInfo) return;
        const titles = await window.caelura.getAllWindowsInfo();
        let shouldGateOpen = false;

        const blacklist = /vlc media player|movies & tv|minecraft|scary movie|suzume|spirited away|episode|tutorial/i;
        const whitelist = /spotify|bandlab|official video|lyrics|music|kendrick|kanye|seedhe maut|kr\$na|anuv jain|she & him/i;

        for (const rawTitle of titles) {
          const title = rawTitle.toLowerCase();
          
          // Ignore Caelura herself so interacting with the chat doesn't close the Music Gate
          if (title.includes('caelura') || title.includes('electron')) {
            continue;
          }

          if (blacklist.test(title)) {
            musicGateRef.current = false;
            return; // Immediate override close if a blacklist app is found open ANYWHERE
          }

          if (whitelist.test(title)) {
            shouldGateOpen = true; // We found a match, but keep checking for blacklists!
          }
        }

        musicGateRef.current = shouldGateOpen;
      } catch (e) {
        console.warn("Music Gate error:", e);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  // Web Audio System Capture & Render Loop
  useEffect(() => {
    let animFrame = null;
    let targetBass = 0;
    let targetTreble = 0;
    let currentBass = 0;
    let currentTreble = 0;

    const initSystemAudio = async () => {
      if (!window.caelura?.getDesktopAudioSourceId) return;
      try {
        const sourceId = await window.caelura.getDesktopAudioSourceId();
        if (!sourceId) return;

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } },
          video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId } }
        });

        stream.getVideoTracks().forEach(track => track.stop()); // Stop video, keep audio

        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        systemAudioContextRef.current = ctx;
        
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        systemAnalyserRef.current = analyser;

        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        let logCounter = 0;

        const renderLoop = () => {
          analyser.getByteFrequencyData(dataArray);

          if (musicGateRef.current) {
            let bassSum = 0;
            // Only look at the lowest 4 frequency bins for pure sub/kick drums
            for (let i = 0; i < 4; i++) bassSum += dataArray[i];
            const bassAvg = bassSum / 4;
            
            // Exponential scaling: only loud drums register, quietly sustained bass is ignored
            const normalizedBass = Math.max(0, (bassAvg - 50) / 205);
            targetBass = Math.pow(normalizedBass, 3) * 0.55; 

            let trebleSum = 0;
            for (let i = 10; i < 100; i++) trebleSum += dataArray[i];
            const trebleAvg = trebleSum / 90;
            targetTreble = Math.max(0, (trebleAvg - 20) / 235) * 40;

            logCounter++;
            if (logCounter % 60 === 0) {
              console.log(`[Audio Debug] Gate: OPEN | Bass Avg: ${bassAvg.toFixed(1)} | Treble Avg: ${trebleAvg.toFixed(1)}`);
              console.log("AUDIO FREQ DATA:", Math.max(...dataArray));
            }
          } else {
            targetBass = 0;
            targetTreble = 0;

            logCounter++;
            if (logCounter % 120 === 0) {
              console.log(`[Audio Debug] Gate: CLOSED`);
            }
          }

          // Snappy attack (fast expansion on drum hits), Smooth decay (slow shrink)
          if (targetBass > currentBass) {
            currentBass += (targetBass - currentBass) * 0.6; // Instant hit
          } else {
            currentBass += (targetBass - currentBass) * 0.12; // Smooth fall
          }
          
          currentTreble += (targetTreble - currentTreble) * 0.15;

          if (currentBass > 0.001 || currentTreble > 0.001 || targetBass > 0) {
            document.documentElement.style.setProperty('--audio-bass-scale', currentBass.toFixed(3));
            document.documentElement.style.setProperty('--audio-treble-glow', currentTreble.toFixed(1));
          } else if (currentBass < 0.001 && currentTreble < 0.001) {
            document.documentElement.style.setProperty('--audio-bass-scale', 0);
            document.documentElement.style.setProperty('--audio-treble-glow', 0);
          }

          animFrame = requestAnimationFrame(renderLoop);
        };
        renderLoop();
      } catch (err) {
        console.warn("System audio capture failed:", err);
      }
    };

    initSystemAudio();

    return () => {
      if (animFrame) cancelAnimationFrame(animFrame);
      if (systemAudioContextRef.current) systemAudioContextRef.current.close();
    };
  }, []);

  return (
    <div 
      className={`caelura-container ${windowMode === 'sphere' ? 'sphere-mode' : windowMode === 'pill' ? 'pill-mode' : ''} ${isDraggingOver && !isConsuming ? 'caelura-void-activate' : ''} ${isConsuming ? 'caelura-void-consume' : ''}`}
      style={(windowMode === 'sphere' || windowMode === 'pill') ? {} : { backgroundColor: `rgba(13, 17, 23, ${bgOpacity})` }}
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {ghostFiles.map(ghost => (
        <div key={ghost.id} className="ghost-file-consume" style={{ '--startX': ghost.startX, '--startY': ghost.startY, '--endX': ghost.endX, '--endY': ghost.endY }}>
          {ghost.name}
        </div>
      ))}

      {/* TIER 1: IDLE SPHERE MODE */}
      {windowMode === 'sphere' && (
        <div 
          className="sphere-wrapper"
          onClick={() => handleSwitchMode('pill')}
          title={`Caelura Sphere • ${isAwake ? '🟢 Active Conversation Mode!' : '🌙 Silent Standby Mode (Say "Hey Caelura")'}`}
        >
          {isAwake && <div className={`awake-halo ${isVoiceActive ? 'speaking' : ''}`}></div>}
          {isVoiceActive && <div className="voice-ring"></div>}
          <div className={`tiny-sphere ${isAwake ? 'awake' : 'standby-breathing'} ${isVoiceActive ? 'voice-active' : ''} ${codewordPulse ? 'codeword-pulse' : ''} ${isDraggingOver ? 'drag-swallow' : ''}`}>
             <Aperture size={22} style={{ display: (isDraggingOver || isConsuming) ? 'block' : 'none' }} />
          </div>
        </div>
      )}

      {/* TIER 2: ACTION PILL BAR MODE */}
      {windowMode === 'pill' && (
        <div className="action-pill">
          <button className="pill-icon-btn expand-btn" onClick={() => handleSwitchMode('normal')} title="Expand to Companion Window">
            <Maximize2 size={16} />
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {/* Awake vs Standby Status Button */}
            <button 
              className={`pill-icon-btn ${isAwake ? 'active-green' : ''}`}
              onClick={toggleAwakeMode}
              title={isAwake ? "🟢 Awake & Listening for Commands (Click or say 'Bye' to Standby)" : "💤 Silent Standby Mode (Click or say 'Hey Caelura' to wake up)"}
              style={{ width: 32, height: 32 }}
            >
              {isAwake ? <Sun size={15} color="#00ff88" /> : <Moon size={15} color="#94a3b8" />}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(0,240,255,0.08)', padding: '4px 8px', borderRadius: 20, border: '1px solid rgba(0,240,255,0.2)' }}>
              <button 
                className={`pill-icon-btn ${isListening ? 'active-green' : ''}`}
                onClick={toggleListening}
                title={isListening ? `Mic Hardware On (${micLevel}%)` : "Mic Muted"}
                style={{ width: 28, height: 28 }}
              >
                {isListening ? <Mic size={14} /> : <MicOff size={14} />}
              </button>
              <div className="mic-level-bar" title={`Live Mic Volume: ${micLevel}%`}>
                <div className="mic-level-fill" style={{ width: `${micLevel}%` }}></div>
              </div>
            </div>

            <button 
              className={`pill-icon-btn ${(showStagingArea || stagedFiles.length > 0) ? 'active-green' : ''}`}
              onClick={toggleStagingArea}
              title="Uploads Staging"
              style={{ width: 34, height: 34 }}
            >
              <Folder size={15} />
            </button>
          </div>

          <button className="pill-close-btn" onClick={() => handleSwitchMode('sphere')} title="Collapse back to Idle Sphere">
            <X size={18} />
          </button>
        </div>
      )}

      {/* UPLOADS STAGING AREA (Aurora Glass Floating Window) */}
      {showStagingArea && windowMode !== 'sphere' && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'rgba(0, 0, 0, 0.01)' }} onClick={() => handleSwitchMode('sphere')} />
          <div className="staging-area-popup" style={{ zIndex: 9999 }}>
            <div className="staging-area-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Folder size={18} color="#00f0ff" />
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#fff', letterSpacing: '0.5px' }}>Uploads Staging</span>
              </div>
              <div className="staging-badge">{stagedFiles.length}</div>
            </div>
            
            <div className="staged-files-list">
              {stagedFiles.map(file => (
                <div 
                  key={file.id} 
                  className="staged-file-item"
                  draggable="true"
                  onDragStart={(e) => {
                    e.preventDefault();
                    if (window.caelura) window.caelura.startDrag(file.path);
                  }}
                >
                  <div className="file-icon">
                    {isParsingFiles ? <Aperture size={14} color="#00f0ff" className="spin-slow" /> : <File size={14} color="#a5b4fc" />}
                  </div>
                  <div className="file-details">
                    <div className="file-name">{file.name}</div>
                    <div className="file-size" style={{ fontSize: '10px' }}>{file.size} - {file.path ? String(file.path) : 'No Path'}</div>
                  </div>
                  <button className="file-remove-btn" onClick={(e) => {
                    e.stopPropagation();
                    setStagedFiles(prev => prev.filter(f => f.id !== file.id));
                    stagedFilesRef.current = stagedFilesRef.current.filter(f => f.id !== file.id);
                  }}>
                    <X size={12} />
                  </button>
                </div>
              ))}
              {stagedFiles.length === 0 && (
                <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                  No files staged.
                </div>
              )}
              
              {!isParsingFiles && (
                <button className="upload-new-btn">
                  <FileUp size={14} /> Add Files
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* TIER 3: NORMAL & FULLSCREEN COMPANION WINDOW */}
      {(windowMode === 'normal' || windowMode === 'fullscreen') && (
        <>
          <div className="header-bar">
            <div className="header-title">
              <button 
                className={`icon-btn ${isSidebarOpen ? 'active' : ''}`}
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                title="Toggle Chat History"
                style={{ marginRight: 8, marginLeft: -4, WebkitAppRegion: 'no-drag' }}
              >
                <Menu size={16} color="#fff" />
              </button>
              <Aperture size={16} color="#10b981" />
              <span style={{ fontWeight: 700, letterSpacing: '1px' }}>CAELURA</span>
            </div>
            <div className="header-actions">
              {/* Standby vs Awake Toggle */}
              <button 
                className={`icon-btn ${isAwake ? 'active' : ''}`} 
                onClick={toggleAwakeMode}
                title={isAwake ? "🟢 Active Listening Mode (Click or say 'Bye' to sleep)" : "💤 Silent Standby Mode (Click or say 'Hey Caelura' to wake)"}
                style={isAwake ? { color: '#00ff88', boxShadow: '0 0 10px rgba(0, 255, 136, 0.4)' } : { color: '#94a3b8' }}
              >
                {isAwake ? <Sun size={14} /> : <Moon size={14} />}
              </button>

              <button 
                className={`icon-btn ${isListening ? 'active' : ''}`} 
                onClick={toggleListening}
                title={isListening ? `Mic Hardware Active (${micLevel}%)` : "Enable Microphone"}
                style={isListening ? { color: '#00f0ff' } : {}}
              >
                {isListening ? <Mic size={14} /> : <MicOff size={14} />}
              </button>

              <button className="icon-btn" onClick={() => handleSwitchMode('normal')} title="Expand to Assistant Dashboard">
                <Menu size={14} />
              </button>



              <button 
                className={`icon-btn ${showOpacitySlider ? 'active' : ''}`} 
                onClick={() => setShowOpacitySlider(!showOpacitySlider)}
                title="Adjust Background Opacity"
              >
                <Sliders size={14} />
              </button>

              <button className="icon-btn" onClick={() => handleSwitchMode('sphere')} title="Minimize to Idle Sphere Mode">
                <Minimize2 size={14} />
              </button>

              <button className={`icon-btn ${windowMode === 'fullscreen' ? 'active' : ''}`} onClick={() => handleSwitchMode(windowMode === 'fullscreen' ? 'normal' : 'fullscreen')} title="Toggle Full Screen Workstation">
                <Maximize2 size={14} />
              </button>

              <button className={`icon-btn ${showSettingsModal ? 'active' : ''}`} onClick={() => setShowSettingsModal(!showSettingsModal)} title="Settings & Audio Diagnostics">
                <Settings size={14} />
              </button>

              <button className="icon-btn close" onClick={() => window.caelura?.close()} title="Close Caelura">
                <X size={15} />
              </button>
            </div>
          </div>

          {/* CHAT HISTORY SIDEBAR OVERLAY */}
          <div className={`sidebar-overlay ${isSidebarOpen ? 'open' : ''}`}>
            <div className="sidebar-header">
              <button className="new-chat-btn" onClick={handleNewChat}>
                <Plus size={16} /> New Chat
              </button>
            </div>
            <div className="chat-history-list">
              {Object.entries(chatHistoryList)
                .sort((a,b) => new Date(b[1].updatedAt) - new Date(a[1].updatedAt))
                .map(([id, item]) => (
                <div key={id} className={`chat-history-item ${currentChatId === id ? 'active' : ''}`} onClick={() => loadPastChat(id, item)}>
                  <MessageSquare size={14} color={currentChatId === id ? '#00f0ff' : '#94a3b8'} style={{ minWidth: 14 }} />
                  {editingChatId === id ? (
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveRename(e, id);
                        if (e.key === 'Escape') setEditingChatId(null);
                      }}
                      onBlur={(e) => handleSaveRename(e, id)}
                      autoFocus
                      style={{
                        flex: 1,
                        background: 'rgba(0,0,0,0.5)',
                        border: '1px solid #00f0ff',
                        color: '#fff',
                        borderRadius: 4,
                        padding: '2px 4px',
                        fontSize: '0.85rem',
                        outline: 'none'
                      }}
                    />
                  ) : (
                    <span 
                      className="chat-history-title" 
                      style={{ color: currentChatId === id ? '#fff' : '#cbd5e1' }}
                      onDoubleClick={(e) => handleStartRename(e, id, item.title)}
                    >
                      {item.title}
                    </span>
                  )}
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="chat-history-delete" onClick={(e) => handleStartRename(e, id, item.title)} title="Rename Chat">
                      <Edit2 size={13} />
                    </button>
                    <button className="chat-history-delete" onClick={(e) => handleDeleteChat(e, id)} title="Delete Chat">
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {showOpacitySlider && (
            <div className="opacity-popover">
              <span style={{ fontSize: '0.75rem', color: '#cbd5e1', fontWeight: 600 }}>
                Background Opacity: {Math.round(bgOpacity * 100)}%
              </span>
              <input type="range" min="0.2" max="1.0" step="0.05" value={bgOpacity} onChange={(e) => setBgOpacity(parseFloat(e.target.value))} className="opacity-slider" />
            </div>
          )}



          {/* AWAKE / STANDBY STATUS BANNER */}
          <div
            className={`voice-status-banner ${isAwake ? 'awake' : 'standby'}`}
            onClick={toggleAwakeMode}
            title={isAwake ? "Click to return to Standby" : "Click to Wake Up"}
          >
            <div className={`voice-status-dot ${isVoiceActive ? 'speaking' : ''}`} />
            <span className="voice-status-text">
              {!isListening
                ? '🔇 Microphone Muted'
                : isTranscribing
                ? '✨ Transcribing...'
                : isAwake
                ? isVoiceActive ? '🟢 Listening...' : '🟢 Awake — Say something'
                : '💤 Standby — Say "Hey Caelura"'}
            </span>
            {isAwake && <div className="voice-status-pulse" />}
          </div>

          <div className="feed-area">


            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 6, flex: 1, overflowY: 'auto' }}>
              {chatLog.length === 0 && (
                <div style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center', 
                  height: '100%', 
                  minHeight: '200px',
                  opacity: 0.6,
                  fontFamily: '"Caveat", cursive, sans-serif',
                  fontSize: '1.6rem',
                  color: '#cbd5e1'
                }}>
                  {["What's on your mind?", "Ready to build something amazing?", "Need help organizing your thoughts?", "Shall we optimize some code?", "What are we learning today?"][(currentChatId.charCodeAt(currentChatId.length-1) || 0) % 5]}
                </div>
              )}
              {chatLog.map((log, idx) => (
                <div key={idx} className={`chat-bubble ${log.sender}`}>
                  <strong style={{ display: 'block', fontSize: '0.75rem', color: log.sender === 'ai' ? '#00f0ff' : '#e0aaff', marginBottom: 2 }}>
                    {log.sender === 'ai' ? 'Caelura AI' : 'You'}
                  </strong>
                  <div>{log.text}</div>
                  
                  {log.sender === 'ai' && (
                    <button className="read-aloud-btn" onClick={() => speakAI(log.text)} title="Read this reply out loud">
                      <Volume2 size={12} />
                      <span>Read Aloud</span>
                    </button>
                  )}
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
          </div>

          <div className="footer-bar">
            <input 
              type="text" 
              className="chat-input" 
              placeholder="Ask Caelura anything or assign a task..." 
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
            />
            <button 
              className={`send-btn dynamic-avatar ${isVoiceActive ? 'voice-active' : ''}`} 
              onClick={handleSendMessage} 
              title="Send to Local AI"
              style={isVoiceActive ? { 
                transform: `scale(${1 + (micLevel / 150)})`, 
                boxShadow: `0 0 ${micLevel}px rgba(16, 185, 129, 0.6)` 
              } : {}}
            >
              {(isAwake && chatInput.length === 0) ? <Aperture size={20} color={isVoiceActive ? "#10b981" : "#cbd5e1"} className={isVoiceActive ? "spin-slow" : ""} /> : <Send size={15} />}
            </button>
          </div>

          {/* SETTINGS & AUDIO DIAGNOSTICS MODAL DRAWER */}
          {showSettingsModal && (
            <div className="modal-overlay">
              <div className="modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Activity size={18} color="#00ff88" />
                  <span>Settings & Audio Diagnostics</span>
                </div>
                <button className="icon-btn" onClick={() => setShowSettingsModal(false)}>
                  <X size={16} />
                </button>
              </div>

              {/* NEW: CLOUD AI HYBRID ENGINE SELECTOR */}
              <div className="glass-card" style={{ borderColor: 'rgba(255, 149, 0, 0.5)', background: 'rgba(255, 149, 0, 0.05)', marginBottom: 16 }}>
                <div className="card-title" style={{ justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Zap size={16} color="#ff9500" />
                    <span style={{ color: '#ff9500' }}>AI Brain Engine (Cloud vs Local)</span>
                  </div>
                  <span className="badge" style={{ borderColor: '#ff9500', color: '#ff9500' }}>
                    {apiProvider === 'local' ? '💻 Offline Local' : '⚡ Cloud API'}
                  </span>
                </div>
                <div className="card-body">
                  <div style={{ marginBottom: 12 }}>
                    <label style={{ fontSize: '0.75rem', color: '#cbd5e1', display: 'block', marginBottom: 4 }}>
                      AI Engine Provider:
                    </label>
                    <select 
                      value={apiProvider} 
                      onChange={(e) => {
                        setApiProvider(e.target.value);
                        localStorage.setItem('caelura_provider', e.target.value);
                      }} 
                      className="cyber-input"
                    >
                      <option value="local">Local Ollama (Offline)</option>
                      <option value="gemini">Google Gemini (Auto-Detect Latest)</option>
                      <option value="groq">Groq Llama 3</option>
                    </select>
                  </div>
                  {apiProvider !== 'local' && (
                    <div style={{ marginTop: 8 }}>
                      <label style={{ fontSize: '0.75rem', color: '#cbd5e1', display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>{apiProvider === 'gemini' ? 'Gemini API Key (Chat):' : 'Groq API Key (Chat):'}</span>
                        <a href={apiProvider === 'gemini' ? "https://aistudio.google.com/app/apikey" : "https://console.groq.com/keys"} target="_blank" rel="noreferrer" style={{ color: '#00ff88', textDecoration: 'none' }}>Get Free Key ↗</a>
                      </label>
                      <input 
                        type="password" 
                        className="cyber-input" 
                        placeholder="Paste your API key here... (Saved forever)"
                        value={apiKey}
                        onChange={(e) => {
                          setApiKey(e.target.value);
                          localStorage.setItem('caelura_apikey', e.target.value);
                        }}
                      />
                    </div>
                  )}

                  <div style={{ marginTop: 12 }}>
                    <label style={{ fontSize: '0.75rem', color: '#cbd5e1', display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span>Gemini API Key (Vision Only):</span>
                      <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" style={{ color: '#00ff88', textDecoration: 'none' }}>Get Key ↗</a>
                    </label>
                    <input 
                      type="password" 
                      className="cyber-input" 
                      placeholder="Required for 'See what I see' screen analysis..."
                      value={visionKey}
                      onChange={(e) => {
                        setVisionKey(e.target.value);
                        localStorage.setItem('caelura_visionkey', e.target.value);
                      }}
                      style={{ borderColor: 'rgba(255, 149, 0, 0.5)' }}
                    />
                  </div>
                </div>
              </div>

              {/* NEW: VOICE ENGINE SELECTOR (DISTINCT REGIONAL ACCENTS) */}
              <div className="glass-card" style={{ borderColor: 'rgba(0, 240, 255, 0.5)', background: 'rgba(0, 240, 255, 0.05)' }}>
                <div className="card-title" style={{ justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Radio size={16} color="#00f0ff" />
                    <span>Secretary Voice Studio (Distinct Regional Accents)</span>
                  </div>
                  <span className="badge" style={{ borderColor: '#00f0ff', color: '#00f0ff' }}>
                    {voiceEngine === 'neural' ? '✨ Regional Neural TTS' : '💻 Local System TTS'}
                  </span>
                </div>
                <div className="card-body">
                  Each neural option below hits a <strong>completely distinct regional speech engine</strong> so accents are 100% guaranteed different:
                </div>
                
                {/* Engine Toggle Buttons */}
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button 
                    className={`action-btn secondary ${voiceEngine === 'neural' ? 'active' : ''}`}
                    style={{ 
                      flex: 1, margin: 0, 
                      background: voiceEngine === 'neural' ? 'linear-gradient(135deg, #00f0ff, #7b2cbf)' : 'transparent',
                      borderColor: voiceEngine === 'neural' ? '#00f0ff' : 'rgba(255,255,255,0.15)'
                    }}
                    onClick={() => setVoiceEngine('neural')}
                  >
                    <Globe size={15} />
                    <span>Distinct Regional Accents (Human)</span>
                  </button>
                  <button 
                    className={`action-btn secondary ${voiceEngine === 'local' ? 'active' : ''}`}
                    style={{ 
                      flex: 1, margin: 0, 
                      background: voiceEngine === 'local' ? 'rgba(255,255,255,0.15)' : 'transparent',
                      borderColor: voiceEngine === 'local' ? '#fff' : 'rgba(255,255,255,0.15)'
                    }}
                    onClick={() => setVoiceEngine('local')}
                  >
                    <Laptop size={15} />
                    <span>Local System Voice (Offline)</span>
                  </button>
                </div>

                <div style={{ marginTop: 14 }}>
                  {voiceEngine === 'neural' ? (
                    <>
                      <label style={{ fontSize: '0.75rem', color: '#00f0ff', fontWeight: 600, display: 'block', marginBottom: 6 }}>
                        Select Regional Neural Accent Pack:
                      </label>
                      <select 
                        value={neuralVoiceName} 
                        onChange={(e) => setNeuralVoiceName(e.target.value)}
                        style={{ 
                          width: '100%', background: '#090c10', color: '#00ff88', border: '1px solid rgba(0, 255, 136, 0.4)', 
                          padding: '10px 12px', borderRadius: 8, fontFamily: 'Outfit, sans-serif', outline: 'none', fontSize: '0.85rem', fontWeight: 600
                        }}
                      >
                        <option value="US_Salli">🇺🇸 American Calm Secretary (US English — Soft & Professional)</option>
                        <option value="UK_Amy">🇬🇧 British Executive Secretary (UK English — Refined & Elegant)</option>
                        <option value="AU_Nicole">🇦🇺 Australian Companion (AU English — Friendly & Relaxed)</option>
                        <option value="IN_Aditi">🇮🇳 Indian Professional (IN English — Articulate & Clear)</option>
                        <option value="US_Joanna">🇺🇸 American Warm Tone (US English — Warm & Attentive)</option>
                      </select>
                    </>
                  ) : (
                    <>
                      <label style={{ fontSize: '0.75rem', color: '#cbd5e1', fontWeight: 600, display: 'block', marginBottom: 4 }}>
                        Select System Voice ({availableVoices.length} available):
                      </label>
                      <select 
                        value={selectedVoiceName} 
                        onChange={(e) => setSelectedVoiceName(e.target.value)}
                        style={{ 
                          width: '100%', background: '#090c10', color: '#00f0ff', border: '1px solid rgba(0, 240, 255, 0.3)', 
                          padding: '8px 12px', borderRadius: 8, fontFamily: 'Outfit, sans-serif', outline: 'none', fontSize: '0.8rem'
                        }}
                      >
                        {availableVoices.map((v, i) => (
                          <option key={i} value={v.name}>
                            {v.name} ({v.lang}) {v.default ? ' [Default]' : ''}
                          </option>
                        ))}
                      </select>

                      <div style={{ display: 'flex', gap: 16, marginTop: 12 }}>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '0.75rem', color: '#cbd5e1', display: 'flex', justifyContent: 'space-between' }}>
                            <span>Pitch (Calm Tone):</span>
                            <strong style={{ color: '#00ff88' }}>{voicePitch}x</strong>
                          </label>
                          <input 
                            type="range" min="0.5" max="1.4" step="0.02" 
                            value={voicePitch} 
                            onChange={(e) => setVoicePitch(parseFloat(e.target.value))} 
                            style={{ width: '100%', accentColor: '#00ff88', marginTop: 4 }}
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '0.75rem', color: '#cbd5e1', display: 'flex', justifyContent: 'space-between' }}>
                            <span>Rate (Speed):</span>
                            <strong style={{ color: '#00ff88' }}>{voiceRate}x</strong>
                          </label>
                          <input 
                            type="range" min="0.5" max="1.4" step="0.02" 
                            value={voiceRate} 
                            onChange={(e) => setVoiceRate(parseFloat(e.target.value))} 
                            style={{ width: '100%', accentColor: '#00ff88', marginTop: 4 }}
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <button 
                  className="action-btn" 
                  style={{ marginTop: 14, background: 'linear-gradient(135deg, #00ff88, #00f0ff)', color: '#050014', fontWeight: 700 }} 
                  onClick={() => speakAI(`Hello. I am Caelura, your personal AI secretary. Listen to how distinct and natural my regional accent sounds now.`)}
                >
                  <Volume2 size={16} />
                  <span>Test {voiceEngine === 'neural' ? `Regional Accent (${neuralVoiceName})` : 'Local OS Voice'} Tone</span>
                </button>
              </div>

              {/* LIVE AUDIO DIAGNOSTICS CARD */}
              <div className="glass-card" style={{ borderColor: micError ? 'rgba(255, 59, 48, 0.4)' : 'rgba(0, 240, 255, 0.4)', background: 'rgba(0, 240, 255, 0.05)' }}>
                <div className="card-title" style={{ justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Mic size={16} color="#00ff88" />
                    <span>Live Microphone Hardware Monitor</span>
                  </div>
                  <span className="badge">{micLevel}% Level</span>
                </div>
                
                <div className="card-body" style={{ marginTop: 6 }}>
                  {micError ? (
                    <div style={{ color: '#ff3b30', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                      <AlertTriangle size={16} />
                      <span>{micError}</span>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span>Status: <strong style={{ color: '#00ff88' }}>{micStatusText}</strong></span>
                        <span>Speaking (&gt;30%): <strong style={{ color: isVoiceActive ? '#00ff88' : '#94a3b8' }}>{isVoiceActive ? 'YES 🎙️' : 'No'}</strong></span>
                      </div>
                      
                      <div style={{ width: '100%', height: 10, background: 'rgba(0,0,0,0.5)', borderRadius: 5, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.1)', marginTop: 8 }}>
                        <div style={{ width: `${micLevel}%`, height: '100%', background: 'linear-gradient(90deg, #00ff88, #00f0ff, #b000ff)', transition: 'width 0.05s linear' }}></div>
                      </div>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button className="action-btn secondary" style={{ margin: 0, flex: 1 }} onClick={startAudioAnalyzer}>
                    <RefreshCw size={15} />
                    <span>Restart Mic Driver</span>
                  </button>
                </div>
              </div>

              {/* ZERO-TRUST VAULT CARD */}
              <div className="glass-card">
                <div className="card-title">
                  <Lock size={16} color="#00ff88" />
                  <span>Zero-Trust Local Memory ({Object.keys(vaultData).length} items)</span>
                </div>
                <div className="card-body">
                  All your habits, preferences, and automated actions are encrypted with AES-256 on your local disk. No third-party API can ever access or read this data.
                </div>
                {Object.keys(vaultData).length > 0 && (
                  <button className="action-btn secondary" style={{ marginTop: 10 }} onClick={handleClearVault}>
                    <span>Wipe Local Vault Memory</span>
                  </button>
                )}
              </div>

              {Object.entries(vaultData).map(([key, item]) => (
                <div key={key} className="glass-card" style={{ borderColor: 'rgba(0, 255, 136, 0.25)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#00ff88', fontSize: '0.8rem', fontWeight: 600 }}>
                    <span>🔒 {key}</span>
                    <span style={{ fontSize: '0.7rem', color: '#64748b' }}>{new Date(item.timestamp).toLocaleTimeString()}</span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#cbd5e1', marginTop: 4 }}>
                    <strong>Decrypted Event:</strong> {item.decryptedValue?.type} — {item.decryptedValue?.details}
                  </div>
                  <div className="code-box">
                    <span style={{ color: '#64748b' }}>Raw AES-256 Disk Hex: </span>
                    {item.rawEncrypted}
                  </div>
                </div>
              ))}

              <div className="glass-card">
                <div className="card-title">
                  <HardDrive size={16} color="#00f0ff" />
                  <span>Rolling Cache & Storage Savings</span>
                </div>
                <div className="card-body">
                  To keep your SSD clean and prevent RAM bloating, Caelura uses semantic compression and automatically deletes raw screen captures after your selected timeframe.
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                  {[3, 7, 30].map(days => (
                    <button 
                      key={days} 
                      className={`action-btn secondary ${cacheDays === days ? 'active' : ''}`}
                      style={{ 
                        flex: 1, 
                        margin: 0, 
                        borderColor: cacheDays === days ? '#00f0ff' : 'rgba(255,255,255,0.1)',
                        background: cacheDays === days ? 'rgba(0, 240, 255, 0.15)' : 'transparent',
                        color: cacheDays === days ? '#00f0ff' : '#fff'
                      }}
                      onClick={() => setCacheDays(days)}
                    >
                      {days} Days Cache
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
