import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

/**
 * Voice typing for the chat: the browser's own speech recognition (free, no key). Speak Hindi, English or Hinglish;
 * it is written in Hinglish (Roman letters), each pause ends a sentence with "?" (question words) or ".", and spoken
 * commands work ("question mark", "full stop", "comma", "nayi line").
 */

export type VoiceMode = "hinglish" | "hi";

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

export function VoiceButton({ text, setText, disabled }: { text: string; setText: (t: string) => void; disabled?: boolean }) {
  const { toast } = useToast();
  const SR = typeof window !== "undefined" ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;
  const [listening, setListening] = useState(false);
  const rec = useRef<any>(null);
  const base = useRef("");
  const textRef = useRef(text); textRef.current = text;
  useEffect(() => () => rec.current?.abort?.(), []);
  if (!SR) return null; // browsers without voice typing (e.g. Firefox)

  function start() {
    base.current = textRef.current.trim();
    const r = new SR();
    r.lang = "hi-IN"; r.continuous = true; r.interimResults = true; // understands Hindi + English mixed speech
    r.onresult = (e: any) => {
      let fin = ""; let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const t = devanagariToHinglish(e.results[i][0].transcript);
        if (e.results[i].isFinal) fin = join(fin, punctuate(t, "hinglish")); else interim += t;
      }
      setText(join(join(base.current, fin), interim.trim()));
    };
    r.onerror = (e: any) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast({ title: "Microphone blocked", description: "Allow the microphone for this site (lock icon next to the address), then press the mic again.", variant: "destructive" });
      else if (e.error === "no-speech") toast({ title: "Didn't hear anything", description: "Press the mic and speak again." });
      else if (e.error !== "aborted") toast({ title: "Voice typing stopped", description: e.error });
    };
    r.onend = () => setListening(false);
    rec.current = r;
    try { r.start(); setListening(true); } catch { setListening(false); }
  }
  function stop() { rec.current?.stop(); setListening(false); }

  return (
    <Button type="button" size="icon" disabled={disabled} variant={listening ? "destructive" : "outline"} className={listening ? "animate-pulse" : ""}
      title={listening ? "Stop" : "Speak instead of typing (Hindi, English or Hinglish). Say \"question mark\" or \"nayi line\" if needed."}
      onClick={() => (listening ? stop() : start())}>
      {listening ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
    </Button>
  );
}
