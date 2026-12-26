import React from "react";
import mark from "./footpath.svg?no-inline";

const icons = {
  check: "m5 12 4 4L19 6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  previous: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  down: "m5 9 7 7 7-7",
  calendar:
    "M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM8 3v4m8-4v4M3 10h18M7 14h2",
  axes: "M12 13V3m-3 3 3-3 3 3m-3 7 9 5m-4 1 4-1-1-4m-8-1-9 5m4 1-4-1 1-4",
  mirror: "M12 2v3m0 5v4m0 5v3M8 6l-6 11h6Zm8 0 6 11h-6Z",
  chart: "m2 17 7-7 5 5 8-9",
};

export function Icon({ name, size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

export function Brand({ runId }) {
  return (
    <h1>
      <a
        className="studio-brand"
        href="https://github.com/deanxizian/footpath-studio"
        target="_blank"
        rel="noopener noreferrer"
        title="在新标签页打开 GitHub 项目"
      >
        <svg
          key={runId}
          className="brand-mark"
          viewBox="0 0 44 44"
          aria-hidden="true"
        >
          <use href={mark + "#left"} />
          <use href={mark + "#right"} />
        </svg>
        Footpath Studio
      </a>
    </h1>
  );
}

export function Segments({ label, options, value, onChange }) {
  const index = options.findIndex(([key]) => key === value);
  return (
    <div
      className="segments"
      role="group"
      aria-label={label}
      style={{ "--count": options.length, "--chosen": Math.max(0, index) }}
      data-free={index < 0}
    >
      {options.map(([key, text]) => (
        <button
          key={key}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
