"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, RotateCcw, Send, X } from "lucide-react";
import { api, VoiceLanguageChoice } from "@/lib/api";

export const maxRecordingMs = 30_000;

type Phase = "stopped" | "requesting" | "recording" | "transcribing" | "ready" | "searching" | "speaking" | "failed";
type RecordingSession = {
  recorder: MediaRecorder;
  stream: MediaStream;
  choice: VoiceLanguageChoice;
  chunks: BlobPart[];
  discard: boolean;
};

type Props = {
  busy: boolean;
  onSend: (text: string, choice: VoiceLanguageChoice, signal: AbortSignal) => Promise<string | null>;
  onSpeak: (text: string, choice: VoiceLanguageChoice, signal: AbortSignal) => Promise<boolean>;
};

const statusText: Record<Phase, string> = {
  stopped: "Voice stopped. You can record a question or type one below.",
  requesting: "Waiting for microphone permission...",
  recording: "Recording. Press Stop when you finish.",
  transcribing: "Transcribing your recording...",
  ready: "Transcript ready. Correct it before sending.",
  searching: "Searching this store and preparing your answer...",
  speaking: "Speaking the answer. The text and sources are shown above.",
  failed: "Voice request failed. Retry or type your question below.",
};

function filename(type: string) {
  if (type.includes("mp4")) return "question.m4a";
  if (type.includes("ogg")) return "question.ogg";
  if (type.includes("wav")) return "question.wav";
  return "question.webm";
}

