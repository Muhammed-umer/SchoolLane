'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, BusFront, GraduationCap, MessageSquare, Search, Send } from 'lucide-react';
import { initials, timeLabel, type Message, type Person, type Room } from '../lib/model';
import { supabase } from '../lib/supabase';

export default function Messages({ rooms, profile }: { rooms: Room[]; profile: Person }) {
  const [selected, setSelected] = useState('');
  const [thread, setThread] = useState<Message[]>([]);
  const [body, setBody] = useState('');
  const [search, setSearch] = useState('');
  const [mobileThread, setMobileThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [older, setOlder] = useState(false);
  const room = rooms.find((item) => item.id === selected) ?? rooms[0];
  const roomId = room?.id;
  const visible = thread.filter((item) => item.room_id === room?.id);
  const filtered = rooms.filter((item) => item.name.toLowerCase().includes(search.toLowerCase()));

  useEffect(() => {
    if (!supabase || !roomId) return;
    const client = supabase;
    let active = true;
    const read = async () => {
      const result = await client
        .from('messages')
        .select('*')
        .eq('room_id', roomId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(50);
      if (!active) return;
      if (result.error) setError(result.error.message);
      else {
        setOlder(result.data.length === 50);
        setThread((current) => {
          const messages = new Map(
            current
              .filter((message) => message.room_id === roomId)
              .map((message) => [message.id, message]),
          );
          for (const message of result.data) messages.set(message.id, message as Message);
          return [...messages.values()].sort(compareMessages);
        });
      }
    };
    const channel = client
      .channel(`room-${roomId}-${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `room_id=eq.${roomId}`,
        },
        (event) => {
          const message = event.new as Message;
          setThread((current) =>
            [...current.filter((item) => item.id !== message.id), message].sort(compareMessages),
          );
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void read();
      });
    const refresh = window.setInterval(() => {
      if (!document.hidden) void read();
    }, 30000);
    void read();
    return () => {
      active = false;
      window.clearInterval(refresh);
      void client.removeChannel(channel);
    };
  }, [roomId, profile.id]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const content = body.trim();
    if (!room || !content || sending) return;
    setSending(true);
    setError('');
    const message = {
      id: crypto.randomUUID(),
      room_id: room.id,
      author_id: profile.id,
      author_name: profile.name,
      body: content,
      created_at: new Date().toISOString(),
    };
    try {
      if (!supabase) throw new Error('Supabase is unavailable.');
      const result = await supabase.rpc('send_message', {
        target_room: room.id,
        message_body: content,
        message_id: message.id,
      });
      if (result.error) throw result.error;
      setThread((current) =>
        [...current.filter((item) => item.id !== message.id), result.data as Message].sort(
          compareMessages,
        ),
      );
      setBody('');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'Message could not be sent. Please try again.',
      );
    } finally {
      setSending(false);
    }
  }

  async function loadOlder() {
    if (!room || !supabase || !visible.length) return;
    const first = visible[0];
    const result = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', room.id)
      .or(`created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50);
    if (result.error) {
      setError('Older messages could not be loaded.');
      return;
    }
    setOlder(result.data.length === 50);
    setThread((current) => {
      const combined = new Map(
        [...(result.data as Message[]), ...current].map((message) => [message.id, message]),
      );
      return [...combined.values()].sort(compareMessages);
    });
  }

  return (
    <section className={`panel chat-layout ${mobileThread ? 'mobile-thread' : ''}`}>
      <aside className="conversation-list">
        <h2>Groups</h2>
        <label className="search-box">
          <Search size={17} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a group"
            aria-label="Find a group"
          />
        </label>
        {filtered.map((item) => (
          <button
            key={item.id}
            className={`conversation ${room?.id === item.id ? 'active' : ''}`}
            onClick={() => {
              if (roomId !== item.id) {
                setThread([]);
                setBody('');
                setOlder(false);
              }
              setSelected(item.id);
              setMobileThread(true);
              setError('');
            }}
          >
            <span className={`square-icon ${item.kind === 'class' ? 'blue' : 'green'}`}>
              {item.kind === 'class' ? <GraduationCap size={19} /> : <BusFront size={18} />}
            </span>
            <span>
              <strong>{item.name}</strong>
              <small>{item.kind === 'class' ? 'Class group' : 'Vehicle group'}</small>
            </span>
          </button>
        ))}
        {!filtered.length && (
          <p className="empty-note">
            {search
              ? 'No groups match this search.'
              : 'Your groups appear when the school completes your assignments.'}
          </p>
        )}
      </aside>
      {room ? (
        <div className="thread">
          <header className="thread-heading">
            <button
              className="icon-button thread-back"
              aria-label="Back to groups"
              onClick={() => setMobileThread(false)}
            >
              <ArrowLeft size={19} />
            </button>
            <span className={`square-icon ${room.kind === 'class' ? 'blue' : 'green'}`}>
              {room.kind === 'class' ? <GraduationCap size={19} /> : <BusFront size={18} />}
            </span>
            <div>
              <h2>{room.name}</h2>
              <small>{room.kind === 'class' ? 'Class group' : 'Vehicle group'}</small>
            </div>
          </header>
          <div className="thread-body" role="log" aria-label={`${room.name} messages`}>
            {older && (
              <button className="plain-button" onClick={() => void loadOlder()}>
                Load older messages
              </button>
            )}
            {!visible.length && <div className="empty-note">No messages yet.</div>}
            {visible.map((message) => (
              <div
                key={message.id}
                className={`message ${message.author_id === profile.id ? 'own' : ''}`}
              >
                {message.author_id !== profile.id && (
                  <span className="avatar tiny">{initials(message.author_name)}</span>
                )}
                <div>
                  <small>
                    {message.author_id === profile.id ? 'You' : message.author_name} ·{' '}
                    {timeLabel(message.created_at)}
                  </small>
                  <p>{message.body}</p>
                </div>
              </div>
            ))}
          </div>
          {error && (
            <p className="form-error thread-error" role="alert">
              {error}
            </p>
          )}
          <form className="composer" onSubmit={send}>
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={2}
              maxLength={2000}
              aria-label="Message"
              placeholder={`Message ${room.name}`}
            />
            <button type="submit" className="primary-button" disabled={!body.trim() || sending}>
              <Send size={16} />
              <span>{sending ? 'Sending' : 'Send'}</span>
            </button>
          </form>
        </div>
      ) : (
        <div className="thread empty-thread">
          <MessageSquare size={30} />
          <p>Select a group to view messages.</p>
        </div>
      )}
    </section>
  );
}

function compareMessages(left: Message, right: Message) {
  return left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id);
}
