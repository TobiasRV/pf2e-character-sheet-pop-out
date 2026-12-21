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

class CharacterSheetPF2e {
  actor = { type: "character" };
  title = "Hero";
  element = [document.createElement("div")];
}

async function run() {
  function check(condition, message) {
    if (!condition) throw new Error(message);
  }
  const sheet = new CharacterSheetPF2e();
  const frame = sheet.element[0];
  frame.className = "window-app";
  frame.innerHTML = '<header class="window-header"><a></a></header><input>';
  document.body.append(frame);
  const buttons = [];
  Hooks.callAll("getCharacterSheetPF2eHeaderButtons", sheet, buttons);
  const button = frame.querySelector("a");
  button.className = buttons[0].class;
  const toggle = buttons[0].onclick;
  const field = frame.querySelector("input");
  field.addEventListener("change", () => sheet.hp = field.value);
  const manager = foundry.applications.detached;
  const originalOpen = manager.openWindow;
  manager.openWindow = async () => { throw new Error("blocked"); };
  await toggle();
  check(frame.parentNode === document.body, "blocked popup");
  manager.openWindow = originalOpen;
  const pending = toggle();
  Hooks.callAll("closeCharacterSheetPF2e", sheet);
  await pending;
  check(frame.parentNode === document.body, "closed during loading");
  await Promise.all([toggle(), toggle()]);
  const win = frame.ownerDocument.defaultView;
  check(win !== window && [...manager.windows.values()].filter(entry => !entry.window.closed).length === 1, "open once");
  check(frame.offsetWidth === win.innerWidth, "fit frame");
  field.value = "25";
  field.dispatchEvent(new Event("change"));
  check(sheet.hp === "25", "live input");
  sheet.title = "New name";
  Hooks.callAll("renderCharacterSheetPF2e", sheet);
  check(win.document.title === sheet.title, "render");
  await toggle();
  check(frame.parentNode === document.body && field.value === "25" && win.closed, "return");
  await toggle();
  frame.ownerDocument.defaultView.close();
  for (let i = 0; i < 300 && frame.parentNode !== document.body; i++) await new Promise(resolve => setTimeout(resolve, 20));
  check(frame.parentNode === document.body, "native close");
  await toggle();
  const last = frame.ownerDocument.defaultView;
  Hooks.callAll("closeCharacterSheetPF2e", sheet);
  check(last.closed && frame.parentNode === document.body, "sheet close");
  document.querySelector("output").textContent = "PASS";
}
