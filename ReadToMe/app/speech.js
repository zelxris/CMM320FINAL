export const RATES = { slow: 0.75, normal: 1, fast: 1.25 };
export const NO_THAI = "ไม่พบเสียงภาษาไทยในเครื่อง เพิ่มเสียงภาษาไทยในการตั้งค่าอุปกรณ์ แล้วเปิดหน้านี้ใหม่";
export const NO_SPEECH = "เบราว์เซอร์นี้อ่านออกเสียงไม่ได้ ลองเปิดด้วยเบราว์เซอร์อื่น";

const NO_ENGLISH = "ไม่พบเสียงภาษาอังกฤษในเครื่อง เลือกเสียงอ่านในการตั้งค่าเสียงหรือติดตั้งเสียงภาษาอังกฤษ";
const SOUND_FAILED = "เริ่มเสียงไม่ได้ ลองกดอีกครั้ง หรือเลือกเสียงอื่นในการตั้งค่าเสียง";
const THAI = /\p{Script=Thai}/u;
const LATIN = /\p{Script=Latin}/u;

export function voiceLanguage(voice) {
  return voice.lang.toLowerCase().split(/[-_]/)[0];
}

function preferredVoice(voices, language) {
  const matches = voices.filter((voice) => voiceLanguage(voice) === language);
  return matches.find((voice) => voice.default) ?? matches[0];
}

function segments(text, locale, granularity) {
  if (typeof Intl.Segmenter === "function") {
    return Array.from(new Intl.Segmenter(locale, { granularity }).segment(text), ({ segment }) => segment);
  }
  if (granularity === "sentence") return text.split(/(?<=[.!?…。！？])\s+/u);
  if (granularity === "word") return text.match(/\s+|\S+/gu) ?? [];
  return text.match(/\P{Mark}\p{Mark}*|\p{Mark}+/gu) ?? [];
}

// Keep utterances short enough for browser speech engines, with Thai word boundaries where possible.
export function splitReading(text, locale, limit = 112) {
  const chunks = [];
  let chunk = "";

  function saveChunk() {
    if (chunk.trim()) chunks.push(chunk.trim());
    chunk = "";
  }

  for (const line of text.split(/\r?\n/u)) {
    for (const sentence of segments(line, locale, "sentence")) {
      if (sentence.length <= limit) {
        if (chunk.length + sentence.length > limit) saveChunk();
        chunk += sentence;
        continue;
      }
      saveChunk();
      for (const word of segments(sentence, locale, "word")) {
        const parts = word.length > limit ? segments(word, locale, "grapheme") : [word];
        for (const part of parts) {
          if (chunk.length + part.length > limit) saveChunk();
          chunk += part;
        }
      }
      saveChunk();
    }
    saveChunk();
  }
  return chunks;
}

function alignedOffset(text, offset, locale) {
  let position = 0;
  for (const grapheme of segments(text, locale, "grapheme")) {
    if (position + grapheme.length > offset) return position;
    position += grapheme.length;
  }
  return 0;
}

export class SpeechPlayer {
  constructor({ onState, onBusy, onAuxError }) {
    this.synth = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window
      ? window.speechSynthesis : null;
    this.onState = onState;
    this.onBusy = onBusy;
    this.onAuxError = onAuxError;
    this.restartOnResume = /Android/i.test(navigator.userAgent);
    this.job = null;
  }

  get voices() {
    return (this.synth?.getVoices() ?? []).filter((voice) =>
      voice.localService && ["th", "en"].includes(voiceLanguage(voice)));
  }

  get isReading() {
    return this.job?.kind === "reading";
  }

  stop() {
    if (!this.job) return;
    const speakingJob = this.job;
    this.job = null;
    clearTimeout(speakingJob.startTimer);
    this.synth.cancel();
    if (this.synth.paused) this.synth.resume();
    this.onBusy();
  }

  stopAuxiliary() {
    if (!this.isReading) this.stop();
  }

  resolveVoice(text, voiceURI) {
    if (!this.synth) return { error: NO_SPEECH };
    const voices = this.voices;
    const language = !THAI.test(text) && LATIN.test(text) ? "en" : "th";
    const voice = voices.find((item) => item.voiceURI === voiceURI)
      ?? preferredVoice(voices, language);
    return voice ? { voice } : { error: language === "th" ? NO_THAI : NO_ENGLISH };
  }

