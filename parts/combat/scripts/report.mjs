import { MOD, setting, isActive, t } from "./state.mjs";
import { accuracySucceeded, resolveCard } from "./moves.mjs";
import { trainersInCombat, trainerActorOf, battleMode, isTrainer } from "./trainers.mjs";
import { HOST_ID } from "../../../scripts/merged/shared.mjs";

export const QUERY_REPORT = `${MOD}.report`;
const ATTRIBUTION_MS = 60_000;
const reports = new Map();
const snapshots = new Map();
let roundEndUntil = 0;

function enabled() {
  return !!setting("battleReport");
}

function isActiveGM() {
  return !!game.users.activeGM?.isSelf;
}

function emptyReport(combat) {
  return { v: 1, mode: battleMode(combat), startRound: combat.round || 1, entries: {}, kos: [], biggestHit: null, lastAttack: null };
}

function getReport(combat) {
  if (!combat) return null;
  if (!reports.has(combat.id)) {
    const stored = combat.getFlag(HOST_ID, "report");
    reports.set(combat.id, stored?.v === 1 ? foundry.utils.deepClone(stored) : emptyReport(combat));
  }
  return reports.get(combat.id);
}

const persist = foundry.utils.debounce(async combat => {
  if (!combat || !game.combats.has(combat.id) || !isActiveGM()) return;
  const r = reports.get(combat.id);
  if (r) await combat.setFlag(HOST_ID, "report", r);
}, 1500);

function combatantOfActor(actor, combat) {
  return combat.combatants.find(c => c.actor === actor || (c.actor && c.actor.uuid === actor.uuid)) ?? null;
}

function entryFor(report, actor, combat) {
  const key = actor.uuid;
  if (!report.entries[key]) {
    const c = combatantOfActor(actor, combat);
    const trainer = c && !isTrainer(c) ? trainerActorOf(c, combat) : null;
    report.entries[key] = {
      key,
      name: c?.name ?? actor.name,
      img: c?.token?.texture?.src ?? actor.img,
      kind: actor.type === "trainer" ? "trainer" : "pokemon",
      trainer: trainer?.name ?? null,
      hidden: !!c?.hidden,
      attacks: 0, hits: 0, misses: 0, crits: 0,
      dealt: 0, taken: 0, healed: 0, maxHit: 0,
      clash: 0, evade: 0, actions: 0,
      statuses: {}, moves: {}, ko: null
    };
  }
  return report.entries[key];
}

export function sendReportEvent(event) {
  if (!enabled()) return;
  const combat = game.combat;
  if (!isActive(combat)) return;
  event.combatId = combat.id;
  event.round = combat.round;
  if (isActiveGM()) return recordEvent(event);
  const gm = game.users.activeGM;
  gm?.query(QUERY_REPORT, event, { timeout: 10000 }).catch(() => {  });
}

export async function onReportQuery(event) {
  if (isActiveGM()) recordEvent(event);
  return true;
}

function recordEvent(event) {
  const combat = game.combats.get(event.combatId);
  if (!combat) return;
  const actor = fromUuidSync(event.actorUuid);
  if (!actor) return;
  const report = getReport(combat);
  const e = entryFor(report, actor, combat);

  switch (event.type) {
    case "attack":
      e.attacks += 1;
      if (event.hit) e.hits += 1; else e.misses += 1;
      if (event.move) e.moves[event.move] = (e.moves[event.move] ?? 0) + 1;
      break;
    case "damage":
      if (event.crit) e.crits += 1;
      report.lastAttack = { key: e.key, name: e.name, move: event.move ?? null, time: Date.now() };
      break;
    case "clash":
      e.clash += 1;
      break;
    case "evade":
      e.evade += 1;
      break;
  }
  persist(combat);
}

function snapshotOf(actor) {
  return {
    hp: Number(actor.system?.hp?.value ?? 0),
    ailments: new Set((actor.system?.ailments ?? []).map(a => a.type)),
    actions: Number(actor.system?.actionCount?.value ?? 0)
  };
}

