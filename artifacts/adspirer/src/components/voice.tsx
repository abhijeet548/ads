import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

/**
 * Voice typing for the chat.
 * - AI voice (workspace has a Gemini key): records WAV in the browser, the server asks Gemini, which hears the tone
 *   (questions get "?") and writes Hinglish in Roman letters. Nothing is stored.
 * - Browser voice (free, no key): live speech recognition + punctuation from pauses and question words, spoken
 *   commands ("question mark", "nayi line"...), and Hindi → Hinglish (Roman letters) conversion.
 */

export type VoiceMode = "hinglish" | "en" | "hi";
const MODES: { id: VoiceMode; label: string; name: string }[] = [
  { id: "hinglish", label: "Hinglish", name: "Hinglish (Roman letters)" },
  { id: "en", label: "EN", name: "English" },
  { id: "hi", label: "हिंदी", name: "हिंदी (Devanagari)" },
];

// ── Hindi (Devanagari) → Hinglish (Roman), the way people type on WhatsApp ──
const CONS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
  "ष": "sh", "स": "s", "ह": "h", "ळ": "l", "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f",
};
const VOW: Record<string, string> = { "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऋ": "ri", "ऑ": "o" };
const MATRA: Record<string, string> = { "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e" };
const NUKTA = "\u093C", VIRAMA = "\u094D", ANUSVARA = "\u0902", CHANDRA = "\u0901", VISARGA = "\u0903";
const DIGITS = "०१२३४५६७८९";

// Everyday words, written the way people type them (incl. English ad words spoken in Hindi mode).
const WORDS: Record<string, string> = {
  "में": "mein", "मैं": "main", "नहीं": "nahi", "नही": "nahi", "हूँ": "hoon", "हूं": "hoon", "क्यों": "kyun", "यह": "yeh", "वह": "woh",
  "चाहिए": "chahiye", "हाँ": "haan", "हां": "haan", "और": "aur", "भी": "bhi", "तो": "to", "पे": "pe", "पर": "par",
  "गूगल": "Google", "मेटा": "Meta", "फेसबुक": "Facebook", "इंस्टाग्राम": "Instagram", "यूट्यूब": "YouTube", "व्हाट्सएप": "WhatsApp",
  "ऐड": "ad", "ऐड्स": "ads", "एड": "ad", "एड्स": "ads", "कैंपेन": "campaign", "कैम्पेन": "campaign", "कैंपेन्स": "campaigns", "बजट": "budget",
  "लाइव": "live", "पॉज़": "pause", "पॉज": "pause", "लीड": "lead", "लीड्स": "leads", "क्लिक": "click", "क्लिक्स": "clicks",
  "रिपोर्ट": "report", "अकाउंट": "account", "वेबसाइट": "website", "फॉर्म": "form", "इमेज": "image", "इमेजेस": "images",
  "वीडियो": "video", "ऑफर": "offer", "प्रोजेक्ट": "project", "डेली": "daily", "मंथली": "monthly", "टारगेट": "target",
  "ऑडियंस": "audience", "कीवर्ड": "keyword", "कीवर्ड्स": "keywords", "सर्च": "search", "डिस्प्ले": "display", "लोकेशन": "location",
  "परफॉर्मेंस": "performance", "रेरा": "RERA", "प्लीज": "please", "प्लीज़": "please", "ओके": "ok", "डन": "done", "ड्राफ्ट": "draft",
};

