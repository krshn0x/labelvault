import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleX, Pencil, RotateCcw, ScanLine, Shuffle } from "lucide-react";

// Public fixture. The demo uses the same version prefix and answer fields as /api/vault.
// Neither the salt nor the campaign is taken from a real user's submission.
const salt = "d40dc7f714537b5ff49887cc550cf8b4b5e3db79b5e747b5f69686ccf5f8371f";
const expected = "4c63e2ba8710a0ed743d309f9d1d0bffa0c65581640c643fccb4a6a4bffc4338";
async function fingerprint(body: string) {
  const draft = { kind: "answer", campaign: "11111111111111111111111111111111", taskIndex: 0, body };
  const data = new TextEncoder().encode(`labelvault-v1:${salt}:${JSON.stringify(draft)}`);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
}

// Generate an original loop pattern. The ridges carry the digits of the sample hash.
function makePrint() {
  const points = [];
  let seed = 157;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let ridge = 0; ridge < 25; ridge++) {
    const r = 5 + ridge * 9.3;
    const arc = Math.PI * r;
    let gap = 0;
    for (let i = -266; i < arc + 266; i += 2.9) {
      const theta = Math.max(0, Math.min(Math.PI, i / r));
      const depth = Math.max(-i, i - arc, 0);
      let x = -r * Math.cos(theta);
      const y = depth - r * Math.sin(theta) - 25;
      // Curl the two sides together below the core and open them into a fan.
      const bend = Math.min(1, depth / 225);
      x += 17 * Math.sin((y + 55) / 95) - 103 * bend * bend + r * bend * bend * .73;
      x += 3 * Math.sin(y / 26 + x / 42) + 1.5 * Math.cos(x / 24 - y / 13);
      const edge = Math.hypot(x / 173, y / 207);
      if (edge > 1.05 || gap-- > 0) continue;
      if (random() < .009) gap = 2 + random() * 5;
      const drift = random() ** 15;
      const spread = drift * 54 + Math.max(0, edge - .93) * 175;
      const a = random() * 6.28;
      const px = x * .95 - y * .31;
      const py = x * .31 + y * .95;
      // Keep the same particles through a scan. The outer ones settle into rings,
      // while the core can form either a check or a cross.
      const ring = random() < .69;
      const angle = random() * 2 * Math.PI;
      const radius = 141 + Math.floor(random() * 6) * 9 + random() * 2;
      const u = random();
      const offset = random() * 22 - 11;
      const rx = Math.cos(angle) * radius, ry = Math.sin(angle) * radius;
      const cross = (u - .5) * 135;
      const band = Math.max(0, Math.min(14.99, (py + 240) / 32));
      const k = Math.floor(band);
      points.push({ k, weight: .5 - .5 * Math.cos((band - k) * Math.PI),
        x: px + 310, y: py + 240, dx: Math.cos(a) * spread, dy: Math.sin(a) * spread,
        tx: ring ? rx : (u * 190 - 90) + offset,
        ty: ring ? ry : 55 - Math.abs(u * 190 - 63) + offset * (u < .33 ? -1 : 1),
        fx: ring ? rx : cross + offset,
        fy: ring ? ry : (cross - offset) * (random() < .5 ? -1 : 1),
        phase: random() * 6.28, fade: Math.min(1, (1.05 - edge) * 9) * (1 - drift * .6),
        size: 1.05 + random() * 1.65, glyph: random() < .21 || drift > .3 });
    }
  }
  return points;
}

