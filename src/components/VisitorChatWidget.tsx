import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CornerUpRight, MessageSquare, MoreVertical, Pencil, Phone, Send, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useLanguage } from '../lib/i18n';
import type { ChatMessage, ChatThread, UserProfile } from '../types/school';

const VISITOR_TOKEN_KEY = 'gsk_visitor_chat_token';
const VISITOR_NAME_KEY = 'gsk_visitor_chat_name';
const VISITOR_CONTACT_KEY = 'gsk_visitor_chat_contact';

function isValidPhoneInput(raw: string): boolean {
  const str = raw.trim();
  if (!str || str.includes('@')) return false;
  if (!/^[+\d\s().-]+$/.test(str)) return false;
  const digits = str.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

function getOrCreateVisitorToken(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_TOKEN_KEY);
    if (existing && existing.length >= 12) return existing;
    const created =
      typeof window.crypto?.randomUUID === 'function'
        ? `vis-${window.crypto.randomUUID()}`
        : `vis-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    window.localStorage.setItem(VISITOR_TOKEN_KEY, created);
    return created;
  } catch {
    return `vis-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
  }
}

function generateClientMessageId(): string {
  if (typeof window.crypto?.randomUUID === 'function') {
    return `msg-${window.crypto.randomUUID().slice(0, 14)}`;
  }
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function mergeMessageIdempotent(thread: ChatThread | null, msg: ChatMessage, nextThread: ChatThread): ChatThread {
  if (!thread || thread.id !== nextThread.id) {
    return nextThread;
  }
  const hasMsg = nextThread.messages.some((m) => m.id === msg.id);
  if (hasMsg) return nextThread;
  return {
    ...nextThread,
    messages: [...nextThread.messages, msg],
  };
}

interface VisitorChatWidgetProps {
  currentUser: UserProfile | null;
  refreshTick?: number;
  onOpenAdminChat?: () => void;
}

export function VisitorChatWidget({
  currentUser,
  refreshTick = 0,
  onOpenAdminChat,
}: VisitorChatWidgetProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [visitorToken] = useState<string>(() => getOrCreateVisitorToken());
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [visitorName, setVisitorName] = useState<string>(() => {
    if (currentUser?.fullName) return currentUser.fullName;
    try {
      return window.localStorage.getItem(VISITOR_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [visitorContact, setVisitorContact] = useState<string>(() => {
    if (currentUser?.phone) {
      return currentUser.phone;
    }
    try {
      const saved = window.localStorage.getItem(VISITOR_CONTACT_KEY) || '';
      return isValidPhoneInput(saved) ? saved : '';
    } catch {
      return '';
    }
  });
  const [editingPhone, setEditingPhone] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [busyMsgId, setBusyMsgId] = useState<string | null>(null);

  const openRef = useRef(open);
  const wsOpenRef = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    if (currentUser?.fullName && !visitorName) {
      setVisitorName(currentUser.fullName);
    }
    if (currentUser?.phone && !visitorContact) {
      setVisitorContact(currentUser.phone);
    }
  }, [currentUser]);

  useEffect(() => {
    const savedThreadPhone = thread?.visitorPhone || (thread?.visitorContact && isValidPhoneInput(thread.visitorContact) ? thread.visitorContact : '');
    if (savedThreadPhone && !editingPhone && !visitorContact) {
      setVisitorContact(savedThreadPhone);
    }
  }, [thread?.visitorPhone, thread?.visitorContact]);

  async function markThreadRead() {
    try {
      const res = await apiFetch<{ thread: ChatThread | null }>('/api/chat/read', {
        method: 'POST',
        body: JSON.stringify({ visitorToken }),
      });
      if (res.thread) {
        setThread(res.thread);
      }
    } catch {
      // Ignore transient read sync failures
    }
  }

  useEffect(() => {
    if (open && thread && thread.unreadByVisitor > 0) {
      void markThreadRead();
    }
  }, [open, thread?.unreadByVisitor]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, thread?.messages.length]);

  useEffect(() => {
    if (currentUser?.role === 'admin') return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let pongTimeout: number | null = null;
    let attempt = 0;

    function clearTimers() {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (pongTimeout !== null) {
        window.clearTimeout(pongTimeout);
        pongTimeout = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    async function syncViaRest() {
      try {
        const res = await apiFetch<{ thread: ChatThread | null }>(
          `/api/chat/thread?visitorToken=${encodeURIComponent(visitorToken)}`
        );
        if (!cancelled) {
          setThread(res.thread);
        }
      } catch {
        // Initial load recovers cleanly on WebSocket connect
      }
    }

    function connectWs() {
      if (cancelled) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${wsProto}//${window.location.host}/ws/chat?role=visitor&visitorToken=${encodeURIComponent(
        visitorToken
      )}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        const isReconnect = attempt > 0;
        attempt = 0;
        wsOpenRef.current = true;
        if (isReconnect) {
          void syncViaRest();
        }
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
            if (pongTimeout !== null) window.clearTimeout(pongTimeout);
            pongTimeout = window.setTimeout(() => {
              try {
                ws?.close();
              } catch {
                // Ignore close error
              }
            }, 8000);
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type: string;
            thread?: ChatThread | null;
            message?: ChatMessage;
            threadId?: string;
          };
          if (payload.type === 'pong') {
            if (pongTimeout !== null) {
              window.clearTimeout(pongTimeout);
              pongTimeout = null;
            }
            return;
          }
          if (payload.type === 'chat:init') {
            setThread(payload.thread || null);
            if (openRef.current && payload.thread && payload.thread.unreadByVisitor > 0) {
              void markThreadRead();
            }
          } else if (payload.type === 'chat:message' && payload.thread && payload.message) {
            const incomingThread = payload.thread;
            const incomingMsg = payload.message;
            setThread((prev) => mergeMessageIdempotent(prev, incomingMsg, incomingThread));
            if (openRef.current && incomingMsg.senderRole === 'admin') {
              void markThreadRead();
            }
          } else if (payload.type === 'chat:thread_updated' && payload.thread) {
            setThread(payload.thread);
          } else if (payload.type === 'chat:thread_deleted') {
            setThread((prev) => (prev && prev.id === payload.threadId ? null : prev));
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        wsOpenRef.current = false;
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (pongTimeout !== null) {
          window.clearTimeout(pongTimeout);
          pongTimeout = null;
        }
        if (cancelled) return;
        const delay = Math.min(10000, 1000 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connectWs, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    const handleNetworkRecover = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') return;
      attempt = 0;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectWs();
      }
      void syncViaRest();
    };

    let startupTimer: number | null = null;
    if (openRef.current) {
      connectWs();
    } else {
      startupTimer = window.setTimeout(() => {
        startupTimer = null;
        connectWs();
      }, 900);
    }
    window.addEventListener('online', handleNetworkRecover);
    document.addEventListener('visibilitychange', handleNetworkRecover);

    return () => {
      cancelled = true;
      wsOpenRef.current = false;
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
      }
      clearTimers();
      window.removeEventListener('online', handleNetworkRecover);
      document.removeEventListener('visibilitychange', handleNetworkRecover);
      ws?.close();
    };
  }, [visitorToken, currentUser?.role]);

  useEffect(() => {
    if (refreshTick <= 0 || currentUser?.role === 'admin' || wsOpenRef.current) return;
    apiFetch<{ thread: ChatThread | null }>(
      `/api/chat/thread?visitorToken=${encodeURIComponent(visitorToken)}`
    )
      .then((res) => {
        setThread(res.thread);
        if (openRef.current && res.thread && res.thread.unreadByVisitor > 0) {
          void markThreadRead();
        }
      })
      .catch(() => {});
  }, [refreshTick]);

  async function handleSavePhone(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setError(null);
    setPhoneNotice(null);
    const cleanPhone = visitorContact.trim();
    if (!isValidPhoneInput(cleanPhone)) {
      setError('Please enter a valid phone number (e.g. +250 788 123 456 or 0788 123 456).');
      return;
    }
    setSavingPhone(true);
    try {
      const res = await apiFetch<{ visitorPhone: string; thread: ChatThread | null }>('/api/chat/phone', {
        method: 'PATCH',
        body: JSON.stringify({ visitorToken, visitorPhone: cleanPhone }),
      });
      setVisitorContact(res.visitorPhone);
      if (res.thread) {
        setThread(res.thread);
      }
      try {
        window.localStorage.setItem(VISITOR_CONTACT_KEY, res.visitorPhone);
      } catch {
        // Ignore storage errors
      }
      setEditingPhone(false);
      setPhoneNotice(`Admin replies will be sent to ${res.visitorPhone}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update phone number.');
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleSend(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setError(null);
    setPhoneNotice(null);
    const cleanText = draft.trim();
    const effectiveName = (thread?.visitorName || visitorName).trim();
    const existingPhone = thread?.visitorPhone || (thread?.visitorContact && isValidPhoneInput(thread.visitorContact) ? thread.visitorContact : '');
    const effectivePhone = visitorContact.trim() || existingPhone || '';

    if (!effectiveName) {
      setError('Please enter your name so the administrator knows who is messaging.');
      return;
    }
    if (!isValidPhoneInput(effectivePhone)) {
      setError('Please enter your phone number so the administrator’s reply can be sent to your phone.');
      if (thread && thread.messages.length > 0) {
        setEditingPhone(true);
      }
      return;
    }
    if (!cleanText) return;

    try {
      window.localStorage.setItem(VISITOR_NAME_KEY, effectiveName);
      window.localStorage.setItem(VISITOR_CONTACT_KEY, effectivePhone);
    } catch {
      // Ignore storage errors
    }

    setDraft('');
    setSending(true);
    const clientMessageId = generateClientMessageId();
    const optimisticMsg: ChatMessage = {
      id: clientMessageId,
      threadId: thread?.id || 'pending-thread',
      senderRole: 'visitor',
      senderName: effectiveName,
      text: cleanText,
      createdAt: new Date().toISOString(),
    };
    setThread((prev) => (prev ? mergeMessageIdempotent(prev, optimisticMsg, prev) : prev));
    try {
      const res = await apiFetch<{ thread: ChatThread; message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          visitorToken,
          visitorName: effectiveName,
          visitorPhone: effectivePhone,
          visitorContact: effectivePhone,
          text: cleanText,
          clientMessageId,
        }),
      });
      setThread((prev) => mergeMessageIdempotent(prev, res.message, res.thread));
      if (res.thread.visitorPhone) {
        setVisitorContact(res.thread.visitorPhone);
      }
    } catch (err) {
      setThread((prev) =>
        prev
          ? { ...prev, messages: prev.messages.filter((m) => m.id !== clientMessageId) }
          : prev
      );
      setDraft((curr) => (curr ? curr : cleanText));
      setError(err instanceof Error ? err.message : 'Could not send your message.');
    } finally {
      setSending(false);
    }
  }

  async function handleSaveEdit(msgId: string) {
    if (!thread) return;
    const cleanText = editingText.trim();
    if (!cleanText) return;
    setBusyMsgId(msgId);
    setError(null);
    try {
      const res = await apiFetch<{ thread: ChatThread }>(
        `/api/chat/threads/${thread.id}/messages/${msgId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ visitorToken, text: cleanText }),
        }
      );
      setThread(res.thread);
      setEditingMsgId(null);
      setEditingText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not edit message.');
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleDeleteMessage(msgId: string) {
    if (!thread) return;
    setBusyMsgId(msgId);
    setOpenMenuMsgId(null);
    setError(null);
    try {
      const res = await apiFetch<{ thread: ChatThread }>(
        `/api/chat/threads/${thread.id}/messages/${msgId}?visitorToken=${encodeURIComponent(visitorToken)}`,
        {
          method: 'DELETE',
        }
      );
      setThread(res.thread);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
    } finally {
      setBusyMsgId(null);
    }
  }

  async function handleConfirmForward() {
    if (!forwardingMsg) return;
    const effectiveName = (thread?.visitorName || visitorName).trim();
    const existingPhone = thread?.visitorPhone || (thread?.visitorContact && isValidPhoneInput(thread.visitorContact) ? thread.visitorContact : '');
    const effectivePhone = visitorContact.trim() || existingPhone || '';
    if (!effectiveName) {
      setError('Please enter your name before forwarding.');
      return;
    }
    if (!isValidPhoneInput(effectivePhone)) {
      setError('Please enter a valid phone number before forwarding.');
      return;
    }
    setSending(true);
    setError(null);
    const clientMessageId = generateClientMessageId();
    try {
      const res = await apiFetch<{ thread: ChatThread; message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          visitorToken,
          visitorName: effectiveName,
          visitorPhone: effectivePhone,
          visitorContact: effectivePhone,
          text: forwardingMsg.text,
          clientMessageId,
          forwardedFrom: forwardingMsg.senderName,
        }),
      });
      setThread((prev) => mergeMessageIdempotent(prev, res.message, res.thread));
      setForwardingMsg(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not forward message.');
    } finally {
      setSending(false);
    }
  }

  if (currentUser?.role === 'admin') {
    return (
      <div className="fixed bottom-5 right-5 z-40">
        <button
          type="button"
          onClick={onOpenAdminChat}
          className="inline-flex items-center gap-2 px-4 py-3 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-lg shadow-lg border border-[#0F3F22] cursor-pointer transition-colors"
        >
          <MessageSquare className="w-4 h-4 shrink-0" />
          <span>Open Visitor Chat Inbox</span>
        </button>
      </div>
    );
  }

  const unreadCount = thread?.unreadByVisitor || 0;

  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end">
      {open && (
        <section
          role="dialog"
          aria-label={t('chat.title')}
          className="mb-3 w-[min(380px,calc(100vw-2rem))] h-[min(520px,calc(100vh-6.5rem))] bg-white border border-stone-200 rounded-lg shadow-2xl flex flex-col overflow-hidden"
        >
          <header className="px-4 py-3.5 bg-[#14532D] text-white flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="font-serif text-base font-semibold truncate">{t('chat.title')}</h2>
              <p className="text-[11px] text-white/80 truncate">{t('chat.subtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
              className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-md cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </header>

          {thread && thread.messages.length > 0 && (
            <div className="px-3.5 py-2 bg-emerald-50/80 border-b border-emerald-200/80 text-[11px] text-[#14532D] shrink-0">
              {editingPhone || !(thread.visitorPhone || (thread.visitorContact && isValidPhoneInput(thread.visitorContact))) ? (
                <form onSubmit={(e) => void handleSavePhone(e)} className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 shrink-0" />
                  <input
                    type="tel"
                    value={visitorContact}
                    onChange={(e) => setVisitorContact(e.target.value)}
                    placeholder="+250 788 123 456"
                    aria-label="Phone number for Admin replies"
                    className="flex-1 min-w-0 px-2 py-1 text-[11px] text-stone-900 bg-white border border-emerald-300 rounded focus:outline-none focus:ring-1 focus:ring-[#14532D]"
                  />
                  <button
                    type="submit"
                    disabled={savingPhone}
                    className="px-2 py-1 text-[10px] font-semibold bg-[#14532D] text-white rounded cursor-pointer disabled:opacity-50"
                  >
                    {savingPhone ? '...' : 'Save'}
                  </button>
                  {(thread.visitorPhone || (thread.visitorContact && isValidPhoneInput(thread.visitorContact))) && (
                    <button
                      type="button"
                      onClick={() => setEditingPhone(false)}
                      className="px-1.5 py-1 text-[10px] text-stone-600 hover:text-stone-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </form>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                    <Phone className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      Replies sent to:{' '}
                      <strong className="font-mono">
                        {thread.visitorPhone || thread.visitorContact}
                      </strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setVisitorContact(thread.visitorPhone || thread.visitorContact || visitorContact);
                      setEditingPhone(true);
                    }}
                    className="text-[10px] font-medium underline underline-offset-2 hover:text-[#0F3F22] shrink-0 cursor-pointer"
                  >
                    Change
                  </button>
                </div>
              )}
              {phoneNotice && (
                <p className="mt-1 text-[10px] text-emerald-800 font-medium">{phoneNotice}</p>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF9F6]">
            {!thread || thread.messages.length === 0 ? (
              <div className="bg-white border border-stone-200 rounded-md p-3.5 text-xs text-stone-600 leading-relaxed space-y-3">
                <p>{t('chat.emptyHint')}</p>
                <div className="space-y-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium text-stone-700 mb-1">
                      {t('chat.nameLabel')}
                    </label>
                    <input
                      type="text"
                      value={visitorName}
                      onChange={(e) => setVisitorName(e.target.value)}
                      placeholder={t('chat.namePlaceholder')}
                      className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-700 mb-1">
                      {t('chat.contactLabel')}
                    </label>
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        required
                        value={visitorContact}
                        onChange={(e) => setVisitorContact(e.target.value)}
                        placeholder={t('chat.contactPlaceholder')}
                        className="w-full pl-8 pr-3 py-2 text-xs border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                      />
                    </div>
                    <p className="mt-1 text-[10px] text-stone-500">
                      Required — Admin’s reply will be sent directly to this phone number.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {thread.messages.map((msg) => {
                  const isVisitor = msg.senderRole === 'visitor';
                  const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const isMenuOpen = openMenuMsgId === msg.id;
                  const isEditing = editingMsgId === msg.id;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isVisitor ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[10px] font-medium text-stone-500 mb-1 px-1">
                        {isVisitor ? msg.senderName : `${msg.senderName} · Admin`} · {timeLabel}
                        {msg.editedAt ? ' (edited)' : ''}
                      </span>
                      <div className={`relative flex items-start gap-1 max-w-[90%] ${isVisitor ? 'flex-row-reverse' : 'flex-row'}`}>
                        <div
                          className={`px-3.5 py-2.5 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words ${
                            isVisitor
                              ? 'bg-[#14532D] text-white'
                              : 'bg-white border border-stone-200 text-[#1C1917]'
                          }`}
                        >
                          {msg.forwardedFrom && (
                            <p className={`text-[10px] mb-1 italic flex items-center gap-1 ${isVisitor ? 'text-white/80' : 'text-stone-500'}`}>
                              <CornerUpRight className="w-3 h-3 shrink-0" />
                              <span>Forwarded from {msg.forwardedFrom}</span>
                            </p>
                          )}
                          {isEditing ? (
                            <div className="space-y-2 min-w-[200px]">
                              <textarea
                                rows={2}
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                className="w-full px-2 py-1.5 text-xs text-stone-900 bg-white border border-stone-300 rounded focus:outline-none"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsgId(null);
                                    setEditingText('');
                                  }}
                                  className="px-2 py-1 text-[10px] bg-stone-200 text-stone-800 rounded cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busyMsgId === msg.id || !editingText.trim()}
                                  onClick={() => void handleSaveEdit(msg.id)}
                                  className="px-2 py-1 text-[10px] bg-emerald-700 text-white rounded cursor-pointer disabled:opacity-50"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          ) : (
                            msg.text
                          )}
                        </div>
                        <div className="relative shrink-0">
                          <button
                            type="button"
                            onClick={() => setOpenMenuMsgId(isMenuOpen ? null : msg.id)}
                            aria-label="Message actions"
                            className="p-1 text-stone-400 hover:text-stone-700 rounded hover:bg-stone-200/60 cursor-pointer"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          {isMenuOpen && (
                            <div
                              className={`absolute top-6 z-20 w-28 bg-white border border-stone-200 rounded-md shadow-lg py-1 text-[11px] ${
                                isVisitor ? 'right-0' : 'left-0'
                              }`}
                            >
                              {isVisitor && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuMsgId(null);
                                    setEditingMsgId(msg.id);
                                    setEditingText(msg.text);
                                  }}
                                  className="w-full px-2.5 py-1.5 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span>Edit</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuMsgId(null);
                                  setForwardingMsg(msg);
                                }}
                                className="w-full px-2.5 py-1.5 text-left text-stone-700 hover:bg-stone-50 flex items-center gap-1.5 cursor-pointer"
                              >
                                <CornerUpRight className="w-3 h-3" />
                                <span>Forward</span>
                              </button>
                              {isVisitor && (
                                <button
                                  type="button"
                                  disabled={busyMsgId === msg.id}
                                  onClick={() => void handleDeleteMessage(msg.id)}
                                  className="w-full px-2.5 py-1.5 text-left text-red-700 hover:bg-red-50 flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      {!isVisitor && msg.smsDelivery && (
                        <span className="mt-1 px-1 inline-flex items-center gap-1 text-[10px] text-emerald-800">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>
                            {msg.smsDelivery.status === 'sent'
                              ? `Sent by SMS to ${msg.smsDelivery.phone}`
                              : msg.smsDelivery.status === 'queued'
                                ? `Routed for ${msg.smsDelivery.phone}`
                                : `SMS retry queued for ${msg.smsDelivery.phone}`}
                          </span>
                        </span>
                      )}
                    </div>
                  );
                })}
                {thread.status === 'resolved' && (
                  <p className="text-[11px] text-center text-stone-500 bg-white border border-stone-200 rounded-md px-3 py-2">
                    {t('chat.resolvedNotice')}
                  </p>
                )}
              </>
            )}
            <div ref={endRef} />
          </div>

          {forwardingMsg && (
            <div className="px-3.5 py-2.5 bg-amber-50 border-t border-amber-200 text-xs flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="font-semibold text-amber-900 truncate">
                  Forward from {forwardingMsg.senderName}
                </p>
                <p className="text-[11px] text-amber-800 truncate">{forwardingMsg.text}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setForwardingMsg(null)}
                  className="px-2 py-1 text-[11px] text-stone-700 bg-white border border-stone-300 rounded cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => void handleConfirmForward()}
                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded cursor-pointer disabled:opacity-50"
                >
                  Send
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="px-4 py-2 text-[11px] text-red-700 bg-red-50 border-t border-red-200">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => void handleSend(e)}
            className="p-3 bg-white border-t border-stone-200 flex items-end gap-2 shrink-0"
          >
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={t('chat.messagePlaceholder')}
              className="flex-1 resize-none px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label={t('chat.send')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded-md cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t('chat.send')}</span>
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 px-4 py-3 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-lg shadow-lg border border-[#0F3F22] cursor-pointer transition-colors"
      >
        <MessageSquare className="w-4 h-4 shrink-0" />
        <span>{t('chat.launcher')}</span>
        {unreadCount > 0 && (
          <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-400 text-[#1C1917] rounded">
            {unreadCount}
          </span>
        )}
      </button>
    </div>
  );
}
