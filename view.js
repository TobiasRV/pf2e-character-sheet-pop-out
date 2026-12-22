// Build inert nodes only. No HTML parser, script execution or form navigation.
const tags = new Set(("a article aside b br button caption code col colgroup dd details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input label legend li main mark meter nav ol optgroup option p picture pre progress section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul").split(" "));
const svg = new Set("svg g path circle rect line polygon polyline".split(" "));
const allowed = /^(class|id|title|role|style|alt|name|type|placeholder|disabled|readonly|required|multiple|min|max|step|maxlength|hidden|open|colspan|rowspan|for|value|checked|selected|viewBox|d|fill|stroke|points|width|height|x|y|cx|cy|r|aria-[\w-]+|data-[\w-]+)$/i;
const navSelector = "nav, [role=tablist], .tabs, .sheet-navigation";

export function createMirror(doc, send) {
  const nodes = new Map(), ids = new WeakMap(), tabs = new Map(), urls = [];
  const loading = [];
  function style(css) {
    const el = doc.createElement("style");
    el.textContent = css;
    doc.head.append(el);
  }
  function attrs(el, values) {
    for (const attr of Array.from(el.attributes)) {
      if (!(attr.name in values)) el.removeAttribute(attr.name);
    }
    for (const [key, value] of Object.entries(values)) {
      if (allowed.test(key) || (key === "src" && el.localName === "img")) el.setAttribute(key, value);
    }
    if (el.localName === "input") el.checked = "checked" in values;
    if (el.matches("input,textarea,select") && doc.activeElement !== el) el.value = values.value ?? "";
  }
  function build(tree) {
    if (typeof tree === "string") return doc.createTextNode(tree);
    const [id, tag, values, children] = tree;
    const el = svg.has(tag) ? doc.createElementNS("http://www.w3.org/2000/svg", tag)
      : doc.createElement(tags.has(tag) ? tag : "span");
    nodes.set(id, el);
    ids.set(el, id);
    for (const child of children) el.append(build(child));
    attrs(el, values);
    return el;
  }
  function group(el) {
    return el.closest("[data-group]")?.dataset.group || "primary";
  }
  function activate(key, tab) {
    const items = Array.from(doc.querySelectorAll("[data-tab]")).filter(el =>
      group(el) === key && (el.closest(navSelector) || el.matches(".tab, [role=tabpanel]")));
    if (!items.some(el => el.dataset.tab === tab && !el.closest(navSelector))) return false;
    tabs.set(key, tab);
    for (const el of items) {
      const selected = el.dataset.tab === tab;
      el.classList.toggle("active", selected);
      const nav = el.closest(navSelector);
      if (nav) {
        el.setAttribute("aria-selected", String(selected));
        const title = nav.querySelector(".panel-title");
        if (selected && title && el.ariaLabel) title.textContent = el.ariaLabel;
      } else el.toggleAttribute("data-mirror-inactive", !selected);
    }
    return true;
  }
  doc.addEventListener("submit", event => event.preventDefault());
  doc.addEventListener("click", event => {
    const el = event.target;
    const tab = el.closest("[data-tab]");
    if (tab?.closest(navSelector)) {
      event.preventDefault();
      activate(group(tab), tab.dataset.tab);
      return;
    }
    if (el.closest("summary, label[for], select,textarea,input:not([type=checkbox],[type=radio])")) return;
    const control = el.closest("a, button, [data-action], [data-roll], [role=button], .rollable, .item-name, input");
    if (!control || control.matches(":disabled")) return;
    if (control.dataset.action === "toggle-summary") {
      const summary = control.closest("[data-item-summary-id],li,[data-item-id]")?.querySelector(".item-summary");
      if (summary?.textContent.trim()) {
        event.preventDefault();
        summary.hidden = !summary.hidden;
        return;
      }
    }
    if (!control.matches("input")) event.preventDefault();
    send({ type: "click", id: ids.get(control) });
  });
  doc.addEventListener("change", ({ target }) => {
    if (target.matches("select,textarea,input:not([type=checkbox],[type=radio])"))
      send({ type: "change", id: ids.get(target), value: target.value });
  });
  function mount({ base, html, body, styles, tree }) {
    const root = doc.createElement("base");
    root.href = base;
    doc.head.append(root);
    attrs(doc.documentElement, html);
    attrs(doc.body, body);
    for (const entry of styles) {
      if (entry.href) {
        const link = doc.createElement("link");
        link.rel = "stylesheet";
        loading.push(new Promise(resolve => {
          link.onload = link.onerror = resolve;
        }));
        link.href = entry.href;
        doc.head.append(link);
      } else if (entry.css) style(entry.css);
    }
    style(`
      html,body { margin:0!important; width:100%!important; height:100%!important; overflow:auto!important; pointer-events:auto!important }
      body > .pf2e-sheet-window { position:absolute!important; inset:0!important; width:100%!important; height:100%!important; min-width:640px; transform:none!important; opacity:1!important; pointer-events:auto!important; }
      .pf2e-sheet-window .window-content { touch-action:pan-x pan-y pinch-zoom }
      [data-mirror-inactive] { display:none!important }
      .pf2e-sheet-window :is(a,button,[data-action]) { touch-action:manipulation }
    `);
    doc.body.replaceChildren(build(tree));
  }
  function update(patches) {
    // Reuse the active tab and scroll positions even when PF2e replaces a form.
    const scroll = [], positions = [];
    for (const patch of patches) {
      const el = nodes.get(patch.id);
      if (!el?.isConnected) continue;
      if (patch.attrs) {
        attrs(el, patch.attrs);
        continue;
      }
      for (const child of [el, ...el.querySelectorAll("*")]) {
        if (child.scrollTop || child.scrollLeft || child.matches("details[open]")) {
          const path = [];
          for (let p = child; p !== el; p = p.parentElement)
            path.unshift(Array.prototype.indexOf.call(p.parentElement.children, p));
          scroll.push([patch.id, path, child.scrollTop, child.scrollLeft, child.open]);
        }
        nodes.delete(ids.get(child));
      }
      el.replaceWith(build(patch.tree));
    }
    for (const [key, tab] of tabs) activate(key, tab);
    for (const [id, path, top, left, open] of scroll) {
      let item = nodes.get(id);
      for (const index of path) item = item?.children[index];
      if (!item) continue;
      if (open && item.localName === "details") item.open = true;
      if (top || left) positions.push([item, top, left]);
    }
    for (const [item, top, left] of positions) {
      item.scrollTop = top;
      item.scrollLeft = left;
    }
  }
  function font({ bytes, css }) {
    const url = URL.createObjectURL(new Blob([bytes]));
    urls.push(url);
    style(css.replace("PF2E_FONT", url));
  }
  async function ready() {
    await Promise.all(loading);
    doc.body.getBoundingClientRect();
    await doc.fonts.ready;
  }
  return { mount, update, font, ready, destroy: () => urls.forEach(url => URL.revokeObjectURL(url)) };
}
