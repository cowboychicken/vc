import { useEffect, useRef, useState } from "react";
import { NEXT_GAME_DELAY_MS, type RoomInfo } from "../../net/protocol";

/** The countdown stays hidden until this many seconds are left. */
const VISIBLE_SECONDS = 10;

export function nextGameSeconds(endsAt: number, now: number): number | null {
  const seconds = Math.ceil(Math.max(0, endsAt - now) / 1000);
  return seconds <= VISIBLE_SECONDS ? seconds : null;
}

export function NextGameNotice({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const seconds = nextGameSeconds(endsAt, now);
  return (
    <p className="restart-note" aria-live="off">
      {seconds === null ? `Next game starts automatically ${NEXT_GAME_DELAY_MS / 1000} seconds after the game ends.` :
        seconds === 0 ? "Starting next game…" : `Next game starts in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`}
    </p>
  );
}

/** Counts down the seconds a player has left to move. The server decides when time is really up. */
function Countdown({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  // The real time left, including the server's playback allowance, shown only for the last few seconds.
  const seconds = Math.ceil(Math.max(0, endsAt - now) / 1000);
  if (seconds > VISIBLE_SECONDS) return null;
  return (
    <span className={`turn-clock${seconds <= 5 ? " urgent" : ""}`} aria-hidden="true">
      {" "}
      · {seconds}s
    </span>
  );
}

/** The countdown for my own turn, or nothing when no human turn of mine is being timed. */
export function TurnClock({ room, seat, endsAt }: { room: RoomInfo; seat: number; endsAt: number }) {
  if (!room.turn || room.turn.seat !== seat) return null;
  return <Countdown endsAt={endsAt} />;
}

/** Tells a player when a turn ran out and a bot played for them, and how close they are to losing the seat. */
export function StrikeNotice({ room, seat }: { room: RoomInfo; seat: number }) {
  const strikes = room.seats[seat]?.strikes ?? 0;
  const last = useRef(strikes);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (strikes > last.current) {
      const left = room.maxStrikes - strikes;
      setMessage(
        `You ran out of time, so a bot played for you. ${left === 1 ? "One more and you lose your seat." : `${left} more and you lose your seat.`}`,
      );
    }
    last.current = strikes;
  }, [strikes, room.maxStrikes]);

  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => setMessage(null), 5000);
    return () => window.clearTimeout(id);
  }, [message]);

  return message ? (
    <div className="toast" role="alert">
      {message}
    </div>
  ) : null;
}
