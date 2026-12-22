// PF2e 8 still uses ApplicationV1. Keep its jQuery wrapper, form and listeners
// alive by moving the original frame between documents.
const sessions = new Map();
const buttonClass = "pf2e-toggle-window";
const frameClass = "pf2e-sheet-window";

Hooks.on("init", () => {
  game.settings.register("pf2e-character-sheet-pop-out", "receiver", {
    name: "PF2eSheetWindow.Receiver",
    hint: "PF2eSheetWindow.ReceiverHint",
    scope: "client", config: true, type: String, default: ""
  });
});

// Foundry calls hooks for each base class in the V1 inheritance chain.
for (const name of ["ActorSheetPF2e", "ItemSheetPF2e"]) {
  Hooks.on(`get${name}HeaderButtons`, addButton);
  Hooks.on(`render${name}`, onRender);
  Hooks.on(`close${name}`, onClose);
}

// PF2e constructs these V1 dialogs asynchronously. Match a recent sheet
// interaction and the rolling actor, never just the currently focused window.
const rolls = new WeakMap();
let source;
function clearSource() { source = undefined; }
document.addEventListener("click", clearSource, true);

for (const name of ["CheckModifiersDialog", "DamageModifierDialog"]) {
  Hooks.on(`render${name}`, showModifiers);
  Hooks.on(`close${name}`, app => {
    const session = rolls.get(app);
    if (!session) return;
    rolls.delete(app);
    session.dialogs.delete(app);
    // Keep the element available for Foundry's own close animation and cleanup.
    app.element[0]?.remove();
  });
}

function showModifiers(app) {
  if (rolls.has(app) || !source || performance.now() - source.time > 3000) return;
  const { sheet, session } = source;
  if (sessions.get(sheet) !== session || session.win.closed) return;
  const context = app.context;
  const actor = context?.self?.actor ?? context?.actor ??
    (context?.target?.self ? context.target.actor : context?.origin?.actor);
  const owner = sheet.actor ?? sheet.item?.actor;
  if (!actor || !owner || (actor !== owner && (!actor.uuid || actor.uuid !== owner.uuid))) return;
  const dialog = app.element[0];
  if (!dialog?.isConnected) return;
  clearSource();
  rolls.set(app, session);
  session.dialogs.add(app);
  foundry.applications.detached.adoptNodes(session.layer, dialog);
  session.win.focus();
  dialog.querySelector("button[type=submit]")?.focus({ preventScroll: true });
}

function attachRollLayer(sheet, session) {
  const { frame, win, events } = session;
  const layer = session.layer = win.document.createElement("div");
  layer.className = "pf2e-roll-layer";
  session.dialogs = new Set();
  win.document.body.append(layer);
  frame.addEventListener("click", event => {
    if (event.target.closest(".window-header")) return;
    source = { sheet, session, time: performance.now() };
  }, { capture: true, signal: events.signal });
  layer.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    Array.from(session.dialogs).at(-1)?.close();
  }, { capture: true, signal: events.signal });
  events.signal.addEventListener("abort", () => {
    if (source?.session === session) clearSource();
    for (const app of session.dialogs) {
      rolls.delete(app);
      const dialog = app.element[0];
      if (dialog) foundry.applications.detached.adoptNodes(document.body, dialog);
    }
    layer.remove();
  }, { once: true });
}

function addButton(sheet, buttons) {
  // The compact attack panel also inherits from CharacterSheetPF2e.
  if (sheet.constructor.name === "AttackPopout" || buttons.some(button => button.class === buttonClass)) return;
  buttons.unshift({
    class: buttonClass,
    label: "PF2eSheetWindow.Open",
    icon: "fa-solid fa-up-right-from-square",
    onclick: () => toggle(sheet)
  });
}

