"use client";

import Link from "next/link";
import { useState } from "react";
import ThemeToggle from "../theme-toggle";
import { SESSION_FIELDS, type UserProfile } from "../../lib/user-profile";

type Row = { key: string; newKey: string; value: string };
const SESSION_KEYS = new Set<string>(SESSION_FIELDS.map((f) => f.key));
// Zwykłe preferencje — bez trzech pytań o sesję (te mają własną sekcję).
const toRows = (p: UserProfile): Row[] =>
  Object.entries(p.preferences)
    .filter(([key]) => !SESSION_KEYS.has(key))
    .map(([key, value]) => ({ key, newKey: key, value }));
const toSession = (p: UserProfile): Record<string, string> =>
  Object.fromEntries(SESSION_FIELDS.map((f) => [f.key, p.preferences[f.key] ?? ""]));

/** Edycja profilu: imię i preferencje (każdą można poprawić albo usunąć), wyczyszczenie całości. */
export default function ProfileEditor({ initialProfile, loadError }: { initialProfile: UserProfile; loadError: string | null }) {
  const [profile, setProfile] = useState(initialProfile);
  const [name, setName] = useState(initialProfile.name ?? "");
  const [rows, setRows] = useState<Row[]>(toRows(initialProfile));
  const [session, setSession] = useState<Record<string, string>>(toSession(initialProfile));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(
    loadError ? { kind: "error", text: loadError } : null,
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const disabled = busy || loadError !== null;

  async function send(method: "PATCH" | "DELETE", body: unknown, ok: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/profile", {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await res.text());
      const next: UserProfile = await res.json();
      setProfile(next);
      setName(next.name ?? "");
      setRows(toRows(next));
      setSession(toSession(next));
      setMessage({ kind: "ok", text: ok });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof Error && e.message ? e.message : "Nie udało się zapisać zmiany." });
    } finally {
      setBusy(false);
    }
  }

  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const isEmpty = !profile.name && Object.keys(profile.preferences).length === 0;

  return (
    <main className="app profile-page">
      <header className="app-header">
        <div className="app-header-inner">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-inline.svg" alt="The Revival Atelier — Warsaw" className="app-logo logo-on-dark" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-inline-light.svg" alt="The Revival Atelier — Warsaw" className="app-logo logo-on-light" />
          <div className="app-title">
            <h1>Profil</h1>
            <p>To, co Maria-Luiza o Tobie pamięta. Możesz tu wszystko poprawić albo usunąć.</p>
          </div>
          <ThemeToggle />
          <Link href="/" className="logout">
            ← Czat
          </Link>
        </div>
      </header>

      <div className="pane pane-scroll">
        <div className="pane-inner profile">
          {message && (
            <p className={message.kind === "ok" ? "profile-msg ok" : "profile-msg error"} role="status">
              {message.text}
            </p>
          )}

          <section className="profile-card">
            <h2>Imię</h2>
            <form
              className="profile-row"
              onSubmit={(e) => {
                e.preventDefault();
                void send("PATCH", { name }, "Zapisano imię.");
              }}
            >
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jak Maria-Luiza ma się do Ciebie zwracać?"
                maxLength={80}
                aria-label="Imię"
                disabled={disabled}
              />
              <button type="submit" disabled={disabled || !name.trim() || name.trim() === (profile.name ?? "")}>
                Zapisz
              </button>
              <button
                type="button"
                className="danger"
                disabled={disabled || !profile.name}
                onClick={() => void send("PATCH", { name: null }, "Usunięto imię.")}
              >
                Usuń
              </button>
            </form>
          </section>

          <section className="profile-card">
            <h2>Sesja</h2>
            <p className="profile-empty">Maria-Luiza dopyta o brakujące odpowiedzi w czacie i bierze je pod uwagę przy propozycjach.</p>
            {SESSION_FIELDS.map((f) => {
              const saved = profile.preferences[f.key] ?? "";
              const value = session[f.key] ?? "";
              return (
                <form
                  key={f.key}
                  className="profile-row profile-session"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send("PATCH", { fact: { key: f.key, value } }, `Zapisano: ${f.label.toLowerCase()}.`);
                  }}
                >
                  <label htmlFor={`sesja-${f.key}`}>
                    {f.label}
                    {f.travel && <span className="profile-hint">tylko przy sesji wyjazdowej</span>}
                  </label>
                  <textarea
                    id={`sesja-${f.key}`}
                    value={value}
                    onChange={(e) => setSession((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={saved ? undefined : `Jeszcze nie wiem — ${f.question}`}
                    maxLength={300}
                    rows={2}
                    disabled={disabled}
                  />
                  <button type="submit" disabled={disabled || !value.trim() || value === saved}>
                    Zapisz
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={disabled || !saved}
                    onClick={() => void send("PATCH", { deleteFact: f.key }, `Usunięto: ${f.label.toLowerCase()}.`)}
                  >
                    Usuń
                  </button>
                </form>
              );
            })}
          </section>

          <section className="profile-card">
            <h2>Preferencje i fakty</h2>
            {rows.length === 0 ? (
              <p className="profile-empty">Na razie nic tu nie ma. Powiedz Marii-Luizie w czacie coś o sobie — np. skąd jesteś albo jak lubisz dostawać odpowiedzi.</p>
            ) : (
              rows.map((r, i) => {
                const changed = r.newKey.trim() !== r.key || r.value !== profile.preferences[r.key];
                return (
                  <form
                    key={r.key}
                    className="profile-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void send("PATCH", { fact: { key: r.key, newKey: r.newKey, value: r.value } }, `Zapisano „${r.newKey.trim()}”.`);
                    }}
                  >
                    <input
                      className="profile-key"
                      value={r.newKey}
                      onChange={(e) => setRow(i, { newKey: e.target.value })}
                      maxLength={40}
                      aria-label={`Nazwa: ${r.key}`}
                      disabled={disabled}
                    />
                    <input
                      value={r.value}
                      onChange={(e) => setRow(i, { value: e.target.value })}
                      maxLength={200}
                      aria-label={`Wartość: ${r.key}`}
                      disabled={disabled}
                    />
                    <button type="submit" disabled={disabled || !changed || !r.newKey.trim() || !r.value.trim()}>
                      Zapisz
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={disabled}
                      onClick={() => void send("PATCH", { deleteFact: r.key }, `Usunięto „${r.key}”.`)}
                    >
                      Usuń
                    </button>
                  </form>
                );
              })
            )}
          </section>

          <section className="profile-card profile-clear">
            {confirmClear ? (
              <div className="history-confirm" role="alertdialog" aria-label="Potwierdzenie">
                Wyczyścić cały profil — imię i wszystkie preferencje? Tego nie da się cofnąć.
                <div>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => {
                      setConfirmClear(false);
                      void send("DELETE", undefined, "Profil wyczyszczony.");
                    }}
                  >
                    Tak, wyczyść
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)}>
                    Anuluj
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="logout" disabled={disabled || isEmpty} onClick={() => setConfirmClear(true)}>
                Wyczyść cały profil
              </button>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