function animatePrint(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const points = makePrint();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const palette = ["#6456ec", "#8070ff", "#ab8cff", "#d3bdff", "#f2eaff"];
  const ink = ["#4432be", "#553acf", "#7149e9", "#7353ee", "#4d35c6"];
  const verified = ["#337eab", "#43b4c2", "#69d9cb", "#93f6dd", "#e0fff5"];
  const changed = ["#a74d99", "#de65a0", "#fc86ab", "#ffb7c2", "#ffede8"];
  const button = canvas.parentElement!;
  // Each four-digit slice bends one band of the print. Interpolate between bands
  // and between edits so the ridges stay continuous as the answer changes.
  const offsets = new Float32Array(16);
  const bends = new Float32Array(16);
  function shape(digest: string) {
    for (let i = 0; i < bends.length; i++) {
      const value = parseInt(digest.slice(i * 4, i * 4 + 4), 16);
      bends[i] = digest === expected ? 0 : (value / 65535 - .5) * 68;
    }
  }
  const target = { x: 310, y: 240, strength: 0 };
  let x = 310, y = 240, strength = 0, frame = 0, last = 0, visible = false;
  let pass = 0, fail = 0;
  const move = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    target.x = (event.clientX - box.left) * 620 / box.width;
    target.y = (event.clientY - box.top) * 480 / box.height;
    target.strength = reduced.matches ? 0 : 1;
  };
  const leave = () => { target.strength = 0; };
  function draw(now: number) {
    if (!ctx) return;
    const t = reduced.matches ? 0 : now / 1000;
    const dark = document.documentElement.classList.contains("dark");
    const digits = canvas.dataset.hash || expected;
    const hash = canvas.dataset.verified ? digits : undefined;
    const valid = hash === expected;
    const speed = reduced.matches ? 1 : 1 - Math.exp(-Math.min(now - last, 60) / 165);
    pass += (Number(valid) - pass) * speed;
    fail += (Number(!!hash && !valid) - fail) * speed;
    const print = 1 - pass - fail;
    const colors = hash && print < .6 ? (valid ? verified : changed) : dark ? palette : ink;
    x += (target.x - x) * .19;
    y += (target.y - y) * .19;
    strength += (target.strength - strength) * .16;
    const scan = (240 + 136 * Math.sin(t * .75)) * (1 - strength) + y * strength;
    ctx.clearRect(0, 0, 620, 480);
    ctx.font = '7px "Geist Mono", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < offsets.length; i++) offsets[i] += (bends[i] - offsets[i]) * speed;
    for (let j = 0; j < points.length; j++) {
      const p = points[j];
      const bend = offsets[p.k] + (offsets[p.k + 1] - offsets[p.k]) * p.weight;
      const ox = (p.x + bend) * print + (310 + p.tx) * pass + (310 + p.fx) * fail;
      const oy = p.y * print + (240 + p.ty) * pass + (240 + p.fy) * fail;
      const distance = strength > .01 ? Math.hypot(ox - x, oy - y) : 200;
      const focus = strength * Math.max(0, 1 - distance / 105);
      const wave = Math.sin(p.phase + t * 1.3);
      const drift = (1 - focus) * (1.25 + wave * .45);
      const px = ox + p.dx * drift + (ox - x) * focus * .26;
      const py = oy + p.dy * drift + (oy - y) * focus * .26 + 2 * Math.sin(t + p.x * .02);
      const light = Math.max(0, 1 - Math.abs(py - scan) / 64);
      const shade = .49 + .26 * Math.sin(px * .018 + py * .01 + t * .8) + .17 * wave;
      ctx.globalAlpha = p.fade * Math.min(1, .66 + shade * .46 + light * .6 + focus);
      ctx.fillStyle = colors[Math.min(4, Math.floor(4 * (shade + light * .65 + focus)))];
      if (p.glyph) ctx.fillText(digits[j % digits.length], px, py);
      else {
        const size = p.size + light * .65;
        ctx.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
    ctx.globalAlpha = 1;
    if (print < .01) return;
    ctx.globalAlpha = print;
    const trail = ctx.createLinearGradient(64, scan, 556, scan);
    trail.addColorStop(0, "transparent");
    trail.addColorStop(.5, dark ? "#ede4ff" : "#5933cd");
    trail.addColorStop(1, "transparent");
    ctx.fillStyle = trail;
    ctx.shadowColor = "#9e7aff";
    ctx.shadowBlur = 12;
    ctx.fillRect(64, scan, 492, 1.5);
    ctx.shadowBlur = 0;
    // Reveal the full digest through a lens that tracks the pointer.
    if (strength > .01 && canvas.dataset.hash) {
      ctx.save();
      ctx.globalAlpha = strength * print;
      ctx.translate(Math.max(108, Math.min(512, x)), Math.max(108, Math.min(372, y)));
      ctx.scale(.86 + .14 * strength, .86 + .14 * strength);
      ctx.beginPath();
      ctx.arc(0, 0, 103, 0, Math.PI * 2);
      ctx.fillStyle = dark ? "#0b0925f5" : "#f8f7fff7";
      ctx.fill();
      ctx.strokeStyle = dark ? "#b9a9ff" : "#694ae2";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '15px "Geist Mono", monospace';
      for (let i = 0; i < 64; i++) {
        ctx.fillStyle = colors[Math.floor(i / 8) === Math.floor(y / 60) ? 4 : 2];
        ctx.fillText(digits[i], (i % 8 - 3.5) * 16, (Math.floor(i / 8) - 3.5) * 17);
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  const tick = (now: number) => {
    if (now - last >= 32) { draw(now); last = now; }
    frame = requestAnimationFrame(tick);
  };
  function update() {
    cancelAnimationFrame(frame);
    if (!visible || document.hidden) return;
    if (reduced.matches) strength = target.strength = 0;
    shape(canvas.dataset.hash || expected);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.floor(620 * scale) || canvas.height !== Math.floor(480 * scale)) {
      canvas.width = 620 * scale;
      canvas.height = 480 * scale;
    }
    ctx!.setTransform(scale, 0, 0, scale, 0, 0);
    draw(performance.now());
    if (!reduced.matches) frame = requestAnimationFrame(tick);
  }
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update(); });
  observer.observe(canvas);
  const changes = new MutationObserver(update);
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  changes.observe(canvas, { attributes: true, attributeFilter: ["data-hash", "data-verified"] });
  reduced.addEventListener("change", update);
  document.addEventListener("visibilitychange", update);
  button.addEventListener("pointermove", move);
  button.addEventListener("pointerleave", leave);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    changes.disconnect();
    reduced.removeEventListener("change", update);
    document.removeEventListener("visibilitychange", update);
    button.removeEventListener("pointermove", move);
    button.removeEventListener("pointerleave", leave);
  };
}

