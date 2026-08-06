import { useEffect, useRef, useState } from "react";
import { sendChatMessage } from "../lib/apiClient.js";

// Floating AI booking-assistant prototype for the Booker role (Gemini free
// tier, read-only tool calling -- see server/src/controllers/chatController.js).
// It can search and describe venues; it never books on the booker's behalf,
// so results always link back to the normal Search flow to confirm.
export function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: "model",
      text: "Hi! Tell me what you need — e.g. \"a room for 40 people with a projector on Friday afternoon\" — and I'll search the venue registry for you.",
    },
  ]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isOpen]);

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
        { role: "model", text: res.reply, venues: res.venues || null },
      ]);
    } catch (err) {
      setError(err.message || "Something went wrong reaching the assistant.");
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-50">
      {isOpen && (
        <div className="mb-3 w-80 sm:w-96 h-[28rem] flex flex-col bg-neon-card/95 backdrop-blur-xl border border-neon-border rounded-[2rem] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-neon-border">
            <div>
              <p className="text-white font-semibold text-sm">Venue Assistant</p>
              <p className="text-zinc-500 text-[11px]">Prototype · powered by Gemini</p>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="text-zinc-400 hover:text-white p-1 rounded-full hover:bg-white/10 transition"
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                    m.role === "user"
                      ? "bg-neon-primary text-neon-primary-foreground"
                      : "bg-white/5 text-zinc-200 border border-neon-border"
                  }`}
                >
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.venues && m.venues.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {m.venues.map((v) => (
                        <li
                          key={v.id}
                          className="rounded-xl bg-black/30 border border-neon-border px-2.5 py-1.5"
                        >
                          <p className="text-white text-xs font-medium">{v.name}</p>
                          <p className="text-zinc-400 text-[11px]">
                            {v.type} · seats {v.capacity} · {v.location}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
            {isSending && (
              <div className="flex justify-start">
                <div className="bg-white/5 border border-neon-border rounded-2xl px-3.5 py-2 text-sm text-zinc-400">
                  Searching…
                </div>
              </div>
            )}
            {error && <p className="text-red-300 text-xs px-1">{error}</p>}
          </div>

          <form onSubmit={handleSend} className="p-3 border-t border-neon-border flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Describe what you need…"
              className="flex-1 bg-black/30 border border-neon-border rounded-full px-4 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-neon-primary"
              disabled={isSending}
            />
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              className="bg-neon-primary text-neon-primary-foreground rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </div>
      )}

      <button
        onClick={() => setIsOpen((v) => !v)}
        className="w-14 h-14 rounded-full bg-gradient-to-br from-neon-primary to-neon-secondary shadow-lg shadow-neon-primary/30 flex items-center justify-center text-neon-background text-xl font-bold hover:brightness-110 transition"
        aria-label="Open venue assistant"
      >
        {isOpen ? "✕" : "💬"}
      </button>
    </div>
  );
}

export default ChatWidget;
