import { useCallback, useEffect, useState } from "react";
import { fetchDaily, fetchLobbySummary } from "../net/client";
import type { DailyOverview, LobbySummary } from "../net/protocol";
import { ToastHost } from "./CopyCode";
import { DailyBoardDialog } from "./DailyBoard";
import { DailyGame } from "./DailyGame";
import { LandingPage } from "./LandingPage";
import { OnlineApp } from "./online/OnlineApp";
import type { OnlineIntent } from "./online/intent";
import { isCustomProfileName, loadPlayerToken, loadProfile, pickRandomFunnyName, saveProfile } from "./profile";
import { type Settings, loadSettings, saveSettings } from "./settings";
import { roomFromUrl, setAddress } from "./url";

interface Online {
  intent: OnlineIntent;
  /** Changes with every attempt, so a retry starts from a clean slate. */
  attempt: number;
}

let attempts = 0;
const attempt = (intent: OnlineIntent): Online => ({ intent, attempt: ++attempts });

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const darkMode = settings.darkMode;
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", darkMode ? "#111111" : "#ffffff");
  }, [darkMode]);
  // A first visit gets a funny name and a colour, so joining never asks for anything.
  const [profile, setProfile] = useState(loadProfile);
  const [playerToken] = useState(loadPlayerToken);
  const [dailyOverview, setDailyOverview] = useState<DailyOverview | null>(null);
  const [lobbySummary, setLobbySummary] = useState<LobbySummary | null>(null);
  const [dailyActive, setDailyActive] = useState(false);
  const [dailyBoardOpen, setDailyBoardOpen] = useState(false);

  // A room link (?room=CODE) opens straight into that room.
  const [online, setOnline] = useState<Online | null>(() => {
    const code = roomFromUrl();
    return code ? attempt({ type: "join", code }) : null;
  });

  useEffect(() => {
    if (online || dailyActive) return;
    const controller = new AbortController();
    fetchDaily(playerToken, controller.signal)
      .then((overview) => {
        setDailyOverview(overview);
        if (!isCustomProfileName()) {
          const taken = overview.standings.filter((s) => !s.isMe).map((s) => s.name);
          setProfile((cur) => {
            if (!taken.some((n) => n.toLowerCase() === cur.name.toLowerCase())) return cur;
            const next = { ...cur, name: pickRandomFunnyName(taken) };
            saveProfile(next, false);
            return next;
          });
        }
      })
      .catch(() => {
        // Offline or server unavailable; landing page still renders cleanly.
      });
    fetchLobbySummary(controller.signal)
      .then(setLobbySummary)
      .catch(() => {
        // Ignore offline/unavailable status summary.
      });
    return () => controller.abort();
  }, [online, dailyActive, playerToken]);

  const updateProfile = (next: typeof profile) => {
    setProfile((cur) => {
      saveProfile(next, next.name !== cur.name);
      return next;
    });
  };

  const updateSettings = (next: Settings) => {
    setSettings(next);
    saveSettings(next);
  };
  const toggleDarkMode = () => updateSettings({ ...settings, darkMode: !settings.darkMode });
  const goHome = useCallback(() => {
    setAddress("");
    setOnline(null);
    setDailyActive(false);
  }, []);

  const screen = online ? (
    <OnlineApp
      key={online.attempt}
      intent={online.intent}
      settings={settings}
      onToggleDarkMode={toggleDarkMode}
      onSettings={updateSettings}
      profile={profile}
      onProfile={updateProfile}
      onLeave={goHome}
      onRetry={() => setOnline(attempt({ ...online.intent }))}
    />
  ) : dailyActive ? (
    <DailyGame
      settings={settings}
      onSettings={updateSettings}
      onToggleDarkMode={toggleDarkMode}
      profile={profile}
      onProfile={updateProfile}
      playerToken={playerToken}
      initialOverview={dailyOverview}
      onOverviewChange={setDailyOverview}
      onLeave={goHome}
    />
  ) : (
    <>
      <LandingPage
        onToggleDarkMode={toggleDarkMode}
        onQuickPlay={() => setOnline(attempt({ type: "quickplay" }))}
        onCreateRoom={() => setOnline(attempt({ type: "create" }))}
        onJoinRoom={(code) => setOnline(attempt({ type: "join", code }))}
        onDailyDeal={() => {
          setDailyBoardOpen(false);
          setDailyActive(true);
        }}
        onOpenDailyBoard={() => setDailyBoardOpen(true)}
        dailyOverview={dailyOverview}
        lobbySummary={lobbySummary}
        profile={profile}
        onProfile={updateProfile}
        settings={settings}
        onSettings={updateSettings}
      />
      {dailyBoardOpen && dailyOverview && (
        <DailyBoardDialog
          overview={dailyOverview}
          onClose={() => setDailyBoardOpen(false)}
          onPlay={() => {
            setDailyBoardOpen(false);
            setDailyActive(true);
          }}
        />
      )}
    </>
  );

  return (
    <div className={darkMode ? "theme-dark" : ""}>
      <ToastHost />
      {screen}
    </div>
  );
}
