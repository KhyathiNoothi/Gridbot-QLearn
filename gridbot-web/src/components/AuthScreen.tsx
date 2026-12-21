import React, { useEffect, useState } from "react";
import { Moon, Shield, Sun } from "lucide-react";
import { api, type UserInfo } from "../api.ts";
import SpecularButton from "./SpecularButton.tsx";
import SplitFlapText from "./SplitFlapText.tsx";

export type AuthView = "login" | "signup" | "admin";
type AuthTheme = "dark" | "light";

interface AuthScreenProps {
  onAuthenticated: (user: UserInfo, redirectPath?: string) => void;
}

const THEME_STORAGE_KEY = "gridbot_auth_theme";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;

function hashEmailSuffix(email: string): string {
  let hash = 2166136261;
  for (let i = 0; i < email.length; i += 1) {
    hash ^= email.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 5).padStart(4, "0");
}

function deriveUsername(fullName: string, email: string): string {
  const normalizedEmail = email.toLowerCase();
  const baseFromName = fullName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24);
  const baseFromEmail = (normalizedEmail.split("@")[0] ?? "user")
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24);
  const rawBase =
    baseFromName.length >= 2 ? baseFromName : baseFromEmail.length >= 2 ? baseFromEmail : "learner";
  const candidate = `${rawBase}_${hashEmailSuffix(normalizedEmail)}`.slice(0, 32);
  return USERNAME_RE.test(candidate) ? candidate : `user_${hashEmailSuffix(normalizedEmail)}`;
}

function getViewFromPath(pathname: string): AuthView {
  if (pathname === "/signup") return "signup";
  if (pathname === "/admin" || pathname === "/admin/login") return "admin";
  return "login";
}

function getPathForView(view: AuthView): string {
  if (view === "signup") return "/signup";
  if (view === "admin") return "/admin/login";
  return "/login";
}

function getInitialTheme(): AuthTheme {
  if (typeof window === "undefined") return "dark";
  return window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
}