function trackedActors(combat) {
  const list = combat.combatants.map(c => c.actor).filter(Boolean);
  for (const { actor } of trainersInCombat(combat)) if (!list.includes(actor)) list.push(actor);
  return list;
}

function takeSnapshots(combat) {
  for (const actor of trackedActors(combat)) snapshots.set(actor.uuid, snapshotOf(actor));
}

function onActorChanged(actor, options = {}) {
  if (!enabled() || !isActiveGM()) return;
  const combat = game.combat;
  if (!isActive(combat) || !actor) return;
  const tracked = trackedActors(combat);
  if (!tracked.some(a => a === actor || a.uuid === actor.uuid)) return;

  const before = snapshots.get(actor.uuid);
  const now = snapshotOf(actor);
  snapshots.set(actor.uuid, now);
  if (!before) return;

  const report = getReport(combat);
  const e = entryFor(report, actor, combat);
  let changed = false;

  const diff = now.hp - before.hp;
  if (options?.pkcUndo && diff > 0) {
    e.taken = Math.max(0, e.taken - diff);
    const hit = e.lastHit;
    if (hit) {
      const attacker = report.entries[hit.by];
      const back = Math.min(diff, hit.amount);
      if (attacker) attacker.dealt = Math.max(0, attacker.dealt - back);
      if (hit.wasBiggest) report.biggestHit = hit.prevBiggest ?? null;
      e.lastHit = null;
    }
    if (e.ko && now.hp > 0) {
      const i = report.kos.findLastIndex(k => k.name === e.name && k.round === e.ko.round);
      if (i >= 0) report.kos.splice(i, 1);
      e.ko = null;
    }
    changed = true;
  } else if (diff < 0) {
    const amount = -diff;
    e.taken += amount;
    changed = true;
    const last = report.lastAttack;
    const fromConditions = Date.now() < roundEndUntil;
    if (!fromConditions && last && last.key !== e.key && Date.now() - last.time < ATTRIBUTION_MS) {
      const attacker = report.entries[last.key];
      if (attacker) {
        attacker.dealt += amount;
        attacker.maxHit = Math.max(attacker.maxHit, amount);
        const prevBiggest = report.biggestHit ?? null;
        const wasBiggest = !report.biggestHit || amount > report.biggestHit.damage;
        if (wasBiggest) {
          report.biggestHit = { by: attacker.name, target: e.name, move: last.move, damage: amount, round: combat.round };
        }
        e.lastHit = { by: last.key, amount, wasBiggest, prevBiggest };
      }
    }
    if (now.hp <= 0 && before.hp > 0 && !e.ko) {
      const by = fromConditions ? null : (last && last.key !== e.key && Date.now() - last.time < ATTRIBUTION_MS ? report.entries[last.key]?.name : null);
      e.ko = { round: combat.round, by };
      report.kos.push({ name: e.name, round: combat.round, by, hidden: e.hidden });
    }
  } else if (diff > 0) {
    e.healed += diff;
    changed = true;
  }

  for (const type of now.ailments) {
    if (before.ailments.has(type) || ["fainted", "recharge"].includes(type)) continue;
    e.statuses[type] = (e.statuses[type] ?? 0) + 1;
    changed = true;
  }

  if (e.kind === "trainer" && now.actions > before.actions) {
    e.actions += now.actions - before.actions;
    changed = true;
  }

  if (changed) persist(combat);
}

