import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

type Slot = {
  id: string;
  court: number;
  start: string;
  owner: string | null;
  queue: string[];
};

const players = ["maya", "max", "leo"];
const name = (user: string) => user[0].toUpperCase() + user.slice(1);
const belongsTo = (s: Slot, user: string) => s.owner === user || s.queue.includes(user);
const time = (start: string) => new Date("2000-01-01T" + start)
  .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const label = (s: Slot) => "Court " + s.court + " · " + time(s.start);
const iso = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()]
  .map(n => String(n).padStart(2, "0")).join("-");
const format = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", options);

function changeDay(date: Date, n: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

// A retry reuses the action's key. A new click always gets a new key.
async function update(s: Slot, user: string, action: "join" | "cancel"): Promise<Slot> {
  const headers = { "X-User": user, "Idempotency-Key": crypto.randomUUID() };
  const send = () => fetch("/api/slots/" + encodeURIComponent(s.id) + "/" + action,
    { method: "POST", headers, signal: AbortSignal.timeout(6000) });
  const response = await send().catch(send);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Could not update this time slot.");
  return body;
}

function CourtArt() {
  return <svg className="art" aria-hidden="true" viewBox="0 0 520 160" fill="none">
    <defs>
      <pattern id="mesh" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M0 6V0H6" stroke="#c1ece1" strokeWidth=".75"/>
      </pattern>
    </defs>
    <g transform="matrix(1 .21 -.72 .65 230 -55)">
      <rect width="385" height="260" fill="#27705d"/>
      <rect x="18" y="16" width="349" height="228" fill="#328773" stroke="#d1ebd7" strokeWidth="2"/>
      <path d="M44 16V244M341 16V244M18 34H367M18 226H367M131 16V244M254 16V244M18 130H131M254 130H367" stroke="#c3ebd6" strokeWidth="2"/>
      <path d="M193 10V250" stroke="#174739" strokeWidth="4"/>
    </g>
    <g transform="matrix(1 -.9 0 1 242 148)">
      <rect y="-36" width="175" height="36" fill="#16493c"/>
      <rect y="-36" width="175" height="36" fill="url(#mesh)"/>
      <path d="M0 -36H175" stroke="#fcffed" strokeWidth="3"/>
      <path d="M0 0V-39 M175 0V-39" stroke="#ffdc80" strokeWidth="4"/>
    </g>
    <path d="M17 134Q88 0 247 48" stroke="#ddfb78" strokeDasharray="5 7" strokeLinecap="round" strokeWidth="2"/>
    <g transform="translate(283 62) rotate(25)">
      <path d="M-9 -10L-57 -27Q-66 -17 -60 -9Q-69 0 -60 9Q-66 17 -57 27L-9 10Z" fill="#f8ffe7"/>
      <path d="M-60 -9L-9 -4M-60 9L-9 4M-30 -17L-30 17" stroke="#accabe" strokeWidth="1.6"/>
      <path d="M-10 -12H0A12 12 0 0 1 0 12H-10Z" fill="#d9fb65"/>
      <path d="M-10 -12V12" stroke="#093c32" strokeWidth="5"/>
    </g>
  </svg>;
}

function App() {
  const [player, setPlayer] = useState(players[0]);
  const [today] = useState(() => new Date());
  const [day, setDay] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState("");
  const [demoId, setDemoId] = useState("");
  const version = useRef(0);

  const date = changeDay(today, day);
  const key = iso(date);
  const week = day - day % 7;
  const times = [...new Set(slots.map(s => s.start))].sort();
  const mine = slots.filter(s => belongsTo(s, player));
  const demo = slots.find(s => s.id === demoId);
  const firstOpen = slots.find(s => !s.owner);
  const openCount = slots.filter(s => !s.owner).length;

  async function refresh() {
    const request = ++version.current;
    try {
      const res = await fetch("/api/slots?date=" + key, { cache: "no-store", signal: AbortSignal.timeout(4500) });
      if (!res.ok) throw new Error();
      const data: Slot[] = await res.json();
      if (request === version.current) {
        setSlots(data.sort((a, b) => a.start.localeCompare(b.start) || a.court - b.court));
        setOffline(false);
      }
    } catch {
      if (request === version.current) setOffline(true);
    }
  }

  useEffect(() => {
    if (busy) return;
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    return () => { clearInterval(timer); version.current++; };
  }, [key, busy]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4600);
    return () => clearTimeout(timer);
  }, [notice]);

  function selectDay(n: number) {
    if (day === n) return;
    setSlots([]);
    setDay(n);
    setNotice("");
  }

  async function act(task: () => Promise<string>) {
    if (busy || offline) return;
    setBusy(true);
    try { setNotice(await task()); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Refresh and try again."); }
    finally { await refresh(); setBusy(false); }
  }

  function reserve(s: Slot) {
    act(async () => {
      const next = await update(s, player, "join");
      return next.owner === player ? "Booked " + label(s) : "Added to waitlist · #" + (next.queue.indexOf(player) + 1);
    });
  }

  function cancel(s: Slot) {
    act(async () => {
      const next = await update(s, player, "cancel");
      if (s.owner !== player) return "Left waitlist · " + label(s);
      return next.owner ? name(next.owner) + " got the court automatically." : "Booking canceled · " + label(s);
    });
  }

  function startDemo(s: Slot) {
    act(async () => {
      setDemoId(s.id);
      setPlayer("maya");
      // Use the public booking API so a concurrent booking can change the outcome.
      for (const user of players) {
        const result = await update(s, user, "join");
        if (result.owner !== "maya") return "Someone booked this court first. Check the current line.";
      }
      return "Maya booked the court. Max and Leo joined the waitlist.";
    });
  }

  return <>
    <header><div className="wrap bar">
      <div className="brand">
        <svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true">
          <rect width="36" height="36" rx="10" fill="#124e40"/>
          <path d="M7 25L12 10H28L23 25ZM10 17H25M20 10L15 25" stroke="#f1ffeb" strokeWidth="1.6" fill="none"/>
          <circle cx="24" cy="24" r="4" fill="#d9fc6c"/>
        </svg>CourtQueue
      </div>
      <div className="row">
        <span className={offline ? "status offline" : "status"}>{offline ? "Reconnecting" : busy ? "Updating" : slots.length ? "Live schedule" : "Connecting"}</span>
        <label className="user">
          <span aria-hidden="true">{name(player)[0]}</span>
          <select aria-label="Switch demo player" value={player} disabled={busy} onChange={e => { setPlayer(e.target.value); setNotice(""); }}>
            {players.map(id => <option key={id} value={id}>{name(id)}</option>)}
          </select>
        </label>
      </div>
    </div></header>
    <main className="wrap">
      <section className="hero">
        <CourtArt/>
        <div><small>Campus recreation</small><h1>Book a court</h1>
          <p>Badminton <i/> 3 indoor courts <i/> 60 min per slot</p>
        </div>
      </section>
      <div className="layout">
        <section className="panel calendar">
          <div className="spread">
            <h2>{format(date, { month: "long", year: "numeric" })}</h2>
            <div className="row controls">
              <button disabled={busy || !day} onClick={() => selectDay(0)}>Today</button>
              <button aria-label="Previous week" disabled={busy || !week} onClick={() => selectDay(week - 7)}>‹</button>
              <button aria-label="Next week" disabled={busy} onClick={() => selectDay(week + 7)}>›</button>
            </div>
          </div>
          <div className="dates">
            {Array.from({length: 7}, (_, i) => {
              const n = week + i, d = changeDay(today, n);
              return <button key={n} disabled={busy} aria-label={iso(d)} aria-pressed={n === day} onClick={() => selectDay(n)}>
                {format(d, { weekday: "short" })}<b>{d.getDate()}</b>
              </button>;
            })}
          </div>
          {offline && <p role="alert">Connection lost. Bookings are paused until the schedule refreshes.</p>}
          <table aria-label={"Badminton court availability for " + key}>
            <thead><tr><th>Time</th>{[1,2,3].map(c => <th key={c}>Court {c}</th>)}</tr></thead>
            <tbody>{times.map(t => <tr key={t}>
              <th scope="row">{time(t)}</th>
              {slots.filter(s => s.start === t).map(s => {
                const pos = s.queue.indexOf(player) + 1;
                const mine = s.owner === player;
                const text = mine ? "✓ Booked" : pos ? "In line · #" + pos : s.owner ? "Waitlist" : "+ Book";
                return <td key={s.id}>
                  <button disabled={busy || offline} aria-label={text + ", " + label(s)}
                    className={mine ? "booked" : pos ? "queued" : s.owner ? "full" : "free"}
                    onClick={() => {
                      if (!belongsTo(s, player)) reserve(s);
                      else document.getElementById(s.id)?.focus();
                    }}>{text}</button>
                </td>;
              })}
            </tr>)}</tbody>
          </table>
          {!slots.length && !offline && <p role="status">Loading times…</p>}
          {slots.length > 0 && <p className="meta">{openCount} of {slots.length} slots open · Times shown in campus local time</p>}
        </section>
        <aside>
          <section className="panel personal">
            <div className="spread"><h2>My schedule</h2><b className="total">{mine.length}</b></div>
            <p className="subtitle">{name(player)} · {format(date, { weekday: "long", month: "short", day: "numeric" })}</p>
            {mine.length === 0 && <p className="empty">No bookings for this day. Pick an open slot or join a waitlist.</p>}
            {mine.map(s => <div className="entry" key={s.id}>
              <div><b>{label(s)}</b><p>{s.owner === player ? "Booked · " + s.queue.length + " waiting" : "Waitlist · #" + (s.queue.indexOf(player) + 1)}</p></div>
              <button id={s.id} className="link" disabled={busy || offline} onClick={() => cancel(s)}>{s.owner === player ? "Cancel" : "Leave"}</button>
            </div>)}
          </section>
          <section className="panel demo">
            <small>Interactive demo</small>
            {!demo ? <>
              <h2>Try the waitlist</h2>
              <p>Book a free slot for Maya and queue Max and Leo. Cancel Maya’s booking to see who gets the court.</p>
              <button className="primary" disabled={!firstOpen || busy || offline} onClick={() => firstOpen && startDemo(firstOpen)}>
                {firstOpen ? "Start demo" : "No open slots"} <span>→</span>
              </button>
            </> : <>
              <h2>{label(demo)}</h2>
              <p>{demo.owner === "maya" ? "Cancel Maya’s booking to advance the line." :
                demo.owner ? name(demo.owner) + " now holds the court." : "This court is open again."}</p>
              {[demo.owner, ...demo.queue].map((id, i) => id && <div className="person" key={id}>
                <b>{name(id)}</b><span>{i ? "Waitlist #" + i : "Booked"}</span>
              </div>)}
              {demo.owner && player !== demo.owner && players.includes(demo.owner) ?
                <button className="primary" disabled={busy} onClick={() => setPlayer(demo.owner!)}>View as {name(demo.owner)} <span>→</span></button> :
                demo.owner === player && <button className="primary" disabled={busy || offline} onClick={() => cancel(demo)}>Cancel {name(player)}’s booking <span>→</span></button>}
              <button className="dismiss" disabled={busy} onClick={() => setDemoId("")}>Close demo · keep changes</button>
            </>}
          </section>
          <p className="hint">Switch players in the top right to see the same schedule from another account. These demo profiles do not require a password.</p>
        </aside>
      </div>
    </main>
    {notice && <div className="toast" role="status">{notice}</div>}
  </>;
}

createRoot(document.getElementById("app")!).render(<App/>);
