import { MOD, setting, t } from "./state.mjs";

let REFERENCE = null;

async function loadReference() {
  if (REFERENCE) return REFERENCE;
  try {
    const mod = await import("/systems/pokerole/module/helpers/maneuvers.mjs");
    REFERENCE = Array.isArray(mod.MANEUVER_MOVES) ? mod.MANEUVER_MOVES : [];
  } catch (err) {
    console.warn(`${MOD} | could not load the system's maneuver list`, err);
    REFERENCE = [];
  }
  return REFERENCE;
}

const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();

function namesOf(data) {
  const flags = data.flags ?? {};
  return [data.name, flags.babele?.originalName, flags.babele?.name].filter(Boolean).map(norm);
}

function matchManeuver(data) {
  if (!REFERENCE?.length || data?.type !== "move") return null;
  const id = data._id ?? null;
  const source = data._stats?.compendiumSource ?? data.flags?.core?.sourceId ?? "";
  const names = namesOf(data);
  return REFERENCE.find(ref =>
    (id && id === ref._id)
    || (source && source.endsWith(ref._id))
    || names.includes(norm(ref.name))
  ) ?? null;
}

export function registerManeuverHooks() {
  Hooks.once("ready", () => loadReference());
  Hooks.on("preCreateItem", (item, data) => {
    if (!setting("autoManeuver") || item.type !== "move") return;
    const actor = item.parent;
    if (!actor || !["pokemon", "trainer"].includes(actor.type)) return;
    if (data.system?.attributes?.maneuver || item.system?.attributes?.maneuver) return;
    if (!matchManeuver(item.toObject())) return;
    item.updateSource({ "system.attributes.maneuver": true, "system.learned": false });
  });
}

function analyse(actor) {
  const moves = actor.items.filter(i => i.type === "move");
  const toFlag = moves.filter(i => !i.system?.attributes?.maneuver && matchManeuver(i.toObject()));
  const missing = REFERENCE.filter(ref => !moves.some(i => {
    const data = i.toObject();
    return i.id === ref._id || namesOf(data).includes(norm(ref.name)) || (matchManeuver(data)?._id === ref._id);
  }));
  return { actor, toFlag, missing };
}

export async function repairManeuvers() {
  if (!game.user.isGM) return ui.notifications.warn(t("Maneuvers.GMOnly"));
  await loadReference();
  if (!REFERENCE.length) return ui.notifications.error(t("Maneuvers.NoReference"));

  const actors = game.actors.filter(a => ["pokemon", "trainer"].includes(a.type));
  const results = actors.map(analyse).filter(r => r.toFlag.length || r.missing.length)
    .sort((a, b) => a.actor.name.localeCompare(b.actor.name));
  if (!results.length) return ui.notifications.info(t("Maneuvers.AllGood"));

  const esc = s => Handlebars.escapeExpression(String(s ?? ""));
  const rows = results.map((r, i) => `<tr>
      <td><input type="checkbox" name="a${i}" checked></td>
      <td><img src="${esc(r.actor.img)}" width="28" height="28" style="border:none;object-fit:contain"></td>
      <td><strong>${esc(r.actor.name)}</strong></td>
      <td>${r.toFlag.length ? `<span data-tooltip="${esc(r.toFlag.map(m => m.name).join(", "))}">${r.toFlag.length}</span>` : "–"}</td>
      <td>${r.missing.length ? `<span data-tooltip="${esc(r.missing.map(m => m.name).join(", "))}">${r.missing.length}</span>` : "–"}</td>
    </tr>`).join("");
  const content = `
    <p>${t("Maneuvers.Intro", { count: results.length })}</p>
    <div class="form-group"><label>${t("Maneuvers.OptFlag")}</label><input type="checkbox" name="doFlag" checked></div>
    <div class="form-group"><label>${t("Maneuvers.OptAdd")}</label><input type="checkbox" name="doAdd" checked></div>
    <div style="max-height:50vh;overflow-y:auto">
      <table style="width:100%">
        <thead><tr><th></th><th></th><th>${t("Maneuvers.ColActor")}</th><th>${t("Maneuvers.ColFlag")}</th><th>${t("Maneuvers.ColAdd")}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="hint">${t("Maneuvers.Hint")}</p>`;

  const data = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Maneuvers.Title"), resizable: true },
    position: { width: 560 },
    content,
    buttons: [
      { action: "ok", label: t("Maneuvers.Apply"), icon: "fa-solid fa-wrench", default: true,
        callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
      { action: "cancel", label: t("Maneuvers.Cancel"), callback: () => null }
    ],
    rejectClose: false
  });
  if (!data) return;

  let flagged = 0, added = 0;
  for (const [i, r] of results.entries()) {
    if (!data[`a${i}`]) continue;
    if (data.doFlag && r.toFlag.length) {
      await r.actor.updateEmbeddedDocuments("Item", r.toFlag.map(m => ({ _id: m.id, "system.attributes.maneuver": true, "system.learned": false })));
      flagged += r.toFlag.length;
    }
    if (data.doAdd && r.missing.length) {
      const existingIds = new Set(r.actor.items.map(it => it.id));
      const canKeep = r.missing.every(m => !existingIds.has(m._id));
      await r.actor.createEmbeddedDocuments("Item", foundry.utils.deepClone(r.missing), { keepId: canKeep });
      added += r.missing.length;
    }
  }
  ui.notifications.info(t("Maneuvers.Done", { flagged, added }));
}

export async function maneuverIssues(actors) {
  await loadReference();
  if (!REFERENCE.length) return [];
  return actors.filter(a => a && ["pokemon", "trainer"].includes(a.type))
    .map(analyse).filter(r => r.toFlag.length || r.missing.length);
}

export async function fixManeuvers(results) {
  for (const r of results) {
    if (r.toFlag.length) {
      await r.actor.updateEmbeddedDocuments("Item", r.toFlag.map(m => ({ _id: m.id, "system.attributes.maneuver": true, "system.learned": false })));
    }
    if (r.missing.length) {
      const existingIds = new Set(r.actor.items.map(it => it.id));
      const canKeep = r.missing.every(m => !existingIds.has(m._id));
      await r.actor.createEmbeddedDocuments("Item", foundry.utils.deepClone(r.missing), { keepId: canKeep });
    }
  }
}