export function patchReport() {
  const ItemCls = CONFIG.Item.documentClass;
  const ActorCls = CONFIG.Actor.documentClass;

  if (typeof ItemCls._onChatCardAction === "function") {
    const original = ItemCls._onChatCardAction;
    ItemCls._onChatCardAction = async function (event, ...args) {
      const button = event?.currentTarget;
      const action = button?.dataset?.action;
      if (!enabled() || !["accuracy", "damage"].includes(action) || !isActive(game.combat)) {
        return original.call(this, event, ...args);
      }
      let ctx = {};
      try { ctx = await resolveCard(this, button); } catch (e) {  }
      const lastBefore = game.messages.contents.at(-1)?.id;
      const result = await original.call(this, event, ...args);
      try {
        const msg = game.messages.contents.at(-1);
        if (ctx.actor && msg && msg.id !== lastBefore) {
          if (action === "accuracy") {
            sendReportEvent({ type: "attack", actorUuid: ctx.actor.uuid, move: ctx.item?.name ?? null, hit: accuracySucceeded(msg) });
          } else {
            sendReportEvent({ type: "damage", actorUuid: ctx.actor.uuid, move: ctx.item?.name ?? null, crit: /critical hit/i.test(msg.content ?? "") });
          }
        }
      } catch (err) {
        console.error(`${MOD} | report`, err);
      }
      return result;
    };
  }

  if (typeof ActorCls.prototype.increaseActionCount === "function") {
    const originalIncrease = ActorCls.prototype.increaseActionCount;
    ActorCls.prototype.increaseActionCount = function (...args) {
      const extra = args[0] ?? {};
      const result = originalIncrease.apply(this, args);
      try {
        if ("system.canClash" in extra || extra.system?.canClash === false) sendReportEvent({ type: "clash", actorUuid: this.uuid });
        else if ("system.canEvade" in extra || extra.system?.canEvade === false) sendReportEvent({ type: "evade", actorUuid: this.uuid });
      } catch (err) {  }
      return result;
    };
  }
}

export function registerReportHooks() {
  Hooks.on("updateActor", (actor, changes, options) => onActorChanged(actor, options));
  Hooks.on("updateToken", (token, changes, options) => { if (token.actor && !token.actorLink) onActorChanged(token.actor, options); });

  Hooks.on("combatStart", combat => {
    if (!isActiveGM() || !enabled()) return;
    reports.set(combat.id, emptyReport(combat));
    setTimeout(() => takeSnapshots(combat), 0);
  });
  Hooks.on("createCombatant", combatant => {
    const actor = combatant.actor;
    if (actor && isActiveGM()) snapshots.set(actor.uuid, snapshotOf(actor));
  });
  Hooks.on("combatRound", () => { roundEndUntil = Date.now() + 8000; });
  Hooks.on("updateCombat", (combat, changes) => {
    if (changes.flags?.[HOST_ID]?.mode && reports.has(combat.id)) reports.get(combat.id).mode = changes.flags[HOST_ID].mode;
  });

  Hooks.on("deleteCombat", combat => {
    if (!isActiveGM() || !enabled()) return;
    const report = reports.get(combat.id) ?? (combat.getFlag(HOST_ID, "report")?.v === 1 ? combat.getFlag(HOST_ID, "report") : null);
    reports.delete(combat.id);
    if (!report || combat.round < 1) return;
    const entries = Object.values(report.entries);
    if (!entries.some(e => e.attacks || e.taken || e.clash || e.evade)) return;
    publishReport(combat, report).catch(err => console.error(`${MOD} | report`, err));
  });

  Hooks.once("ready", () => {
    if (isActiveGM() && isActive(game.combat)) takeSnapshots(game.combat);
  });
}

function esc(v) {
  return Handlebars.escapeExpression(v ?? "");
}

function statusLabel(type) {
  const def = CONFIG.POKEROLE?.getAilments?.()?.[type];
  return def?.label ?? type;
}

