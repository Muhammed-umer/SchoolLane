'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  Bell,
  BusFront,
  Download,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock3,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPinned,
  MessageSquare,
  Navigation,
  Plus,
  Radio,
  Route as RouteIcon,
  UsersRound,
  X,
} from 'lucide-react';
import { SimulatorButton, SimulatorPanel, useSimulator } from './demo-simulator';
import BusView from './bus-view';
import FleetMap from './fleet-map';
import Messages from './messages';
import ParentRides from './parent-rides';
import PermissionPrompt from './permissions';
import PhoneGps from './phone-gps';
import { useInstallApp } from './pwa';
import Operations, { type EditKind } from './operations';
import { FleetList, Status, TripDetails, TripTable } from './trips';
import {
  dateInput,
  emptySnapshot,
  initials,
  roleLabel,
  timeLabel,
  type Notice,
  type Person,
  type Rider,
  type Snapshot,
  type Stop,
  type Trip,
  type View,
} from '../lib/model';
import { isAuthSessionMissingError } from '@supabase/supabase-js';
import { demoLogins, demoPassword, isDemoEmail } from '../lib/demo';
import { stopEta } from '../lib/eta';
import { configurationError, getSnapshot, supabase } from '../lib/supabase';

// On phones these open from the top-bar bell and the round Messages button instead of the bottom bar.
const floatingViews: string[] = ['messages', 'notifications'];

const baseNav = [
  { id: 'overview', name: 'Overview', mobileLabel: 'Overview', icon: LayoutDashboard },
  { id: 'fleet', name: 'Live fleet', mobileLabel: 'Fleet', icon: MapPinned },
  { id: 'routes', name: 'Routes & stops', mobileLabel: 'Routes', icon: RouteIcon },
  { id: 'people', name: 'People & vehicles', mobileLabel: 'People', icon: UsersRound },
  { id: 'messages', name: 'Messages', mobileLabel: 'Messages', icon: MessageSquare },
  { id: 'notifications', name: 'Notifications', mobileLabel: 'Alerts', icon: Bell },
] as const;

const pageInfo: Record<View, [string, string]> = {
  overview: ['Transport overview', 'Track today’s trips, vehicle locations, and student drop-offs.'],
  fleet: ['Live fleet', 'Follow vehicle positions, upcoming stops, and student check-ins.'],
  routes: ['Routes & stops', 'Manage stop order, trip schedules, and student assignments.'],
  people: [
    'People & vehicles',
    'Manage the staff, classes, students, and vehicles assigned to school transport.',
  ],
  messages: ['Messages', 'Stay in touch with your class and vehicle groups.'],
  notifications: ['Notifications', 'View messages, departures, and student drop-off updates.'],
};

