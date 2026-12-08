// Testy pamięci rozmów (lib/chat-store.ts + zapis w pętli agenta) — BEZ prawdziwej bazy.
// Atrapa udaje klienta Supabase (from/select/insert/upsert/eq/order/limit/single/maybeSingle).
// Uruchom: npm.cmd run test:pamiec
import assert from "node:assert/strict";
import { test } from "node:test";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import {
  IMAGE_PLACEHOLDER, conversationExists, createConversation, loadLatestConversation, loadMessages,
  messageToStoredText, parseConversationId, saveTurn, titleFrom,
  deleteConversation, listConversations, updateConversationTitle,
} from "../lib/chat-store.ts";
import { cleanTitle, generateConversationTitle } from "../lib/conversation-title.ts";
import { runAgentChat } from "../lib/agent-chat.ts";
import { czas } from "../lib/tools.ts";

console.error = () => {};

/** Atrapa bazy w pamięci: tabele conversations i messages z unikalnym (conversation_id, ui_id). */
function fakeDb() {
  const tables = { conversations: [], messages: [] };
  const seq = { conversations: 0, messages: 0 };
  const calls = [];
  const db = {
    tables,
    calls,
    from(table) {
      const q = { table, op: "select", filters: [], order: null, limit: null, rows: null, opts: null, single: null };
      const exec = () => {
        calls.push({ table, op: q.op, rows: q.rows });
        let rows = tables[table];
        if (q.op === "delete") {
          let victims = tables[table];
          for (const [k, v] of q.filters) victims = victims.filter((r) => r[k] === v);
          tables[table] = tables[table].filter((r) => !victims.includes(r));
          return { data: q.returning ? victims : null, error: null };
        }
        if (q.op === "update") {
          let rows2 = tables[table];
          for (const [k, v] of q.filters) rows2 = rows2.filter((r) => r[k] === v);
          rows2.forEach((r) => Object.assign(r, q.rows[0]));
          return { data: null, error: null };
        }
        if (q.op === "insert" || q.op === "upsert") {
          const inserted = [];
          for (const r of q.rows) {
            if (q.op === "upsert" && tables[table].some((x) => x.conversation_id === r.conversation_id && x.ui_id === r.ui_id)) continue;
            const row = { id: ++seq[table], created_at: new Date().toISOString(), ...r };
            tables[table].push(row);
            inserted.push(row);
          }
          rows = inserted;
        }
        for (const [k, v] of q.filters) rows = rows.filter((r) => r[k] === v);
        if (q.order) rows = [...rows].sort((a, b) => (q.order.asc ? a[q.order.col] - b[q.order.col] : b[q.order.col] - a[q.order.col]));
        if (q.limit != null) rows = rows.slice(0, q.limit);
        if (q.cols?.includes("messages(count)")) {
          rows = rows.map((r) => ({ ...r, messages: [{ count: tables.messages.filter((m) => m.conversation_id === r.id).length }] }));
        }
        if (q.single === "single") return { data: rows[0] ?? null, error: rows[0] ? null : { message: "no rows" } };
        if (q.single === "maybe") return { data: rows[0] ?? null, error: null };
        return { data: rows, error: null };
      };
      const chain = {
        select(cols) { if (q.op === "select") q.cols = cols; else q.returning = true; return chain; },
        delete() { q.op = "delete"; return chain; },
        update(r) { q.op = "update"; q.rows = [r]; return chain; },
        insert(r) { q.op = "insert"; q.rows = Array.isArray(r) ? r : [r]; return chain; },
        upsert(r, opts) { q.op = "upsert"; q.rows = Array.isArray(r) ? r : [r]; q.opts = opts; return chain; },
        eq(k, v) { q.filters.push([k, v]); return chain; },
        order(col, o) { q.order = { col, asc: o?.ascending !== false }; return chain; },
        limit(n) { q.limit = n; return chain; },
        single() { q.single = "single"; return chain; },
        maybeSingle() { q.single = "maybe"; return chain; },
        then(res, rej) { return Promise.resolve(exec()).then(res, rej); },
      };
      return chain;
    },
  };
  return db;
}

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const user = (id, text, extra = []) => ({ id, role: "user", parts: [...extra, { type: "text", text }] });