function translitWord(w: string): string {
  if (WORDS[w]) return WORDS[w];
  // Syllables: [consonant, vowel] where vowel "a" = inherent (may be dropped), "" = virama.
  const syl: { c: string; v: string; inherent: boolean; nasal: boolean }[] = [];
  const chars = Array.from(w.normalize("NFC"));
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i];
    if (chars[i + 1] === NUKTA) { ch += NUKTA; i++; }
    if (CONS[ch] !== undefined) {
      const next = chars[i + 1];
      if (next === VIRAMA) { syl.push({ c: CONS[ch], v: "", inherent: false, nasal: false }); i++; }
      else if (next && MATRA[next] !== undefined) { syl.push({ c: CONS[ch], v: MATRA[next], inherent: false, nasal: false }); i++; }
      else syl.push({ c: CONS[ch], v: "a", inherent: true, nasal: false });
    } else if (VOW[ch] !== undefined) syl.push({ c: "", v: VOW[ch], inherent: false, nasal: false });
    else if (ch === ANUSVARA || ch === CHANDRA) { if (syl.length) syl[syl.length - 1].nasal = true; else syl.push({ c: "", v: "n", inherent: false, nasal: false }); }
    else if (ch === VISARGA) syl.push({ c: "h", v: "", inherent: false, nasal: false });
    else if (DIGITS.includes(ch)) syl.push({ c: String(DIGITS.indexOf(ch)), v: "", inherent: false, nasal: false });
    else syl.push({ c: ch, v: "", inherent: false, nasal: false });
  }
  // Schwa deletion: final inherent "a" drops; a medial inherent "a" drops between two vowel-carrying syllables (VC_CV).
  const hasV = (s?: { v: string }) => !!s && s.v !== "";
  for (let i = syl.length - 1; i >= 0; i--) {
    const s = syl[i];
    if (!s.inherent) continue;
    if (i === syl.length - 1 && i > 0) s.v = "";
    else if (i > 0 && i < syl.length - 1 && hasV(syl[i - 1]) && syl[i + 1].c && hasV(syl[i + 1])) s.v = "";
  }
  let out = "";
  const voiced = syl.filter((s) => s.v).length;
  syl.forEach((s, i) => {
    let v = s.v;
    // Long words: WhatsApp Hinglish writes long vowels short (hamare, chalana); short words keep them (aap, kaam, paas).
    if (voiced >= 3 && i > 0 && v === "aa") v = "a";
    if (voiced >= 3 && i > 0 && v === "ee") v = "i";
    const last = i === syl.length - 1 || (i === syl.length - 2 && !syl[i + 1].v && !syl[i + 1].c);
    if (last && v === "aa") v = "a";            // kya, hota
    if (last && v === "ee") v = "i";            // nahi, bhi
    if (last && v === "oo") v = "u";            // tu, hu
    let n = "";
    if (s.nasal) {
      const nc = syl[i + 1]?.c ?? "";
      n = /^(p|b|m|ph|bh)$/.test(nc) ? "m" : "n";
    }
    out += s.c + v + n;
  });
  return out;
}

export function devanagariToHinglish(s: string): string {
  return s.replace(/[\u0900-\u097F]+/g, (w) => translitWord(w)).replace(/।/g, ".");
}

// ── Punctuation for the browser engine (no tone available: pauses + question words) ──
const COMMANDS: [RegExp, string][] = [
  [/\s*\b(question mark|prashn ?chinh|prashnvachak chinh)\b/gi, "?"],
  [/\s*\b(full stop|period|poorn ?viram|purn ?viram)\b/gi, "."],
  [/\s*\b(comma|alp ?viram)\b/gi, ","],
  [/\s*\b(exclamation mark)\b/gi, "!"],
  [/\s*\b(new line|next line|nayi line|nai line|agli line)\b\s*/gi, "\n"],
];
const Q_START = /^(what|how|why|when|where|who|whom|whose|which|can|could|should|shall|would|will|is|are|am|was|were|do|does|did|have|has|kya|kyun|kyu|kaise|kab|kahan|kahaan|kaun|kon|kitna|kitne|kitni|konsa|kaunsa|kis|kisne|kisko)\b/i;
const Q_ANY = /\b(kya|kyun|kyu|kaise|kab|kahan|kahaan|kaun|kon|kitna|kitne|kitni|konsa|kaunsa|kisne|kisko)\b/i;
const Q_END = /\b(kya|hai na|haina|naa)\s*$/i;
const Q_DEV = /(क्या|क्यों|कैसे|कब|कहाँ|कहां|कौन|कितना|कितने|कितनी|किसने|किसको)/;

