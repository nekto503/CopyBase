// FLIP morphing grid: one set of tiles re-lays-out between card grid and
// row list with a staged, "squeeze" animation — cards visibly compress into
// list rows and expand back into the grid.
//
// Performance notes (why plain Web Animations API):
//   - mixing CSS transitions + keyframe animations on the same property
//     caused skipped/janky runs in the WebView2 engine; a single
//     element.animate() per tile is deterministic there;
//   - positions are captured BEFORE re-render (First), React swaps the
//     container class, new rects are measured (Last), each tile is animated
//     from old rect → new rect (Invert+Play) with a small stagger;
//   - only tiles that actually MOVED are animated; idle tiles are skipped
//     entirely (no transform is ever applied to them);
//   - layers are promoted via `will-change` ONLY on the flying tile and
//     released at cleanup; `content-visibility` culling is re-enabled
//     immediately after the flight so the compositor does not keep hundreds
//     of GPU layers;
//   - the number of simultaneously animating tiles is capped: with very long
//     lists the wave animates the first N tiles, the rest snap instantly —
//     this is what keeps the WebView2 compositor from tearing on hundreds
//     of rows.

import { useEffect, useLayoutEffect, useRef } from "react";

import type { Entry } from "../api";
import { Tile } from "./Tile";

export type ViewMode = "card" | "row";