test("tekst do zapisu: obrazy zamieniane na „[obraz]”, pliku nie zapisujemy", () => {
  const m = user("u1", "Co sądzisz?", [{ type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,AAAA" }]);
  assert.equal(messageToStoredText(m), `${IMAGE_PLACEHOLDER}\n\nCo sądzisz?`);
  const a = {
    id: "a1", role: "assistant",
    parts: [
      { type: "tool-generujObraz", toolCallId: "c", state: "output-available", input: { opis: "x" }, output: { ok: true, image: "data:image/png;base64,BBBB" } },
      { type: "text", text: "Gotowe." },
    ],
  };
  const t = messageToStoredText(a);
  assert.equal(t, `${IMAGE_PLACEHOLDER}\n\nGotowe.`);
  assert.ok(!t.includes("base64"));
});

test("id rozmowy: tylko dodatnia liczba całkowita", () => {
  assert.equal(parseConversationId(7), 7);
  assert.equal(parseConversationId("12"), 12);
  for (const bad of [0, -1, 1.5, "abc", "1; drop table", null, {}]) assert.equal(parseConversationId(bad), null);
  assert.equal(titleFrom(user("u", "  Ile   kosztuje sesja buduarowa?  ")), "Ile kosztuje sesja buduarowa?");
});

test("zapis: pytanie i odpowiedź raz, w dobrej kolejności; ponowny zapis nie tworzy duplikatów", async () => {
  const db = fakeDb();
  const id = await createConversation(db, "Test");
  assert.equal(await conversationExists(db, id), true);
  const u = user("u1", "Ile kosztuje La Maison?");
  const a = { id: "msg-a1", role: "assistant", parts: [{ type: "text", text: "3 800 zł." }] };
  assert.equal(await saveTurn(db, id, { user: u, assistant: a }), 2);
  await saveTurn(db, id, { user: u, assistant: a }); // np. ponowne wywołanie
  assert.equal(db.tables.messages.length, 2);
  assert.deepEqual(db.tables.messages.map((r) => r.role), ["user", "assistant"]);
  const upserts = db.calls.filter((c) => c.op === "upsert");
  assert.equal(upserts[0].rows.length, 2, "jedno zapytanie na całą wymianę");
  const loaded = await loadMessages(db, id);
  assert.deepEqual(loaded.map((m) => [m.id, m.role, m.parts[0].text]), [
    ["u1", "user", "Ile kosztuje La Maison?"],
    ["msg-a1", "assistant", "3 800 zł."],
  ]);
});

test("odczyt: ostatnia rozmowa to ta z najnowszą wiadomością; pusta baza → null", async () => {
  const db = fakeDb();
  assert.equal(await loadLatestConversation(db), null);
  const c1 = await createConversation(db, "Pierwsza");
  const c2 = await createConversation(db, "Druga");
  await saveTurn(db, c2, { user: user("u2", "druga") });
  await saveTurn(db, c1, { user: user("u1", "pierwsza, ale później") });
  const latest = await loadLatestConversation(db);
  assert.equal(latest.conversationId, c1);
  assert.equal(latest.messages[0].parts[0].text, "pierwsza, ale później");
});

test("pętla agenta: zapis wywołany RAZ po zakończeniu odpowiedzi, z id rozmowy w metadanych", async () => {
  const db = fakeDb();
  const convId = await createConversation(db, "Rozmowa");
  const m = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "Dzień " },
        { type: "text-delta", id: "t", delta: "dobry!" },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ]),
    }),
  });
  let calls = 0;
  const res = await runAgentChat({
    model: m, modelName: "mock", tools: { czas },
    messages: [user("u-xyz", "Cześć")],
    conversationId: convId,
    onTurnEnd: async ({ user: u, assistant }) => {
      calls++;
      await saveTurn(db, convId, { user: u, assistant });
    },
  });
  const sse = await res.text();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1, "jeden zapis na odpowiedź, nie na każdy kawałek streamingu");
  assert.match(sse, new RegExp(`"conversationId":${convId}`));
  const rows = db.tables.messages;
  assert.deepEqual(rows.map((r) => [r.role, r.content]), [["user", "Cześć"], ["assistant", "Dzień dobry!"]]);
  // id odpowiedzi nadane przez serwer — to samo w strumieniu i w bazie
  assert.match(rows[1].ui_id, /^msg/);
  assert.ok(sse.includes(rows[1].ui_id));
});


