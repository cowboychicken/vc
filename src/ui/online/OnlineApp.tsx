import { type ReactNode, useMemo, useState } from "react";
import { type Profile, type RoomInfo, formatRoomCode } from "../../net/protocol";
import { CopyCode } from "../CopyCode";
import { GameScreen } from "../GameScreen";
import { Logo } from "../Logo";
import { BombRow, BotLevelRow, MenuDialog, type MenuTab, PersonalRows, PublicTableRow } from "../Menu";
import { PlayersContext, playersFromRoom } from "../players";
import { RulesDialog } from "../Rules";
import { BOT_TIMING, type Settings, rulesFromSettings } from "../settings";
import type { OnlineIntent } from "./intent";
import { SeatList } from "./parts";
import { RoomStats } from "./RoomStats";
import { NextGameNotice, StrikeNotice, TurnClock } from "./TurnClock";
import { type RoomHandle, useRoom } from "./useRoom";

interface Props {
  intent: OnlineIntent;
  settings: Settings;
  onToggleDarkMode: () => void;
  onSettings: (settings: Settings) => void;
  profile: Profile;
  onProfile: (profile: Profile) => void;
  /** Back to the landing page. */
  onLeave: () => void;
  /** Starts over with a fresh attempt at the same thing. */
  onRetry: () => void;
}