const original = "Positive";

export function AnswerPrint({ review }: { review: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [answer, setAnswer] = useState(original);
  const [digest, setDigest] = useState<{ body: string; hash: string }>();
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState(false);
  const body = answer.trim();
  const hash = digest?.body === body ? digest.hash : undefined;
  const match = hash === expected;

  useEffect(() => { if (canvas.current) return animatePrint(canvas.current); }, []);
  useEffect(() => {
    if (!body) return;
    let active = true;
    fingerprint(body).then(
      hash => { if (active) setDigest({ body, hash }); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [body]);

  function edit(value: string) {
    setVerified(false);
    setError(false);
    setAnswer(value);
  }

  function advance() {
    if (verified) edit(match ? "Negative" : original);
    else if (hash) setVerified(true);
  }

  const action = verified ? match ? "Change label" : "Reset" : "Verify sample";
  return <form className="lv-print" aria-label="Sample label verification"
    data-result={verified ? match ? "pass" : "fail" : undefined}
    onSubmit={event => { event.preventDefault(); advance(); }}>
    <button className="lv-print-surface" type="button" onClick={advance} disabled={!hash}
      aria-label={verified ? action : "Verify sample label"}>
      <canvas ref={canvas} data-hash={hash} data-verified={verified || undefined} aria-hidden="true" />
    </button>
    <div className="lv-print-caption" aria-live="polite">
      {error ? "Open over HTTPS to verify the sample." : verified ? <>
        {match ? <CircleCheck size={16} /> : <CircleX size={16} />}
        {match ? "Matches the saved label" : "Mismatch · Saved label was “Positive”"}
      </> : <q>{review}</q>}
    </div>
    <div className="lv-print-controls">
      <label>
        <Pencil size={14} aria-hidden="true" />
        <input aria-label="Edit sample sentiment label" autoComplete="off" maxLength={48}
          placeholder="Your label" value={answer} onFocus={event => event.target.select()}
          onChange={event => edit(event.target.value)} />
      </label>
      <button type="submit" disabled={!hash}>
        {verified ? match ? <Shuffle size={15} /> : <RotateCcw size={15} /> : <ScanLine size={16} />}
        {action}
      </button>
    </div>
  </form>;
}
