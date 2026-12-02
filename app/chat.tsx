"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type FileUIPart, type SourceUrlUIPart, type UIMessage } from "ai";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import AnalysisPanel from "./analysis-panel";
import type { PrzebiegSesji } from "../lib/session-process";
import type { GeneratedImageOutput } from "../lib/image-tool";
import {
  ANALYZE_FILE_TYPES,
  MAX_ANALYZE_IMAGE_BYTES,
  MAX_ANALYZE_PDF_BYTES,
  MAX_ANALYZE_QUESTION,
  type FileAnalysis,
  type FileAnalysisResponse,
} from "../lib/file-analysis";

function messageText(m: UIMessage) {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

/** Źródła z wyszukiwania w internecie (bez powtórzeń tego samego linku). */
function messageSources(m: UIMessage): SourceUrlUIPart[] {
  const seen = new Set<string>();
  return m.parts.filter((p): p is SourceUrlUIPart => {
    if (p.type !== "source-url" || seen.has(p.url)) return false;
    seen.add(p.url);
    return true;
  });
}

/** Etykiety narzędzi pokazywane nad odpowiedzią. */
const TOOL_LABELS: Record<string, string> = {
  web_search: "🔎 wyszukiwanie",
  aktualnyCzas: "🕒 aktualnyCzas",
  przebiegSesji: "🗺️ przebiegSesji",
  generujObraz: "🎨 generujObraz",
};

/** Wywołania narzędzia generujObraz w wiadomości (stan + wynik). */
function imageToolParts(m: UIMessage) {
  return m.parts.filter((p) => isToolUIPart(p) && getToolName(p) === "generujObraz") as unknown as Array<{
    toolCallId: string;
    state: string;
    input?: { opis?: string };
    output?: GeneratedImageOutput;
    errorText?: string;
  }>;
}

/** Wynik generujObraz w historii bez pliku — serwer i tak oddaje modelowi tylko „obraz wygenerowany”. */
function slimForRequest(messages: UIMessage[]): UIMessage[] {
  return messages.map((m) => ({
    ...m,
    parts: m.parts.map((p) =>
      isToolUIPart(p) && getToolName(p) === "generujObraz" && p.state === "output-available" && p.output
        ? { ...p, output: { ...(p.output as GeneratedImageOutput), image: null } }
        : p,
    ),
  })) as UIMessage[];
}

/** Czat rozmawia z jednym endpointem agenta w trybie "chat". */
const chatTransport = new DefaultChatTransport<UIMessage>({
  api: "/api/agent",
  prepareSendMessagesRequest: ({ id, messages, body }) => ({
    body: { ...body, id, mode: "chat", messages: slimForRequest(messages) },
  }),
});

/** Wynik narzędzia przebiegSesji w danej wiadomości (jeśli było użyte i skończyło działać). */
function sessionTimeline(m: UIMessage): PrzebiegSesji | null {
  for (const p of m.parts) {
    if (isToolUIPart(p) && getToolName(p) === "przebiegSesji" && p.state === "output-available") {
      return p.output as PrzebiegSesji;
    }
  }
  return null;
}

const ETAP_LABEL: Record<string, string> = { przed: "Przed sesją", "w trakcie": "W dniu sesji", po: "Po sesji" };

/** Oś czasu sesji: etapy → kroki. */
function SessionTimeline({ data }: { data: PrzebiegSesji }) {
  const etapy = [...new Set(data.kroki.map((k) => k.etap))];
  return (
    <div className="timeline">
      <div className="timeline-title">
        Jak przebiega sesja{data.pakiet ? ` · ${data.pakiet}` : ""}
      </div>
      {etapy.map((etap) => (
        <section key={etap} className="timeline-stage">
          <h4>{ETAP_LABEL[etap] ?? etap}</h4>
          <ol>
            {data.kroki
              .filter((k) => k.etap === etap)
              .map((k) => (
                <li key={k.tytul}>
                  <span className="timeline-icon" aria-hidden="true">{k.ikona}</span>
                  <div>
                    <strong>{k.tytul}</strong>
                    {k.zrodlo === "dobra praktyka" && <span className="timeline-tag">dobra praktyka</span>}
                    <p>{k.opis}</p>
                  </div>
                </li>
              ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

/**
 * Narzędzia użyte w odpowiedzi — PO KOLEI, tak jak wołał je agent.
 * Kolejne wywołania tego samego narzędzia jedno po drugim łączymy w „×2”, „×3”.
 */
function usedTools(m: UIMessage): { name: string; count: number }[] {
  const order: string[] = [];
  let step = 0;
  let searchStep = -1;
  for (const p of m.parts) {
    if (p.type === "step-start") step++;
    if (isToolUIPart(p)) order.push(getToolName(p));
    // Wyszukiwanie wykonuje OpenRouter po swojej stronie — ślad po nim to źródła (raz na krok).
    if (p.type === "source-url" && searchStep !== step) {
      order.push("web_search");
      searchStep = step;
    }
  }
  const out: { name: string; count: number }[] = [];
  for (const name of order) {
    const last = out[out.length - 1];
    if (last && last.name === name) last.count++;
    else out.push({ name, count: 1 });
  }
  return out;
}

/** Czy agent został przerwany przez limit kroków (z metadanych wysłanych przez /api/agent). */
function stepLimitInfo(m: UIMessage): { reached: boolean; limit: number } {
  const meta = m.metadata as { stepLimitReached?: unknown; stepLimit?: unknown } | undefined;
  return { reached: meta?.stepLimitReached === true, limit: typeof meta?.stepLimit === "number" ? meta.stepLimit : 5 };
}

const pad = (n: number) => String(n).padStart(2, "0");

// ---------- Zdjęcia (vision) ----------

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_IMAGE_SIDE = 1600; // px — zmniejszamy przed wysłaniem, żeby zapytanie było lekkie
const MAX_IMAGE_PROMPT = 500;

/** Zdjęcia dołączone do wiadomości. */
function messageImages(m: UIMessage): FileUIPart[] {
  return m.parts.filter((p): p is FileUIPart => p.type === "file" && p.mediaType.startsWith("image/"));
}

/** Model, który faktycznie odpowiedział (z metadanych wysłanych przez /api/agent). */
function messageModel(m: UIMessage): string | null {
  const meta = m.metadata as { model?: unknown } | undefined;
  return typeof meta?.model === "string" ? meta.model : null;
}

/** Wczytuje zdjęcie i — jeśli jest duże — zmniejsza je do MAX_IMAGE_SIDE (JPEG). */
async function prepareImage(file: File): Promise<{ url: string; mediaType: string }> {
  const original = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Nie udało się odczytać pliku."));
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = original;
  await img.decode();
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  if (scale === 1 && file.size < 1024 * 1024) return { url: original, mediaType: file.type };

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { url: canvas.toDataURL("image/jpeg", 0.85), mediaType: "image/jpeg" };
}

// ---------- Analiza obrazu / PDF (wynik JSON) ----------

/** Analiza pliku z /api/agent (mode "analyze"). `after` = po ilu wiadomościach czatu ma się pojawić. */
type FileAnalysisEntry = {
  id: string;
  after: number;
  question: string;
  file: { url: string; mediaType: string; name: string };
  status: "pending" | "done" | "error";
  analysis?: FileAnalysis;
  model?: string | null;
  error?: string;
};

/** Wczytuje plik jako data URL (bez zmian — dla PDF). */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Nie udało się odczytać pliku."));
    reader.readAsDataURL(file);
  });
}

/** Zapisuje tekst jako plik do pobrania. */
function downloadText(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Buduje treść pliku Markdown z całej bieżącej rozmowy. */
function toMarkdown(
  messages: UIMessage[],
  analyses: FileAnalysisEntry[],
  date: Date,
  fetchedAt: Record<string, string>,
) {
  const lines = [
    "# Rozmowa z Marią-Luizą — The Revival Atelier",
    "",
    `_Wyeksportowano: ${date.toLocaleString("pl-PL")}_`,
    "",
    "---",
    "",
  ];
  const pushGenerated = (after: number) => {
    for (const a of analyses.filter((x) => x.after === after && x.status !== "pending")) {
      lines.push(`**Ty (analiza pliku: ${a.file.name}):**`, "", a.question || "_bez pytania_", "");
      lines.push("**Maria-Luiza:**", "");
      if (a.status === "done") {
        lines.push("```json", JSON.stringify(a.analysis, null, 2), "```", "", `_model: ${a.model ?? "nieznany"}_`, "");
      } else {
        lines.push(`_${a.error}_`, "");
      }
    }
  };
  messages.forEach((m, i) => {
    pushGenerated(i);
    const images = messageImages(m).length;
    lines.push(`**${m.role === "user" ? "Ty" : "Maria-Luiza"}:**`, "");
    if (images > 0) lines.push(`_[dołączone zdjęcie${images > 1 ? `: ${images}` : ""}]_`, "");
    for (const t of imageToolParts(m)) {
      if (t.output?.ok) lines.push(`_[wygenerowany obraz: „${t.output.opis}” — model: ${t.output.model ?? "nieznany"}]_`, "");
      else if (t.output) lines.push(`_${t.output.error}_`, "");
    }
    const tools = m.role === "assistant" ? usedTools(m) : [];
    if (tools.length > 0) {
      lines.push(`_Narzędzia: ${tools.map((t, k) => `${k + 1}. ${t.name}${t.count > 1 ? ` ×${t.count}` : ""}`).join(" → ")}_`, "");
    }
    lines.push(messageText(m).trim(), "");
    const limit = stepLimitInfo(m);
    if (m.role === "assistant" && limit.reached) lines.push(`_Przerwałem po ${limit.limit} krokach._`, "");
    const model = messageModel(m);
    if (model && m.role === "assistant" && i > 0 && messageImages(messages[i - 1]).length > 0) {
      lines.push(`_model: ${model}_`, "");
    }
    const sources = messageSources(m);
    if (sources.length > 0) {
      lines.push("_Źródła:_", "");
      for (const s of sources) lines.push(`- [${s.title || s.url}](${s.url})`);
      if (fetchedAt[m.id]) lines.push("", `_pobrano: ${fetchedAt[m.id]}_`);
      lines.push("");
    }
  });
  pushGenerated(messages.length);
  return lines.join("\n");
}

/** Zapisuje rozmowę jako plik .md — wszystko dzieje się w przeglądarce. */
function downloadMarkdown(
  messages: UIMessage[],
  analyses: FileAnalysisEntry[],
  fetchedAt: Record<string, string>,
) {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
  const blob = new Blob([toMarkdown(messages, analyses, now, fetchedAt)], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rozmowa-maria-luiza_${stamp}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Chat() {
  const [text, setText] = useState("");
  const { messages, sendMessage, status, error, clearError } = useChat({ transport: chatTransport });

  const [mode, setMode] = useState<"chat" | "analysis">("chat");

  // Zdjęcie wybrane do wysłania z następną wiadomością.
  const [attachment, setAttachment] = useState<{ url: string; mediaType: string; name: string } | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);


  // Analizy obrazów / PDF — też osobno od historii czatu.
  const [analyses, setAnalyses] = useState<FileAnalysisEntry[]>([]);
  const analyzing = analyses.some((a) => a.status === "pending");
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const analyzeRef = useRef<HTMLInputElement>(null);

  // Kiedy pobrano źródła dla danej odpowiedzi — zapisujemy moment, w którym pierwszy raz się pojawiły.
  const [fetchedAt, setFetchedAt] = useState<Record<string, string>>({});
  useEffect(() => {
    const fresh = messages.filter((m) => !fetchedAt[m.id] && messageSources(m).length > 0);
    if (fresh.length === 0) return;
    const now = new Date().toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" });
    setFetchedAt((prev) => ({ ...prev, ...Object.fromEntries(fresh.map((m) => [m.id, now])) }));
  }, [messages, fetchedAt]);
  const busy = status === "submitted" || status === "streaming";

  // Okno rozmowy ma stałą wysokość i własny pasek przewijania.
  // Przy nowych wiadomościach przewija się na dół — chyba że ktoś czyta wyżej.
  const chatRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  function onScroll() {
    const el = chatRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  }

  useEffect(() => {
    const el = chatRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, status, error, analyses]);

  const trimmed = text.trim();
  const canSend = (trimmed.length > 0 || attachment !== null) && !busy;
  const canGenerate = trimmed.length > 0 && trimmed.length <= MAX_IMAGE_PROMPT && !busy && attachment === null;

  async function onPickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // pozwala wybrać ten sam plik ponownie
    setAttachError(null);
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setAttachError("Dozwolone formaty zdjęć: JPG, PNG, WEBP.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setAttachError(`Zdjęcie jest za duże (${(file.size / 1024 / 1024).toFixed(1)} MB). Limit to 4 MB.`);
      return;
    }
    try {
      const prepared = await prepareImage(file);
      setAttachment({ ...prepared, name: file.name });
    } catch {
      setAttachError("Nie udało się wczytać zdjęcia. Spróbuj innego pliku.");
    }
  }

  function send() {
    if (!canSend) return; // blokada pustych wiadomości i podwójnego wysłania
    if (error) clearError();
    stickToBottom.current = true; // po wysłaniu zawsze pokaż najnowsze
    const files: FileUIPart[] = attachment
      ? [{ type: "file", mediaType: attachment.mediaType, url: attachment.url, filename: attachment.name }]
      : [];
    sendMessage({ text: trimmed || "Co widzisz na tym zdjęciu?", files });
    setText("");
    setAttachment(null);
    setAttachError(null);
  }

  /** Przycisk „Wygeneruj obraz”: zwykła wiadomość czatu + wymuszenie narzędzia generujObraz w pierwszym kroku. */
  function generateImage() {
    if (!canGenerate) return;
    if (error) clearError();
    stickToBottom.current = true;
    sendMessage({ text: `Wygeneruj obraz: ${trimmed}` }, { body: { forceImage: true } });
    setText("");
  }

  /** Wybrany plik → od razu analiza. Tekst z pola wiadomości idzie jako pytanie. */
  async function onPickAnalyzeFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    setAnalyzeError(null);
    if (!file) return;
    if (!(ANALYZE_FILE_TYPES as readonly string[]).includes(file.type)) {
      setAnalyzeError("Do analizy: JPG, PNG, WEBP albo PDF.");
      return;
    }
    const isPdf = file.type === "application/pdf";
    const limit = isPdf ? MAX_ANALYZE_PDF_BYTES : MAX_ANALYZE_IMAGE_BYTES;
    if (file.size > limit) {
      setAnalyzeError(
        `Plik jest za duży (${(file.size / 1024 / 1024).toFixed(1)} MB). Limit dla ${isPdf ? "PDF" : "zdjęć"}: ${limit / 1024 / 1024} MB.`,
      );
      return;
    }
    if (trimmed.length > MAX_ANALYZE_QUESTION) {
      setAnalyzeError(`Pytanie do pliku może mieć najwyżej ${MAX_ANALYZE_QUESTION} znaków.`);
      return;
    }

    let prepared: { url: string; mediaType: string };
    try {
      prepared = isPdf ? { url: await readAsDataUrl(file), mediaType: file.type } : await prepareImage(file);
    } catch {
      setAnalyzeError("Nie udało się wczytać pliku. Spróbuj innego.");
      return;
    }

    const id = crypto.randomUUID();
    const question = trimmed;
    const entryFile = { ...prepared, name: file.name };
    stickToBottom.current = true;
    setAnalyses((prev) => [...prev, { id, after: messages.length, question, file: entryFile, status: "pending" }]);
    setText("");

    const update = (patch: Partial<FileAnalysisEntry>) =>
      setAnalyses((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Plik jako część typu "file": data URL + typ + nazwa.
        body: JSON.stringify({
          mode: "analyze",
          file: { type: "file", url: prepared.url, mediaType: prepared.mediaType, filename: file.name },
          question,
        }),
      });
      let data: FileAnalysisResponse | null = null;
      try {
        data = await res.json();
      } catch {
        // odpowiedź nie-JSON (np. limit rozmiaru na hostingu)
      }
      if (!data) {
        update({ status: "error", error: res.status === 413 ? "Plik jest za duży dla serwera." : `Błąd serwera (${res.status}).` });
      } else if (data.ok) {
        update({ status: "done", analysis: data.analysis, model: data.model });
      } else {
        update({ status: "error", error: data.message });
      }
    } catch {
      update({ status: "error", error: "Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie." });
    }
  }

  function renderAnalyses(after: number) {
    return analyses
      .filter((a) => a.after === after)
      .map((a) => {
        const isPdf = a.file.mediaType === "application/pdf";
        const json = a.analysis ? JSON.stringify(a.analysis, null, 2) : "";
        return (
          <div key={a.id}>
            <div className="msg user">
              <span className="author">Ty:</span> 🔍 {a.question || "Przeanalizuj ten plik."}
              <div className="thumbs">
                {isPdf ? (
                  <a href={a.file.url} target="_blank" rel="noopener noreferrer" className="pdf-thumb" title={a.file.name}>
                    <span aria-hidden="true">📄</span>
                    <span className="pdf-name">{a.file.name}</span>
                  </a>
                ) : (
                  <a href={a.file.url} target="_blank" rel="noopener noreferrer" title={a.file.name}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={a.file.url} alt={a.file.name} className="thumb" />
                  </a>
                )}
              </div>
            </div>
            <div className="msg bot">
              <div className="tools-used">
                <span className="tool-badge">🔍 analiza {isPdf ? "dokumentu" : "obrazu"}</span>
              </div>
              <span className="author">Maria-Luiza:</span>{" "}
              {a.status === "pending" && <span className="waiting">analizuję plik…</span>}
              {a.status === "error" && <span className="error">{a.error}</span>}
              {a.status === "done" && a.analysis && (
                <div className="file-analysis">
                  <strong>{a.analysis.tytul}</strong>
                  <p>{a.analysis.odpowiedzNaPytanie ?? a.analysis.podsumowanie}</p>
                  <details open>
                    <summary>Wynik JSON</summary>
                    <pre className="json">{json}</pre>
                  </details>
                  <div className="file-analysis-actions">
                    <span className="model-id">model: {a.model ?? "nieznany (API nie podało)"}</span>
                    <span>
                      <button type="button" className="link-btn" onClick={() => navigator.clipboard.writeText(json)}>
                        Kopiuj JSON
                      </button>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() =>
                          downloadText(json, `analiza-${a.file.name.replace(/\.[^.]+$/, "")}.json`, "application/json")
                        }
                      >
                        Pobierz .json
                      </button>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      });
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.reload();
  }

  return (
    <main className="container">
      <div className="topbar">
        <button type="button" className="logout" onClick={logout}>
          Wyjdź
        </button>
      </div>
      <header className="brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-stacked.svg" alt="The Revival Atelier — Warsaw" className="logo" />
        <h1>Asystentka The Revival Atelier</h1>
      </header>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "chat"}
          className={mode === "chat" ? "tab active" : "tab"}
          onClick={() => setMode("chat")}
        >
          Czat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "analysis"}
          className={mode === "analysis" ? "tab active" : "tab"}
          onClick={() => setMode("analysis")}
        >
          Analiza wiadomości
        </button>
      </div>

      {/* Oba tryby zostają w pamięci — przełączanie nie kasuje rozmowy ani wyniku analizy. */}
      <div hidden={mode !== "analysis"}>
        <AnalysisPanel />
      </div>

      <div hidden={mode !== "chat"}>
      <div className="chat" ref={chatRef} onScroll={onScroll}>
        {messages.map((m, i) => {
          const sources = messageSources(m);
          const images = messageImages(m);
          const model = messageModel(m);
          // Podpis z modelem pokazujemy pod odpowiedzią na wiadomość ze zdjęciem.
          const answersPhoto = m.role === "assistant" && i > 0 && messageImages(messages[i - 1]).length > 0;
          return (
            <div key={m.id}>
              {renderAnalyses(i)}
              <div className={m.role === "user" ? "msg user" : "msg bot"}>
                {m.role === "assistant" && usedTools(m).length > 0 && (
                  <div className="tools-used" aria-label="Użyte narzędzia, po kolei">
                    {usedTools(m).map((t, k) => (
                      <span key={k} className="tool-step">
                        {k > 0 && <span className="tool-arrow" aria-hidden="true">→</span>}
                        <span className="tool-badge">
                          <span className="tool-num">{k + 1}.</span> {TOOL_LABELS[t.name] ?? `🛠 ${t.name}`}
                          {t.count > 1 && <span className="tool-count"> ×{t.count}</span>}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                <span className="author">{m.role === "user" ? "Ty" : "Maria-Luiza"}:</span>{" "}
                {messageText(m)}
                {m.role === "assistant" && stepLimitInfo(m).reached && (
                  <span className={messageText(m).trim() ? "step-limit note" : "step-limit"}>
                    Przerwałem po {stepLimitInfo(m).limit} krokach.
                  </span>
                )}
                {imageToolParts(m).map((t) => (
                  <div key={t.toolCallId} className="generated-wrap">
                    {(t.state === "input-streaming" || t.state === "input-available") && (
                      <span className="waiting">maluję obraz…</span>
                    )}
                    {t.state === "output-error" && <span className="error">Nie udało się wygenerować obrazu.</span>}
                    {t.state === "output-available" && t.output && !t.output.ok && (
                      <span className="error">{t.output.error}</span>
                    )}
                    {t.state === "output-available" && t.output?.ok && t.output.image && (
                      <figure className="generated">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={t.output.image} alt={t.output.opis} />
                        <figcaption>
                          <span className="model-id">model: {t.output.model ?? "nieznany (API nie podało)"}</span>
                          <a href={t.output.image} download={`obraz-maria-luiza-${t.toolCallId.slice(0, 8)}.png`}>
                            Pobierz
                          </a>
                        </figcaption>
                      </figure>
                    )}
                  </div>
                ))}
                {images.length > 0 && (
                  <div className="thumbs">
                    {images.map((f, k) => (
                      <a key={k} href={f.url} target="_blank" rel="noopener noreferrer" title={f.filename ?? "zdjęcie"}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={f.url} alt={f.filename ?? "dołączone zdjęcie"} className="thumb" />
                      </a>
                    ))}
                  </div>
                )}
                {(() => {
                  const timeline = sessionTimeline(m);
                  return timeline ? <SessionTimeline data={timeline} /> : null;
                })()}
                {sources.length > 0 && (
                  <div className="sources">
                    <span className="sources-title">Źródła</span>
                    <ul>
                      {sources.map((s) => (
                        <li key={s.sourceId}>
                          <a href={s.url} target="_blank" rel="noopener noreferrer">
                            {s.title || s.url}
                          </a>
                        </li>
                      ))}
                    </ul>
                    {fetchedAt[m.id] && <span className="sources-date">pobrano: {fetchedAt[m.id]}</span>}
                  </div>
                )}
                {answersPhoto && model && <span className="model-id block">model: {model}</span>}
              </div>
            </div>
          );
        })}
        {renderAnalyses(messages.length)}
        {status === "submitted" && <p className="waiting">Maria-Luiza pisze…</p>}
        {error && <p className="error">{error.message}</p>}
      </div>

      {analyzeError && (
        <div className="attachment">
          <span className="error">{analyzeError}</span>
        </div>
      )}

      {(attachment || attachError) && (
        <div className="attachment">
          {attachment && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attachment.url} alt="Wybrane zdjęcie" className="thumb" />
              <span className="attachment-name">{attachment.name}</span>
              <button type="button" className="attachment-remove" onClick={() => setAttachment(null)}>
                ✕ usuń
              </button>
            </>
          )}
          {attachError && <span className="error">{attachError}</span>}
        </div>
      )}

      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={attachment ? "Zapytaj o zdjęcie…" : "Napisz wiadomość albo opis obrazu…"}
        />
        <button type="submit" disabled={!canSend}>
          {busy ? "Czekaj…" : "Porozmawiajmy"}
        </button>
      </form>

      <div className="actions media">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={onPickImage}
        />
        <button
          type="button"
          className="export"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          title="JPG, PNG lub WEBP, do 4 MB"
        >
          📎 Dodaj zdjęcie
        </button>
        <button
          type="button"
          className="export"
          onClick={generateImage}
          disabled={!canGenerate}
          title={
            attachment
              ? "Najpierw wyślij albo usuń dołączone zdjęcie"
              : trimmed.length > MAX_IMAGE_PROMPT
                ? `Opis obrazu może mieć najwyżej ${MAX_IMAGE_PROMPT} znaków (teraz: ${trimmed.length})`
                : "Wpisz opis obrazu w polu powyżej"
          }
        >
          🎨 Wygeneruj obraz
        </button>
        <input
          ref={analyzeRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          hidden
          onChange={onPickAnalyzeFile}
        />
        <button
          type="button"
          className="export"
          onClick={() => analyzeRef.current?.click()}
          disabled={analyzing}
          title="Wynik w formacie JSON. Tekst z pola wiadomości zostanie wysłany jako pytanie do pliku. Zdjęcia do 4 MB, PDF do 3 MB."
        >
          {analyzing ? "Analizuję…" : "🔍 Analizuj obraz/PDF"}
        </button>
        {trimmed.length > MAX_IMAGE_PROMPT && (
          <span className="counter">{trimmed.length}/{MAX_IMAGE_PROMPT}</span>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="export"
          onClick={() => downloadMarkdown(messages, analyses, fetchedAt)}
          disabled={(messages.length === 0 && analyses.length === 0) || busy}
          title="Pobierz rozmowę jako plik Markdown"
        >
          Eksportuj .md
        </button>
      </div>
      </div>
    </main>
  );
}