  read(text, voiceURI, rate) {
    this.stop();
    if (!text.trim()) return this.onState("error", "ใส่ข้อความก่อน แล้วกดเริ่มอ่าน");
    const { voice, error } = this.resolveVoice(text, voiceURI);
    if (error) return this.onState("error", error);
    const chunks = splitReading(text, voice.lang);
    const job = { kind: "reading", voice, rate, chunks, index: 0, offset: 0, boundary: 0, paused: false };
    this.job = job;
    this.onBusy();
    this.onState("starting", "กำลังเริ่มอ่าน…");
    this.speakChunk(job);
  }

  guide(text) {
    if (this.isReading || this.job?.kind === "sample") return false;
    const voice = preferredVoice(this.voices, "th");
    if (!voice) return false;
    this.speakAuxiliary("guide", text, voice, 0.95);
    return true;
  }

  sample(voiceURI, rate) {
    if (this.isReading) return "หยุดการอ่านข้อความก่อนลองฟังเสียง";
    const selected = this.voices.find((voice) => voice.voiceURI === voiceURI);
    const text = selected && voiceLanguage(selected) === "en"
      ? "Hello. This is how your reading voice sounds."
      : "สวัสดีค่ะ นี่คือตัวอย่างเสียงอ่าน ลองเลือกความเร็วที่ฟังสบายได้เลย";
    const { voice, error } = this.resolveVoice(text, voiceURI);
    if (error) return error;
    this.speakAuxiliary("sample", text, voice, rate);
    return "";
  }

  speakAuxiliary(kind, text, voice, rate) {
    this.stop();
    const job = { kind, voice, rate, chunks: splitReading(text, voice.lang), index: 0, offset: 0, boundary: 0 };
    this.job = job;
    this.onBusy();
    this.speakChunk(job);
  }

  speakChunk(job) {
    if (this.job !== job || job.paused) return;
    const text = job.chunks[job.index].slice(job.offset);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = job.voice;
    utterance.lang = job.voice.lang;
    utterance.rate = job.rate;
    job.utterance = utterance;
    const current = () => this.job === job && job.utterance === utterance;

    utterance.onstart = () => {
      if (!current()) return;
      clearTimeout(job.startTimer);
      if (job.kind === "reading" && !job.paused) this.onState("reading", "กำลังอ่าน");
    };
    utterance.onboundary = (event) => {
      if (current() && event.charIndex >= 0 && event.charIndex < text.length) {
        job.boundary = Math.max(job.boundary, job.offset + event.charIndex);
      }
    };
    utterance.onend = () => {
      if (!current()) return;
      clearTimeout(job.startTimer);
      job.utterance = null;
      job.index += 1;
      job.offset = 0;
      job.boundary = 0;
      if (job.index < job.chunks.length) {
        this.speakChunk(job);
        return;
      }
      this.job = null;
      this.onBusy();
      if (job.kind === "reading") this.onState("finished", "อ่านจบแล้ว");
    };
    utterance.onerror = (event) => {
      if (!current()) return;
      if (job.paused && ["canceled", "interrupted"].includes(event.error)) {
        job.utterance = null;
        job.offset = alignedOffset(job.chunks[job.index], job.boundary, job.voice.lang);
        return;
      }
      this.fail(job);
    };

    job.startTimer = setTimeout(() => {
      if (current() && !job.paused) this.fail(job);
    }, 7000);
    try {
      this.synth.speak(utterance);
    } catch {
      if (current()) this.fail(job);
    }
  }

  fail(job) {
    this.stop();
    if (job.kind === "reading") this.onState("error", SOUND_FAILED);
    else this.onAuxError(job.kind, SOUND_FAILED);
  }

  pause() {
    if (!this.isReading || this.job.paused) return;
    const job = this.job;
    job.paused = true;
    clearTimeout(job.startTimer);
    if (this.restartOnResume) {
      // Android may end an utterance on pause. Resume from its last reported boundary.
      job.offset = alignedOffset(job.chunks[job.index], job.boundary, job.voice.lang);
      job.utterance = null;
      this.synth.cancel();
    } else {
      this.synth.pause();
    }
    this.onState("paused", "หยุดชั่วคราว");
  }

  resume() {
    if (!this.isReading || !this.job.paused) return;
    const job = this.job;
    job.paused = false;
    this.onState("reading", "กำลังอ่าน");
    this.synth.resume();
    if (!job.utterance) this.speakChunk(job);
  }
}