export default function Dashboard() {
  const [profile, setProfile] = useState<Person | null>(null);
  const [data, setData] = useState<Snapshot>(emptySnapshot);
  const [view, setView] = useState<View>('overview');
  const [selected, setSelected] = useState('');
  // Live fleet: the bus being monitored ('' = all buses).
  const [focusBus, setFocusBus] = useState('');
  // Management: the bus whose details dialog is open.
  const [busView, setBusView] = useState('');
  const [child, setChild] = useState('');
  const contentRef = useRef<HTMLElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const slideDirection = useRef(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [edit, setEdit] = useState<EditKind | null>(null);
  const [now, setNow] = useState(Date.now);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState('');
  const [pushing, setPushing] = useState(false);
  const [pushReady, setPushReady] = useState(false);
  // The address the person signs in with; shown in the account menu as their username.
  const [signInEmail, setSignInEmail] = useState('');
  const installApp = useInstallApp();

  useLayoutEffect(() => {
    const direction = slideDirection.current;
    slideDirection.current = 0;
    if (
      !direction ||
      !window.matchMedia('(max-width: 760px) and (prefers-reduced-motion: no-preference)').matches
    )
      return;

    const animation = viewRef.current?.animate(
      [
        { transform: `translateX(${direction * 32}px)`, opacity: 0.78 },
        { transform: 'translateX(0)', opacity: 1 },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => animation?.cancel();
  }, [view]);

  const load = useCallback(async () => {
    try {
      const snapshot = (await getSnapshot()) as Snapshot;
      setData(snapshot);
      setProfile((current) => snapshot.people.find((person) => person.id === current?.id) ?? current);
    } catch {
      setError('Transport data could not be loaded. Check the connection and try again.');
    }
  }, []);

  useEffect(() => {
    setToday(dateInput());
    const initial = new URLSearchParams(window.location.search).get('view');
    if (initial && baseNav.some((item) => item.id === initial)) setView(initial as View);
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;
    const loadProfile = async (id?: string) => {
      if (!id) {
        if (active) {
          setProfile(null);
          setData(emptySnapshot);
          setLoading(false);
        }
        return;
      }
      const result = await client
        .from('profiles')
        .select('id,school_id,name,role,setup_complete,disabled_at')
        .eq('id', id)
        .maybeSingle();
      if (!active) return;
      setProfile(result.data as Person | null);
      if (!result.data)
        setError('This account has no school profile. Ask management to complete the invitation.');
      setLoading(false);
    };
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      window.setTimeout(() => {
        if (!active) return;
        // A fresh sign-in clears the "sign-in ended" message from before.
        if (event === 'SIGNED_IN') setError('');
        setSignInEmail(session?.user.email ?? '');
        void loadProfile(session?.user.id);
        // A saved token can outlive its session (signed out elsewhere, password changed).
        // The database still accepts it until it expires, but server checks do not, so
        // confirm the session once on open and return to sign-in if it has ended.
        if (event === 'INITIAL_SESSION' && session)
          void client.auth.getUser().then(({ error }) => {
            if (active && error && isAuthSessionMissingError(error)) {
              setError('Your sign-in ended on this device. Please sign in again.');
              void client.auth.signOut({ scope: 'local' });
            }
          });
      }, 0);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !profile?.setup_complete || profile.disabled_at) return;
    const client = supabase;
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void load();
      }, 250);
    };
    const channel = client
      .channel(`dashboard-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_positions' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'riders' }, schedule)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${profile.id}` },
        schedule,
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') schedule();
      });
    const fallback = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 20000);
    return () => {
      clearTimeout(timer);
      window.clearInterval(fallback);
      void client.removeChannel(channel);
    };
  }, [profile?.id, profile?.setup_complete, profile?.disabled_at, load]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const shown = data;
  // Demo simulator for management (demo buses only). Lives here so buses keep moving while
  // management switches between pages.
  const simulator = useSimulator(data, profile, today, load);

  const forChild = shown.riders.filter((rider) => rider.student_id === (child || shown.students[0]?.id));
  const parentTrips = shown.trips.filter((trip) => forChild.some((rider) => rider.trip_id === trip.id));
  const activeTrip =
    shown.trips.find((trip) => trip.id === selected) ??
    (profile?.role === 'parent'
      ? parentTrips[0]
      : (shown.trips.find((trip) => trip.status === 'running') ?? shown.trips[0]));
  const unread = shown.notices.filter((item) => !item.read_at).length;
  const nav = baseNav
    .filter((item) => profile?.role !== 'parent' || !['routes', 'people'].includes(item.id))
    .filter(
      (item) =>
        !['driver', 'attendant'].includes(profile?.role ?? '') ||
        !['people', 'routes'].includes(item.id),
    );

  // A link such as ?view=people must not open a page this role has no menu entry for.
  const viewAllowed = nav.some((item) => item.id === view);
  useEffect(() => {
    if (!profile || viewAllowed) return;
    setView('overview');
    window.history.replaceState(null, '', '/');
  }, [profile, viewAllowed]);

  function navigate(target: View) {
    const previousIndex = baseNav.findIndex((item) => item.id === view);
    const nextIndex = baseNav.findIndex((item) => item.id === target);
    slideDirection.current = Math.sign(nextIndex - previousIndex);
    setView(target);
    if (contentRef.current) contentRef.current.scrollTop = 0;
    setProfileOpen(false);
    if (typeof window !== 'undefined')
      window.history.replaceState(null, '', target === 'overview' ? '/' : `/?view=${target}`);
  }

  function openTrip(id: string) {
    setSelected(id);
    navigate('fleet');
  }
  async function updateRider(rider: Rider, status: Rider['status']) {
    setError('');
    if (!supabase) return;
    const result = await supabase.rpc('record_rider_status', {
      target_rider: rider.id,
      next_status: status,
    });
    if (result.error) {
      setError(result.error.message);
      return;
    }
    await load();
    setNotice(status === 'dropped_off' ? 'Drop-off recorded.' : 'Trip roster updated.');
  }

  async function updateTrip(trip: Trip, status: Trip['status']) {
    setError('');
    if (!supabase) return;
    const result = await supabase.rpc('change_trip_status', {
      target_trip: trip.id,
      next_status: status,
    });
    if (result.error) {
      setError(result.error.message);
      return;
    }
    await load();
    setNotice(status === 'running' ? 'Trip started.' : 'Trip completed.');
  }

  async function readNotices(id?: string) {
    const read_at = new Date().toISOString();
    if (supabase) {
      const result = await supabase.rpc('mark_notifications_read', { notification_id: id ?? null });
      if (result.error) {
        setError(result.error.message);
        return;
      }
    }
    const mark = (items: Notice[]) =>
      items.map((item) => (!id || item.id === id ? { ...item, read_at } : item));
    setData((current) => ({ ...current, notices: mark(current.notices) }));
  }

  async function recordStop(trip: Trip, stop: Stop, held: string[]) {
    setError('');
    if (!supabase) return false;
    const result = await supabase.rpc('record_stop', {
      target_trip: trip.id,
      target_stop: stop.id,
      held,
    });
    if (result.error) {
      setError(result.error.message);
      return false;
    }
    const done = result.data as {
      boarded: number;
      absent: number;
      dropped: number;
      held_on_board: number;
      on_board: number;
    };
    await load();
    const parts = [
      done.boarded && `${done.boarded} boarded`,
      done.absent && `${done.absent} absent`,
      done.dropped && `${done.dropped} dropped off`,
      done.held_on_board && `${done.held_on_board} still on board`,
    ].filter(Boolean);
    setNotice(`${stop.name}: ${parts.length ? parts.join(', ') : 'stop passed'}. ${done.on_board} on board.`);
    return true;
  }

  async function setAbsence(rider: Rider, notTravelling: boolean) {
    setError('');
    if (!supabase) return;
    const result = await supabase.rpc('set_rider_absence', {
      target_rider: rider.id,
      not_travelling: notTravelling,
    });
    if (result.error) {
      setError(result.error.message);
      return;
    }
    await load();
    setNotice(notTravelling ? 'The bus team knows your child is not travelling.' : 'Your child is back on the ride.');
  }

  async function confirmHome(rider: Rider) {
    setError('');
    if (!supabase) return;
    const result = await supabase.rpc('confirm_home_arrival', { target_rider: rider.id });
    if (result.error) {
      setError(result.error.message);
      return;
    }
    const confirmed = result.data as string;
    setData((current) => ({
      ...current,
      riders: current.riders.map((item) =>
        item.id === rider.id ? { ...item, home_confirmed_at: confirmed } : item,
      ),
    }));
    setNotice('Home arrival confirmed.');
  }

  async function enablePush() {
    if (!supabase) return;
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!publicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setError(
        'Web Push is unavailable on this device or server. On iPhone, add ClickfieldAI to your Home Screen first.',
      );
      return;
    }
    setPushing(true);
    setError('');
    try {
      if ((await Notification.requestPermission()) !== 'granted')
        throw new Error('Allow notifications in your browser settings and try again.');
      await navigator.serviceWorker.register('/sw.js');
      const registration = await navigator.serviceWorker.ready;
      const raw = atob(
        publicKey
          .replace(/-/g, '+')
          .replace(/_/g, '/')
          .padEnd(Math.ceil(publicKey.length / 4) * 4, '='),
      );
      const key = Uint8Array.from(raw, (char) => char.charCodeAt(0));
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
      const { data: session } = await supabase.auth.getSession();
      const response = await fetch('/api/push/subscriptions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.session?.access_token}`,
        },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error('The device could not be registered. Please retry.');
      setPushReady(true);
      setNotice('Push notifications enabled.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not enable notifications.');
    } finally {
      setPushing(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    try {
      const registration =
        'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const session = await supabase.auth.getSession();
        await fetch('/api/push/subscriptions', {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.data.session?.access_token}`,
          },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
    } finally {
      // Sign out of this device only; other phones and laptops stay signed in.
      await supabase.auth.signOut({ scope: 'local' });
      setPushReady(false);
      navigate('overview');
    }
  }

  if (configurationError || profile?.disabled_at)
    return (
      <main className="auth-page">
        <div className="auth-panel">
          <Brand />
          <h1>{configurationError ? 'ClickfieldAI setup required' : 'Access suspended'}</h1>
          <p>{configurationError || 'Contact school management to restore your access.'}</p>
          {!configurationError && (
            <button className="secondary-button" onClick={() => void signOut()}>
              Sign out
            </button>
          )}
        </div>
      </main>
    );

  if (loading)
    return (
      <main className="auth-page">
        <div className="auth-panel">
          <Brand />
          <p role="status">Loading your account…</p>
        </div>
      </main>
    );
  if (!profile || !profile.setup_complete)
    return (
      <AuthScreen
        profile={profile}
        initialError={error}
        onComplete={(next) => {
          setError('');
          setProfile(next);
        }}
        onSignOut={signOut}
      />
    );

  const parent = profile.role === 'parent';
  const manager = profile.role === 'management';
  const canRoster = ['management', 'attendant', 'teacher'].includes(profile.role);
  const canStart = manager || profile.role === 'attendant';
  const currentTrips = shown.trips.filter((trip) => !today || trip.service_date === today);
  const running = currentTrips.filter((trip) => trip.status === 'running').length;
  const scheduled = currentTrips.filter((trip) => trip.status === 'scheduled').length;
  const onboard = shown.riders.filter(
    (rider) => rider.status === 'boarded' && currentTrips.some((trip) => trip.id === rider.trip_id),
  ).length;
  const heading = parent && view === 'overview' ? 'Your school rides' : pageInfo[view][0];
  // Each role only belongs to some groups (see room_member in the database), so say which.
  const messagesInfo: Record<string, string> = {
    management: 'Message every class group and bus group in your school.',
    teacher: 'Message the parents in your class group.',
    driver: 'Message your bus group: the attender, the school and the parents of students on your bus.',
    attendant: 'Message your bus group: the driver, the school and the parents of students on your bus.',
    parent: 'Message your child’s class group and bus group.',
  };
  const description =
    parent && view === 'overview'
      ? 'Follow each child’s bus and arrival updates.'
      : view === 'messages'
        ? (messagesInfo[profile.role] ?? pageInfo.messages[1])
        : pageInfo[view][1];
  const mappedRoutes =
    parent && activeTrip
      ? shown.routes.filter((route) => route.id === activeTrip.route_id)
      : shown.routes.filter((route) => !route.archived_at);

  // Monitoring one bus on Live fleet: its current trip (running, else today's next, else latest),
  // or the trip picked for it. The map then shows only that bus and its route, and follows it.
  const busTrips = (vehicleId: string) => shown.trips.filter((trip) => trip.vehicle_id === vehicleId);
  const tripForBus = (vehicleId: string) => {
    const trips = busTrips(vehicleId);
    const picked = trips.find((trip) => trip.id === selected);
    const live = trips.find((trip) => trip.status === 'running');
    if (picked && (picked.status === 'running' || !live)) return picked;
    return (
      live ??
      trips.find((trip) => trip.status === 'scheduled' && trip.service_date === today) ??
      [...trips].filter((trip) => !today || trip.service_date <= today).pop() ??
      trips[0]
    );
  };
  const watched = shown.vehicles.find((vehicle) => vehicle.id === focusBus);
  const fleetTrip = watched ? tripForBus(watched.id) : activeTrip;
  const fleetRoutes = watched
    ? shown.routes.filter(
        (route) =>
          route.id === fleetTrip?.route_id ||
          (!fleetTrip && shown.schedules.some((plan) => plan.vehicle_id === watched.id && plan.route_id === route.id)),
      )
    : mappedRoutes;
  const fleetPositions = watched
    ? shown.positions.filter((item) => busTrips(watched.id).some((trip) => trip.id === item.trip_id))
    : shown.positions;
  const selectTrip = (id: string) => {
    setSelected(id);
    if (focusBus) setFocusBus(shown.trips.find((trip) => trip.id === id)?.vehicle_id ?? focusBus);
  };
  const busColor = (vehicleId: string) => {
    const trip = tripForBus(vehicleId);
    const routeId = trip?.route_id ?? shown.schedules.find((plan) => plan.vehicle_id === vehicleId)?.route_id;
    return shown.routes.find((route) => route.id === routeId)?.color ?? '#9aa391';
  };
  // Staff with one bus (driver, attender) get "Route view" / "Follow Bus A" instead of a list.
  const singleBus = shown.vehicles.length === 1;
  const busPicker =
    !parent && shown.vehicles.length > 0 ? (
      <div className="bus-picker">
        <span className="bus-picker-label">Monitor</span>
        <div className="bus-picker-options" role="group" aria-label="Choose a bus to monitor">
          <button
            type="button"
            className={`bus-chip ${!watched ? 'active' : ''}`}
            aria-pressed={!watched}
            onClick={() => setFocusBus('')}
          >
            {singleBus ? 'Route view' : 'All buses'}
          </button>
          {shown.vehicles.map((vehicle) => {
            const live = busTrips(vehicle.id).some((trip) => trip.status === 'running');
            return (
              <button
                key={vehicle.id}
                type="button"
                className={`bus-chip ${watched?.id === vehicle.id ? 'active' : ''}`}
                aria-pressed={watched?.id === vehicle.id}
                title={live ? `${vehicle.label} is on a trip` : vehicle.label}
                onClick={() => {
                  setFocusBus(vehicle.id);
                  setSelected(tripForBus(vehicle.id)?.id ?? '');
                }}
              >
                <i style={{ background: busColor(vehicle.id) }} className={live ? 'live' : ''} />
                {singleBus ? `Follow ${vehicle.label}` : vehicle.label}
              </button>
            );
          })}
        </div>
        {watched && (
          <small>
            {fleetPositions.length
              ? `The map is following ${watched.label}.`
              : `${watched.label} is not sharing a location right now.`}
            {manager && (
              <button className="plain-button" onClick={() => setBusView(watched.id)}>
                Driver, attender &amp; routes
              </button>
            )}
          </small>
        )}
      </div>
    ) : undefined;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand-button" onClick={() => navigate('overview')}>
          <Brand />
        </button>
        <div className="school-card">
          <span className="school-icon">
            <MapPinned size={17} />
          </span>
          <span>
            <strong>School transport</strong>
            <small>{roleLabel[profile.role]} portal</small>
          </span>
        </div>
        <div className="nav-content">
          <p className="nav-label">WORKSPACE</p>
          {nav.map((item, index) => (
            <button
              key={item.id}
              className={`nav-button ${view === item.id ? 'active' : ''} ${index === nav.length - 2 ? 'nav-break' : ''}`}
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => navigate(item.id)}
            >
              <item.icon size={19} />
              <span>{item.name}</span>
              {item.id === 'notifications' && unread > 0 && <small>{unread}</small>}
            </button>
          ))}
        </div>
        <div className="sidebar-footer">
          <span className="avatar">{initials(profile.name)}</span>
          <div>
            <strong>{profile.name}</strong>
            <small>{roleLabel[profile.role]}</small>
          </div>
          <button className="icon-button dark" aria-label="Sign out" onClick={() => void signOut()}>
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <button
            type="button"
            className="brand-button topbar-brand"
            aria-label="ClickfieldAI overview"
            onClick={() => navigate('overview')}
          >
            <Brand />
          </button>
          <div className="breadcrumb">
            <span>Transport</span>
            <ChevronRight size={15} />
            <strong>{nav.find((item) => item.id === view)?.name ?? 'Overview'}</strong>
          </div>
          <div className="top-actions">
            <span className="top-date">
              <CalendarDays size={16} />
              {today
                ? new Date(`${today}T12:00:00`).toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })
                : 'Today'}
            </span>
            <button
              className="icon-button top-bell"
              aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
              aria-current={view === 'notifications' ? 'page' : undefined}
              onClick={() => navigate('notifications')}
            >
              <Bell size={20} />
              {unread > 0 && <i />}
              {unread > 0 && (
                <span className="top-bell-count" aria-hidden="true">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </button>
            <div className="profile-menu-wrap">
              <button
                className="profile-button"
                aria-label="Account menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((value) => !value)}
              >
                <span className="avatar small">{initials(profile.name)}</span>
                <ChevronDown size={14} />
              </button>
              {profileOpen && (
                <div className="profile-menu">
                  <strong>{profile.name}</strong>
                  <small>{roleLabel[profile.role]}</small>
                  {signInEmail && (
                    <span className="profile-email" title="Use this email to sign in">
                      <Mail size={14} aria-hidden="true" />
                      <span>{signInEmail}</span>
                    </span>
                  )}
                  {installApp.state === 'available' && (
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        void installApp.install();
                      }}
                    >
                      <Download size={15} /> Install app
                    </button>
                  )}
                  {installApp.state === 'ios' && (
                    <p className="install-hint">
                      To install, tap Share, then <strong>Add to Home Screen</strong>.
                    </p>
                  )}
                  <button onClick={() => void signOut()}>
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="main-content" ref={contentRef}>
          <div className="view-content" ref={viewRef}>
            <div className="page-heading">
              <div>
                <h1>{heading}</h1>
                <p>{description}</p>
              </div>
              <div className="heading-actions">
                {manager && ['overview', 'routes'].includes(view) && (
                  <button className="primary-button" onClick={() => setEdit('trip')}>
                    <Plus size={18} /> New trip
                  </button>
                )}
                {view === 'notifications' && (
                  <button
                    className="primary-button"
                    onClick={() => void enablePush()}
                    disabled={pushing || pushReady}
                  >
                    <Bell size={17} />
                    {pushReady ? 'Push enabled' : pushing ? 'Enabling…' : 'Enable push'}
                  </button>
                )}
              </div>
            </div>
            {error && (
              <div className="banner-error" role="alert">
                <CircleAlert size={18} />
                <span>{error}</span>
                <button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}>
                  <X size={16} />
                </button>
              </div>
            )}
            {view === 'overview' && (
              <>
                {parent ? (
                  <div className="parent-cards">
                    {shown.students.map((student) => {
                      const rider =
                        shown.riders.find(
                          (item) =>
                            item.student_id === student.id &&
                            shown.trips.some(
                              (trip) => trip.id === item.trip_id && trip.status === 'running',
                            ),
                        ) ?? shown.riders.find((item) => item.student_id === student.id);
                      const trip = shown.trips.find((item) => item.id === rider?.trip_id);
                      // When the bus reaches this child: their pickup, or their drop-off once on board.
                      const time =
                        trip && rider && (rider.status === 'expected' || rider.status === 'boarded')
                          ? stopEta(
                              trip,
                              shown.routes.find((item) => item.id === trip.route_id),
                              rider.status === 'expected' ? rider.pickup_stop_id : rider.dropoff_stop_id,
                              shown.positions.find((item) => item.trip_id === trip.id),
                              now,
                            )
                          : null;
                      return (
                        <button
                          className={`panel child-card ${(child || shown.students[0]?.id) === student.id ? 'active' : ''}`}
                          key={student.id}
                          onClick={() => {
                            setChild(student.id);
                            setSelected(trip?.id ?? '');
                          }}
                        >
                          <span className="avatar">{initials(student.name)}</span>
                          <span>
                            <strong>{student.name}</strong>
                            <small>
                              {shown.vehicles.find((item) => item.id === trip?.vehicle_id)?.label ??
                                'No trip assigned'}
                              {time && !time.passed
                                ? time.minutes != null
                                  ? ` · bus in ${time.minutes} min`
                                  : ` · ${rider?.status === 'boarded' ? 'arrives' : 'pickup'} ${time.planned}`
                                : trip
                                  ? ` · ${trip.departure_time.slice(0, 5)}`
                                  : ''}
                            </small>
                          </span>
                          {rider && <Status status={rider.status} />}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="stats-grid">
                    <Stat
                      icon={<BusFront size={22} />}
                      theme="blue"
                      label="Fleet vehicles"
                      value={shown.vehicles.length}
                      detail={`${shown.vehicles.filter((item) => item.available).length} in service`}
                    />
                    <Stat
                      icon={<Navigation size={22} />}
                      theme="green"
                      label="On the road"
                      value={running}
                      detail="Active trips today"
                    />
                    <Stat
                      icon={<Clock3 size={22} />}
                      theme="amber"
                      label="Scheduled trips"
                      value={scheduled}
                      detail="Remaining today"
                    />
                    <Stat
                      icon={<UsersRound size={22} />}
                      theme="purple"
                      label="Students onboard"
                      value={onboard}
                      detail="Boarding confirmed"
                    />
                  </div>
                )}
                <div className="overview-grid">
                  <section className="panel map-panel">
                    <div className="panel-heading">
                      <div>
                        <h2>Live fleet map</h2>
                        <p>Vehicle locations and upcoming stops</p>
                      </div>
                      <button className="plain-button map-link" onClick={() => navigate('fleet')}>
                        Open fleet <ArrowRight size={16} />
                      </button>
                    </div>
                    <FleetMap
                      routes={mappedRoutes}
                      trips={shown.trips}
                      vehicles={shown.vehicles}
                      positions={shown.positions}
                      selected={activeTrip?.id}
                      onSelect={openTrip}
                    />
                  </section>
                  {parent ? (
                    <TripDetails trip={activeTrip} data={shown} now={now} onHome={confirmHome} family />
                  ) : (
                    <section className="panel fleet-panel">
                      <div className="panel-heading">
                        <div>
                          <h2>Fleet status</h2>
                          <p>{shown.vehicles.length} vehicles</p>
                        </div>
                        <span className="live-status">
                          <i /> Live
                        </span>
                      </div>
                      <FleetList data={shown} selected={activeTrip?.id} onSelect={openTrip} />
                      {notice && (
                        <p className="fleet-note">
                          <Radio size={15} />
                          {notice}
                        </p>
                      )}
                    </section>
                  )}
                </div>
                {parent && (
                  <ParentRides data={shown} today={today} onAbsence={setAbsence} />
                )}
                <section className="panel trip-table-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>{parent ? 'Child’s trips' : 'Today’s trips'}</h2>
                      <p>
                        {parent ? 'Scheduled and active journeys' : 'Departure times and route progress'}
                      </p>
                    </div>
                    <button
                      className="plain-button"
                      onClick={() => navigate(parent ? 'fleet' : 'routes')}
                    >
                      View {parent ? 'fleet' : 'schedule'} <ArrowRight size={16} />
                    </button>
                  </div>
                  <TripTable
                    data={parent ? { ...shown, trips: parentTrips } : shown}
                    onSelect={openTrip}
                    today={today}
                  />
                </section>
              </>
            )}
            {view === 'fleet' && (
              <div className="overview-grid fleet-view-grid">
                <div className="stack">
                  <section className="panel map-panel">
                    <div className="panel-heading">
                      <div>
                        <h2>Vehicle positions</h2>
                        <p>
                          {running} active {running === 1 ? 'trip' : 'trips'}
                        </p>
                      </div>
                      <div className="map-heading-actions">
                        <SimulatorButton sim={simulator} />
                        <span className="live-status">
                          <i />
                          Live
                        </span>
                      </div>
                    </div>
                    <FleetMap
                      key={focusBus || 'all'}
                      routes={fleetRoutes}
                      trips={shown.trips}
                      vehicles={shown.vehicles}
                      positions={fleetPositions}
                      selected={fleetTrip?.id}
                      onSelect={(id) => {
                        // Clicking a bus on the map monitors just that bus.
                        setSelected(id);
                        const bus = shown.trips.find((trip) => trip.id === id)?.vehicle_id;
                        if (bus && !parent) setFocusBus(bus);
                      }}
                      follow={!!watched}
                      focusLabel={watched?.label}
                      onShowAll={() => setFocusBus('')}
                      showAllLabel={singleBus ? 'Route view' : 'Show all buses'}
                    />
                  </section>
                  <SimulatorPanel sim={simulator} />
                  <section className="panel">
                    <div className="panel-heading">
                      <h2>Vehicles</h2>
                    </div>
                    <FleetList
                      data={shown}
                      selected={fleetTrip?.id}
                      onSelect={selectTrip}
                      onDetails={manager ? setBusView : undefined}
                    />
                  </section>
                </div>
                <TripDetails
                  trip={fleetTrip}
                  picker={busPicker}
                  emptyText={watched ? `${watched.label} has no trips yet.` : undefined}
                  data={shown}
                  now={now}
                  onRider={canRoster ? updateRider : undefined}
                  canDropOff={profile.role !== 'teacher'}
                  onTrip={canStart ? updateTrip : undefined}
                  onStop={canStart ? recordStop : undefined}
                  onHome={parent ? confirmHome : undefined}
                  family={parent}
                  gpsControl={
                    fleetTrip?.status === 'running' &&
                    ((profile.role === 'driver' && fleetTrip.driver_id === profile.id) ||
                      (profile.role === 'attendant' && fleetTrip.attendant_id === profile.id)) ? (
                      <PhoneGps
                        key={fleetTrip.id + fleetTrip.vehicle_id}
                        tripId={fleetTrip.id}
                        vehicleId={fleetTrip.vehicle_id}
                        autoStart={!isDemoEmail(signInEmail)}
                      />
                    ) : undefined
                  }
                />
              </div>
            )}
            {view === 'messages' && <Messages key={profile.id} rooms={shown.rooms} profile={profile} />}
            {view === 'notifications' && (
              <section className="panel notices-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Recent updates</h2>
                    <p>{unread} unread</p>
                  </div>
                  <button className="plain-button" onClick={() => void readNotices()} disabled={!unread}>
                    Mark all as read
                  </button>
                </div>
                {!shown.notices.length && <p className="empty-note">You’re all caught up.</p>}
                {shown.notices.map((item) => (
                  <button
                    className={`notice-row ${item.read_at ? '' : 'unread'}`}
                    key={item.id}
                    onClick={() => {
                      void readNotices(item.id);
                      if (item.kind === 'chat') navigate('messages');
                    }}
                  >
                    <span className={`square-icon ${item.kind === 'chat' ? 'blue' : 'green'}`}>
                      {item.kind === 'chat' ? <MessageSquare size={18} /> : <Bell size={17} />}
                    </span>
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.body}</small>
                    </span>
                    <time>{timeLabel(item.created_at)}</time>
                  </button>
                ))}
              </section>
            )}
            {(view === 'routes' || view === 'people' || edit) && (
              <Operations
                view={view}
                data={shown}
                profile={profile}
                edit={edit}
                setEdit={setEdit}
                openTrip={openTrip}
                onSaved={async (next, message) => {
                  if (next) setData(next);
                  else await load();
                  setNotice(message ?? 'Changes saved.');
                }}
              />
            )}
          </div>
          {busView && (
            <BusView
              key={busView}
              vehicleId={busView}
              data={shown}
              now={now}
              onClose={() => setBusView('')}
              onMonitor={(id) => {
                setBusView('');
                setFocusBus(id);
                setSelected(shown.trips.find((trip) => trip.vehicle_id === id && trip.status === 'running')?.id ?? '');
                navigate('fleet');
              }}
            />
          )}
        </main>
        <nav
          className="mobile-nav"
          aria-label="Mobile navigation"
        >
          {nav.filter((item) => !floatingViews.includes(item.id)).map((item) => {
            const alerts = item.id === 'notifications' ? unread : 0;
            return (
              <button
                key={item.id}
                type="button"
                className="mobile-tab"
                aria-current={view === item.id ? 'page' : undefined}
                aria-label={alerts ? `${item.mobileLabel}, ${alerts} unread` : undefined}
                onClick={() => navigate(item.id)}
              >
                <span className="mobile-tab-icon" aria-hidden="true">
                  <item.icon size={19} />
                  {alerts > 0 && (
                    <span className="mobile-nav-badge">{alerts > 99 ? '99+' : alerts}</span>
                  )}
                </span>
                <span>{item.mobileLabel}</span>
              </button>
            );
          })}
        </nav>
        {view !== 'messages' && nav.some((item) => item.id === 'messages') && (
          <button
            type="button"
            className="messages-fab"
            aria-label="Messages"
            onClick={() => navigate('messages')}
          >
            <MessageSquare size={23} />
          </button>
        )}
      </div>
      <PermissionPrompt
        key={profile.id}
        needsLocation={profile.role === 'driver' || profile.role === 'attendant'}
        onEnablePush={enablePush}
      />
      {notice && (
        <div className="toast" role="status">
          <ArrowDownRight size={17} />
          {notice}
          <button className="icon-button dark" aria-label="Dismiss" onClick={() => setNotice('')}>
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function Stat({
  icon,
  theme,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  theme: string;
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <section className="panel stat">
      <div className="stat-heading">
        <span className={`square-icon ${theme}`}>{icon}</span>
        <span>{label}</span>
      </div>
      <strong>{value.toString().padStart(2, '0')}</strong>
      <p>{detail}</p>
    </section>
  );
}

function Brand() {
  return (
    <span className="brand">
      {/* eslint-disable-next-line @next/next/no-img-element -- the logo file is used exactly as supplied */}
      <img className="brand-logo" src="/logo.jpeg" alt="ClickfieldAI" width={868} height={194} />
    </span>
  );
}

const signInFailure = (failure: unknown) =>
  typeof failure === 'object' && failure && 'message' in failure
    ? String(failure.message)
    : 'Sign-in failed.';

function AuthScreen({
  profile,
  initialError,
  onComplete,
  onSignOut,
}: {
  profile: Person | null;
  initialError: string;
  onComplete: (profile: Person) => void;
  onSignOut: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [activation, setActivation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setError('');
    try {
      if (profile) {
        const result = await supabase.auth.updateUser({ password });
        if (result.error) throw result.error;
        const next = await supabase.rpc('complete_setup');
        if (next.error) throw next.error;
        onComplete(next.data as Person);
      } else if (activation) {
        let result = await supabase.auth.verifyOtp({
          email: email.trim(),
          token: code.trim(),
          type: 'invite',
        });
        if (result.error)
          result = await supabase.auth.verifyOtp({
            email: email.trim(),
            token: code.trim(),
            type: 'email',
          });
        if (result.error) throw result.error;
        setPassword('');
      } else {
        const result = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (result.error) throw result.error;
      }
    } catch (failure) {
      setError(signInFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  // Test logins: fill both fields so the tester sees which account is used, then sign in.
  async function demoSignIn(demoEmail: string) {
    if (!supabase || busy) return;
    setActivation(false);
    setEmail(demoEmail);
    setPassword(demoPassword);
    setBusy(true);
    setError('');
    try {
      const result = await supabase.auth.signInWithPassword({ email: demoEmail, password: demoPassword });
      if (result.error) throw result.error;
    } catch (failure) {
      setError(signInFailure(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <h1>
          {profile
            ? 'Set your password'
            : activation
              ? 'Activate your account'
              : 'Sign in to ClickfieldAI'}
        </h1>
        <form onSubmit={submit} className="form-stack">
          {!profile && (
            <label>
              Email address
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
          )}
          {activation && !profile ? (
            <label>
              One-time code
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </label>
          ) : (
            <label>
              {profile ? 'New password' : 'Password'}
              <input
                type="password"
                autoComplete={profile ? 'new-password' : 'current-password'}
                minLength={profile ? 12 : undefined}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
          )}
          {(error || initialError) && (
            <p className="form-error" role="alert">
              {error || initialError}
            </p>
          )}
          <button className="primary-button" disabled={busy}>
            {busy ? 'Please wait…' : profile ? 'Save password' : activation ? 'Verify code' : 'Sign in'}
          </button>
        </form>
        {profile ? (
          <button className="plain-button" onClick={onSignOut}>
            Sign out
          </button>
        ) : (
          <button
            className="plain-button"
            onClick={() => {
              setActivation((value) => !value);
              setError('');
            }}
          >
            {activation ? 'Use a password instead' : 'I have an invitation code'}
          </button>
        )}
        {!profile && (
          <div className="test-logins">
            <p>Test logins · tap one to sign in</p>
            <div>
              {demoLogins.map((login) => (
                <button
                  key={login.email}
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  title={login.email}
                  onClick={() => demoSignIn(login.email)}
                >
                  <strong>{login.label}</strong>
                  <small>{login.detail}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
