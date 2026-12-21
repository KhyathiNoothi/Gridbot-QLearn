import { memo, useCallback, useEffect, useRef } from "react";

// 16-bit color palette (dark mode)
const DARK_STAR_COLORS = [
  "#FFFFFF", // White
  "#FFFFAA", // Light yellow
  "#AAAAFF", // Light blue
  "#FFAAAA", // Light red
  "#AAFFAA", // Light green
  "#FFAAFF", // Light purple
  "#AAFFFF", // Light cyan
] as const;

// Warm earthy & slate dot palette tuned for #EDE8D0 beige background (no gold)
const LIGHT_STAR_COLORS = [
  "#C9C5B1",
  "#958A6A",
  "#8E8671",
  "#6E7F91",
] as const;

// Configuration constants
const starDensity = 0.000018;
const lightStarDensity = 0.000024;
const twinkleProbability = 0.7;
const minTwinkleSpeed = 2;
const maxTwinkleSpeed = 4;
const pixelSize = 11;
const starRegenerationInterval = 5000;
const percentToRegenerate = 0.15;

// Shooting star / meteorite configuration
const shootingStarPixelSize = 4;
const METEOR_ROCK_MASK = [
  [0, 1, 1, 0],
  [1, 1, 1, 1],
  [0, 1, 1, 0],
] as const;
const targetFps = 16;
const maxShootingStars = 3;

type BackgroundStar = {
  x: number;
  y: number;
  colorIndex: number;
  baseOpacity: number;
  currentOpacity: number;
  twinkle: boolean;
  twinkleSpeed: number;
  twinkleDirection: number;
  twinkleTimer: number;
};

type TrailPoint = {
  x: number;
  y: number;
  opacity: number;
};

type ShootingStar = {
  id: number;
  x: number;
  y: number;
  angle: number;
  scale: number;
  speed: number;
  distance: number;
  trail: TrailPoint[];
};

type StartPoint = {
  x: number;
  y: number;
  angle: number;
};

export interface BackgroundPixelStarsProps {
  variant?: "dark" | "light";
}

