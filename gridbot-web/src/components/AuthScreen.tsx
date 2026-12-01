import React, { useState } from "react";
import { api, type UserInfo } from "../api.ts";

interface AuthScreenProps {
  onAuthenticated: (user: UserInfo) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api.login(identifier, password)
          : await api.register(username, email, password);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gb-auth-page">
      <header className="gb-header">
        <div className="gb-brand">
          <div className="gb-brand-title">Gridbot</div>
          <div className="gb-brand-sub">Learn reinforcement learning by playing</div>
        </div>
      </header>

      <div className="gb-auth-center">
        <div className="gb-auth-card">
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
            <svg width="44" height="44" viewBox="0 0 64 64" aria-hidden="true">
              <rect width="64" height="64" rx="14" fill="#F2F0F8" />
              <line x1="32" y1="18" x2="32" y2="10" stroke="#1C1A29" strokeWidth="3" />
              <circle cx="32" cy="9" r="4" fill="#FFC62B" />
              <rect
                x="14"
                y="18"
                width="36"
                height="30"
                rx="8"
                fill="#FF6A3D"
                stroke="#1C1A29"
                strokeWidth="2.5"
              />
              <rect x="19" y="24" width="26" height="15" rx="4" fill="#FFFFFF" />
              <circle cx="26" cy="31.5" r="3" fill="#1C1A29" />
              <circle cx="38" cy="31.5" r="3" fill="#1C1A29" />
            </svg>
            <div>
              <h1 style={{ margin: 0, fontSize: 22 }}>
                {mode === "login" ? "Sign in to Gridbot" : "Create your Gridbot account"}
              </h1>
              <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--muted)" }}>
                Your 26 answers, Q-learning runs, and custom grids persist across devices.
              </p>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
            <button
              type="button"
              className={`gb-btn chip ${mode === "login" ? "selected" : ""}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode("login");
                setError(null);
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              className={`gb-btn chip ${mode === "register" ? "selected" : ""}`}
              style={{ flex: 1 }}
              onClick={() => {
                setMode("register");
                setError(null);
              }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            {mode === "login" ? (
              <div className="gb-field">
                <label htmlFor="auth-identifier">Username or email</label>
                <input
                  id="auth-identifier"
                  type="text"
                  autoComplete="username"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="student1 or you@example.com"
                />
              </div>
            ) : (
              <>
                <div className="gb-field">
                  <label htmlFor="auth-username">Username</label>
                  <input
                    id="auth-username"
                    type="text"
                    autoComplete="username"
                    required
                    minLength={2}
                    maxLength={32}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="letters, numbers, _ or -"
                  />
                </div>
                <div className="gb-field">
                  <label htmlFor="auth-email">Email</label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>
              </>
            )}

            <div className="gb-field">
              <label htmlFor="auth-password">Password</label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "At least 6 characters" : "Enter password"}
              />
            </div>

            {error && (
              <div className="gb-warning-box" style={{ marginBottom: 14 }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              className="gb-btn primary"
              style={{ width: "100%", padding: "11px 16px", fontSize: 15 }}
              disabled={busy}
            >
              {busy
                ? "Please wait…"
                : mode === "login"
                ? "Sign in and continue"
                : "Create account and start"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
