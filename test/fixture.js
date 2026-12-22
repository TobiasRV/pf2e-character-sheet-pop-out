// Use Foundry's real DetachedWindowManager and harness with minimal game services.
const listeners = new Map();
const Hooks = {
  on: (name, fn) => listeners.set(name, fn),
  callAll: (name, ...args) => listeners.get(name)?.(...args)
};
const service = { activateListeners() {}, _activateListeners() {} };
window.game = { ...service, keyboard: service, i18n: { localize: key => key } };
window.ui = { notifications: { error() {} } };
window.foundry = {
  applications: {
    detached: new DetachedWindowManager(),
    elements: {},
    ux: { ContextMenu: { implementation: service }, Autocomplete: { implementation: service } },
    settings: { menus: { FontConfig: { _loadFonts() {} } } }
  },
  prosemirror: { ProseMirrorMenu: service },
  utils: { randomID: () => crypto.randomUUID(), getRoute: () => new URL(".", location).href }
};

class Sheet {
  title = "Hero";
  element = [document.createElement("div")];
}

class ActorSheetPF2e extends Sheet {}
class CharacterSheetPF2e extends ActorSheetPF2e { actor = { type: "character" }; }
class AttackPopout extends CharacterSheetPF2e {}
class NPCSheetPF2e extends ActorSheetPF2e { actor = { type: "npc" }; }
class ItemSheetPF2e extends Sheet {}
class WeaponSheetPF2e extends ItemSheetPF2e { item = { type: "weapon" }; }

function modifierDialog(actor, name = "CheckModifiersDialog", submit = () => {}) {
  const el = document.createElement("section");
  el.className = "window-app roll-modifiers-dialog dialog";
  el.innerHTML = '<header class="window-header"><a class="header-button close">Close</a></header>' +
    '<div class="window-content"><form><input type="checkbox" checked><button type="submit">Roll +19</button></form></div>';
  const app = {
    element: [el],
    context: name === "CheckModifiersDialog" ? { origin: { actor } } : { self: { actor } },
    close() { Hooks.callAll("close" + name, app); el.remove(); }
  };
  el.querySelector("a").onclick = () => app.close();
  el.querySelector("input").onchange = event => {
    el.querySelector("button").textContent = event.target.checked ? "Roll +19" : "Roll +14";
    Hooks.callAll("render" + name, app);
  };
  el.querySelector("form").onsubmit = event => {
    event.preventDefault();
    submit(el.querySelector("button").textContent);
    app.close();
  };
  document.body.append(el);
  Hooks.callAll("render" + name, app);
  return app;
}

async function run(SheetClass) {
  function check(condition, message) {
    if (!condition) throw new Error(message);
  }
  const excluded = [];
  Hooks.callAll("getActorSheetPF2eHeaderButtons", new AttackPopout(), excluded);
  check(!excluded.length, "ignore attack panel");
  const sheet = new SheetClass();
  const base = Object.getPrototypeOf(SheetClass).name;
  const frame = sheet.element[0];
  frame.className = "window-app";
  frame.innerHTML = '<header class="window-header"><a></a></header><input>';
  document.body.append(frame);
  const buttons = [];
  Hooks.callAll(`get${base}HeaderButtons`, sheet, buttons);
  const button = frame.querySelector("a");
  button.className = buttons[0].class;
  check(buttons.length === 1, "single header button");
  button.addEventListener("click", buttons[0].onclick);
  const panel = () => document.querySelector(".pf2e-window-choices");
  button.click();
  check(panel().children.length === 3 && panel().matches(":popover-open"), "three choices");
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  check(!panel(), "dismiss on Escape");
  button.click();
  document.body.dispatchEvent(new PointerEvent("pointerdown"));
  check(!panel(), "dismiss on outside click");
  const tick = () => new Promise(resolve => setTimeout(resolve, 15));
  async function toggle(index = 0) {
    button.click();
    if (!panel()) return;
    const option = panel().children[index];
    check(!option.disabled, "option enabled");
    option.click();
    check(!panel(), "menu removed");
    for (let i = 0; i < 250 && frame.ownerDocument === document; i++) {
      await tick();
      if (ui.notifications.last) break;
    }
  }
  const field = frame.querySelector("input");
  field.addEventListener("change", () => sheet.value = field.value);
  const manager = foundry.applications.detached;
  const originalOpen = manager.openWindow;
  ui.notifications.error = message => ui.notifications.last = message;
  manager.openWindow = async () => { throw new Error("blocked"); };
  await toggle();
  check(frame.parentNode === document.body, "blocked popup");
  manager.openWindow = originalOpen;
  ui.notifications.last = null;
  const pending = toggle();
  Hooks.callAll(`close${base}`, sheet);
  await pending;
  check(frame.parentNode === document.body, "closed during loading");
  await Promise.all([toggle(), toggle()]);
  const win = frame.ownerDocument.defaultView;
  check(win !== window && [...manager.windows.values()].filter(entry => !entry.window.closed).length === 1, "open once");
  check(frame.offsetWidth === win.innerWidth, "fit frame");
  if (sheet.actor) {
    field.click();
    const other = modifierDialog({});
    check(other.element[0].ownerDocument === document, "unrelated actor");
    other.close();
    const roll = modifierDialog(sheet.actor);
    check(roll.element[0].ownerDocument === win.document, "check with sheet");
    roll.element[0].querySelector("input").click();
    check(roll.element[0].querySelector("button").textContent === "Roll +14", "modifier");
    roll.element[0].querySelector("button").click();
    check(!win.document.querySelector(".roll-modifiers-dialog"), "submitted");
  }
  field.value = "25";
  field.dispatchEvent(new Event("change"));
  check(sheet.value === "25", "live input");
  sheet.title = "New name";
  Hooks.callAll(`render${base}`, sheet);
  check(win.document.title === sheet.title, "render");
  await toggle();
  check(frame.parentNode === document.body && field.value === "25" && win.closed, "return");
  await toggle();
  frame.ownerDocument.defaultView.close();
  for (let i = 0; i < 300 && frame.parentNode !== document.body; i++) await new Promise(resolve => setTimeout(resolve, 20));
  check(frame.parentNode === document.body, "native close");
  await toggle();
  const last = frame.ownerDocument.defaultView;
  Hooks.callAll(`close${base}`, sheet);
  check(last.closed && frame.parentNode === document.body, "sheet close");
  Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: undefined });
  button.click();
  check(panel().children[1].disabled && panel().children[1].title, "unsupported PiP");
  button.click();
  check(!panel(), "dismiss on second click");
  Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: {
    requestWindow: async () => window.open("about:blank", "_blank", "popup")
  } });
  await toggle(1);
  const pip = frame.ownerDocument.defaultView;
  check(pip !== window && pip.document.body.classList.contains("detached"), "floating document");
  check(pip.document.querySelector("style") && field.value === "25", "styles and state");
  let damage;
  if (sheet.actor) {
    field.click();
    damage = modifierDialog(sheet.actor, "DamageModifierDialog");
    check(damage.element[0].ownerDocument === pip.document, "floating damage");
  }
  field.value = "19";
  field.dispatchEvent(new Event("change"));
  check(sheet.value === "19", "live floating input");
  button.click();
  if (damage) {
    check(damage.element[0].parentNode === document.body, "pending damage restored");
    damage.close();
  }
  check(pip.closed && frame.parentNode === document.body, "floating return");
  await toggle(1);
  frame.ownerDocument.defaultView.close();
  for (let i = 0; i < 200 && frame.parentNode !== document.body; i++) await tick();
  check(frame.parentNode === document.body, "floating native close");
  document.querySelector("output").textContent = "PASS";
}
