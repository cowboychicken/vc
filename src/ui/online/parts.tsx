import { useEffect, useRef, useState } from "react";
import { MAX_NAME_LENGTH, PALETTE, type Profile, type RoomInfo, cleanName, colorHex } from "../../net/protocol";

function EditableSeatRow({
  profile,
  isHost,
  onProfile,
}: {
  profile: Profile;
  isHost: boolean;
  onProfile: (profile: Profile) => void;
}) {
  const [name, setName] = useState(profile.name);
  const [focused, setFocused] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);

  useEffect(() => {
    if (!focused) setName(profile.name);
  }, [profile.name, focused]);

  const latest = useRef({ name, profile, onProfile });
  latest.current = { name, profile, onProfile };

  const commitName = () => {
    const { name: raw, profile: current, onProfile: save } = latest.current;
    const cleaned = cleanName(raw);
    if (cleaned === "") {
      setName(current.name);
      return;
    }
    if (cleaned !== current.name) save({ ...current, name: cleaned });
  };

  useEffect(() => () => commitName(), []);

  const hex = colorHex(profile.color);
  return (
    <div className="seat-me">
      <div className="seat-me-main">
        <button
          type="button"
          className="seat-color-btn"
          style={{ background: hex ?? "#fff" }}
          aria-label="Change colour"
          aria-expanded={colorsOpen}
          title="Change colour"
          onClick={() => setColorsOpen((open) => !open)}
        />
        <input
          className="seat-name-input"
          style={hex ? { color: hex } : undefined}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commitName();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitName();
              e.currentTarget.blur();
            }
          }}
          aria-label="Your name"
          placeholder="Name"
          maxLength={MAX_NAME_LENGTH}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <span className="tag">you</span>
        {isHost && <span className="tag">host</span>}
      </div>
      {colorsOpen && (
        <div role="radiogroup" aria-label="Name colour" className="seat-swatches">
          {PALETTE.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={profile.color === c.id}
              aria-label={c.id}
              className={`swatch${profile.color === c.id ? " on" : ""}`}
              style={{ background: c.hex }}
              onClick={() => {
                onProfile({ ...profile, color: c.id });
                setColorsOpen(false);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Who is at the table. Your own seat is directly editable and auto-saves. */
export function SeatList({
  room,
  me,
  profile,
  onProfile,
  onKick,
}: {
  room: RoomInfo;
  me: number;
  profile?: Profile;
  onProfile?: (profile: Profile) => void;
  onKick?: (seat: number) => void;
}) {
  return (
    <ul className="seats" aria-label="Players">
      {room.seats.map((s, i) => {
        if (i === me && profile && onProfile) {
          return (
            <li key={i} className="seat-editable" data-testid={`seat-${i}`}>
              <EditableSeatRow profile={profile} isHost={s.host} onProfile={onProfile} />
            </li>
          );
        }
        const hex = colorHex(s.color);
        return (
          <li key={i} className={s.kind === "bot" ? "bot" : undefined} data-testid={`seat-${i}`}>
            <span className="dot" style={{ background: hex ?? "#fff" }} aria-hidden="true" />
            <span className="who" style={s.kind === "human" && hex ? { color: hex } : undefined}>
              {s.name}
            </span>
            {i === me && <span className="tag">you</span>}
            {s.host && <span className="tag">host</span>}
            {s.kind === "human" && s.away && <span className="tag">away</span>}
            {s.kind === "bot" && <span className="tag">bot</span>}
            {onKick && s.kind === "human" && i !== me && (
              <button type="button" className="kick-player" onClick={() => onKick(i)} aria-label={`Kick ${s.name}`}>
                Kick
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
