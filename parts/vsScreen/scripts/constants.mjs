import { HOST_ID } from "../../../scripts/merged/shared.mjs";
export const MODULE_ID = "pokerole-vs-screen";
export const SOCKET = `module.${HOST_ID}`;
export const MAX_MEMBERS = 7;

export function defaultSide(color) {
  return {
    members: [""], name: "", title: "",
    color, party: 0, imageSource: "portrait", mirror: false
  };
}

export function defaultConfig() {
  return {
    a: defaultSide("#3b5bff"),
    b: defaultSide("#e8338f"),
    duration: 4,
    sound: "",
    volume: 0.8,
    presetName: ""
  };
}

function normalizeSide(raw, fallback) {
  const s = { ...fallback, ...(raw ?? {}) };
  let members = s.members;
  if (members && !Array.isArray(members)) {
    members = Object.entries(members).sort((x, y) => Number(x[0]) - Number(y[0])).map((e) => e[1]);
  }
  if (!Array.isArray(members)) members = [];
  if ("actor" in s || "pokemon" in s) {
    if (!members.some(Boolean)) members = [s.actor, s.pokemon].filter(Boolean);
    delete s.actor;
    delete s.pokemon;
  }
  members = members.map((m) => m ?? "").slice(0, MAX_MEMBERS);
  if (!members.length) members = [""];
  s.members = members;
  return s;
}

export function normalizeConfig(raw = {}) {
  const d = defaultConfig();
  return {
    ...d,
    ...raw,
    a: normalizeSide(raw.a, d.a),
    b: normalizeSide(raw.b, d.b)
  };
}