export function highlights(report) {
  const mons = Object.values(report.entries).filter(e => e.kind === "pokemon");
  const pick = (list, fn) => list.reduce((best, e) => (fn(e) > (best ? fn(best) : 0) ? e : best), null);
  const out = [];
  const dmg = pick(mons, e => e.dealt);
  if (dmg?.dealt) out.push({ key: "MostDamage", name: dmg.name, value: dmg.dealt, hidden: dmg.hidden });
  if (report.biggestHit) out.push({ key: "BiggestHit", name: report.biggestHit.by, value: report.biggestHit.damage, move: report.biggestHit.move, target: report.biggestHit.target });
  const koCount = {};
  for (const k of report.kos) if (k.by) koCount[k.by] = (koCount[k.by] ?? 0) + 1;
  const topKo = Object.entries(koCount).sort((a, b) => b[1] - a[1])[0];
  if (topKo) out.push({ key: "MostKOs", name: topKo[0], value: topKo[1] });
  const tough = pick(mons.filter(e => !e.ko), e => e.taken);
  if (tough?.taken) out.push({ key: "Toughest", name: tough.name, value: tough.taken, hidden: tough.hidden });
  const acc = pick(mons.filter(e => e.attacks >= 3), e => e.hits / e.attacks);
  if (acc) out.push({ key: "BestAccuracy", name: acc.name, value: Math.round((acc.hits / acc.attacks) * 100) });
  const react = pick(mons, e => e.clash + e.evade);
  if (react && react.clash + react.evade > 0) out.push({ key: "MostReactions", name: react.name, value: react.clash + react.evade, hidden: react.hidden });
  return out;
}

function highlightText(h) {
  return t(`Report.Highlight.${h.key}`, { name: esc(h.name), value: h.value, move: esc(h.move ?? "–"), target: esc(h.target ?? "–") });
}

function journalHtml(combat, report) {
  const mons = Object.values(report.entries).filter(e => e.kind === "pokemon")
    .sort((a, b) => b.dealt - a.dealt || b.hits - a.hits);
  const trainers = Object.values(report.entries).filter(e => e.kind === "trainer");
  const rounds = combat.round;
  const scene = combat.scene?.name ?? "";
  const statusList = e => Object.entries(e.statuses).map(([k, n]) => `${esc(statusLabel(k))}${n > 1 ? ` ×${n}` : ""}`).join(", ") || "–";
  const topMoves = e => Object.entries(e.moves).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([m, n]) => `${esc(m)}${n > 1 ? ` ×${n}` : ""}`).join(", ") || "–";

  const rows = mons.map(e => `<tr>
    <td><strong>${esc(e.name)}</strong>${e.trainer ? `<br><small>${esc(e.trainer)}</small>` : ""}</td>
    <td>${e.attacks} <small>(${e.hits}/${e.misses})</small></td>
    <td>${e.crits}</td>
    <td>${e.dealt}</td>
    <td>${e.taken}${e.healed ? ` <small>(+${e.healed})</small>` : ""}</td>
    <td>${e.clash}/${e.evade}</td>
    <td>${statusList(e)}</td>
    <td>${e.ko ? t("Report.KoRound", { round: e.ko.round }) : "–"}</td>
    <td><small>${topMoves(e)}</small></td>
  </tr>`).join("");

  const kos = report.kos.map(k => `<li>${t(k.by ? "Report.KoLineBy" : "Report.KoLine", { name: esc(k.name), round: k.round, by: esc(k.by ?? "") })}</li>`).join("");
  const hl = highlights(report).map(h => `<li>${highlightText(h)}</li>`).join("");
  const trainerRows = trainers.map(e => `<li><strong>${esc(e.name)}</strong>: ${t("Report.TrainerActions", { n: e.actions })}</li>`).join("");

  return `
    <p><strong>${t(`Mode.${report.mode ?? "official"}`)}</strong> · ${t("Report.Rounds", { n: rounds })}${scene ? ` · ${esc(scene)}` : ""}</p>
    ${hl ? `<h2>${t("Report.Highlights")}</h2><ul>${hl}</ul>` : ""}
    ${kos ? `<h2>${t("Report.KOs")}</h2><ul>${kos}</ul>` : ""}
    <h2>${t("Report.Pokemon")}</h2>
    <table>
      <thead><tr>
        <th>${t("Report.Col.Pokemon")}</th><th>${t("Report.Col.Attacks")}</th><th>${t("Report.Col.Crits")}</th>
        <th>${t("Report.Col.Dealt")}</th><th>${t("Report.Col.Taken")}</th><th>${t("Report.Col.ClashEvade")}</th>
        <th>${t("Report.Col.Statuses")}</th><th>${t("Report.Col.KO")}</th><th>${t("Report.Col.Moves")}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${trainerRows ? `<h2>${t("Report.Trainers")}</h2><ul>${trainerRows}</ul>` : ""}
    <p><small>${t("Report.Note")}</small></p>`;
}

