import { MODULE_ID, MAX_MEMBERS, normalizeConfig } from "./constants.mjs";
import { broadcastPlay, broadcastStop } from "./net.mjs";
import { HOST_ID, partSettings } from "../../../scripts/merged/shared.mjs";
const __settings = partSettings("vsScreen");

const { ApplicationV2 } = foundry.applications.api;
const L = (k) => game.i18n.localize(`PRVS.Config.${k}`);
const esc = (v) => String(v ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

function actorImage(actor, source) {
  if (!actor) return "";
  const token = actor.prototypeToken?.texture?.src;
  const img = source === "token" ? (token || actor.img) : (actor.img || token);
  return img === CONST.DEFAULT_TOKEN ? "" : (img ?? "");
}

function joinNames(names) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
}

export async function buildPayload(rawCfg) {
  const cfg = normalizeConfig(rawCfg);
  const side = async (s) => {
    const actors = (await Promise.all(s.members.filter(Boolean).map((u) => fromUuid(u)))).filter(Boolean);
    const kind = (a) => (a.type === "pokemon" ? "pokemon" : "trainer");
    const trainers = actors.filter((a) => kind(a) === "trainer");
    const autoName = joinNames((trainers.length ? trainers : actors).map((a) => a.name));
    return {
      name: s.name?.trim() || autoName,
      title: s.title?.trim() ?? "",
      color: s.color,
      party: Number(s.party) || 0,
      mirror: !!s.mirror,
      images: actors
        .map((a) => ({ src: actorImage(a, s.imageSource), kind: kind(a) }))
        .filter((m) => m.src)
    };
  };
  return {
    a: await side(cfg.a),
    b: await side(cfg.b),
    duration: Number(cfg.duration) || 4,
    sound: cfg.sound?.trim() ?? "",
    volume: Number(cfg.volume ?? 0.8)
  };
}

export class VSScreenConfig extends ApplicationV2 {
  static #instance;

  static show() {
    if (!game.user.isGM) return ui.notifications.warn(game.i18n.localize("PRVS.Notify.GMOnly"));
    this.#instance ??= new this();
    return this.#instance.render({ force: true });
  }

  static DEFAULT_OPTIONS = {
    id: "prvs-config",
    tag: "form",
    classes: ["prvs-config"],
    window: { title: "PRVS.Config.Title", icon: "fa-solid fa-bolt-lightning", resizable: true },
    position: { width: 660, height: "auto" },
    form: { handler: VSScreenConfig.#onSubmit, submitOnChange: true, closeOnSubmit: false },
    actions: {
      preview: VSScreenConfig.#onPreview,
      play: VSScreenConfig.#onPlay,
      stop: VSScreenConfig.#onStop,
      swap: VSScreenConfig.#onSwap,
      addMember: VSScreenConfig.#onAddMember,
      removeMember: VSScreenConfig.#onRemoveMember,
      pickSound: VSScreenConfig.#onPickSound,
      savePreset: VSScreenConfig.#onSavePreset,
      loadPreset: VSScreenConfig.#onLoadPreset,
      deletePreset: VSScreenConfig.#onDeletePreset
    }
  };

  #loadConfig() {
    return normalizeConfig(__settings.get("lastConfig") ?? {});
  }