function onRender(sheet) {
  const session = sessions.get(sheet);
  if (session?.win && !session.win.closed) session.win.document.title = sheet.title;
  const trigger = sheet.element[0]?.querySelector(`.window-header .${buttonClass}`);
  if (trigger && !trigger.hasAttribute("tabindex")) {
    trigger.tabIndex = 0;
    trigger.setAttribute("role", "button");
    trigger.addEventListener("keydown", event => {
      if (!["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      trigger.click();
    });
  }
}

function onClose(sheet) {
  if (menu?.sheet === sheet) closeMenu();
  restore(sheet);
}

function updateButton(frame, detached) {
  const button = frame.querySelector(`.window-header .${buttonClass}`);
  if (!button) return;
  const icon = document.createElement("i");
  icon.className = detached ? "fa-solid fa-right-to-bracket" : "fa-solid fa-up-right-from-square";
  button.replaceChildren(icon, game.i18n.localize(detached ? "PF2eSheetWindow.Return" : "PF2eSheetWindow.Open"));
}

let menu;
const label = key => game.i18n.localize(`PF2eSheetWindow.${key}`);

function closeMenu() {
  if (!menu) return;
  menu.events.abort();
  menu.trigger.setAttribute("aria-expanded", "false");
  menu.panel.remove();
  menu = null;
}

function toggle(sheet) {
  const current = sessions.get(sheet);
  if (current) {
    if (current.win) restore(sheet);
    return;
  }
  const same = menu?.sheet === sheet;
  closeMenu();
  if (same) return;

  const trigger = sheet.element[0].querySelector(`.window-header .${buttonClass}`);
  const panel = document.createElement("div");
  panel.className = "pf2e-window-choices";
  panel.popover = "manual";
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", label("Open"));
  const events = new AbortController();
  menu = { sheet, trigger, panel, events };
  trigger.setAttribute("aria-expanded", "true");

  function choice(key, icon, floating, tablet = false) {
    const button = document.createElement("button");
    button.type = "button";
    const glyph = document.createElement("i");
    glyph.className = `fa-solid fa-${icon}`;
    button.append(glyph, label(key));
    if (floating && !window.documentPictureInPicture?.requestWindow) {
      button.disabled = true;
      button.title = label("Unsupported");
    }
    if (tablet && !window.RTCPeerConnection) {
      button.disabled = true;
      button.title = label("TabletUnsupported");
    }
    button.addEventListener("click", () => {
      closeMenu();
      openSheet(sheet, floating, tablet);
    });
    panel.append(button);
  }
  choice("Normal", "up-right-from-square", false);
  choice("Floating", "window-restore", true);
  choice("Tablet", "tablet-screen-button", false, true);
  document.body.append(panel);
  panel.showPopover();
  const rect = trigger.getBoundingClientRect();
  const left = Math.min(rect.left, innerWidth - panel.offsetWidth - 6);
  const top = rect.bottom + 4 + panel.offsetHeight > innerHeight
    ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4;
  panel.style.left = `${Math.max(6, left)}px`;
  panel.style.top = `${Math.max(6, top)}px`;
  panel.firstElementChild.focus({ preventScroll: true });
  panel.addEventListener("focusout", event => {
    if (event.relatedTarget && !panel.contains(event.relatedTarget) && event.relatedTarget !== trigger) {
      closeMenu();
    }
  });

  const options = { capture: true, signal: events.signal };
  document.addEventListener("pointerdown", event => {
    if (!panel.contains(event.target) && !trigger.contains(event.target)) closeMenu();
  }, options);
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    closeMenu();
    trigger.focus();
  }, options);
  window.addEventListener("resize", closeMenu, options);
}

