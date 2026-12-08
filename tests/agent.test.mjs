// Testy /api/agent (logika w lib/) — BEZ prawdziwego modelu i bez sieci.
// Uruchom: npm.cmd run test:agent
import assert from "node:assert/strict";
import { test } from "node:test";
import { convertToModelMessages } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { runAgentChat } from "../lib/agent-chat.ts";
import { parseFileAnalysisBody, runFileAnalysis } from "../lib/file-analysis-ai.ts";
import { createImageTool } from "../lib/image-tool.ts";
import { czas, przebiegSesji } from "../lib/tools.ts";

console.error = () => {};

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};
const BIG_IMAGE = "data:image/png;base64," + "A".repeat(200_000);
const fakeGenerator = async (opis) => ({ ok: true, opis, image: BIG_IMAGE, model: "google/gemini-3.1-flash-image-preview" });

/** Atrapa: krok 1 woła generujObraz, krok 2 odpowiada tekstem. */
function imageCallingModel() {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      call++;
      const parts =
        call === 1
          ? [
              { type: "response-metadata", modelId: "google/gemini-test-z-api" },
              { type: "tool-call", toolCallId: "c1", toolName: "generujObraz", input: JSON.stringify({ opis: "złoty flakon" }) },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
            ]
          : [
              { type: "response-metadata", modelId: "google/gemini-test-z-api" },
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "Gotowe — obraz jest powyżej." },
              { type: "text-end", id: "t1" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ];
      return { stream: convertArrayToReadableStream(parts) };
    },
  });
}

const tools = () => ({ generujObraz: createImageTool(fakeGenerator), czas, przebiegSesji });
const userMsg = (text) => [{ id: "u1", role: "user", parts: [{ type: "text", text }] }];
const promptText = (call) => JSON.stringify(call.prompt);

test("chat: obraz trafia do przeglądarki, a do modelu wraca tylko „obraz wygenerowany”", async () => {
  const m = imageCallingModel();
  const res = await runAgentChat({ model: m, modelName: "mock", tools: tools(), messages: userMsg("Wygeneruj obraz flakonu") });
  const sse = await res.text();

  // Przeglądarka dostaje pełny wynik narzędzia z obrazem.
  assert.match(sse, /"type":"tool-output-available"/);
  assert.ok(sse.includes(BIG_IMAGE), "obraz powinien być w strumieniu do przeglądarki");

  // Model w kroku 2 dostaje tylko krótki tekst — bez pliku.
  assert.equal(m.doStreamCalls.length, 2);
  const second = promptText(m.doStreamCalls[1]);
  assert.match(second, /obraz wygenerowany/);
  assert.ok(!second.includes("AAAAAAAAAA"), "base64 obrazu NIE może trafić do modelu");
});

test("chat: model z odpowiedzi API trafia do metadanych wiadomości", async () => {
  const res = await runAgentChat({ model: imageCallingModel(), modelName: "mock", tools: tools(), messages: userMsg("x") });
  const sse = await res.text();
  assert.match(sse, /"messageMetadata":\{"model":"google\/gemini-test-z-api"/);
});

test("chat: przycisk „Wygeneruj obraz” wymusza narzędzie tylko w pierwszym kroku", async () => {
  const m = imageCallingModel();
  await (await runAgentChat({ model: m, modelName: "mock", tools: tools(), messages: userMsg("flakon"), forceTool: "generujObraz" })).text();
  assert.deepEqual(m.doStreamCalls[0].toolChoice, { type: "tool", toolName: "generujObraz" });
  assert.notDeepEqual(m.doStreamCalls[1].toolChoice, { type: "tool", toolName: "generujObraz" });
});

test("chat: limit 6 kroków — ostatni krok bez narzędzi, z poleceniem podsumowania, oznaczony jako zatrzymany", async () => {
  // atrapa, która w każdym kroku chce wołać narzędzie (nawet gdy narzędzia są wyłączone)
  const m = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "tool-call", toolCallId: crypto.randomUUID(), toolName: "czas", input: "{}" },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
      ]),
    }),
  });
  const sse = await (await runAgentChat({ model: m, modelName: "mock", tools: tools(), messages: userMsg("która godzina?") })).text();
  assert.equal(m.doStreamCalls.length, 6);
  // kroki 1–5: narzędzia dostępne; krok 6: bez narzędzi + polecenie podsumowania
  assert.notEqual(m.doStreamCalls[4].toolChoice?.type, "none");
  assert.equal(m.doStreamCalls[5].toolChoice?.type, "none");
  assert.match(promptText(m.doStreamCalls[5]), /To jest ostatni, 6\. krok/);
  assert.doesNotMatch(promptText(m.doStreamCalls[4]), /To jest ostatni/);
  // przeglądarka dostaje informację o zatrzymaniu
  assert.match(sse, /"stepLimitReached":true/);
  assert.match(sse, /"stepLimit":6/);
  assert.match(sse, /"steps":6/);
});

test("instrukcje: ReAct — krok po kroku, czytaj wynik, nie zgaduj danych", async () => {
  const m = imageCallingModel();
  await (await runAgentChat({ model: m, modelName: "mock", tools: tools(), messages: userMsg("x") })).text();
  const p = promptText(m.doStreamCalls[0]);
  assert.match(p, /pracuj krok po kroku: użyj narzędzia, przeczytaj jego wynik i dopiero wtedy zdecyduj o następnym kroku/);
  assert.match(p, /Nie zgaduj danych, które możesz sprawdzić/);
  assert.match(p, /najwyżej 6 kroków/);
});

test("chat: odpowiedź zakończona normalnie nie jest oznaczona jako przerwana", async () => {
  const sse = await (await runAgentChat({ model: imageCallingModel(), modelName: "mock", tools: tools(), messages: userMsg("x") })).text();
  assert.match(sse, /"stepLimitReached":false/);
  assert.match(sse, /"steps":2/);
});

