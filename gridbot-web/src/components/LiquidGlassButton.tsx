import React, { useEffect, useState } from "react";
import "./LiquidGlassButton.css";

export interface LiquidButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "selected" | "accent";
  size?: "sm" | "md" | "lg";
}

export const LiquidButton = React.forwardRef<HTMLButtonElement, LiquidButtonProps>(
  ({ className = "", variant = "default", size = "md", type = "button", children, ...props }, ref) => {
    const classes = [
      "liquid-btn",
      `liquid-btn--${size}`,
      variant !== "default" ? `liquid-btn--${variant}` : "",
      className,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <button ref={ref} type={type} className={classes} {...props}>
        <span className="liquid-btn__rim" aria-hidden="true" />
        <span className="liquid-btn__glass" aria-hidden="true" />
        <span className="liquid-btn__label">{children}</span>
      </button>
    );
  }
);
LiquidButton.displayName = "LiquidButton";

export const GlassFilter: React.FC = () => (
  <svg className="gb-glass-filter-svg" aria-hidden="true">
    <defs>
      <filter
        id="container-glass"
        x="0%"
        y="0%"
        width="100%"
        height="100%"
        colorInterpolationFilters="sRGB"
      >
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.05 0.05"
          numOctaves="1"
          seed="1"
          result="turbulence"
        />
        <feGaussianBlur in="turbulence" stdDeviation="2" result="blurredNoise" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="blurredNoise"
          scale="70"
          xChannelSelector="R"
          yChannelSelector="B"
          result="displaced"
        />
        <feGaussianBlur in="displaced" stdDeviation="4" result="finalBlur" />
        <feComposite in="finalBlur" in2="finalBlur" operator="over" />
      </filter>
    </defs>
  </svg>
);

export type MetalVariant = "default" | "primary" | "gold" | "black" | "white";

export interface MetalButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: MetalVariant;
}

export const MetalButton = React.forwardRef<HTMLButtonElement, MetalButtonProps>(
  ({ children, className = "", variant = "default", type = "button", ...props }, ref) => {
    const [isPressed, setIsPressed] = useState(false);
    const [isHovered, setIsHovered] = useState(false);
    const [isTouchDevice, setIsTouchDevice] = useState(false);

    useEffect(() => {
      setIsTouchDevice("ontouchstart" in window || navigator.maxTouchPoints > 0);
    }, []);

    const wrapperStyle: React.CSSProperties = {
      transform: isPressed ? "translateY(2.5px) scale(0.99)" : "translateY(0) scale(1)",
      boxShadow: isPressed
        ? "0 1px 2px rgba(0, 0, 0, 0.15)"
        : isHovered && !isTouchDevice
          ? "0 4px 12px rgba(0, 0, 0, 0.18)"
          : "0 3px 8px rgba(0, 0, 0, 0.1)",
    };

    const innerStyle: React.CSSProperties = {
      filter: isHovered && !isPressed && !isTouchDevice ? "brightness(1.05)" : "none",
    };

    const buttonStyle: React.CSSProperties = {
      transform: isPressed ? "scale(0.97)" : "scale(1)",
      filter: isHovered && !isPressed && !isTouchDevice ? "brightness(1.02)" : "none",
    };

    return (
      <div className={`metal-btn-wrap metal-btn-wrap--${variant}`} style={wrapperStyle}>
        <div className={`metal-btn-inner metal-btn-inner--${variant}`} style={innerStyle} />
        <button
          ref={ref}
          type={type}
          className={`metal-btn metal-btn--${variant}${className ? ` ${className}` : ""}`}
          style={buttonStyle}
          {...props}
          onMouseDown={(e) => {
            setIsPressed(true);
            props.onMouseDown?.(e);
          }}
          onMouseUp={(e) => {
            setIsPressed(false);
            props.onMouseUp?.(e);
          }}
          onMouseLeave={(e) => {
            setIsPressed(false);
            setIsHovered(false);
            props.onMouseLeave?.(e);
          }}
          onMouseEnter={(e) => {
            if (!isTouchDevice) setIsHovered(true);
            props.onMouseEnter?.(e);
          }}
          onTouchStart={(e) => {
            setIsPressed(true);
            props.onTouchStart?.(e);
          }}
          onTouchEnd={(e) => {
            setIsPressed(false);
            props.onTouchEnd?.(e);
          }}
          onTouchCancel={(e) => {
            setIsPressed(false);
            props.onTouchCancel?.(e);
          }}
        >
          <div
            className="metal-btn__shine"
            style={{ opacity: isPressed ? 0.2 : 0 }}
            aria-hidden="true"
          />
          {children || "Button"}
          {isHovered && !isPressed && !isTouchDevice && (
            <div className="metal-btn__hover-sheen" aria-hidden="true" />
          )}
        </button>
      </div>
    );
  }
);
MetalButton.displayName = "MetalButton";