export function punctuate(seg: string, mode: VoiceMode): string {
  let s = seg.trim();
  if (!s) return "";
  for (const [re, p] of COMMANDS) s = s.replace(re, p);
  s = s.replace(/\s+([?.!,])/g, "$1").trim();
  if (!/[?.!,।\n]$/.test(s)) {
    const isQ = mode === "hi" ? Q_DEV.test(s) : (Q_START.test(s) || Q_ANY.test(s) || Q_END.test(s));
    s += isQ ? "?" : mode === "hi" ? "।" : ".";
  }
  if (mode !== "hi") s = s.replace(/(^|[.?!]\s+|\n)([a-z])/g, (_m, a, b) => a + b.toUpperCase());
  return s;
}

function join(base: string, add: string) {
  if (!add) return base;
  if (!base) return add;
  return /\n$/.test(base) || /^\n/.test(add) ? base + add : `${base} ${add}`;
}

// ── WAV recorder (16 kHz mono) for AI voice ──
class WavRecorder {
  private ctx?: AudioContext; private stream?: MediaStream; private node?: ScriptProcessorNode; private src?: MediaStreamAudioSourceNode;
  private chunks: Float32Array[] = []; private rate = 48000;
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    this.ctx = new AudioContext();
    this.rate = this.ctx.sampleRate;
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    this.src.connect(this.node); this.node.connect(this.ctx.destination);
  }
  async stop(): Promise<Blob> {
    this.node?.disconnect(); this.src?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => {});
    const len = this.chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(len); let o = 0;
    for (const c of this.chunks) { all.set(c, o); o += c.length; }
    this.chunks = [];
    // Downsample to 16 kHz.
    const ratio = this.rate / 16000, outLen = Math.floor(all.length / ratio), pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio), end = Math.min(all.length, Math.floor((i + 1) * ratio));
      let sum = 0; for (let j = start; j < end; j++) sum += all[j];
      const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf);
    const w = (p: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(p + i, s.charCodeAt(i)); };
    w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
    dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    return new Blob([buf], { type: "audio/wav" });
  }
  cancel() { this.node?.disconnect(); this.src?.disconnect(); this.stream?.getTracks().forEach((t) => t.stop()); this.ctx?.close().catch(() => {}); this.chunks = []; }
}

const MAX_SECONDS = 120;