export default function VoiceControls({ busy, onSend, onSpeak }: Props) {
  const [choice, setChoice] = useState<VoiceLanguageChoice>("english");
  const [phase, setPhase] = useState<Phase>("stopped");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [hasRetryAudio, setHasRetryAudio] = useState(false);
  const sessionRef = useRef<RecordingSession | null>(null);
  const audioRef = useRef<{ blob: Blob; choice: VoiceLanguageChoice } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const timerRef = useRef<number | null>(null);
  const requestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current += 1;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      controllerRef.current?.abort();
      const session = sessionRef.current;
      if (session) {
        session.discard = true;
        if (session.recorder.state !== "inactive") session.recorder.stop();
        session.stream.getTracks().forEach((track) => track.stop());
      }
      window.speechSynthesis?.cancel();
    };
  }, []);

  function clearTimer() {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  async function transcribe(blob: Blob, languageChoice: VoiceLanguageChoice) {
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase("transcribing");
    setError("");
    const form = new FormData();
    form.append("audio", blob, filename(blob.type));
    form.append("languageChoice", languageChoice);
    try {
      const result = await api<{ text: string }>("/voice/transcribe", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      if (!mountedRef.current || controller.signal.aborted) return;
      if (!result.text.trim()) throw new Error("No speech was recognized. Please record again.");
      setTranscript(result.text.trim().slice(0, 1000));
      audioRef.current = null;
      setHasRetryAudio(false);
      setPhase("ready");
    } catch (cause) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Could not transcribe the recording.");
      setPhase("failed");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function stopRecording() {
    clearTimer();
    const session = sessionRef.current;
    if (session?.recorder.state === "recording") session.recorder.stop();
  }

  async function startRecording() {
    if (busy || phase === "requesting" || phase === "recording" || phase === "transcribing" ||
      phase === "searching" || phase === "speaking") return;
    setError("");
    setNotice("");
    setTranscript("");
    audioRef.current = null;
    setHasRetryAudio(false);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio. You can still type a question below.");
      setPhase("failed");
      return;
    }
    const request = ++requestRef.current;
    setPhase("requesting");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaStream = stream;
      if (!mountedRef.current || request !== requestRef.current) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
      const session: RecordingSession = { recorder, stream: mediaStream, choice, chunks: [], discard: false };
      sessionRef.current = session;
      recorder.ondataavailable = (event) => {
        if (event.data.size) session.chunks.push(event.data);
      };
      recorder.onerror = () => {
        session.discard = true;
        clearTimer();
        if (recorder.state !== "inactive") recorder.stop();
        mediaStream.getTracks().forEach((track) => track.stop());
        if (mountedRef.current) {
          setError("Recording failed. You can retry or type your question below.");
          setPhase("failed");
        }
      };
      recorder.onstop = () => {
        clearTimer();
        mediaStream.getTracks().forEach((track) => track.stop());
        if (sessionRef.current === session) sessionRef.current = null;
        if (session.discard || !mountedRef.current) return;
        const type = recorder.mimeType.split(";")[0] || "audio/webm";
        const blob = new Blob(session.chunks, { type });
        session.chunks = [];
        if (!blob.size) {
          setError("No audio was recorded. Please try again.");
          setPhase("failed");
          return;
        }
        audioRef.current = { blob, choice: session.choice };
        setHasRetryAudio(true);
        void transcribe(blob, session.choice);
      };
      recorder.start();
      setPhase("recording");
      timerRef.current = window.setTimeout(stopRecording, maxRecordingMs);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (!mountedRef.current || request !== requestRef.current) return;
      setError("Microphone access was denied or unavailable. You can still type a question below.");
      setPhase("failed");
    }
  }

  function cancelVoice() {
    requestRef.current += 1;
    clearTimer();
    controllerRef.current?.abort();
    controllerRef.current = null;
    const session = sessionRef.current;
    if (session) {
      session.discard = true;
      if (session.recorder.state !== "inactive") session.recorder.stop();
      session.stream.getTracks().forEach((track) => track.stop());
      sessionRef.current = null;
    }
    window.speechSynthesis?.cancel();
    audioRef.current = null;
    setHasRetryAudio(false);
    setTranscript("");
    setError("");
    setNotice("");
    setPhase("stopped");
  }

  async function sendTranscript() {
    const text = transcript.trim();
    if (busy || text.length < 2) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setError("");
    setNotice("");
    setPhase("searching");
    try {
      const answer = await onSend(text, choice, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;
      if (!answer) {
        setPhase("failed");
        return;
      }
      setPhase("speaking");
      const spoken = await onSpeak(answer, choice, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return;
      if (!spoken) setNotice("Spoken output is unavailable or muted. The answer and sources remain above.");
      setTranscript("");
      setPhase("stopped");
    } catch (cause) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Could not answer this voice question.");
      setPhase("failed");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  const active = phase === "requesting" || phase === "recording" || phase === "transcribing" || phase === "searching" || phase === "speaking";
  const canRecord = !busy && !active;

  return (
    <section aria-label="Voice question" className="mt-3 min-w-0 rounded-2xl border border-zinc-200 bg-zinc-50 p-3 dark:border-white/10 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="voice-language" className="text-sm text-zinc-700 dark:text-zinc-300">Voice language</label>
        <select id="voice-language" value={choice}
          disabled={active || busy}
          onChange={(event) => setChoice(event.target.value as VoiceLanguageChoice)}
          className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 dark:border-white/15 dark:bg-zinc-950 dark:text-white">
          <option value="english">English</option>
          <option value="urdu">Urdu</option>
          <option value="roman-urdu">Roman Urdu</option>
        </select>
        {phase === "recording" ? (
          <button type="button" onClick={stopRecording}
            className="inline-flex items-center gap-2 rounded-lg bg-red-500 px-3 py-2 text-sm text-white">
            <MicOff className="h-4 w-4" /> Stop
          </button>
        ) : (
          <button type="button" onClick={() => void startRecording()} disabled={!canRecord}
            className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-black">
            <Mic className="h-4 w-4" /> Record
          </button>
        )}
        {(active || phase === "ready" || phase === "failed") && (
          <button type="button" onClick={cancelVoice}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-700 dark:border-white/15 dark:text-zinc-300">
            <X className="h-4 w-4" /> Cancel
          </button>
        )}
      </div>
      <p role="status" className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">{statusText[phase]}</p>
      <p className="mt-1 text-xs text-zinc-500">Recording stops automatically after 30 seconds.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {notice && <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">{notice}</p>}
      {transcript && (
        <div className="mt-3">
          <label htmlFor="voice-transcript" className="text-sm text-zinc-700 dark:text-zinc-300">Transcript — edit before sending</label>
          <textarea id="voice-transcript" value={transcript} maxLength={1000} rows={3}
            dir={choice === "urdu" ? "rtl" : choice === "roman-urdu" ? "auto" : "ltr"}
            disabled={phase === "searching" || phase === "speaking"}
            onChange={(event) => setTranscript(event.target.value)}
            className={"mt-1 w-full min-w-0 rounded-lg border border-zinc-300 bg-white p-3 text-sm text-zinc-950 outline-none [overflow-wrap:anywhere] dark:border-white/15 dark:bg-zinc-950 dark:text-white " + (choice === "urdu" ? "chat-answer-urdu" : "")} />
          {choice === "roman-urdu" && (
            <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
              If transcription used Urdu script, rewrite it in Latin letters before sending.
            </p>
          )}
          {(phase === "ready" || phase === "failed") && (
            <button type="button" onClick={() => void sendTranscript()} disabled={busy || transcript.trim().length < 2}
              className="mt-2 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white disabled:opacity-50 dark:bg-emerald-500 dark:text-black">
              <Send className="h-4 w-4" /> Send corrected transcript
            </button>
          )}
        </div>
      )}
      {phase === "failed" && hasRetryAudio && (
        <button type="button" onClick={() => {
          const audio = audioRef.current;
          if (audio) void transcribe(audio.blob, audio.choice);
        }} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-700 dark:border-white/15 dark:text-zinc-300">
          <RotateCcw className="h-4 w-4" /> Retry transcription
        </button>
      )}
    </section>
  );
}
