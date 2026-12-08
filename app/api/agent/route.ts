import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { UIMessage } from "ai";
import { runAgentChat } from "../../../lib/agent-chat";
import { httpStatusFor, parseAnalyzeBody, structuredOutputSupport, UNSUPPORTED_HINT, type AnalysisResponse } from "../../../lib/analysis";
import { runAnalysis } from "../../../lib/analysis-ai";
import { hasValidSession } from "../../../lib/auth";
import { parseFileAnalysisBody, runFileAnalysis } from "../../../lib/file-analysis-ai";
import { buildAgentTools } from "../../../lib/agent-tools";
import {
  conversationExists,
  createConversation,
  messageToStoredText,
  parseConversationId,
  saveTurn,
  titleFrom,
  updateConversationTitle,
} from "../../../lib/chat-store";
import { generateConversationTitle } from "../../../lib/conversation-title";
import { getSupabase } from "../../../lib/supabase";
import { EMPTY_PROFILE, loadProfile, profileForInstructions } from "../../../lib/user-profile";

// Jeden endpoint agenta:
//   mode "chat"    → rozmowa ze streamingiem i narzędziami
//   mode "analyze" → wynik strukturalny JSON (wiadomość klienta albo obraz / PDF)
// Klucz API zostaje na serwerze.
export const maxDuration = 60;

function textError(message: string, status: number) {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

// Lista modeli OpenRouter (publiczna) — pamiętana 1 godzinę. Sprawdza obsługę structured output.
let modelsCache: { at: number; data: { id: string; supported_parameters?: string[] }[] } | null = null;
async function checkSupport(modelId: string) {
  try {
    if (!modelsCache || Date.now() - modelsCache.at > 60 * 60 * 1000) {
      const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return "unknown" as const;
      modelsCache = { at: Date.now(), data: (await res.json()).data ?? [] };
    }
    return structuredOutputSupport(modelsCache.data, modelId);
  } catch {
    return "unknown" as const;
  }
}

export async function POST(req: Request) {
  // 1) Najpierw sesja. Bez niej: 401 i żadnego wywołania modelu.
  if (!(await hasValidSession())) {
    return textError("Brak sesji albo wygasła. Odśwież stronę i wpisz hasło.", 401);
  }

  // 2) Konfiguracja.
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL;
  if (!apiKey || !model) {
    const missing = [!apiKey && "OPENROUTER_API_KEY", !model && "OPENROUTER_MODEL"].filter(Boolean).join(", ");
    return textError(`Brakuje konfiguracji: ${missing}. Uzupełnij .env.local i uruchom serwer ponownie (npm.cmd run dev).`, 500);
  }

  // 3) Treść zapytania i tryb.
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return textError("Nieprawidłowe zapytanie.", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return textError("Nieprawidłowe zapytanie.", 400);

  const { mode, ...rest } = body;
  const openrouter = createOpenRouter({ apiKey });

  // ---------- mode: "chat" ----------
  if (mode === "chat") {
    const messages = rest.messages as UIMessage[] | undefined;
    if (!Array.isArray(messages) || messages.length === 0) return textError("Brak wiadomości do wysłania.", 400);
    if (rest.forceImage !== undefined && typeof rest.forceImage !== "boolean") {
      return textError("Pole forceImage musi być true albo false.", 400);
    }

    if (rest.conversationId != null && parseConversationId(rest.conversationId) === null) {
      return textError("Nieprawidłowe id rozmowy.", 400);
    }

    // Pamięć rozmów (Supabase). Sesja jest już sprawdzona na początku POST.
    // Pierwsza wiadomość tworzy nową rozmowę; bez konfiguracji bazy czat działa dalej, tylko bez zapisu.
    const db = getSupabase();
    let conversationId: number | null = parseConversationId(rest.conversationId);
    let isNewConversation = false;
    if (db) {
      try {
        if (!conversationId || !(await conversationExists(db, conversationId))) {
          const firstUser = messages.find((m) => m.role === "user");
          // Tymczasowy tytuł z pytania — po pierwszej odpowiedzi model nada właściwy.
          conversationId = await createConversation(db, titleFrom(firstUser));
          isNewConversation = true;
        }
      } catch (e) {
        console.error("Supabase niedostępny — rozmowa nie zostanie zapisana:", e);
        conversationId = null;
      }
    }

    // Profil użytkownika z bazy — przed każdą odpowiedzią, dołączany do instrukcji jako dane.
    let profile = EMPTY_PROFILE;
    if (db) {
      try {
        profile = await loadProfile(db);
      } catch (e) {
        console.error("Nie udało się wczytać profilu użytkownika:", e);
      }
    }

    // Wszystkie narzędzia agenta: wyszukiwanie, obraz, warsztat 1, nowy zestaw i pamięć profilu (lib/agent-tools).
    const tools = buildAgentTools({ openrouter, apiKey, db });
    const savedConversation = conversationId;

    return runAgentChat({
      model: openrouter.chat(model),
      modelName: model,
      tools,
      messages,
      forceTool: rest.forceImage ? "generujObraz" : undefined,
      conversationId: savedConversation,
      userProfile: profileForInstructions(profile),
      // Zapis RAZ, po zakończeniu odpowiedzi: najpierw pytanie, potem odpowiedź.
      onTurnEnd:
        db && savedConversation
          ? async ({ user, assistant }) => {
              await saveTurn(db, savedConversation, { user, assistant });
              // Po PIERWSZEJ odpowiedzi model nadaje rozmowie tytuł (3–5 słów, w stylu atelier).
              if (isNewConversation && user) {
                try {
                  const title = await generateConversationTitle(
                    openrouter.chat(model),
                    messageToStoredText(user),
                    messageToStoredText(assistant),
                  );
                  if (title) await updateConversationTitle(db, savedConversation, title);
                } catch (e) {
                  console.error("Nie udało się nadać tytułu rozmowie:", e);
                }
              }
            }
          : undefined,
    });
  }

  // ---------- mode: "analyze" ----------
  if (mode === "analyze") {
    // a) Obraz / PDF → analiza pliku (JSON).
    if ("file" in rest) {
      const input = parseFileAnalysisBody(rest as Parameters<typeof parseFileAnalysisBody>[0]);
      if ("error" in input) return Response.json({ ok: false, message: input.error }, { status: 400 });
      const result = await runFileAnalysis(
        openrouter.chat(model, { provider: { require_parameters: true } }),
        model,
        input,
      );
      return Response.json(result, { status: result.ok ? 200 : 502 });
    }

    // b) Wiadomość klienta → dotychczasowa analiza JSON (kategoria, priorytet, szkic).
    const parsed = parseAnalyzeBody(rest);
    if ("error" in parsed) return textError(parsed.error, 400);

    if ((await checkSupport(model)) === "unsupported") {
      const reply: AnalysisResponse = {
        ok: false,
        code: "unsupported",
        title: "Model nie obsługuje trybu analizy",
        message: `Ustawiony model (${model}) nie ma na OpenRouter obsługi structured output, więc nie da się wymusić schematu wyniku.`,
        hint: UNSUPPORTED_HINT,
      };
      return Response.json(reply, { status: 503 });
    }

    // require_parameters: OpenRouter wybierze tylko dostawców obsługujących response_format / json_schema.
    const result = await runAnalysis(openrouter.chat(model, { provider: { require_parameters: true } }), model, parsed.message);
    return Response.json(result, { status: result.ok ? 200 : httpStatusFor(result.code) });
  }

  return textError('Nieznany tryb. Pole mode musi mieć wartość "chat" albo "analyze".', 400);
}