interface Props {
  entries: Entry[];
  mode: ViewMode;
  selectedId: number | null;
  multiMode?: boolean;
  multiSelected?: Set<number>;
  onToggleMulti?: (id: number) => void;
  onOpen: (id: number) => void;
  onCopy: (id: number) => void;
  onStar: (id: number, favorite: boolean) => void;
  onDelete: (id: number) => void;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Cap on simultaneously animating tiles — keeps the compositor healthy. */
const MAX_ANIMATED_TILES = 220;

function snapshot(container: HTMLElement): Map<number, Rect> {
  const map = new Map<number, Rect>();
  container.querySelectorAll<HTMLElement>(".tile").forEach((el) => {
    const id = Number(el.dataset.flipId);
    if (id) {
      const r = el.getBoundingClientRect();
      map.set(id, { left: r.left, top: r.top, width: r.width, height: r.height });
    }
  });
  return map;
}

/** Animations disabled (level "off")? Read from the CSS variable. */
function animationsEnabled(): boolean {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--anim-enabled");
  return v.trim() !== "0";
}

function flipDurationMs(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--anim-flip") || "420ms";
  const m = v.trim().match(/^(\d+(?:\.\d+)?)/);
  return m ? Math.round(parseFloat(m[1])) : 420;
}

export function TilesGrid({ entries, mode, selectedId, multiMode, multiSelected, onToggleMulti, onOpen, onCopy, onStar, onDelete }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Positions of the PREVIOUS commit — updated after every layout so a mode
  // change always has fresh "First" rects captured before re-render.
  const firstRects = useRef<Map<number, Rect>>(new Map());
  const prevMode = useRef<ViewMode>(mode);
  const cleanupRef = useRef<number[]>([]);
  const animsRef = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    firstRects.current = snapshot(container);
  }, [entries, selectedId]);

  // Re-snapshot AFTER the flight finishes: without this, the First-rects of
  // the second toggle were captured from the *pre-animation* (stale) layout,
  // so list→card always computed zero deltas and never animated — the bug
  // behind "rows do not fly apart into cards".
  useLayoutEffect(() => {
    if (prevMode.current === mode) return;
    const t = window.setTimeout(() => {
      const container = containerRef.current;
      if (container) firstRects.current = snapshot(container);
    }, flipDurationMs() + 40);
    return () => window.clearTimeout(t);
  }, [mode]);

  useEffect(() => {
    return () => {
      cleanupRef.current.forEach((t) => window.clearTimeout(t));
      cleanupRef.current = [];
      animsRef.current.forEach((a) => {
        try { a.cancel(); } catch { /* already finished */ }
      });
      animsRef.current = [];
    };
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (prevMode.current === mode) return;
    prevMode.current = mode;

    const first = firstRects.current;
    const tiles = Array.from(container.querySelectorAll<HTMLElement>(".tile"));
    const dur = flipDurationMs();
    const anims: Array<{ tile: HTMLElement; anim: Animation }> = [];

    // Nothing to morph (empty list, animations off) — skip entirely.
    if (!animationsEnabled() || dur <= 0) return;

    // ---- Invert: only genuinely moving tiles get animated. Compute the
    // delta for every tile, keep the movers, and cap the wave size.
    const toCard = mode === "card";

    let animatedCount = 0;
    for (const el of tiles) {
      if (animatedCount >= MAX_ANIMATED_TILES) break;
      const id = Number(el.dataset.flipId);
      const from = first.get(id);
      if (!from) continue;
      const to = el.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      const sx = (to.width || 1) !== 0 ? from.width / (to.width || 1) : 1;
      const sy = (to.height || 1) !== 0 ? from.height / (to.height || 1) : 1;
      const moving = Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01;
      if (!moving) continue;
      animatedCount += 1;

      // Overshoot only on the axis that must visually "grow", capped small.
      // Non-dominant axis eases straight to 1 so there is no wobble.
      const shx = toCard ? 1.035 : 1;
      const shy = toCard ? 1 : 1.03;
      // Compact 3-keyframe curve: morph → light directional settle → rest.
      const anim = el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, offset: 0 },
          { transform: "translate(0, 0) scale(1, 1)", offset: 0.72 },
          { transform: `translate(0, 0) scale(${shx}, ${shy})`, offset: 0.9 },
          { transform: "translate(0, 0) scale(1, 1)", offset: 1 },
        ],
        {
          duration: dur,
          easing: "cubic-bezier(0.25, 0.65, 0.35, 1)",
          fill: "none",
        }
      );
      // Skip content-visibility culling and let WebView2 composite freely.
      el.classList.add("flip-active");
      el.style.contentVisibility = "visible";
      anims.push({ tile: el, anim });
    }

    if (anims.length === 0) return;

    // ---- Stagger: short top-to-bottom delay ramp.
    anims.forEach(({ anim }, i) => {
      anim.effect?.updateTiming({ delay: Math.min(i * 6, 120) });
    });

    // ---- Hard cleanup: no inline styles or classes may survive the run.
    const total = dur + 180 /* max stagger + settle */ + 40;
    const cleanup = () => {
      anims.forEach(({ tile, anim }) => {
        try { anim.cancel(); } catch { /* already finished */ }
        tile.classList.remove("flip-active");
        tile.style.transform = "";
        tile.style.contentVisibility = "";
      });
      const idx = animsRef.current.indexOf(anims[anims.length - 1].anim);
      if (idx >= 0) animsRef.current.splice(idx, 1);
    };
    anims.forEach(({ anim }) => animsRef.current.push(anim));
    // cancel() on a finished fill:none animation is a no-op visually, so run
    // it on a timer AND on finish of the last animation, whichever first.
    anims[anims.length - 1].anim.finished.then(cleanup).catch(cleanup);
    const t = window.setTimeout(cleanup, total);
    cleanupRef.current.push(t);

    return () => {
      window.clearTimeout(t);
      cleanup();
    };
  }, [mode]);

  // Keep the snapshot fresh on resize.
  useEffect(() => {
    const onResize = () => {
      const container = containerRef.current;
      if (container) firstRects.current = snapshot(container);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    <div ref={containerRef} className={mode === "card" ? "flip-grid" : "flip-list"}>
      {entries.map((e) => (
        <Tile
          key={e.id}
          entry={e}
          mode={mode}
          selected={selectedId === e.id}
          multiMode={multiMode}
          isMultiSelected={multiSelected?.has(e.id)}
          onToggleMulti={onToggleMulti}
          onOpen={onOpen}
          onCopy={onCopy}
          onStar={onStar}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}