type FieldErrors = Record<string, string>;

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [view, setView] = useState<AuthView>(() =>
    typeof window !== "undefined" ? getViewFromPath(window.location.pathname) : "login"
  );
  const [theme, setTheme] = useState<AuthTheme>(getInitialTheme);
  const [heroImageFailed, setHeroImageFailed] = useState(false);

  // Login fields
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showForgotNote, setShowForgotNote] = useState(false);

  // Sign Up fields
  const [fullName, setFullName] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupConfirmPassword, setSignupConfirmPassword] = useState("");

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title =
      view === "signup"
        ? "Sign Up — Gridbot"
        : view === "admin"
          ? "Admin Log in — Gridbot"
          : "Log in — Gridbot";
  }, [view]);

  useEffect(() => {
    const handlePopState = () => {
      setView(getViewFromPath(window.location.pathname));
      setFieldErrors({});
      setFormError(null);
      setShowForgotNote(false);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: AuthTheme = prev === "dark" ? "light" : "dark";
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
      return next;
    });
  };

  const navigate = (nextView: AuthView) => {
    if (nextView !== view) {
      const targetPath = getPathForView(nextView);
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, "", targetPath);
      }
      setView(nextView);
    }
    setFieldErrors({});
    setFormError(null);
    setShowForgotNote(false);
  };

  const clearFieldError = (field: string) => {
    if (!fieldErrors[field] && !formError) return;
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    if (formError) setFormError(null);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: FieldErrors = {};
    const emailTrimmed = loginEmail.trim();
    if (!emailTrimmed || !EMAIL_RE.test(emailTrimmed)) {
      errors.loginEmail = "Please enter a valid email address.";
    }
    if (!loginPassword) {
      errors.loginPassword = "Password is required.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setBusy(true);
    try {
      const res = await api.login(emailTrimmed, loginPassword, view === "admin" ? "admin" : "user");
      onAuthenticated(res.user, view === "admin" ? "/admin" : "/");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Invalid email or password.");
    } finally {
      setBusy(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const errors: FieldErrors = {};
    const nameTrimmed = fullName.trim();
    const emailTrimmed = signupEmail.trim();

    if (nameTrimmed.length < 2) {
      errors.fullName = "Please enter your full name.";
    }
    if (!emailTrimmed || !EMAIL_RE.test(emailTrimmed)) {
      errors.signupEmail = "Please enter a valid email address.";
    }
    if (signupPassword.length < 6) {
      errors.signupPassword = "Password must be at least 6 characters.";
    }
    if (signupConfirmPassword !== signupPassword) {
      errors.signupConfirmPassword = "Passwords do not match.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setBusy(true);
    try {
      const derivedUsername = deriveUsername(nameTrimmed, emailTrimmed);
      const res = await api.register(derivedUsername, emailTrimmed, signupPassword);
      onAuthenticated(res.user);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setBusy(false);
    }
  };

  const isDark = theme === "dark";
  const specularProps = {
    type: "submit" as const,
    size: "md" as const,
    radius: 10,
    tint: "#ffffff",
    tintOpacity: isDark ? 0.06 : 0.96,
    textColor: isDark ? "#ffffff" : "#09090b",
    lineColor: isDark ? "#ffffff" : "#000000",
    baseColor: isDark ? "#525252" : "#18181b",
    intensity: 1,
    idleIntensity: isDark ? 0.4 : 0.45,
    shineSize: 12,
    shineFade: 34,
    thickness: isDark ? 1.2 : 1.4,
    glow: isDark ? 1 : 1.35,
    followMouse: true,
    proximity: 250,
    disabled: busy,
    className: "gb-auth-submit",
  };

  return (
    <div className="gb-auth-page" data-theme={theme}>
      <main className="gb-auth-card">
        {/* Left Panel: Persistent Full-Bleed Brand Artwork & Welcome Overlay */}
        <aside className="gb-auth-left" aria-label="Welcome to Gridbot">
          <svg
            className="gb-auth-fallback-art"
            viewBox="0 0 470 620"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="gbSkyGrad" x1="0" y1="0" x2="0.15" y2="1">
                <stop offset="0%" stopColor="#060F2A" />
                <stop offset="48%" stopColor="#081434" />
                <stop offset="82%" stopColor="#122B68" />
                <stop offset="100%" stopColor="#1C3F6E" />
              </linearGradient>
              <linearGradient id="gbHillBack" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#122B68" />
                <stop offset="100%" stopColor="#1B4263" />
              </linearGradient>
              <linearGradient id="gbHillMid" x1="0" y1="0" x2="0.6" y2="1">
                <stop offset="0%" stopColor="#2D5D5C" />
                <stop offset="100%" stopColor="#1F474A" />
              </linearGradient>
              <linearGradient id="gbHillFront" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#6A9678" />
                <stop offset="100%" stopColor="#2D5D5C" />
              </linearGradient>
              <radialGradient id="gbWarmGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#F2C94C" stopOpacity="0.6" />
                <stop offset="100%" stopColor="#E59F2B" stopOpacity="0" />
              </radialGradient>
            </defs>

            <rect x="-20" y="-20" width="510" height="660" fill="url(#gbSkyGrad)" />

            <circle cx="72" cy="74" r="1.2" fill="#FFFFFF" opacity="0.45" />
            <circle cx="156" cy="48" r="1" fill="#F5D77F" opacity="0.4" />
            <circle cx="344" cy="64" r="1.3" fill="#FFFFFF" opacity="0.5" />
            <circle cx="408" cy="108" r="1" fill="#F5D77F" opacity="0.35" />
            <circle cx="96" cy="240" r="1.1" fill="#FFFFFF" opacity="0.3" />
            <circle cx="390" cy="222" r="1.2" fill="#FFFFFF" opacity="0.35" />

            <path
              d="M-30 355 Q85 275 185 320 T390 295 L500 330 L500 640 L-30 640 Z"
              fill="url(#gbHillBack)"
              opacity="0.95"
            />
            <path
              d="M-30 420 Q125 340 250 390 T500 375 L500 640 L-30 640 Z"
              fill="url(#gbHillMid)"
            />

            <g transform="translate(308, 344)">
              <ellipse cx="22" cy="24" rx="44" ry="30" fill="url(#gbWarmGlow)" />
              <polygon points="4,22 22,6 40,22" fill="#1C2B4B" />
              <rect x="8" y="21" width="28" height="20" rx="1.5" fill="#253659" />
              <rect x="13" y="26" width="8" height="9" rx="1" fill="#F2C94C" />
              <rect x="25" y="26" width="7" height="15" rx="1" fill="#E59F2B" opacity="0.88" />
            </g>

            <path
              d="M-30 475 Q110 430 230 485 T500 465 L500 640 L-30 640 Z"
              fill="url(#gbHillFront)"
            />
            <path
              d="M-30 540 Q170 495 310 545 T500 520 L500 640 L-30 640 Z"
              fill="#1E4645"
              opacity="0.88"
            />

            <g opacity="0.92">
              <circle cx="58" cy="518" r="10" fill="#E59F2B" />
              <circle cx="72" cy="508" r="12" fill="#F2C94C" />
              <circle cx="88" cy="522" r="9" fill="#E59F2B" />
              <circle cx="118" cy="542" r="11" fill="#F2C94C" />
              <circle cx="136" cy="552" r="8" fill="#E59F2B" />
              <circle cx="242" cy="548" r="10" fill="#F2C94C" />
              <circle cx="258" cy="536" r="12" fill="#E59F2B" />
              <circle cx="275" cy="548" r="8" fill="#F2C94C" />
              <circle cx="386" cy="516" r="11" fill="#F2C94C" />
              <circle cx="404" cy="506" r="13" fill="#E59F2B" />
              <circle cx="422" cy="520" r="9" fill="#F2C94C" />
            </g>
          </svg>

          {!heroImageFailed && (
            <img
              className="gb-auth-hero-img"
              src="/assets/gridbot-hero-art.jpg"
              alt=""
              aria-hidden="true"
              onError={() => setHeroImageFailed(true)}
            />
          )}

          <div className="gb-auth-overlay">
            <p className="gb-auth-welcome">WELCOME</p>
            <div className="gb-auth-brand-row">
              <span className="gb-auth-rule" aria-hidden="true" />
              <span className="gb-auth-brand-name">GRIDBOT</span>
              <span className="gb-auth-rule" aria-hidden="true" />
            </div>
          </div>
        </aside>

        {/* Right Panel: Theme Toggle, Split-Flap Heading & Animated Form Content */}
        <section className="gb-auth-right" aria-live="polite">
          <div className="gb-auth-topbar">
            <button
              type="button"
              className="gb-auth-theme-toggle"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            >
              <span className="gb-auth-theme-icon" aria-hidden="true">
                {isDark ? <Sun size={14} strokeWidth={2.1} /> : <Moon size={14} strokeWidth={2.1} />}
              </span>
              <span>{isDark ? "Light" : "Dark"}</span>
            </button>
          </div>

          <div className="gb-auth-panel-inner">
            <div className="gb-auth-form-col">
              <h1 className="gb-auth-heading">
                <SplitFlapText
                  text={view === "login" ? "LOG IN" : view === "signup" ? "SIGN UP" : "ADMIN"}
                  flipDuration={0.09}
                  stagger={0.05}
                  charset="alpha"
                  flipsPerChar={6}
                  order="left"
                  align="center"
                  tileStyle="board"
                  tileColor={isDark ? "#ffffff" : "#0a0c10"}
                  textColor={isDark ? "#000000" : "#ffffff"}
                  glare={0.22}
                  depth={0.55}
                  tileRadius={7}
                  gap={5}
                  fontSize="clamp(24px, 2.5vw, 34px)"
                  loop={false}
                  padTo={1}
                  intro
                />
              </h1>

              {view === "admin" && (
                <p className="gb-auth-admin-note">
                  <Shield size={13} strokeWidth={2.3} />
                  <span>Admin analytics portal — authorized accounts only</span>
                </p>
              )}

              <div key={view} className="gb-auth-view-transition">
                {view === "login" || view === "admin" ? (
                  <form className="gb-auth-form" onSubmit={handleLoginSubmit} noValidate>
                    <div className="gb-auth-fields">
                      <div className={`gb-auth-field ${fieldErrors.loginEmail ? "has-error" : ""}`}>
                        <input
                          id="login-email"
                          type="email"
                          autoComplete="email"
                          placeholder={view === "admin" ? "Admin Email" : "Email"}
                          aria-label={view === "admin" ? "Admin Email" : "Email"}
                          value={loginEmail}
                          onChange={(e) => {
                            setLoginEmail(e.target.value);
                            clearFieldError("loginEmail");
                          }}
                        />
                        {fieldErrors.loginEmail && (
                          <p className="gb-auth-field-error">{fieldErrors.loginEmail}</p>
                        )}
                      </div>

                      <div className={`gb-auth-field ${fieldErrors.loginPassword ? "has-error" : ""}`}>
                        <div className="gb-auth-password-wrap">
                          <input
                            id="login-password"
                            type="password"
                            autoComplete="current-password"
                            placeholder="Password"
                            aria-label="Password"
                            className="gb-auth-password-input"
                            value={loginPassword}
                            onChange={(e) => {
                              setLoginPassword(e.target.value);
                              clearFieldError("loginPassword");
                            }}
                          />
                          <button
                            type="button"
                            className="gb-auth-forgot-link"
                            onClick={() => setShowForgotNote((prev) => !prev)}
                          >
                            Forgot password?
                          </button>
                        </div>
                        {fieldErrors.loginPassword && (
                          <p className="gb-auth-field-error">{fieldErrors.loginPassword}</p>
                        )}
                        {showForgotNote && (
                          <p className="gb-auth-helper-note">
                            {view === "admin"
                              ? "Admin accounts are configured via ADMIN_EMAILS or npm run admin:grant."
                              : "Contact your workspace admin to reset your password, or sign up for a new account."}
                          </p>
                        )}
                      </div>
                    </div>

                    {formError && <p className="gb-auth-form-error">{formError}</p>}

                    <SpecularButton {...specularProps}>
                      {busy
                        ? "Logging in…"
                        : view === "admin"
                          ? "Log in as Admin"
                          : "Log in"}
                    </SpecularButton>
                  </form>
                ) : (
                  <form className="gb-auth-form" onSubmit={handleSignupSubmit} noValidate>
                    <div className="gb-auth-fields">
                      <div className={`gb-auth-field ${fieldErrors.fullName ? "has-error" : ""}`}>
                        <input
                          id="signup-fullname"
                          type="text"
                          autoComplete="name"
                          placeholder="Full Name"
                          aria-label="Full Name"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            clearFieldError("fullName");
                          }}
                        />
                        {fieldErrors.fullName && (
                          <p className="gb-auth-field-error">{fieldErrors.fullName}</p>
                        )}
                      </div>

                      <div className={`gb-auth-field ${fieldErrors.signupEmail ? "has-error" : ""}`}>
                        <input
                          id="signup-email"
                          type="email"
                          autoComplete="email"
                          placeholder="Email"
                          aria-label="Email"
                          value={signupEmail}
                          onChange={(e) => {
                            setSignupEmail(e.target.value);
                            clearFieldError("signupEmail");
                          }}
                        />
                        {fieldErrors.signupEmail && (
                          <p className="gb-auth-field-error">{fieldErrors.signupEmail}</p>
                        )}
                      </div>

                      <div className={`gb-auth-field ${fieldErrors.signupPassword ? "has-error" : ""}`}>
                        <input
                          id="signup-password"
                          type="password"
                          autoComplete="new-password"
                          placeholder="Password"
                          aria-label="Password"
                          value={signupPassword}
                          onChange={(e) => {
                            setSignupPassword(e.target.value);
                            clearFieldError("signupPassword");
                          }}
                        />
                        {fieldErrors.signupPassword && (
                          <p className="gb-auth-field-error">{fieldErrors.signupPassword}</p>
                        )}
                      </div>

                      <div
                        className={`gb-auth-field ${fieldErrors.signupConfirmPassword ? "has-error" : ""}`}
                      >
                        <input
                          id="signup-confirm-password"
                          type="password"
                          autoComplete="new-password"
                          placeholder="Confirm Password"
                          aria-label="Confirm Password"
                          value={signupConfirmPassword}
                          onChange={(e) => {
                            setSignupConfirmPassword(e.target.value);
                            clearFieldError("signupConfirmPassword");
                          }}
                        />
                        {fieldErrors.signupConfirmPassword && (
                          <p className="gb-auth-field-error">{fieldErrors.signupConfirmPassword}</p>
                        )}
                      </div>
                    </div>

                    {formError && <p className="gb-auth-form-error">{formError}</p>}

                    <SpecularButton {...specularProps}>
                      {busy ? "Signing up…" : "Sign Up"}
                    </SpecularButton>
                  </form>
                )}
              </div>
            </div>

            <footer className="gb-auth-footer">
              {view === "login" ? (
                <>
                  <span>
                    Don&apos;t have an account?{" "}
                    <button
                      type="button"
                      className="gb-auth-footer-link"
                      onClick={() => navigate("signup")}
                    >
                      Sign up
                    </button>
                  </span>
                  <div className="gb-auth-footer-secondary">
                    <button
                      type="button"
                      className="gb-auth-footer-link gb-auth-admin-link"
                      onClick={() => navigate("admin")}
                    >
                      <Shield size={12} strokeWidth={2.3} />
                      <span>Admin log in</span>
                    </button>
                  </div>
                </>
              ) : view === "signup" ? (
                <>
                  <span>
                    Already have an account?{" "}
                    <button
                      type="button"
                      className="gb-auth-footer-link"
                      onClick={() => navigate("login")}
                    >
                      Log in
                    </button>
                  </span>
                  <div className="gb-auth-footer-secondary">
                    <button
                      type="button"
                      className="gb-auth-footer-link gb-auth-admin-link"
                      onClick={() => navigate("admin")}
                    >
                      <Shield size={12} strokeWidth={2.3} />
                      <span>Admin log in</span>
                    </button>
                  </div>
                </>
              ) : (
                <span>
                  Not an admin?{" "}
                  <button
                    type="button"
                    className="gb-auth-footer-link"
                    onClick={() => navigate("login")}
                  >
                    Learner log in
                  </button>
                  {" · "}
                  <button
                    type="button"
                    className="gb-auth-footer-link"
                    onClick={() => navigate("signup")}
                  >
                    Sign up
                  </button>
                </span>
              )}
            </footer>
          </div>
        </section>
      </main>
    </div>
  );
};
