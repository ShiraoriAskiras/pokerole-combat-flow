import { SOCKET } from "./constants.mjs";
import { HOST_ID, partSocket } from "../../../scripts/merged/shared.mjs";
const __socket = partSocket("vsScreen");

const INTRO_MS = 1500;
const OUTRO_MS = 500;

let current = null;

const esc = (v) => String(v ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

function safeColor(c, fallback) {
  return /^#[0-9a-f]{3,8}$/i.test(String(c ?? "")) ? c : fallback;
}

function layout(list) {
  const n = list.length;
  const front = n <= 3 ? n : Math.ceil(n / 2);
  const slot = front <= 1 ? 20 : Math.min(20, 56 / front);
  const hasTrainer = list.some((m) => m.kind !== "pokemon");
  return list.map((m, i) => {
    const back = i >= front;
    const k = back ? i - front : i;
    let h = hasTrainer && m.kind === "pokemon" ? 74 : 100;
    if (!hasTrainer && i > 0) h = 84;
    return {
      ...m,
      x: 3 + slot * ((back ? 0.9 : 0.5) + k * 0.8),
      h: back ? h * 0.72 : h,
      b: back ? 32 : 0,
      w: slot * 1.6,
      z: back ? 10 - k : 20 - k,
      back,
      i
    };
  });
}

function sideHTML(key, s) {
  const list = layout((s.images ?? []).slice(0, 7));
  const imgs = list.map((m) => `<img class="prvs-img${m.back ? " is-back" : ""}" src="${esc(m.src)}" alt=""
      style="--x:${m.x.toFixed(2)}vw; --h:${m.h.toFixed(1)}%; --b:${m.b}%; --w:${m.w.toFixed(2)}vw; --i:${m.i}; z-index:${m.z}">`).join("");
  const party = Math.max(0, Math.min(6, Number(s.party) || 0));
  const pips = party ? `<span class="prvs-pips">${"<i></i>".repeat(party)}</span>` : "";
  const longName = String(s.name ?? "").length > 16 ? " is-long" : "";
  return `
    <div class="prvs-band prvs-band--${key}">
      <div class="prvs-lines"></div>
      <div class="prvs-portraits${s.mirror ? " is-mirrored" : ""}">${imgs}</div>
      <div class="prvs-plate${longName}">
        ${s.title ? `<span class="prvs-title">${esc(s.title)}</span>` : ""}
        <span class="prvs-name">${esc(s.name)}</span>
        ${pips}
      </div>
    </div>`;
}

function preload(src) {
  if (!src) return Promise.resolve();
  return new Promise((res) => {
    const i = new Image();
    i.onload = i.onerror = () => res();
    i.src = src;
  });
}

async function startSound(payload) {
  if (!payload.sound) return null;
  try {
    const vol = Math.min(1, Math.max(0, Number(payload.volume ?? 0.8)));
    return await foundry.audio.AudioHelper.play(
      { src: payload.sound, volume: vol, loop: false, autoplay: true, channel: "interface" }, false);
  } catch (err) {
    console.warn("pokerole-vs-screen | Sound konnte nicht abgespielt werden", err);
    return null;
  }
}

export async function playVS(payload, { shared = false } = {}) {
  stopVS(true);
  if (!payload) return;

  const el = document.createElement("div");
  el.className = "prvs";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", `${payload.a?.name ?? ""} vs ${payload.b?.name ?? ""}`);
  el.style.setProperty("--prvs-a", safeColor(payload.a?.color, "#3b5bff"));
  el.style.setProperty("--prvs-b", safeColor(payload.b?.color, "#e8338f"));
  el.innerHTML = `
    <div class="prvs-stage">
      ${sideHTML("a", payload.a ?? {})}
      ${sideHTML("b", payload.b ?? {})}
      <div class="prvs-seam"></div>
      <div class="prvs-vs" aria-hidden="true"><span>V</span><span>S</span></div>
    </div>
    <div class="prvs-flash"></div>`;

  const state = { el, sound: null, timer: null, shared, leaving: false };
  current = state;

  const imgs = [...(payload.a?.images ?? []), ...(payload.b?.images ?? [])].map((m) => m.src);
  await Promise.race([Promise.all(imgs.map(preload)), new Promise((r) => setTimeout(r, 2000))]);
  if (current !== state) return;

  document.body.append(el);
  state.sound = await startSound(payload);
  requestAnimationFrame(() => el.classList.add("is-playing"));

  const hold = Math.max(1, Number(payload.duration) || 4) * 1000;
  state.timer = setTimeout(() => leave(state), INTRO_MS + hold);

  const dismiss = () => {
    if (game.user.isGM && state.shared) __socket.emit({ action: "stop" });
    leave(state);
  };
  el.addEventListener("click", dismiss);
  state.onKey = (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    dismiss();
  };
  window.addEventListener("keydown", state.onKey, { capture: true });
}

function leave(state, immediate = false) {
  if (!state || state.leaving) return;
  state.leaving = true;
  clearTimeout(state.timer);
  window.removeEventListener("keydown", state.onKey, { capture: true });

  const s = state.sound;
  if (s) {
    try {
      if (immediate || !s.fade) s.stop();
      else s.fade(0, { duration: 800 }).then(() => s.stop());
    } catch {  }
  }

  if (immediate) state.el.remove();
  else {
    state.el.classList.add("is-leaving");
    setTimeout(() => state.el.remove(), OUTRO_MS + 50);
  }
  if (current === state) current = null;
}

export function stopVS(immediate = false) {
  if (current) leave(current, immediate);
}