export const BackgroundPixelStars = memo<BackgroundPixelStarsProps>(
  ({ variant = "dark" }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const animationFrameRef = useRef<number | null>(null);
    const variantRef = useRef<"dark" | "light">(variant);
    variantRef.current = variant;

    const backgroundStarsRef = useRef<BackgroundStar[]>([]);
    const shootingStarsRef = useRef<ShootingStar[]>([]);
    const lastRenderTimeRef = useRef<number>(0);
    const frameInterval: number = 1000 / targetFps;

    const getRandomStartPoint = useCallback((): StartPoint => {
      const x = Math.random() * window.innerWidth;
      const angle = 45 + Math.random() * 90;
      return { x, y: 0, angle };
    }, []);

    const createNewShootingStar = useCallback((): ShootingStar => {
      const { x, y, angle } = getRandomStartPoint();
      return {
        id: Date.now(),
        x,
        y,
        angle,
        scale: 1,
        speed: Math.random() * 5 + 8,
        distance: 0,
        trail: [],
      };
    }, [getRandomStartPoint]);

    const initBackgroundStars = useCallback((): void => {
      if (!canvasRef.current) return;

      const canvas = canvasRef.current;
      backgroundStarsRef.current = [];

      const area = canvas.width * canvas.height;
      const density = variantRef.current === "light" ? lightStarDensity : starDensity;
      const numStars = Math.floor(area * density);

      for (let i = 0; i < numStars; i++) {
        const shouldTwinkle = Math.random() < twinkleProbability;
        const gridX = Math.floor(Math.random() * (canvas.width / pixelSize)) * pixelSize;
        const gridY = Math.floor(Math.random() * (canvas.height / pixelSize)) * pixelSize;
        const colorIndex = Math.floor(Math.random() * 84);
        const baseOpacity = variantRef.current === "light" ? 1 : Math.random() * 0.5 + 0.5;

        backgroundStarsRef.current.push({
          x: gridX,
          y: gridY,
          colorIndex,
          baseOpacity,
          currentOpacity: baseOpacity,
          twinkle: shouldTwinkle,
          twinkleSpeed: minTwinkleSpeed + Math.random() * (maxTwinkleSpeed - minTwinkleSpeed),
          twinkleDirection: -1,
          twinkleTimer: 0,
        });
      }
    }, []);

    const regenerateBackgroundStars = useCallback((): void => {
      if (!canvasRef.current || backgroundStarsRef.current.length === 0) return;

      const canvas = canvasRef.current;
      const numToRegenerate = Math.max(
        1,
        Math.floor(backgroundStarsRef.current.length * percentToRegenerate)
      );

      for (let i = 0; i < numToRegenerate; i++) {
        const randomIndex = Math.floor(Math.random() * backgroundStarsRef.current.length);
        const shouldTwinkle = Math.random() < twinkleProbability;
        const gridX = Math.floor(Math.random() * (canvas.width / pixelSize)) * pixelSize;
        const gridY = Math.floor(Math.random() * (canvas.height / pixelSize)) * pixelSize;
        const colorIndex = Math.floor(Math.random() * 84);
        const baseOpacity = variantRef.current === "light" ? 1 : Math.random() * 0.5 + 0.5;

        backgroundStarsRef.current[randomIndex] = {
          x: gridX,
          y: gridY,
          colorIndex,
          baseOpacity,
          currentOpacity: baseOpacity,
          twinkle: shouldTwinkle,
          twinkleSpeed: minTwinkleSpeed + Math.random() * (maxTwinkleSpeed - minTwinkleSpeed),
          twinkleDirection: -1,
          twinkleTimer: 0,
        };
      }
    }, []);

    const drawStaticStars = useCallback((): void => {
      if (!canvasRef.current) return;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const isLight = variantRef.current === "light";
      const palette = isLight ? LIGHT_STAR_COLORS : DARK_STAR_COLORS;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      backgroundStarsRef.current.forEach((star) => {
        ctx.fillStyle = palette[star.colorIndex % palette.length] ?? palette[0];
        ctx.globalAlpha = star.currentOpacity;
        ctx.fillRect(star.x, star.y, pixelSize, pixelSize);
      });
      ctx.globalAlpha = 1;
    }, []);

    useEffect(() => {
      initBackgroundStars();
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        drawStaticStars();
      }
    }, [variant, initBackgroundStars, drawStaticStars]);

    const animateCanvas = useCallback(
      (timestamp: number): void => {
        if (timestamp - lastRenderTimeRef.current < frameInterval) {
          animationFrameRef.current = requestAnimationFrame(animateCanvas);
          return;
        }

        lastRenderTimeRef.current = timestamp;

        if (!canvasRef.current) {
          animationFrameRef.current = requestAnimationFrame(animateCanvas);
          return;
        }

        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          animationFrameRef.current = requestAnimationFrame(animateCanvas);
          return;
        }

        const isLight = variantRef.current === "light";
        const palette = isLight ? LIGHT_STAR_COLORS : DARK_STAR_COLORS;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // 1. Draw and update background stars
        backgroundStarsRef.current.forEach((star) => {
          ctx.fillStyle = palette[star.colorIndex % palette.length] ?? palette[0];
          ctx.globalAlpha = star.currentOpacity;
          ctx.fillRect(star.x, star.y, pixelSize, pixelSize);

          if (star.twinkle) {
            star.twinkleTimer += 1 / targetFps;

            if (star.twinkleTimer >= star.twinkleSpeed) {
              star.twinkleTimer = 0;
              star.twinkleDirection *= -1;
            }

            const dimFactor = isLight ? 0.45 : 0.3;
            const progress = star.twinkleTimer / star.twinkleSpeed;
            if (progress < 0.5) {
              star.currentOpacity =
                star.twinkleDirection < 0 ? star.baseOpacity : star.baseOpacity * dimFactor;
            } else {
              star.currentOpacity =
                star.twinkleDirection < 0 ? star.baseOpacity * dimFactor : star.baseOpacity;
            }
          }
        });

        // 2. Update shooting stars
        if (shootingStarsRef.current.length) {
          shootingStarsRef.current = shootingStarsRef.current
            .map((star) => {
              const newX = star.x + star.speed * Math.cos((star.angle * Math.PI) / 180);
              const newY = star.y + star.speed * Math.sin((star.angle * Math.PI) / 180);
              const newDistance = star.distance + star.speed;

              const newTrail = [...star.trail];
              if (newDistance % 10 < star.speed) {
                newTrail.push({
                  x: star.x + shootingStarPixelSize,
                  y: star.y + shootingStarPixelSize,
                  opacity: 1.0,
                });
              }

              const updatedTrail = newTrail
                .map((point) => ({ ...point, opacity: point.opacity - 0.1 }))
                .filter((point) => point.opacity > 0);

              return {
                ...star,
                x: newX,
                y: newY,
                distance: newDistance,
                trail: updatedTrail,
              };
            })
            .filter(
              (star) =>
                star.x >= -30 &&
                star.x <= window.innerWidth + 30 &&
                star.y >= -30 &&
                star.y <= window.innerHeight + 30
            );

          // 3. Draw shooting stars (white head + contrast outline/trail in light mode)
          shootingStarsRef.current.forEach((star) => {
            star.trail.forEach((point) => {
              ctx.save();
              ctx.translate(point.x, point.y);
              ctx.rotate((star.angle * Math.PI) / 180);
              ctx.translate(-point.x, -point.y);

              if (isLight) {
                ctx.fillStyle = `rgba(100, 116, 139, ${point.opacity * 0.55})`;
                ctx.fillRect(
                  point.x - 1,
                  point.y - 1,
                  shootingStarPixelSize + 2,
                  shootingStarPixelSize + 2
                );
                ctx.fillStyle = `rgba(255, 255, 255, ${point.opacity})`;
                ctx.fillRect(point.x, point.y, shootingStarPixelSize, shootingStarPixelSize);
              } else {
                ctx.fillStyle = `rgba(180, 242, 255, ${point.opacity})`;
                ctx.fillRect(point.x, point.y, shootingStarPixelSize, shootingStarPixelSize);
              }

              ctx.restore();
            });

            ctx.save();
            ctx.translate(star.x, star.y);
            ctx.rotate((star.angle * Math.PI) / 180);
            ctx.translate(-star.x, -star.y);

            ctx.globalAlpha = 1.0;

            if (isLight) {
              ctx.fillStyle = "rgba(51, 65, 85, 0.55)";
              for (let y = 0; y < METEOR_ROCK_MASK.length; y++) {
                const row = METEOR_ROCK_MASK[y];
                for (let x = 0; x < row.length; x++) {
                  if (!row[x]) continue;
                  ctx.fillRect(
                    star.x + x * shootingStarPixelSize - 1,
                    star.y + y * shootingStarPixelSize - 1,
                    shootingStarPixelSize + 2,
                    shootingStarPixelSize + 2
                  );
                }
              }
            }

            ctx.fillStyle = "#ffffff";
            for (let y = 0; y < METEOR_ROCK_MASK.length; y++) {
              const row = METEOR_ROCK_MASK[y];
              for (let x = 0; x < row.length; x++) {
                if (!row[x]) continue;

                ctx.fillRect(
                  star.x + x * shootingStarPixelSize,
                  star.y + y * shootingStarPixelSize,
                  shootingStarPixelSize,
                  shootingStarPixelSize
                );
              }
            }

            ctx.restore();
          });
        }

        ctx.globalAlpha = 1;
        animationFrameRef.current = requestAnimationFrame(animateCanvas);
      },
      [frameInterval]
    );

    useEffect(() => {
      if (!canvasRef.current) return undefined;

      const prefersReducedMotion =
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

      canvasRef.current.width = window.innerWidth;
      canvasRef.current.height = window.innerHeight;
      initBackgroundStars();

      let disposed = false;
      let shootingStarTimeout: number | undefined;
      let regenerationInterval: number | undefined;

      const scheduleNextShootingStar = (): void => {
        if (disposed || document.hidden) return;
        if (shootingStarTimeout !== undefined) {
          window.clearTimeout(shootingStarTimeout);
        }
        const randomDelay = Math.random() * 1200 + 600;
        shootingStarTimeout = window.setTimeout(createShootingStar, randomDelay);
      };

      const createShootingStar = (): void => {
        if (disposed || document.hidden) return;
        if (shootingStarsRef.current.length < maxShootingStars) {
          const newStar = createNewShootingStar();
          shootingStarsRef.current = [...shootingStarsRef.current, newStar];
        }
        scheduleNextShootingStar();
      };

      const stopTimers = (): void => {
        if (animationFrameRef.current !== null) {
          cancelAnimationFrame(animationFrameRef.current);
          animationFrameRef.current = null;
        }
        if (shootingStarTimeout !== undefined) {
          window.clearTimeout(shootingStarTimeout);
          shootingStarTimeout = undefined;
        }
        if (regenerationInterval !== undefined) {
          window.clearInterval(regenerationInterval);
          regenerationInterval = undefined;
        }
      };

      const startTimers = (): void => {
        if (disposed || document.hidden || prefersReducedMotion) return;
        lastRenderTimeRef.current = 0;
        if (animationFrameRef.current === null) {
          animationFrameRef.current = requestAnimationFrame(animateCanvas);
        }
        if (regenerationInterval === undefined) {
          regenerationInterval = window.setInterval(
            regenerateBackgroundStars,
            starRegenerationInterval
          );
        }
        scheduleNextShootingStar();
      };

      const handleVisibilityChange = (): void => {
        if (document.hidden) {
          stopTimers();
        } else {
          // Drop any comets that piled up before hiding so returning feels calm
          shootingStarsRef.current = shootingStarsRef.current.slice(-1);
          startTimers();
        }
      };

      if (prefersReducedMotion) {
        drawStaticStars();
      } else {
        // Kick off calmly with at most two staggered meteorites
        shootingStarsRef.current = [createNewShootingStar()];
        startTimers();
        document.addEventListener("visibilitychange", handleVisibilityChange);
      }

      const handleResize = (): void => {
        if (canvasRef.current) {
          canvasRef.current.width = window.innerWidth;
          canvasRef.current.height = window.innerHeight;
          initBackgroundStars();
          if (prefersReducedMotion) {
            drawStaticStars();
          }
        }
      };

      window.addEventListener("resize", handleResize);

      return () => {
        disposed = true;
        stopTimers();
        shootingStarsRef.current = [];
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        window.removeEventListener("resize", handleResize);
      };
    }, [
      animateCanvas,
      createNewShootingStar,
      drawStaticStars,
      initBackgroundStars,
      regenerateBackgroundStars,
    ]);

    return (
      <canvas
        ref={canvasRef}
        className="gb-pixel-stars-canvas"
        aria-hidden="true"
      />
    );
  },
  (prev, next) => prev.variant === next.variant
);

export default BackgroundPixelStars;