export function VoiceButton({ text, setText, aiVoice, disabled }: { text: string; setText: (t: string) => void; aiVoice: boolean; disabled?: boolean }) {
  const { toast } = useToast();
  const SR = typeof window !== "undefined" ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;
  const canRecord = typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== "undefined";
  const useAi = aiVoice && canRecord;
  const [state, setState] = useState<"idle" | "listening" | "writing">("idle");
  const [secs, setSecs] = useState(0);
  const [mode, setMode] = useState<VoiceMode>(() => (localStorage.getItem("voiceMode") as VoiceMode) || "hinglish");
  const rec = useRef<any>(null);
  const wav = useRef<WavRecorder | null>(null);
  const base = useRef("");
  const finals = useRef("");
  const timer = useRef<number | null>(null);
  const textRef = useRef(text); textRef.current = text;

  useEffect(() => () => { rec.current?.abort?.(); wav.current?.cancel(); if (timer.current) clearInterval(timer.current); }, []);
  if (!useAi && !SR) return null; // e.g. Firefox without a Gemini key

  const micError = (name?: string) => {
    if (name === "NotAllowedError" || name === "not-allowed" || name === "service-not-allowed") toast({ title: "Microphone blocked", description: "Allow the microphone for this site (lock icon next to the address), then press the mic again.", variant: "destructive" });
    else if (name === "no-speech") toast({ title: "Didn't hear anything", description: "Press the mic and speak again." });
    else if (name && name !== "aborted") toast({ title: "Voice typing stopped", description: name });
  };
  const startClock = () => { setSecs(0); timer.current = window.setInterval(() => setSecs((s) => { if (s + 1 >= MAX_SECONDS) stop(); return s + 1; }), 1000); };
  const stopClock = () => { if (timer.current) clearInterval(timer.current); timer.current = null; };

  async function start() {
    base.current = textRef.current.trim(); finals.current = "";
    if (useAi) {
      try { wav.current = new WavRecorder(); await wav.current.start(); setState("listening"); startClock(); }
      catch (e) { wav.current = null; micError((e as Error).name); }
      return;
    }
    const r = new SR();
    r.lang = mode === "en" ? "en-IN" : "hi-IN"; r.continuous = true; r.interimResults = true;
    r.onresult = (e: any) => {
      let interim = ""; let fin = "";
      for (let i = 0; i < e.results.length; i++) {
        let t = e.results[i][0].transcript;
        if (mode === "hinglish") t = devanagariToHinglish(t);
        if (e.results[i].isFinal) fin = join(fin, punctuate(t, mode)); else interim += t;
      }
      finals.current = fin;
      setText(join(join(base.current, fin), interim.trim()));
    };
    r.onerror = (e: any) => micError(e.error);
    r.onend = () => { setState("idle"); stopClock(); };
    rec.current = r;
    try { r.start(); setState("listening"); startClock(); } catch { setState("idle"); }
  }

  async function stop() {
    stopClock();
    if (!useAi) { rec.current?.stop(); setState("idle"); return; }
    const w = wav.current; wav.current = null;
    if (!w) { setState("idle"); return; }
    setState("writing");
    try {
      const blob = await w.stop();
      if (blob.size < 16000) { toast({ title: "Too short", description: "Hold on a moment longer while speaking." }); return; }
      const res = await fetch(`/api/assistant/transcribe?script=${mode === "hi" ? "devanagari" : "roman"}`, { method: "POST", credentials: "include", headers: { "Content-Type": "audio/wav" }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { toast({ title: "Voice not converted", description: j.error ?? res.statusText, variant: "destructive" }); return; }
      if (!j.text) { toast({ title: "Didn't hear anything", description: "Press the mic and speak again." }); return; }
      setText(join(base.current, String(j.text)));
    } catch (e) { toast({ title: "Voice not converted", description: (e as Error).message, variant: "destructive" }); }
    finally { setState("idle"); }
  }

  function switchMode() {
    if (state !== "idle") return;
    const next = MODES[(MODES.findIndex((m) => m.id === mode) + 1) % MODES.length];
    setMode(next.id); localStorage.setItem("voiceMode", next.id);
    toast({ title: `Voice: ${next.name}`, description: useAi ? "AI voice: understands tone and Hinglish." : "Browser voice. Tip: say \"question mark\" or \"nayi line\"." });
  }
  const cur = MODES.find((m) => m.id === mode) ?? MODES[0];
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  return (
    <div className="flex flex-col items-center gap-0.5">
      <Button type="button" size="icon" disabled={disabled || state === "writing"}
        variant={state === "listening" ? "destructive" : "outline"} className={state === "listening" ? "animate-pulse" : ""}
        title={state === "listening" ? "Stop and write" : `Speak instead of typing: ${cur.name}${useAi ? " (AI voice)" : ""}`}
        onClick={() => (state === "listening" ? stop() : start())}>
        {state === "writing" ? <Loader2 className="h-4 w-4 animate-spin" /> : state === "listening" ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
      </Button>
      {state === "listening"
        ? <span className="text-[10px] leading-none text-red-600">{mmss}</span>
        : <button type="button" onClick={switchMode} className="text-[10px] leading-none text-muted-foreground underline" title="Change voice language">{cur.label}{useAi ? " · AI" : ""}</button>}
    </div>
  );
}
