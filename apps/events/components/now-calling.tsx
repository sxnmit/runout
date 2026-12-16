"use client";

// "Now calling" on the big-screen board: when a match gets a table, its table
// and players show large over the top of the board for 45 seconds, so the two
// players and the room see it. Optional chime with ?sound=on.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { CallView } from "@runout/domain/board";
import "./now-calling.css";

/**
 * Always in the page, so screen readers hear each call as it is added
 * (a live region that appears with its text is often not read out).
 */
export function NowCalling({ banner }: { banner: CallView["banner"] }) {
  return (
    <div className="board-calls" role="status" aria-live="polite">
      {banner && (
        <div className="board-calls-banner" style={{ "--calls": banner.shown.length + (banner.more ? 0.5 : 0) } as CSSProperties}>
          <span className="board-calls-title">Now calling</span>
          <ul className="board-calls-list">
            {banner.shown.map((call) => (
              <li key={call.matchId} className="board-call">
                <span className="board-call-table">
                  <span className="board-call-table-word">Table</span> {call.table}
                </span>
                <span className="board-call-names">
                  <span className="board-call-name">{call.names[0]}</span>
                  <span className="board-call-vs"> vs </span>
                  <span className="board-call-name">{call.names[1]}</span>
                </span>
              </li>
            ))}
          </ul>
          {banner.more > 0 && <span className="board-calls-more">and {banner.more} more</span>}
        </div>
      )}
    </div>
  );
}

/** Two soft notes, made in the browser so there is no sound file to load. */
function chime(audio: AudioContext) {
  const t0 = audio.currentTime;
  [660, 990].forEach((freq, i) => {
    const start = t0 + i * 0.18;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.65);
  });
}

/**
 * Only on a board opened with ?sound=on. Browsers play sound only after a tap
 * on the page, so the board shows one button for it; once tapped, a quiet
 * "Sound on" stays and each new call chimes.
 */
export function CallSound({ latestCall }: { latestCall: number }) {
  const audio = useRef<AudioContext | null>(null);
  const [on, setOn] = useState(false);
  const status = useRef<HTMLSpanElement>(null);
  const focusStatus = useRef(false);

  useEffect(() => {
    if (!focusStatus.current) return;
    focusStatus.current = false;
    status.current?.focus();
  });

  useEffect(() => {
    if (latestCall && audio.current) chime(audio.current);
  }, [latestCall]);

  useEffect(() => () => void audio.current?.close(), []);

  if (on) {
    return (
      <span ref={status} className="board-sound-on" tabIndex={-1}>
        Sound on
      </span>
    );
  }
  return (
    <button
      type="button"
      className="board-sound"
      onClick={() => {
        const ctx = new AudioContext();
        audio.current = ctx;
        void ctx.resume();
        chime(ctx);
        // The button goes away, so keyboard focus moves to what replaces it.
        focusStatus.current = true;
        setOn(true);
      }}
    >
      Turn on sound
    </button>
  );
}