async function reportFolder() {
  const name = t("Report.Folder");
  return game.folders.find(f => f.type === "JournalEntry" && f.name === name)
    ?? await Folder.implementation.create({ name, type: "JournalEntry" });
}

async function publishReport(combat, report) {
  let journalUuid = null;
  if (setting("battleReportJournal")) {
    const folder = await reportFolder();
    const date = new Date().toLocaleDateString(game.i18n.lang);
    const name = `${t("Report.Title")} – ${combat.scene?.name ?? ""} ${date}`.trim();
    const ownership = { default: setting("battleReportPublic") ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER : CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE };
    const entry = await JournalEntry.implementation.create({
      name, folder: folder?.id ?? null, ownership,
      pages: [{ name: t("Report.Title"), type: "text", text: { content: journalHtml(combat, report) } }]
    });
    journalUuid = entry?.uuid ?? null;
  }

  const mons = Object.values(report.entries).filter(e => e.kind === "pokemon");
  await ChatMessage.implementation.create({
    speaker: { alias: game.i18n.localize("PKCOMBAT.Chat.Speaker") },
    content: `<p>Battle report</p>`,
    flags: { [HOST_ID]: {
      card: "report",
      mode: report.mode ?? "official",
      rounds: combat.round,
      attacks: mons.reduce((s, e) => s + e.attacks, 0),
      damage: mons.reduce((s, e) => s + e.taken, 0),
      highlights: highlights(report),
      kos: report.kos,
      journalUuid,
      journalPublic: !!setting("battleReportPublic")
    } }
  });
}

export function renderReportCard(data) {
  const isGM = game.user.isGM;
  const hl = (data.highlights ?? []).filter(h => isGM || !h.hidden).map(h => `<li>${highlightText(h)}</li>`).join("");
  const kos = (data.kos ?? []).filter(k => isGM || !k.hidden)
    .map(k => `<li>${t(k.by ? "Report.KoLineBy" : "Report.KoLine", { name: esc(k.name), round: k.round, by: esc(k.by ?? "") })}</li>`).join("");
  const link = data.journalUuid && (isGM || data.journalPublic)
    ? `<a class="content-link pkc-report-link" data-uuid="${data.journalUuid}" data-link draggable="true"><i class="fa-solid fa-book-open"></i> ${t("Report.OpenJournal")}</a>` : "";
  return `<div class="pkc-card pkc-card-report">
    <div class="pkc-card-title"><i class="fa-solid fa-trophy"></i> ${t("Report.Title")}</div>
    <div class="pkc-report-meta">${t(`Mode.${data.mode}`)} · ${t("Report.Rounds", { n: data.rounds })} · ${t("Report.Summary", { attacks: data.attacks, damage: data.damage })}</div>
    ${hl ? `<ul class="pkc-report-list">${hl}</ul>` : ""}
    ${kos ? `<div class="pkc-re-title"><i class="fa-solid fa-skull"></i> ${t("Report.KOs")}</div><ul class="pkc-report-list">${kos}</ul>` : ""}
    ${link ? `<div class="pkc-report-footer">${link}</div>` : ""}
  </div>`;
}