// ---------- Historia rozmów ----------

test("lista rozmów: najnowsze na górze, bez pustych; zmiana tytułu", async () => {
  const db = fakeDb();
  const a = await createConversation(db, "Pierwsza");
  const pusta = await createConversation(db, "Pusta");
  const b = await createConversation(db, "Druga");
  await saveTurn(db, a, { user: user("u1", "a") });
  await saveTurn(db, b, { user: user("u2", "b") });
  await updateConversationTitle(db, b, "Buduar w złotym świetle");
  const list = await listConversations(db);
  assert.deepEqual(list.map((c) => [c.id, c.title, c.messageCount]), [[b, "Buduar w złotym świetle", 1], [a, "Pierwsza", 1]]);
  assert.ok(!list.some((c) => c.id === pusta));
});

test("usuwanie: rozmowa znika z listy i z bazy razem z wiadomościami; nieistniejąca → false", async () => {
  const db = fakeDb();
  const a = await createConversation(db, "Do usunięcia");
  const b = await createConversation(db, "Zostaje");
  await saveTurn(db, a, { user: user("u1", "x"), assistant: { id: "m1", role: "assistant", parts: [{ type: "text", text: "y" }] } });
  await saveTurn(db, b, { user: user("u2", "z") });
  assert.equal(await deleteConversation(db, a), true);
  assert.equal(db.tables.conversations.some((c) => c.id === a), false);
  assert.equal(db.tables.messages.some((m) => m.conversation_id === a), false);
  assert.equal(db.tables.messages.length, 1, "wiadomości innej rozmowy zostają");
  assert.deepEqual((await listConversations(db)).map((c) => c.id), [b]);
  assert.equal(await deleteConversation(db, a), false);
});

test("tytuł: porządkowanie odpowiedzi modelu (3–5 słów, bez cudzysłowów i kropki)", () => {
  assert.equal(cleanTitle("„Buduar w złotym świetle”."), "Buduar w złotym świetle");
  assert.equal(cleanTitle("Tytuł: Album fine-art po sesji\nDodatkowe zdanie"), "Album fine-art po sesji");
  assert.equal(cleanTitle("Sesja w Lizbonie w maju dla pary z Londynu"), "Sesja w Lizbonie w maju");
  assert.equal(cleanTitle("Buduar"), null);
  assert.equal(cleanTitle(""), null);
});

test("tytuł: model dostaje pytanie i odpowiedź oraz zasady stylu atelier", async () => {
  const m = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: "„Voucher na urodziny siostry”" }],
      finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [],
    }),
  });
  const t = await generateConversationTitle(m, "Chcę podarować siostrze sesję", "Mamy vouchery ważne 12 miesięcy.");
  assert.equal(t, "Voucher na urodziny siostry");
  const p = JSON.stringify(m.doGenerateCalls[0].prompt);
  assert.match(p, /3–5 słów/);
  assert.match(p, /Chcę podarować siostrze sesję/);
  assert.equal(m.doGenerateCalls[0].maxOutputTokens, 30);
});

test("tytuł gotowy, zanim przeglądarka dostanie koniec odpowiedzi (lista odświeży się z nowym tytułem)", async () => {
  const order = [];
  const m = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "OK" }, { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
      ]),
    }),
  });
  const res = await runAgentChat({
    model: m, modelName: "mock", tools: { czas }, messages: [user("u1", "Cześć")], conversationId: 1,
    onTurnEnd: async () => {
      await new Promise((r) => setTimeout(r, 50)); // zapis + tytuł
      order.push("zapisano");
    },
  });
  await res.text();
  order.push("koniec strumienia");
  assert.deepEqual(order, ["zapisano", "koniec strumienia"]);
});