  #actorOptions(selected, preferType) {
    const groups = new Map();
    for (const a of game.actors.contents) {
      if (!groups.has(a.type)) groups.set(a.type, []);
      groups.get(a.type).push(a);
    }
    const order = [...groups.keys()].sort((x, y) => (x === preferType ? -1 : y === preferType ? 1 : x.localeCompare(y)));
    let html = `<option value="">${L("None")}</option>`;
    let found = !selected;
    for (const type of order) {
      const label = game.i18n.localize(CONFIG.Actor.typeLabels?.[type] ?? type);
      const opts = groups.get(type)
        .sort((x, y) => x.name.localeCompare(y.name))
        .map((a) => {
          const sel = a.uuid === selected;
          if (sel) found = true;
          return `<option value="${a.uuid}"${sel ? " selected" : ""}>${esc(a.name)}</option>`;
        }).join("");
      html += `<optgroup label="${esc(label)}">${opts}</optgroup>`;
    }
    if (!found) {
      const doc = fromUuidSync(selected);
      html += `<option value="${esc(selected)}" selected>${esc(doc?.name ?? selected)}</option>`;
    }
    return html;
  }

  #slot(key, index, uuid, count) {
    const doc = uuid ? fromUuidSync(uuid) : null;
    const img = doc?.img && doc.img !== CONST.DEFAULT_TOKEN ? doc.img : "";
    const remove = count > 1
      ? `<button type="button" class="prvs-remove" data-action="removeMember" data-side="${key}" data-index="${index}"
           title="${L("Remove")}" aria-label="${L("Remove")}"><i class="fa-solid fa-xmark"></i></button>`
      : "";
    return `
      <div class="prvs-slot" data-side="${key}" data-index="${index}">
        <div class="prvs-thumb${img ? "" : " is-empty"}" title="${L("DropHint")}">
          ${img ? `<img src="${esc(img)}" alt="">` : `<i class="fa-solid fa-user-plus"></i>`}
          ${remove}
        </div>
        <select name="${key}.members.${index}" data-slot aria-label="${L("Members")} ${index + 1}">
          ${this.#actorOptions(uuid, index === 0 ? "trainer" : "pokemon")}
        </select>
      </div>`;
  }

  #side(key, s) {
    const full = s.members.length >= MAX_MEMBERS;
    const addTitle = full ? game.i18n.format("PRVS.Config.MaxMembers", { max: MAX_MEMBERS }) : L("Add");
    return `
      <fieldset class="prvs-side prvs-side--${key}" style="--side:${esc(s.color)}">
        <legend>${L(key === "a" ? "SideA" : "SideB")}</legend>
        <div class="prvs-members-head">
          <span>${L("Members")}</span><span>${s.members.length} / ${MAX_MEMBERS}</span>
        </div>
        <div class="prvs-slots">
          ${s.members.map((m, i) => this.#slot(key, i, m, s.members.length)).join("")}
          <button type="button" class="prvs-add" data-action="addMember" data-side="${key}"
            title="${addTitle}" aria-label="${addTitle}" ${full ? "disabled" : ""}>
            <i class="fa-solid fa-plus"></i>
          </button>
        </div>
        <label>${L("Subtitle")}
          <input type="text" name="${key}.title" value="${esc(s.title)}" placeholder="${L("SubtitlePlaceholder")}">
        </label>
        <label>${L("Name")}
          <input type="text" name="${key}.name" value="${esc(s.name)}" placeholder="${L("NamePlaceholder")}">
        </label>
        <div class="prvs-row">
          <label>${L("Color")}
            <input type="color" name="${key}.color" value="${esc(s.color)}">
          </label>
          <label title="${L("PartyHint")}">${L("Party")}
            <input type="number" name="${key}.party" value="${Number(s.party) || 0}" min="0" max="6" step="1">
          </label>
          <label>${L("ImageSource")}
            <select name="${key}.imageSource">
              <option value="portrait"${s.imageSource === "portrait" ? " selected" : ""}>${L("Portrait")}</option>
              <option value="token"${s.imageSource === "token" ? " selected" : ""}>${L("Token")}</option>
            </select>
          </label>
        </div>
        <label class="prvs-check">
          <input type="checkbox" name="${key}.mirror"${s.mirror ? " checked" : ""}> ${L("Mirror")}
        </label>
      </fieldset>`;
  }

  async _renderHTML() {
    const c = this.#loadConfig();
    const presets = Object.keys(__settings.get("presets")).sort((x, y) => x.localeCompare(y));
    return `
      <div class="prvs-sides">
        ${this.#side("a", c.a)}
        <button type="button" class="prvs-swap" data-action="swap" title="${L("Swap")}" aria-label="${L("Swap")}">
          <i class="fa-solid fa-right-left fa-rotate-90"></i>
        </button>
        ${this.#side("b", c.b)}
      </div>

      <fieldset class="prvs-common">
        <div class="prvs-row">
          <label>${L("Duration")}
            <input type="number" name="duration" value="${Number(c.duration) || 4}" min="1" max="60" step="0.5">
          </label>
          <label>${L("Volume")}
            <input type="range" name="volume" value="${Number(c.volume ?? 0.8)}" min="0" max="1" step="0.05">
          </label>
        </div>
        <label>${L("Sound")}
          <span class="prvs-file">
            <input type="text" name="sound" value="${esc(c.sound)}" placeholder="${L("SoundPlaceholder")}">
            <button type="button" data-action="pickSound" title="${L("Browse")}" aria-label="${L("Browse")}"><i class="fa-solid fa-file-audio"></i></button>
          </span>
        </label>
      </fieldset>

      <fieldset class="prvs-presets">
        <legend>${L("Presets")}</legend>
        <div class="prvs-row">
          <select name="presetSelect" ${presets.length ? "" : "disabled"}>
            ${presets.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("")}
          </select>
          <button type="button" data-action="loadPreset" ${presets.length ? "" : "disabled"}>${L("PresetLoad")}</button>
          <button type="button" data-action="deletePreset" ${presets.length ? "" : "disabled"}>${L("PresetDelete")}</button>
        </div>
        <div class="prvs-row">
          <input type="text" name="presetName" value="${esc(c.presetName)}" placeholder="${L("PresetNew")}">
          <button type="button" data-action="savePreset">${L("PresetSave")}</button>
        </div>
      </fieldset>

      <footer class="prvs-footer">
        <button type="button" data-action="preview"><i class="fa-solid fa-eye"></i> ${L("Preview")}</button>
        <button type="button" data-action="stop"><i class="fa-solid fa-stop"></i> ${L("Stop")}</button>
        <button type="button" data-action="play" class="prvs-primary"><i class="fa-solid fa-bolt-lightning"></i> ${L("Play")}</button>
      </footer>`;
  }

  _replaceHTML(result, content) {
    content.innerHTML = result;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    for (const slot of this.element.querySelectorAll(".prvs-slot, .prvs-add")) {
      slot.addEventListener("dragover", (ev) => { ev.preventDefault(); slot.classList.add("is-over"); });
      slot.addEventListener("dragleave", () => slot.classList.remove("is-over"));
      slot.addEventListener("drop", (ev) => this.#onDrop(ev, slot));
    }
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const t = event.target;
    if (t?.matches?.("select[data-slot]")) this.#updateThumb(t);
    if (t?.name?.endsWith(".color")) t.closest(".prvs-side")?.style.setProperty("--side", t.value);
  }

  #updateThumb(select) {
    const thumb = select.closest(".prvs-slot")?.querySelector(".prvs-thumb");
    if (!thumb) return;
    const doc = select.value ? fromUuidSync(select.value) : null;
    const img = doc?.img && doc.img !== CONST.DEFAULT_TOKEN ? doc.img : "";
    thumb.classList.toggle("is-empty", !img);
    thumb.innerHTML = img ? `<img src="${esc(img)}" alt="">` : `<i class="fa-solid fa-user-plus"></i>`;
  }

  async #onDrop(event, slot) {
    event.preventDefault();
    slot.classList.remove("is-over");
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (data?.type !== "Actor" || !data.uuid) return ui.notifications.warn(game.i18n.localize("PRVS.Notify.NotActor"));
    const actor = await fromUuid(data.uuid);
    if (!actor) return;

    if (slot.classList.contains("prvs-add")) {
      const cfg = this.#readForm();
      const members = cfg[slot.dataset.side].members;
      const empty = members.indexOf("");
      if (empty >= 0) members[empty] = actor.uuid;
      else if (members.length < MAX_MEMBERS) members.push(actor.uuid);
      else return ui.notifications.warn(game.i18n.format("PRVS.Config.MaxMembers", { max: MAX_MEMBERS }));
      await __settings.set("lastConfig", cfg);
      return this.render();
    }

    const select = slot.querySelector("select");
    if (![...select.options].some((o) => o.value === actor.uuid)) {
      select.add(new Option(actor.name, actor.uuid));
    }
    select.value = actor.uuid;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  #readForm() {
    const fd = new foundry.applications.ux.FormDataExtended(this.element).object;
    delete fd.presetSelect;
    return normalizeConfig(foundry.utils.expandObject(fd));
  }

  static async #onSubmit() {
    await __settings.set("lastConfig", this.#readForm());
  }

  async #payloadOrWarn() {
    const cfg = this.#readForm();
    await __settings.set("lastConfig", cfg);
    const payload = await buildPayload(cfg);
    const empty = (s) => !s.name && !s.images.length;
    if (empty(payload.a) && empty(payload.b)) {
      ui.notifications.warn(game.i18n.localize("PRVS.Notify.Empty"));
      return null;
    }
    return payload;
  }

  static async #onPreview() {
    const p = await this.#payloadOrWarn();
    if (p) broadcastPlay(p, { broadcast: false });
  }

  static async #onPlay() {
    const p = await this.#payloadOrWarn();
    if (p) broadcastPlay(p, { broadcast: true });
  }

  static #onStop() {
    broadcastStop();
  }

  static async #onSwap() {
    const cfg = this.#readForm();
    [cfg.a, cfg.b] = [cfg.b, cfg.a];
    await __settings.set("lastConfig", cfg);
    this.render();
  }

  static async #onAddMember(event, target) {
    const cfg = this.#readForm();
    const members = cfg[target.dataset.side].members;
    if (members.length >= MAX_MEMBERS) return;
    members.push("");
    await __settings.set("lastConfig", cfg);
    this.render();
  }

  static async #onRemoveMember(event, target) {
    const cfg = this.#readForm();
    const members = cfg[target.dataset.side].members;
    members.splice(Number(target.dataset.index), 1);
    if (!members.length) members.push("");
    await __settings.set("lastConfig", cfg);
    this.render();
  }

  static #onPickSound() {
    const input = this.element.querySelector('input[name="sound"]');
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "audio",
      current: input.value,
      callback: (path) => {
        input.value = path;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }).render({ force: true });
  }

  static async #onSavePreset() {
    const cfg = this.#readForm();
    const name = cfg.presetName?.trim();
    if (!name) return ui.notifications.warn(game.i18n.localize("PRVS.Notify.PresetNameMissing"));
    const presets = foundry.utils.deepClone(__settings.get("presets"));
    const { presetName, ...rest } = cfg;
    presets[name] = rest;
    await __settings.set("presets", presets);
    await __settings.set("lastConfig", cfg);
    ui.notifications.info(game.i18n.format("PRVS.Notify.PresetSaved", { name }));
    this.render();
  }

  static async #onLoadPreset() {
    const name = this.element.querySelector('select[name="presetSelect"]')?.value;
    const preset = __settings.get("presets")[name];
    if (!preset) return;
    const cfg = normalizeConfig(preset);
    cfg.presetName = name;
    await __settings.set("lastConfig", cfg);
    this.render();
  }

  static async #onDeletePreset() {
    const name = this.element.querySelector('select[name="presetSelect"]')?.value;
    const presets = foundry.utils.deepClone(__settings.get("presets"));
    if (!(name in presets)) return;
    delete presets[name];
    await __settings.set("presets", presets);
    this.render();
  }
}
