// PF2e 8 still uses ApplicationV1. Keep its jQuery wrapper, form and listeners
// alive by moving the original frame through Foundry 14's window manager.
const sessions = new Map();
const buttonClass = "pf2e-toggle-window";
const frameClass = "pf2e-sheet-window";

Hooks.on("getCharacterSheetPF2eHeaderButtons", (sheet, buttons) => {
  if (sheet.actor.type !== "character" || sheet.constructor.name !== "CharacterSheetPF2e") return;
  buttons.unshift({
    class: buttonClass,
    label: "PF2eSheetWindow.Open",
    icon: "fa-solid fa-up-right-from-square",
    onclick: () => toggle(sheet)
  });
});

Hooks.on("renderCharacterSheetPF2e", sheet => {
  const session = sessions.get(sheet);
  if (session?.win) session.win.document.title = sheet.title;
});

Hooks.on("closeCharacterSheetPF2e", sheet => restore(sheet));

function updateButton(frame, detached) {
  const button = frame.querySelector(`.window-header .${buttonClass}`);
  if (!button) return;
  const icon = document.createElement("i");
  icon.className = detached ? "fa-solid fa-right-to-bracket" : "fa-solid fa-up-right-from-square";
  button.replaceChildren(icon, game.i18n.localize(detached ? "PF2eSheetWindow.Return" : "PF2eSheetWindow.Open"));
}

async function toggle(sheet) {
  const current = sessions.get(sheet);
  if (current) {
    if (current.win) restore(sheet);
    return;
  }

  const frame = sheet.element[0];
  if (!frame?.isConnected || frame.classList.contains("minimized")) return;
  const { x, y, width, height } = frame.getBoundingClientRect();
  const session = { frame, id: `pf2e-sheet-${foundry.utils.randomID()}` };
  sessions.set(sheet, session);

  try {
    const manager = foundry.applications.detached;
    const win = await manager.openWindow({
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
    // The manager calls close() on remaining applications after a lost window.
    // Restore the V1 frame instead of letting it close the actor sheet.
    manager.windows.get(session.id).applications.set(session.id, {
      options: { window: { resizable: false } },
      close: () => {
        if (sessions.get(sheet) === session) restore(sheet, true);
      }
    });
    manager.adoptNodes(win.document.body, frame);
    frame.classList.add(frameClass);
    updateButton(frame, true);
    win.focus();
  } catch (error) {
    if (sessions.get(sheet) !== session) return;
    restore(sheet);
    console.error("PF2e Character Sheet Pop Out", error);
    ui.notifications.error("PF2eSheetWindow.Error", { localize: true });
  }
}

function restore(sheet, unloading = false) {
  const session = sessions.get(sheet);
  if (!session) return;
  sessions.delete(sheet);
  const { win, frame, id } = session;
  if (!win) return;

  session.events.abort();
  const manager = foundry.applications.detached;
  manager.windows.get(id)?.applications.delete(id);
  frame.classList.remove(frameClass);
  manager.adoptNodes(document.body, frame);
  updateButton(frame, false);
  if (!unloading && !win.closed) manager.checkEmpty(win);
}
