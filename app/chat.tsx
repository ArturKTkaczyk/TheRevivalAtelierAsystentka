"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, getToolName, isToolUIPart, type FileUIPart, type SourceUrlUIPart, type UIMessage } from "ai";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import AnalysisPanel from "./analysis-panel";
import Link from "next/link";
import ThemeToggle from "./theme-toggle";
import type { PrzebiegSesji } from "../lib/session-process";
import type { GeneratedImageOutput } from "../lib/image-tool";
import type { PrezentacjaOutput } from "../lib/agent-tools/prezentacja";
import type { ConversationSummary } from "../lib/chat-store";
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
  aktualnyCzas: "🕒 czas", // starsza nazwa narzędzia czas
  czas: "🕒 czas",
  przebiegSesji: "🗺️ przebiegSesji",
  generujObraz: "🎨 generujObraz",
  pogoda: "🌤️ pogoda",
  waluty: "💱 waluty",
  swieta: "📅 święta",
  wikipedia: "📖 wikipedia",
  kalkulator: "🧮 kalkulator",
  notatki: "📝 notatki",
  stylizacje: "👗 stylizacje",
  biuroPodrozy: "✈️ biuro podróży",
  prezentacjaProduktu: "🖼️ prezentacja produktu",
  diagnostyka: "🩺 diagnostyka",
  zapiszProfil: "🧠 zapiszProfil",
};

/** Wyniki narzędzia prezentacjaProduktu (galeria zdjęć poglądowych). */
function productPresentations(m: UIMessage): Extract<PrezentacjaOutput, { ok: true }>[] {
  const out: Extract<PrezentacjaOutput, { ok: true }>[] = [];
  for (const p of m.parts) {
    if (isToolUIPart(p) && getToolName(p) === "prezentacjaProduktu" && p.state === "output-available") {
      const o = p.output as PrezentacjaOutput;
      if (o?.ok) out.push(o);
    }
  }
  return out;
}