// Document PiP opens an empty document. Recreate the parts of Foundry 14's
// detached window setup needed by the sheet without navigating away from PiP.
function prepareFloating(win) {
  const doc = win.document;
  const manager = foundry.applications.detached;
  Object.assign(win, { foundry, game, ui });
  const base = doc.createElement("base");
  base.href = document.baseURI;
  doc.head.append(base);
  manager.copyAttributes(document.documentElement, doc.documentElement);
  manager.copyAttributes(document.body, doc.body);
  doc.body.classList.add("detached");
  manager.importNodes(doc.head, ...document.head.querySelectorAll('link[rel="stylesheet"], style'));
  for (const element of Object.values(foundry.applications.elements)) {
    if (element.tagName && !win.customElements.get(element.tagName)) {
      win.customElements.define(element.tagName, element);
    }
  }
  game.activateListeners(doc);
  game.keyboard._activateListeners(doc);
  foundry.applications.ux.ContextMenu.implementation.activateListeners(doc);
  foundry.applications.ux.Autocomplete.implementation.activateListeners(doc);
  foundry.prosemirror.ProseMirrorMenu.activateListeners(doc);
  foundry.applications.settings.menus.FontConfig._loadFonts({ document: doc });
}

async function openSheet(sheet, floating, tablet) {
  const frame = sheet.element[0];
  if (!frame?.isConnected || frame.classList.contains("minimized")) return;
  const { x, y, width, height } = frame.getBoundingClientRect();
  const session = { frame, floating, id: `pf2e-sheet-${foundry.utils.randomID()}` };
  sessions.set(sheet, session);

  try {
    const manager = foundry.applications.detached;
    const win = floating
      ? await window.documentPictureInPicture.requestWindow({
          width: Math.ceil(width), height: Math.ceil(height)
        })
      : await manager.openWindow({
          id: session.id,
          position: { left: window.screenX + x, top: window.screenY + y, width, height }
        });
    // The sheet may have closed while Foundry was loading styles and fonts.
    if (sessions.get(sheet) !== session || !frame.isConnected || win.closed) {
      if (sessions.get(sheet) === session) sessions.delete(sheet);
      win.close();
      return;
    }

    session.win = win;
    session.events = new AbortController();
    const options = { capture: true, signal: session.events.signal };
    // Window chrome handles movement and resizing while the sheet is outside.
    const header = frame.querySelector(".window-header");
    for (const type of ["pointerdown", "dblclick"]) {
      header.addEventListener(type, event => event.stopPropagation(), options);
    }
    win.addEventListener("pagehide", () => restore(sheet, true), options);
    win.document.title = sheet.title;
    if (floating) {
      prepareFloating(win);
      // Some hosts discard the PiP document without dispatching pagehide.
      session.closeCheck = setInterval(() => {
        if (win.closed) restore(sheet, true);
      }, 500);
    } else {
      // The manager calls close() on remaining applications after a lost window.
      // Restore the V1 frame instead of letting it close the sheet.
      manager.windows.get(session.id).applications.set(session.id, {
        options: { window: { resizable: false } },
        close: () => {
          if (sessions.get(sheet) === session) restore(sheet, true);
        }
      });
    }
    manager.adoptNodes(win.document.body, frame);
    frame.classList.add(frameClass);
    updateButton(frame, true);
    attachRollLayer(sheet, session);
    win.focus();
    if (tablet) {
      const { startTablet } = await import("../tablet/host.js");
      if (sessions.get(sheet) === session) {
        startTablet(session, label, () => {
          if (sessions.get(sheet) === session) restore(sheet);
        });
      }
    }
  } catch (error) {
    if (sessions.get(sheet) !== session) return;
    restore(sheet);
    console.error("PF2e Character Sheet Pop Out", error);
    ui.notifications.error(label(tablet && session.win ? "TabletError" : floating ? "FloatingError" : "Error"));
  }
}

function restore(sheet, unloading = false) {
  const session = sessions.get(sheet);
  if (!session) return;
  sessions.delete(sheet);
  const { win, frame, id } = session;
  if (!win) return;

  clearInterval(session.closeCheck);
  session.events.abort();
  const manager = foundry.applications.detached;
  manager.windows.get(id)?.applications.delete(id);
  frame.classList.remove(frameClass);
  manager.adoptNodes(document.body, frame);
  updateButton(frame, false);
  if (!unloading && !win.closed) {
    if (session.floating) win.close();
    else manager.checkEmpty(win);
  }
}
