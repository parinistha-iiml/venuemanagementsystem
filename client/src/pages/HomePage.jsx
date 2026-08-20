// Booker home page — replaces the floating ChatWidget bubble with a
// dedicated page (Claude-style: greeting above a single textbox, chat
// history grows below it once a conversation starts). Also surfaces quick
// links to the booker's other pages as cards.
//
// The assistant stays strictly read-only per chatController.js's design:
// it can search venues (loose browsing) or propose a specific venue+window
// once the booker has explicitly confirmed all three of venue/date/time in
// conversation -- it never books on the booker's behalf. The ONLY action
// available here is "Book" on a confirmed proposal (res.proposal) -- never
// on a raw search_venues result -- which opens the real BookingModal
// prefilled with that venue + time; submitting still goes through the
// normal createBooking flow.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import { sendChatMessage } from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import BookingModal from "../components/BookingModal.jsx";
import { Card } from "../components/ui/index.js";

const MENU_CARDS = [
  { to: "/dashboard", label: "My Bookings", icon: "📋", description: "View, modify, or cancel your bookings" },
  { to: "/my-availability", label: "Availability", icon: "🗓", description: "See a weekly view of what's free" },
  { to: "/search", label: "Search Venues", icon: "🔍", description: "Browse and filter all venues" },
  { to: "/notifications", label: "Notifications", icon: "🔔", description: "Approval updates and alerts" },
];

// Local (not UTC) yyyy-mm-dd / HH:mm split from an ISO string — matches
// what BookingModal's date/time inputs expect.
function splitIsoForPrefill(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

const fmtProposalTime = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export default function HomePage() {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]); // [{ role, text, venues?, proposal? }]
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState(null);
  const [bookingPrefill, setBookingPrefill] = useState(null); // { venue, date, startTime, endTime } | null
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  async function handleSend(e) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;

    const history = messages.map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: "user", text: trimmed }]);
    setInput("");
    setIsSending(true);
    setError(null);

    try {
      const res = await sendChatMessage(trimmed, history);
      setMessages((prev) => [
        ...prev,
        { role: "model", text: res.reply, venues: res.venues || null, proposal: res.proposal || null },
      ]);
    } catch (err) {
      setError(err.message || "Something went wrong reaching the assistant.");
    } finally {
      setIsSending(false);
    }
  }

  // The trigger is a CONFIRMED proposal from the server (propose_booking) —
  // only set once the model believes venue, date, and time were all
  // explicitly stated by the booker, and re-validated as still available.
  function handleBookProposal(proposal) {
    const { date, time: startTime } = splitIsoForPrefill(proposal.timeslot.startAt);
    const { time: endTime } = splitIsoForPrefill(proposal.timeslot.endAt);
    setBookingPrefill({ venue: proposal.venue, date, startTime, endTime });
  }

  const hasConversation = messages.length > 0;

  return (
    <Layout>
      <div className="flex flex-col h-full min-h-[calc(100vh-8rem)]">
        {!hasConversation && (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
            <h1 className="text-3xl font-bold text-neon-ink mb-2">Hi{user?.name ? `, ${user.name}` : ""}!</h1>
            <p className="text-neon-muted-foreground mb-10">
              Tell me what you need — e.g. &ldquo;a room for 40 people with a projector&rdquo; — I&rsquo;ll help you narrow it down to a venue, date, and time.
            </p>

            <form onSubmit={handleSend} className="w-full max-w-2xl">
              <div className="flex gap-2 bg-neon-muted border border-neon-border rounded-full p-1.5 pl-5 focus-within:ring-2 focus-within:ring-neon-primary/50 transition">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Describe what you need…"
                  className="flex-1 bg-transparent text-neon-ink placeholder:text-neon-muted-foreground focus:outline-none text-sm"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  className="bg-neon-primary text-neon-primary-foreground rounded-full px-5 py-2 text-sm font-medium disabled:opacity-40 shrink-0"
                >
                  Send
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl w-full mt-10">
              {MENU_CARDS.map((card) => (
                <Link key={card.to} to={card.to}>
                  <Card className="text-left h-full">
                    <div className="flex items-start gap-3">
                      <span className="text-2xl">{card.icon}</span>
                      <div>
                        <p className="text-neon-ink font-medium text-sm">{card.label}</p>
                        <p className="text-neon-muted-foreground text-xs mt-0.5">{card.description}</p>
                      </div>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}

        {hasConversation && (
          <>
            <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 pb-4">
              {messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                      m.role === "user"
                        ? "bg-neon-primary text-neon-primary-foreground"
                        : "bg-neon-muted text-neon-ink border border-neon-border"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.text}</p>

                    {/* Loose search results — informational only, never a Book action. */}
                    {m.venues && m.venues.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {m.venues.map((v) => (
                          <div
                            key={v.id}
                            className="rounded-xl bg-neon-muted border border-neon-border px-3 py-2"
                          >
                            <p className="text-neon-ink text-xs font-medium truncate">{v.name}</p>
                            <p className="text-neon-muted-foreground text-[11px]">
                              {v.type} · seats {v.capacity} · {v.location}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Confirmed proposal — the ONLY place a Book action appears. */}
                    {m.proposal && (
                      <div className="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-3 py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-neon-ink text-xs font-medium truncate">{m.proposal.venue.name}</p>
                          <p className="text-emerald-200/70 text-[11px]">
                            {fmtProposalTime(m.proposal.timeslot.startAt)} – {fmtProposalTime(m.proposal.timeslot.endAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleBookProposal(m.proposal)}
                          className="shrink-0 bg-neon-primary text-neon-primary-foreground rounded-full px-3 py-1.5 text-xs font-medium hover:brightness-110 transition"
                        >
                          Book
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {isSending && (
                <div className="flex justify-start">
                  <div className="bg-neon-muted border border-neon-border rounded-2xl px-4 py-2.5 text-sm text-neon-muted-foreground">
                    Thinking…
                  </div>
                </div>
              )}
              {error && <p className="text-red-300 text-xs px-1">{error}</p>}
            </div>

            <form onSubmit={handleSend} className="pt-2 border-t border-neon-border">
              <div className="flex gap-2 bg-neon-muted border border-neon-border rounded-full p-1.5 pl-5 focus-within:ring-2 focus-within:ring-neon-primary/50 transition">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Describe what you need…"
                  className="flex-1 bg-transparent text-neon-ink placeholder:text-neon-muted-foreground focus:outline-none text-sm"
                  disabled={isSending}
                />
                <button
                  type="submit"
                  disabled={isSending || !input.trim()}
                  className="bg-neon-primary text-neon-primary-foreground rounded-full px-5 py-2 text-sm font-medium disabled:opacity-40 shrink-0"
                >
                  Send
                </button>
              </div>
            </form>
          </>
        )}

        <BookingModal
          venue={bookingPrefill?.venue}
          onClose={() => setBookingPrefill(null)}
          initialDate={bookingPrefill?.date}
          initialStartTime={bookingPrefill?.startTime}
          initialEndTime={bookingPrefill?.endTime}
        />
      </div>
    </Layout>
  );
}