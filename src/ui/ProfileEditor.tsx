import { useEffect, useRef, useState } from "react";
import { MAX_NAME_LENGTH, PALETTE, type Profile, cleanName } from "../net/protocol";

interface Props {
  profile: Profile;
  /** Called with the new profile: straight away for a colour, on blur/Enter/unmount for a name. */
  onSubmit: (profile: Profile) => void;
}

/** Auto-saving name input and colour swatch picker. */
export function ProfileEditor({ profile, onSubmit }: Props) {
  const [name, setName] = useState(profile.name);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setName(profile.name);
  }, [profile.name, focused]);

  const latest = useRef({ name, profile, onSubmit });
  latest.current = { name, profile, onSubmit };

  const commitName = () => {
    const { name: raw, profile: current, onSubmit: save } = latest.current;
    const cleaned = cleanName(raw);
    if (cleaned === "") {
      setName(current.name);
      return;
    }
    if (cleaned !== current.name) save({ ...current, name: cleaned });
  };

  useEffect(() => () => commitName(), []);

  return (
    <form
      className="profile"
      onSubmit={(e) => {
        e.preventDefault();
        commitName();
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <input
        className="profile-name-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commitName();
        }}
        aria-label="Your name"
        placeholder="Name"
        maxLength={MAX_NAME_LENGTH}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
      />
      <div role="radiogroup" aria-label="Name colour" className="swatches">
        {PALETTE.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={profile.color === c.id}
            aria-label={c.id}
            className={`swatch${profile.color === c.id ? " on" : ""}`}
            style={{ background: c.hex }}
            onClick={() => onSubmit({ ...profile, color: c.id })}
          />
        ))}
      </div>
    </form>
  );
}