/** Galeria produktu po sesji — zdjęcia z serwera Unsplash, z podpisem autora i Unsplash (wymóg Unsplash). */
function ProductPresentation({ data }: { data: Extract<PrezentacjaOutput, { ok: true }> }) {
  return (
    <div className="product">
      <div className="product-title">Propozycja: {data.produkt}</div>
      <p className="product-offer">{data.oferta}</p>
      <div className="product-grid">
        {data.zdjecia.map((z) => (
          <figure key={z.url}>
            <a href={z.url} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={z.miniatura} alt={z.opis ?? data.produkt} loading="lazy" />
            </a>
            <figcaption>
              Fot.{" "}
              <a href={z.autorLink} target="_blank" rel="noopener noreferrer">
                {z.autor}
              </a>{" "}
              /{" "}
              <a href={z.unsplashLink} target="_blank" rel="noopener noreferrer">
                Unsplash
              </a>
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="product-note">{data.uwaga}</p>
    </div>
  );
}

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

/**
 * Czat rozmawia z jednym endpointem agenta w trybie "chat".
 * `getConversationId` daje aktualne id rozmowy w bazie (null = nowa rozmowa, serwer ją utworzy).
 */
function createChatTransport(getConversationId: () => number | null) {
  return new DefaultChatTransport<UIMessage>({
    api: "/api/agent",
    prepareSendMessagesRequest: ({ id, messages, body }) => ({
      body: { ...body, id, mode: "chat", conversationId: getConversationId(), messages: slimForRequest(messages) },
    }),
  });
}

/** Id rozmowy z metadanych odpowiedzi (serwer dopisuje je po utworzeniu rozmowy w bazie). */
function metadataConversationId(m: UIMessage): number | null {
  const v = (m.metadata as { conversationId?: unknown } | undefined)?.conversationId;
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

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
 * Kroki agenta PO KOLEI: numer kroku (wywołania modelu) i narzędzia użyte w tym kroku.
 * Kroki bez narzędzi (sama odpowiedź tekstowa) pomijamy.
 */
function agentSteps(m: UIMessage): { step: number; tools: string[] }[] {
  const steps: { step: number; tools: string[] }[] = [];
  let step = 0;
  const current = () => {
    if (step === 0) step = 1; // na wszelki wypadek, gdyby brakowało znacznika początku kroku
    let s = steps.find((x) => x.step === step);
    if (!s) {
      s = { step, tools: [] };
      steps.push(s);
    }
    return s;
  };
  for (const p of m.parts) {
    if (p.type === "step-start") step++;
    else if (isToolUIPart(p)) current().tools.push(getToolName(p));
    // Wyszukiwanie wykonuje OpenRouter po swojej stronie — ślad po nim to źródła w danym kroku.
    else if (p.type === "source-url") {
      const s = current();
      if (!s.tools.includes("web_search")) s.tools.push("web_search");
    }
  }
  return steps.filter((s) => s.tools.length > 0);
}

/** Etykieta narzędzia bez ikony — do eksportu .md. */
const plainLabel = (name: string) => (TOOL_LABELS[name] ?? name).replace(/^[^\p{L}]+/u, "");

/** Co udało się ustalić — krótkie podsumowanie wyników narzędzi (gdy agent zatrzymał się bez tekstu). */
function findings(m: UIMessage): string[] {
  const out: string[] = [];
  for (const p of m.parts) {
    if (!isToolUIPart(p) || p.state !== "output-available") continue;
    const name = getToolName(p);
    const o = p.output as Record<string, unknown> & { ok?: boolean; komunikat?: string };
    const label = plainLabel(name);
    if (o && o.ok === false) {
      out.push(`${label}: ${o.komunikat ?? "brak danych"}`);
      continue;
    }
    const v = (k: string) => (o?.[k] ?? "") as string;
    const line = (() => {
      switch (name) {
        case "pogoda":
          return `${v("miasto")} ${v("dzien")}: ${v("opis")}, ${v("temperaturaMinC")}…${v("temperaturaMaxC")}°C`;
        case "waluty":
          return v("przeliczenie") || v("opisKursu");
        case "kalkulator":
          return v("zapis");
        case "czas":
        case "aktualnyCzas":
          return `${v("dataSlownie")}, ${v("dzienTygodnia")}, ${v("godzina")}`;
        case "swieta":
          return `${v("liczba")} dni wolnych (${v("kraj")} ${v("rok")})`;
        case "wikipedia":
          return `${v("tytul")} — ${v("link")}`;
        case "notatki":
          return `notatek: ${v("liczbaNotatek")}`;
        case "stylizacje":
          return `inspiracji: ${(o.inspiracje as unknown[] | undefined)?.length ?? 0}`;
        case "biuroPodrozy":
          return `propozycji miejsc: ${(o.propozycje as unknown[] | undefined)?.length ?? 0}`;
        case "prezentacjaProduktu":
          return `${v("produkt")} — zdjęć poglądowych: ${(o.zdjecia as unknown[] | undefined)?.length ?? 0}`;
        case "przebiegSesji":
          return `przebieg sesji — kroków: ${(o.kroki as unknown[] | undefined)?.length ?? 0}`;
        case "generujObraz":
          return "obraz wygenerowany";
        case "zapiszProfil": {
          const z = o.zapisano as { imie?: string; fakty?: Record<string, string> } | undefined;
          return [z?.imie ? `imię: ${z.imie}` : "", ...Object.entries(z?.fakty ?? {}).map(([k, val]) => `${k}: ${val}`)]
            .filter(Boolean)
            .join(", ");
        }
        case "diagnostyka":
          return `model ${v("model")}, narzędzi: ${(o.narzedzia as unknown[] | undefined)?.length ?? 0}`;
        default:
          return "wynik pobrany";
      }
    })();
    out.push(`${label}: ${line}`);
  }
  const sources = messageSources(m).length;
  if (sources > 0) out.push(`wyszukiwanie: źródeł ${sources}`);
  return out;
}

/** Czy agent został przerwany przez limit kroków (z metadanych wysłanych przez /api/agent). */
function stepLimitInfo(m: UIMessage): { reached: boolean; limit: number } {
  const meta = m.metadata as { stepLimitReached?: unknown; stepLimit?: unknown } | undefined;
  return { reached: meta?.stepLimitReached === true, limit: typeof meta?.stepLimit === "number" ? meta.stepLimit : 5 };
}

/** Domena linku do plakietki źródła, np. „pl.wikipedia.org”. */
function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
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
    const steps = m.role === "assistant" ? agentSteps(m) : [];
    if (steps.length > 0) {
      lines.push(`_Kroki: ${steps.map((st) => `${st.step}. ${st.tools.map(plainLabel).join(" + ")}`).join(" → ")}_`, "");
    }
    const limit = stepLimitInfo(m);
    if (m.role === "assistant" && limit.reached) {
      lines.push(`_Zatrzymałem się po ${limit.limit} krokach. Co udało się ustalić:_`, "");
      if (!messageText(m).trim()) for (const f of findings(m)) lines.push(`- ${f}`);
    }
    lines.push(messageText(m).trim(), "");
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

/** Powitanie na start nowej rozmowy: po imieniu z profilu albo z pytaniem, jak się zwracać. */
const GREETING_PREFIX = "powitanie-";
function greetingMessage(name: string | null): UIMessage {
  const text = name
    ? `Dzień dobry, ${name}! Miło Cię znowu widzieć. W czym mogę dziś pomóc — list od klientki, oferta, przebieg sesji, a może obraz?`
    : "Dzień dobry! Jestem Maria-Luiza, asystentka The Revival Atelier. Jak mam się do Ciebie zwracać? I w czym mogę dziś pomóc?";
  return { id: `${GREETING_PREFIX}${crypto.randomUUID()}`, role: "assistant", parts: [{ type: "text", text }] };
}
const isGreeting = (m: UIMessage) => m.id.startsWith(GREETING_PREFIX);

/** Imię zapisane w tej odpowiedzi narzędziem zapiszProfil (do powitania w kolejnej nowej rozmowie). */
function savedName(m: UIMessage): string | null {
  for (const p of m.parts) {
    if (isToolUIPart(p) && getToolName(p) === "zapiszProfil" && p.state === "output-available") {
      const imie = (p.output as { zapisano?: { imie?: string } } | undefined)?.zapisano?.imie;
      if (imie) return imie;
    }
  }
  return null;
}

/** Data rozmowy do listy historii, np. „8 gru, 14:29”. */
function shortDate(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("pl-PL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function Chat({
  initialConversationId = null,
  initialMessages = [],
  initialConversations = [],
  historyEnabled = false,
  profileName = null,
}: {
  /** Ostatnia rozmowa wczytana z bazy przez serwer (app/page.tsx). */
  initialConversationId?: number | null;
  initialMessages?: UIMessage[];
  /** Lista rozmów do panelu „Historia”. */
  initialConversations?: ConversationSummary[];
  /** Czy serwer ma skonfigurowaną bazę rozmów. */
  historyEnabled?: boolean;
  /** Imię z profilu (tabela user_profiles) — do powitania w nowej rozmowie. */
  profileName?: string | null;
}) {
  // Aktualne imię z profilu (odświeżane przy „Nowej rozmowie” i po zapisie przez agenta).
  const nameRef = useRef<string | null>(profileName);
  const [text, setText] = useState("");

  // Rozmowa w bazie: id trzymamy też w ref, żeby transport zawsze wysłał aktualne.
  const [conversationId, setConversationId] = useState<number | null>(initialConversationId);
  const conversationIdRef = useRef<number | null>(initialConversationId);
  const [transport] = useState(() => createChatTransport(() => conversationIdRef.current));

  // Klucz czatu w useChat: nowy klucz = nowy czat z podanymi wiadomościami startowymi
  // (pusty przy „Nowej rozmowie”, wczytany z bazy przy otwarciu rozmowy z historii).
  const [chatState, setChatState] = useState(() => ({
    key: initialConversationId ? `rozmowa-${initialConversationId}` : crypto.randomUUID(),
    // Nowa rozmowa (bez wczytanej z bazy) zaczyna się powitaniem.
    messages: initialConversationId || initialMessages.length > 0 ? initialMessages : [greetingMessage(profileName)],
  }));
  const { messages, sendMessage, status, error, clearError } = useChat({
    id: chatState.key,
    messages: chatState.messages,
    transport,
    // Po każdej odpowiedzi odśwież historię (nowa rozmowa, tytuł nadany przez model).
    onFinish: () => {
      void refreshHistory();
    },
  });

  // Agent zapisał imię — kolejna nowa rozmowa przywita po nowym imieniu.
  useEffect(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const n = savedName(messages[i]);
      if (n) {
        nameRef.current = n;
        break;
      }
    }
  }, [messages]);
  const hasContent = messages.some((m) => !isGreeting(m));

  // Serwer podaje id rozmowy w metadanych odpowiedzi — zapamiętaj je do kolejnych pytań.
  useEffect(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const id = metadataConversationId(messages[i]);
      if (id) {
        if (id !== conversationIdRef.current) {
          conversationIdRef.current = id;
          setConversationId(id);
        }
        break;
      }
    }
  }, [messages]);

  // ---------- Historia rozmów ----------
  const [history, setHistory] = useState<ConversationSummary[]>(initialConversations);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false); // na telefonie panel jest chowany
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [historyBusy, setHistoryBusy] = useState<number | null>(null); // id rozmowy w trakcie otwierania/usuwania

  async function refreshHistory() {
    if (!historyEnabled) return;
    try {
      const res = await fetch("/api/conversations", { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const data: { conversations: ConversationSummary[] } = await res.json();
      setHistory(data.conversations);
      setHistoryError(null);
    } catch {
      setHistoryError("Nie udało się odświeżyć historii.");
    }
  }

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

  /** Przełącza czat na podaną rozmowę (null = nowa, pusta). */
  function startChat(id: number | null, startMessages: UIMessage[]) {
    if (error) clearError();
    conversationIdRef.current = id;
    setConversationId(id);
    setChatState({ key: id ? `rozmowa-${id}-${Date.now()}` : crypto.randomUUID(), messages: startMessages });
    setAnalyses([]);
    setText("");
    setAttachment(null);
    setAttachError(null);
    setAnalyzeError(null);
    setConfirmDelete(null);
    setHistoryOpen(false);
    stickToBottom.current = true;
  }

  /** Aktualne imię z profilu (strona /profile mogła je zmienić); przy błędzie — ostatnie znane. */
  async function currentName(): Promise<string | null> {
    if (!historyEnabled) return nameRef.current;
    try {
      const res = await fetch("/api/profile", { cache: "no-store" });
      if (res.ok) nameRef.current = ((await res.json()) as { name: string | null }).name ?? null;
    } catch {
      /* zostaje ostatnie znane imię */
    }
    return nameRef.current;
  }

  /** „Nowa rozmowa”: czat z powitaniem; poprzednia rozmowa zostaje zapisana w bazie. */
  async function newConversation() {
    if (busy) return;
    startChat(null, [greetingMessage(await currentName())]);
  }

  /** Otwiera rozmowę z historii (wiadomości wczytane z bazy). */
  async function openConversation(id: number) {
    if (busy || historyBusy !== null || id === conversationId) return;
    setHistoryBusy(id);
    try {
      const res = await fetch(`/api/conversations/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await res.text());
      const data: { messages: UIMessage[] } = await res.json();
      startChat(id, data.messages);
      setHistoryError(null);
    } catch (e) {
      setHistoryError(e instanceof Error && e.message ? e.message : "Nie udało się otworzyć rozmowy.");
    } finally {
      setHistoryBusy(null);
    }
  }

  /** Usuwa rozmowę z bazy (po potwierdzeniu). Usunięcie otwartej rozmowy otwiera pustą. */
  async function deleteConversation(id: number) {
    if (historyBusy !== null || (busy && id === conversationId)) return;
    setHistoryBusy(id);
    try {
      const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(await res.text());
      setHistory((prev) => prev.filter((c) => c.id !== id));
      setConfirmDelete(null);
      setHistoryError(null);
      if (id === conversationIdRef.current) startChat(null, [greetingMessage(await currentName())]);
    } catch (e) {
      setHistoryError(e instanceof Error && e.message ? e.message : "Nie udało się usunąć rozmowy.");
    } finally {
      setHistoryBusy(null);
    }
  }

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
              <span className="author">Ty</span>
              <div className="msg-text">🔍 {a.question || "Przeanalizuj ten plik."}</div>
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
              <span className="author">Maria-Luiza</span>
              <div className="tools-used">
                <span className="tool-badge">🔍 analiza {isPdf ? "dokumentu" : "obrazu"}</span>
              </div>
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

  // Wyraźny stan „pisze…”: od wysłania do pojawienia się odpowiedzi.
  const lastMessage = messages[messages.length - 1];
  const showTyping = status === "submitted" || (status === "streaming" && lastMessage?.role !== "assistant");

  return (
    <main className="app">
      <header className="app-header">
        <div className="app-header-inner">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-inline.svg" alt="The Revival Atelier — Warsaw" className="app-logo logo-on-dark" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-inline-light.svg" alt="The Revival Atelier — Warsaw" className="app-logo logo-on-light" />
          <div className="app-title">
            <h1>Asystentka The Revival Atelier</h1>
            <p>Maria-Luiza przygotowuje szkice odpowiedzi dla klientek — oferta, przebieg sesji, obrazy i analiza plików.</p>
          </div>
          <ThemeToggle />
          <Link href="/profile" className="logout header-link" title="Co Maria-Luiza o Tobie pamięta">
            Profil
          </Link>
          <button type="button" className="logout" onClick={logout}>
            Wyjdź
          </button>
        </div>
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
      </header>

      {/* Oba tryby zostają w pamięci — przełączanie nie kasuje rozmowy ani wyniku analizy. */}
      <div className="pane pane-scroll" hidden={mode !== "analysis"}>
        <div className="pane-inner">
          <AnalysisPanel />
        </div>
      </div>

      <div className={historyEnabled ? "pane pane-with-history" : "pane"} hidden={mode !== "chat"}>
        {historyEnabled && (
          <aside className={historyOpen ? "history open" : "history"} aria-label="Historia rozmów">
            <div className="history-head">
              <span className="history-title">Historia</span>
              <button type="button" className="history-new" onClick={newConversation} disabled={busy}>
                ✚ Nowa
              </button>
            </div>
            {historyError && <p className="history-error">{historyError}</p>}
            {history.length === 0 ? (
              <div className="history-empty">
                <p className="history-empty-sign">Maria-Luiza</p>
                <p>
                  Tu będą czekać nasze rozmowy. Napisz do mnie pierwszą wiadomość — wkleisz list od klientki, zapytasz
                  o pakiet albo przebieg sesji, a ja przygotuję elegancki szkic odpowiedzi.
                </p>
              </div>
            ) : (
              <ul className="history-list">
                {history.map((c) => (
                  <li key={c.id} className={c.id === conversationId ? "history-item active" : "history-item"}>
                    {confirmDelete === c.id ? (
                      <div className="history-confirm" role="alertdialog" aria-label="Potwierdź usunięcie rozmowy">
                        <span>Usunąć „{c.title}” razem z wiadomościami?</span>
                        <div>
                          <button
                            type="button"
                            className="danger"
                            onClick={() => deleteConversation(c.id)}
                            disabled={historyBusy !== null}
                            autoFocus
                          >
                            {historyBusy === c.id ? "Usuwam…" : "Tak, usuń"}
                          </button>
                          <button type="button" onClick={() => setConfirmDelete(null)} disabled={historyBusy !== null}>
                            Anuluj
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="history-open"
                          onClick={() => openConversation(c.id)}
                          disabled={busy || historyBusy !== null}
                          aria-current={c.id === conversationId ? "true" : undefined}
                        >
                          <span className="history-item-title">{historyBusy === c.id ? "Otwieram…" : c.title}</span>
                          <span className="history-item-date">{shortDate(c.createdAt)}</span>
                        </button>
                        <button
                          type="button"
                          className="history-delete"
                          onClick={() => setConfirmDelete(c.id)}
                          disabled={historyBusy !== null || (busy && c.id === conversationId)}
                          title="Usuń rozmowę"
                        >
                          Usuń
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
        <div className="pane-main">
        <div className="chat" ref={chatRef} onScroll={onScroll}>
          <div className="chat-inner">
            {!hasContent && messages.length === 0 && analyses.length === 0 && (
              <div className="empty">
                <p className="empty-title">Dzień dobry! W czym mogę pomóc?</p>
                <p>Wklej wiadomość klientki, zapytaj o ofertę albo przebieg sesji, dodaj zdjęcie lub poproś o obraz.</p>
              </div>
            )}
            {messages.map((m, i) => {
              const sources = messageSources(m);
              const images = messageImages(m);
              const model = messageModel(m);
              const msgText = messageText(m);
              const steps = m.role === "assistant" ? agentSteps(m) : [];
              const limit = m.role === "assistant" ? stepLimitInfo(m) : { reached: false, limit: 0 };
              // Podpis z modelem pokazujemy pod odpowiedzią na wiadomość ze zdjęciem.
              const answersPhoto = m.role === "assistant" && i > 0 && messageImages(messages[i - 1]).length > 0;
              return (
                <div key={m.id} className="turn">
                  {renderAnalyses(i)}
                  <div className={m.role === "user" ? "msg user" : "msg bot"}>
                    <span className="author">{m.role === "user" ? "Ty" : "Maria-Luiza"}</span>
                    {steps.length > 0 && (
                      <ol className="tools-used" aria-label="Kroki agenta po kolei">
                        {steps.map((st, k) => (
                          <li key={st.step} className="tool-step">
                            {k > 0 && <span className="tool-arrow" aria-hidden="true">→</span>}
                            <span className="tool-badge" title={`Krok ${st.step}`}>
                              <span className="tool-num">{st.step}.</span>{" "}
                              {st.tools.map((t) => TOOL_LABELS[t] ?? `🛠 ${t}`).join(" + ")}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                    {limit.reached && (
                      <div className="step-limit" role="status">
                        <strong>Zatrzymałem się po {limit.limit} krokach.</strong> Oto co udało się ustalić:
                        {!msgText.trim() && (
                          <ul className="findings">
                            {findings(m).map((f, k) => (
                              <li key={k}>{f}</li>
                            ))}
                            {findings(m).length === 0 && <li>Narzędzia nie zwróciły jeszcze danych.</li>}
                          </ul>
                        )}
                      </div>
                    )}
                    {msgText && <div className="msg-text">{msgText}</div>}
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
                    {productPresentations(m).map((p, k) => (
                      <ProductPresentation key={k} data={p} />
                    ))}
                    {sources.length > 0 && (
                      <div className="sources">
                        <span className="sources-title">Źródła</span>
                        <ul>
                          {sources.map((s, k) => (
                            <li key={s.sourceId}>
                              <a
                                className="source-chip"
                                href={s.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={s.url}
                              >
                                <span className="source-num">{k + 1}</span>
                                <span className="source-title">{s.title || s.url}</span>
                                <span className="source-host">{hostOf(s.url)}</span>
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
            {showTyping && (
              <div className="msg bot typing" role="status" aria-live="polite">
                <span className="author">Maria-Luiza</span>
                <span className="typing-row">
                  <span className="dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Maria-Luiza pisze…
                </span>
              </div>
            )}
            {error && <p className="error">{error.message}</p>}
          </div>
        </div>

        <div className="composer">
          <div className="composer-inner">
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
                aria-label="Wiadomość"
              />
              <button type="submit" disabled={!canSend}>
                {busy ? "Czekaj…" : "Porozmawiajmy"}
              </button>
            </form>

            <div className="actions media">
              {historyEnabled && (
                <button
                  type="button"
                  className="export history-toggle"
                  onClick={() => setHistoryOpen((v) => !v)}
                  aria-expanded={historyOpen}
                >
                  ☰ Historia
                </button>
              )}
              <button
                type="button"
                className="export"
                onClick={newConversation}
                disabled={busy || (!hasContent && analyses.length === 0)}
                title={
                  conversationId
                    ? `Zacznij pustą rozmowę — rozmowa nr ${conversationId} zostaje zapisana`
                    : "Zacznij pustą rozmowę"
                }
              >
                ✚ Nowa rozmowa
              </button>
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
                <span className="counter">
                  {trimmed.length}/{MAX_IMAGE_PROMPT}
                </span>
              )}
              <span className="spacer" />
              <button
                type="button"
                className="export"
                onClick={() => downloadMarkdown(messages, analyses, fetchedAt)}
                disabled={(!hasContent && analyses.length === 0) || busy}
                title="Pobierz rozmowę jako plik Markdown"
              >
                Eksportuj .md
              </button>
            </div>
          </div>
        </div>
        </div>
      </div>
    </main>
  );
}
