import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  CalendarDays,
  ChevronRight,
  Flag,
  History,
  LockKeyhole,
  MessagesSquare,
} from "lucide-react";
import { TurnTools } from "./MemoryTools";
import { Link, useLocation } from "react-router-dom";
import type {
  ChatHistory,
  ChatTurn,
  Planning,
} from "../../../../packages/contracts/planning";
import { ApiError, request } from "../client";
import "./assistant.css";

const starters = [
  {
    icon: CalendarDays,
    label: "Plan my day",
    question: "How should I plan today around my calendar and tasks?",
  },
  {
    icon: Flag,
    label: "Review my goals",
    question: "Which daily and weekly goals should I focus on next?",
  },
  {
    icon: History,
    label: "Learn from setbacks",
    question: "What patterns do my missed tasks and progress history show?",
  },
];
export function AssistantChat({
  data,
  timezone,
}: {
  data: Planning;
  timezone: string;
}) {
  const cache = useQueryClient();
  const history = useInfiniteQuery({
    queryKey: ["assistant-chat"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      request<ChatHistory>(
        "/assistant/chat" + (pageParam ? "?before=" + pageParam : ""),
      ),
    getNextPageParam: (page) => page.older ?? undefined,
    refetchOnMount: "always",
    refetchInterval: (q) =>
      q.state.data?.pages[0].turns.some((t) => t.state === "Requested")
        ? 2500
        : false,
  });
  const location = useLocation();
  const [draft, setDraft] = useState<string>(location.state?.question ?? "");
  const [sending, setSending] = useState<{
    id: string;
    question: string;
  } | null>(null);
  const [error, setError] = useState("");
  const retryId = useRef<{ id: string; question: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  const oldHeight = useRef(0);
  const turns =
    history.data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.turns) ?? [];
  const latest = turns.at(-1);
  const waiting = !!sending || latest?.state === "Requested";
  const allowed =
    data.aiConfigured && data.profile?.aiEnabled && data.profile.chatSharing;
  const clock = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  useLayoutEffect(() => {
    if (log.current && stickToEnd.current)
      log.current.scrollTop = log.current.scrollHeight;
  }, [latest?.id, latest?.state, sending]);
  useLayoutEffect(() => {
    if (log.current && oldHeight.current) {
      log.current.scrollTop += log.current.scrollHeight - oldHeight.current;
      oldHeight.current = 0;
    }
  }, [history.data?.pages.length]);

  function compose(text: string) {
    setDraft(text);
    setError("");
    input.current?.focus();
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const question = draft.trim();
    if (!question || waiting || !allowed) return;
    const message =
      retryId.current?.question === question
        ? retryId.current
        : { id: crypto.randomUUID(), question };
    retryId.current = message;
    setError("");
    setSending(message);
    setDraft("");
    stickToEnd.current = true;
    try {
      await request<ChatTurn>("/assistant/chat", "POST", {
        requestId: message.id,
        message: question,
      });
      retryId.current = null;
    } catch (err) {
      if (err instanceof ApiError && [502, 503, 429].includes(err.status)) {
        setError(err.message);
        retryId.current = null;
      } else {
        setDraft(question);
        setError(
          err instanceof Error ? err.message : "Unable to send your message.",
        );
      }
    } finally {
      await cache.invalidateQueries({ queryKey: ["assistant-chat"] });
      setSending(null);
    }
  }
  return (
    <section className="panel assistant-chat" aria-labelledby="chat-title">
      <header className="chat-header">
        <MessagesSquare size={22} aria-hidden="true" />
        <h2 id="chat-title">Conversation</h2>
        <Link className="memory-link" to="/assistant?section=memory">
          Personal memory
        </Link>
      </header>
      {history.isPending ? (
        <p className="chat-notice" role="status">
          Loading your conversation…
        </p>
      ) : !history.data ? (
        <div className="chat-notice" role="alert">
          {history.error?.message}{" "}
          <button onClick={() => history.refetch()}>Retry history</button>
        </div>
      ) : (
        <>
          <div
            className="chat-log"
            ref={log}
            role="region"
            aria-label="Conversation history"
            tabIndex={0}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickToEnd.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
          >
            {history.hasNextPage && (
              <button
                className="older-messages"
                disabled={history.isFetchingNextPage}
                onClick={async () => {
                  oldHeight.current = log.current?.scrollHeight ?? 0;
                  const result = await history.fetchNextPage();
                  if (result.isError) oldHeight.current = 0;
                }}
              >
                {history.isFetchingNextPage
                  ? "Loading…"
                  : "Load earlier messages"}
              </button>
            )}
            {history.isError && (
              <p role="alert">
                History could not be refreshed.{" "}
                <button onClick={() => history.refetch()}>Retry</button>
              </p>
            )}
            {!turns.length && !sending && (
              <div className="chat-empty">
                <h3>What would you like to work on?</h3>
                <p>
                  Bring your career goals, daily commitments and recent progress
                  into one conversation.
                </p>
                <div className="chat-starters">
                  {starters.map(({ icon: Icon, label, question }) => (
                    <button key={label} onClick={() => compose(question)}>
                      <Icon size={15} />
                      {label}
                      <ChevronRight size={14} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((turn) => (
              <article className="chat-turn" key={turn.id}>
                <div className="chat-message owner-message">
                  <div>
                    <strong>You</strong>
                    <time dateTime={turn.createdAt}>
                      {clock.format(new Date(turn.createdAt))}
                    </time>
                  </div>
                  <p>{turn.question}</p>
                </div>
                {turn.state === "Answered" ? (
                  <div className="chat-message reply-message">
                    <strong>Dayframe</strong>
                    <p>{turn.advice}</p>
                  </div>
                ) : turn.state === "Failed" ? (
                  <div className="chat-notice">
                    <p>Dayframe couldn’t get a reply. Your message is saved.</p>
                    <button
                      disabled={waiting}
                      onClick={() => compose(turn.question)}
                    >
                      Use this message again
                    </button>
                  </div>
                ) : null}
                <TurnTools turn={turn} waiting={waiting} />
              </article>
            ))}
            {sending && !turns.some((t) => t.id === sending.id) && (
              <div className="chat-message owner-message">
                <strong>You</strong>
                <p>{sending.question}</p>
              </div>
            )}
            <div aria-live="polite" className="chat-activity">
              {waiting ? (
                "Dayframe is preparing a reply…"
              ) : latest?.state === "Answered" ? (
                <span className="sr-only">
                  Dayframe replied. {latest.advice}
                </span>
              ) : null}
            </div>
          </div>
          <form className="chat-compose" onSubmit={send}>
            <label htmlFor="assistant-message">Your message</label>
            <div className="chat-input">
              <textarea
                id="assistant-message"
                ref={input}
                rows={2}
                maxLength={2500}
                value={draft}
                disabled={waiting}
                placeholder="Ask about your goals, schedule or progress…"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                className="primary chat-send"
                disabled={!allowed || waiting || !draft.trim()}
                aria-label="Send message"
              >
                <ArrowUp size={17} />
                Send
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
          </form>
        </>
      )}
      <footer className="chat-privacy">
        <LockKeyhole size={14} />
        <div>
          {!data.aiConfigured
            ? "Start Ollama and install the selected local model. "
            : !allowed
              ? "Enable local AI and personal memory to send a message. "
              : "Ollama uses recent messages and selected workspace records on this Mac. "}
          <Link to="/settings?section=ai">AI Configuration</Link>
        </div>
      </footer>
    </section>
  );
}