/** A room played over the network. The server runs the game; this screen shows what it is told. */
export function OnlineApp({ intent, settings, onToggleDarkMode, onSettings, profile, onProfile, onLeave, onRetry }: Props) {
  // Only used to seed a new room, so later changes to these settings must not matter.
  const [prefs] = useState(() => ({ rules: rulesFromSettings(settings), botLevel: settings.botLevel }));
  const handle = useRoom(intent, profile, prefs, BOT_TIMING[settings.botSpeed]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const { room, seat, presenter, status } = handle;
  // The server says how long is left as of its answer, so fix the deadline when the answer arrives. The clock
  // itself only mounts later, once earlier moves have played out, and would otherwise run late by that long.
  const turnEndsAt = useMemo(() => Date.now() + (room?.turn?.endsInMs ?? 0), [room]);
  const nextGameEndsAt = useMemo(
    () => room?.nextGameInMs == null ? null : Date.now() + room.nextGameInMs,
    [room],
  );

  const leave = async () => {
    await handle.leave();
    onLeave();
  };

  if (status === "failed") {
    return (
      <Message title="Multiplayer unavailable" onToggleDarkMode={onToggleDarkMode}>
        <p>{handle.error}</p>
        <div className="dialog-actions">
          <button type="button" className="primary" onClick={onRetry}>
            Try again
          </button>
          <button type="button" onClick={onLeave}>Back to menu</button>
        </div>
      </Message>
    );
  }

  if (!room || seat === null || presenter.shown === null) {
    return (
      <Message
        onToggleDarkMode={onToggleDarkMode}
        title={
          intent.type === "create"
            ? "Making your room…"
            : intent.type === "quickplay"
              ? "Finding a multiplayer game…"
              : "Joining the room…"
        }
      >
        <div className="dialog-actions">
          <button type="button" onClick={onLeave}>
            Cancel
          </button>
        </div>
      </Message>
    );
  }

  const players = playersFromRoom(room, seat);
  const isHost = room.host === seat;
  const closeMenu = () => setMenuOpen(false);
  const updateProfile = (next: Profile) => {
    onProfile(next);
    handle.setProfile(next);
  };
  const tabs: MenuTab[] = [
    {
      id: "table",
      label: "Table",
      content: (
        <TableTab
          room={room}
          seat={seat}
          profile={profile}
          isHost={isHost}
          onProfile={updateProfile}
          onKick={handle.kick}
          onLeave={leave}
        />
      ),
    },
    {
      id: "settings",
      label: "Settings",
      content: (
        <SettingsTab
          room={room}
          seat={seat}
          handle={handle}
          settings={settings}
          onSettings={onSettings}
        />
      ),
    },
  ];
  const menu = menuOpen && <MenuDialog tabs={tabs} onClose={closeMenu} />;
  const shown = presenter.shown;
  const myId = room.seats[seat]!.playerId;
  const myStats = room.playerStats.find((player) => player.id === myId);
  if (!myStats) {
    return <Message title="Couldn't load player stats" onToggleDarkMode={onToggleDarkMode}><p>Reload the page to try again.</p></Message>;
  }
  const record = `Won ${myStats.wins} of ${myStats.games}`;

  return (
    <PlayersContext.Provider value={players}>
      {status === "reconnecting" && (
        <div className="banner" role="status">
          Reconnecting…
        </div>
      )}
      <StrikeNotice room={room} seat={seat} />
      {handle.notice && (
        <div className="toast" role="alert">
          {handle.notice}
        </div>
      )}
      <GameScreen
        view={shown.view}
        turnShown={presenter.lit}
        settings={settings}
        onSettings={onSettings}
        record={record}
        recordContent={<RoomStats record={record} players={room.playerStats} me={myId} />}
        opening={handle.opening}
        reducedMotion={handle.reducedMotion}
        playbackPending={presenter.pending.length > 0}
        dealCode={null}
        onToggleDarkMode={onToggleDarkMode}
        turnClock={<TurnClock room={room} seat={seat} endsAt={turnEndsAt} />}
        onMove={handle.move}
        onOpenMenu={() => setMenuOpen(true)}
        onOpenRules={() => setRulesOpen(true)}
        headerCenter={<CopyCode text={formatRoomCode(room.code)} label="Room code" />}
        gameOverActions={
          <>
            {room.phase !== "over" ? (
              <p role="status">Starting…</p>
            ) : (
              <>
                {!isHost && (
                  <p className="restart-note">
                    Waiting for {room.seats[room.host]?.name ?? "the host"} to start…
                  </p>
                )}
                {nextGameEndsAt !== null && <NextGameNotice endsAt={nextGameEndsAt} />}
                {isHost && (
                  <button type="button" className="primary" onClick={handle.start} autoFocus>
                    Start next game
                  </button>
                )}
              </>
            )}
            <button type="button" onClick={leave}>Back to menu</button>
          </>
        }
      >
        {menu}
        {rulesOpen && <RulesDialog rules={room.settings.rules} onClose={() => setRulesOpen(false)} />}
      </GameScreen>
    </PlayersContext.Provider>
  );
}

function Message({
  title,
  children,
  onToggleDarkMode,
}: {
  title: string;
  children: ReactNode;
  onToggleDarkMode?: () => void;
}) {
  return (
    <div className="app">
      <header className="topbar">
        <Logo onToggleDarkMode={onToggleDarkMode} />
      </header>
      <main className="lobby">
        <h2 className="message-title">{title}</h2>
        {children}
      </main>
    </div>
  );
}

function TableTab({
  room,
  seat,
  profile,
  isHost,
  onProfile,
  onKick,
  onLeave,
}: {
  room: RoomInfo;
  seat: number;
  profile: Profile;
  isHost: boolean;
  onProfile: (profile: Profile) => void;
  onKick: (seat: number) => void;
  onLeave: () => void;
}) {
  const inviteUrl = `${window.location.origin}/?room=${room.code}`;
  const soloPrivate = room.visibility === "private" && room.seats.filter((s) => s.kind === "human").length <= 1;
  const seatInfo = room.seats[seat]!;
  const currentProfile: Profile = {
    name: seatInfo.name,
    color: seatInfo.color ?? profile.color,
  };

  return (
    <div className="menu-body">
      <div className="room-code-row">
        <span className="code-label">
          {room.visibility === "private" ? "Private room" : "Public room"} · code
        </span>
        <CopyCode text={formatRoomCode(room.code)} label="Room code" className="room-code-big" testId="menu-room-code" />
        <CopyCode text={inviteUrl} display="Copy invite link" label="Invite link" className="invite-link" />
        {soloPrivate && (
          <p className="note">Turn clock is paused until a friend joins.</p>
        )}
      </div>
      <SeatList room={room} me={seat} profile={currentProfile} onProfile={onProfile} onKick={isHost ? onKick : undefined} />
      <div className="menu-actions">
        <button type="button" onClick={onLeave}>
          Leave room
        </button>
      </div>
    </div>
  );
}

function SettingsTab({
  room,
  seat,
  handle,
  settings,
  onSettings,
}: {
  room: RoomInfo;
  seat: number;
  handle: RoomHandle;
  settings: Settings;
  onSettings: (settings: Settings) => void;
}) {
  const isHost = room.host === seat;
  const playing = room.phase === "playing";

  return (
    <div className="menu-body">
      <div className="menu-group">
        <h3 className="menu-group-label">
          Room{isHost ? " (you are host)" : ` (${room.seats[room.host]?.name ?? "host"} only)`}
        </h3>
        <PublicTableRow
          visibility={room.visibility}
          onChange={(visibility) => handle.setSettings({ visibility })}
          disabled={!isHost}
        />
        <BombRow
          anything={room.settings.rules.bombsBeatAnything}
          onChange={(bombsBeatAnything) => handle.setSettings({ rules: { ...room.settings.rules, bombsBeatAnything } })}
          disabled={!isHost || playing}
        />
        <BotLevelRow
          level={room.settings.botLevel}
          onChange={(botLevel) => handle.setSettings({ botLevel })}
          disabled={!isHost}
        />
        {isHost && playing && (
          <p className="note">Bomb rules update between games. Visibility and bots apply right away.</p>
        )}
      </div>

      <div className="menu-group">
        <h3 className="menu-group-label">This device</h3>
        <PersonalRows settings={settings} onSettings={onSettings} />
      </div>
    </div>
  );
}