test("instrukcje: przy zadaniu złożonym najpierw zbierz informacje, potem twórz", async () => {
  const m = imageCallingModel();
  await (await runAgentChat({ model: m, modelName: "mock", tools: tools(), messages: userMsg("x") })).text();
  assert.match(promptText(m.doStreamCalls[0]), /[Nn]ajpierw zbierz informacje, potem twórz/);
});

test("historia: wcześniejszy obraz z narzędzia nie wraca do modelu (toModelOutput)", async () => {
  const history = [
    ...userMsg("Wygeneruj flakon"),
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-generujObraz",
          toolCallId: "c1",
          state: "output-available",
          input: { opis: "flakon" },
          output: { ok: true, opis: "flakon", image: BIG_IMAGE, model: "x" },
        },
        { type: "text", text: "Gotowe." },
      ],
    },
  ];
  const modelMessages = await convertToModelMessages(history, { tools: tools() });
  const json = JSON.stringify(modelMessages);
  assert.match(json, /obraz wygenerowany/);
  assert.ok(!json.includes("AAAAAAAAAA"));
});

// ---------- mode "analyze": obraz / PDF ----------

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const VALID_FILE = {
  typ: "zdjęcie",
  tytul: "Portret w ciepłym świetle",
  podsumowanie: "Portret kobiety w studiu.",
  elementy: ["portret", "studio"],
  tekstNaPliku: null,
  daneKluczowe: [],
  styl: { swiatlo: "ciepłe", kolorystyka: "złoto i czerń", kompozycja: "centralna", nastroj: "intymny" },
  zwiazekZAtelier: null,
  doSprawdzenia: [],
  odpowiedzNaPytanie: null,
};
const genModel = (text) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
      response: { modelId: "google/gemini-test-z-api" },
    }),
  });

test("analyze (plik): poprawny JSON → wynik + model z API; plik idzie jako część typu file", async () => {
  const m = genModel(JSON.stringify(VALID_FILE));
  const input = parseFileAnalysisBody({ file: { url: PNG, mediaType: "image/png", filename: "a.png" }, question: "Co to?" });
  const r = await runFileAnalysis(m, "mock", input);
  assert.equal(r.ok, true);
  assert.deepEqual(r.analysis, VALID_FILE);
  assert.equal(r.model, "google/gemini-test-z-api");
  const call = m.doGenerateCalls[0];
  assert.equal(call.responseFormat.type, "json");
  const content = call.prompt.find((p) => p.role === "user").content;
  assert.ok(content.some((c) => c.type === "file" && c.mediaType === "image/png"));
});

test("analyze (plik): JSON niezgodny ze schematem → błąd, nie wynik", async () => {
  const r = await runFileAnalysis(genModel(JSON.stringify({ ...VALID_FILE, typ: "wideo" })), "mock", {
    base64: "x",
    mediaType: "image/png",
    filename: "a.png",
    question: "",
  });
  assert.equal(r.ok, false);
});

test("analyze (plik): walidacja wejścia", () => {
  assert.ok("error" in parseFileAnalysisBody({ file: { url: "data:text/plain;base64,eA==", mediaType: "text/plain" } }));
  assert.ok("error" in parseFileAnalysisBody({ file: { url: "https://x/y.png", mediaType: "image/png" } }));
  assert.ok("error" in parseFileAnalysisBody({ file: { url: PNG, mediaType: "image/png" }, question: "x".repeat(1001) }));
  const bigPdf = "data:application/pdf;base64," + "A".repeat(Math.ceil((3 * 1024 * 1024 + 10) * 4 / 3));
  assert.ok("error" in parseFileAnalysisBody({ file: { url: bigPdf, mediaType: "application/pdf" } }));
  assert.ok(!("error" in parseFileAnalysisBody({ file: { url: PNG, mediaType: "image/png" } })));
});

// ---------- pełny zestaw narzędzi (lib/agent-tools) ----------
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { buildAgentTools } from "../lib/agent-tools/index.ts";

test("zestaw narzędzi: wszystkie trafiają do modelu, kalkulator działa w pętli agenta", async () => {
  const all = buildAgentTools({ openrouter: createOpenRouter({ apiKey: "test" }), apiKey: "test", imageGenerator: fakeGenerator });
  const expected = [
    "web_search", "generujObraz", "przebiegSesji", "czas", "pogoda", "waluty", "swieta", "wikipedia",
    "kalkulator", "notatki", "stylizacje", "biuroPodrozy", "prezentacjaProduktu", "diagnostyka", "zapiszProfil",
  ];
  assert.deepEqual(Object.keys(all).sort(), [...expected].sort());

  let call = 0;
  const m = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream(
        ++call === 1
          ? [
              { type: "tool-call", toolCallId: "k1", toolName: "kalkulator", input: JSON.stringify({ dzialanie: "dodawanie", liczby: [3800, 1500] }) },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
            ]
          : [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "Razem 5300 zł." },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ],
      ),
    }),
  });
  const sse = await (await runAgentChat({ model: m, modelName: "mock", tools: all, messages: userMsg("La Maison + album?") })).text();
  // model widzi wszystkie narzędzia (z poprawnymi schematami JSON)
  const names = m.doStreamCalls[0].tools.map((t) => t.name ?? t.id);
  for (const n of expected.filter((x) => x !== "web_search")) assert.ok(names.includes(n), `brak narzędzia ${n}`);
  // wynik kalkulatora wraca do modelu i do przeglądarki
  assert.match(JSON.stringify(m.doStreamCalls[1].prompt), /3800 \+ 1500 = 5300/);
  assert.match(sse, /"toolName":"kalkulator"/);
});
