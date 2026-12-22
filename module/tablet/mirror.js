import { resources } from "./resources.js";

// Only controls from the currently shared sheet can receive events.
const omitted = "script, style, link, meta, object, embed, iframe, template, .pf2e-sheet-window > .window-header, .window-resizable-handle, input:is([type=hidden],[type=password],[type=file]), .secret:not(.revealed)";
const actions = "a, button, [data-action], [data-roll], [role=button], .rollable, .item-name, input, select, textarea";
const attributes = /^(class|id|title|role|style|alt|name|type|placeholder|disabled|readonly|required|multiple|min|max|step|maxlength|hidden|open|colspan|rowspan|for|value|checked|selected|viewBox|d|fill|stroke|points|width|height|x|y|cx|cy|r|aria-[\w-]+|data-[\w-]+)$/i;

// Transfer only font files referenced by installed stylesheets. Browsers block
// direct cross-origin font loads from the separate LAN receiver.
async function fonts(doc, send, signal) {
  const seen = new Set();
  function* rules(sheet) {
    let list;
    try { list = sheet.cssRules; } catch { return; }
    for (const rule of list) {
      if (rule.type === 5) yield rule;
      else if (rule.cssRules) yield* rules(rule);
      else if (rule.styleSheet) yield* rules(rule.styleSheet);
    }
  }
  const registered = new CSSStyleSheet();
  for (const [family, definition] of Object.entries(globalThis.CONFIG?.fontDefinitions || {})) {
    for (const face of definition.fonts || []) {
      if (!face.urls?.length) continue;
      const rule = registered.insertRule("@font-face {}");
      const style = registered.cssRules[rule].style;
      style.fontFamily = JSON.stringify(family);
      style.fontWeight = face.weight || "400";
      style.fontStyle = face.style || "normal";
      style.setProperty("src", "url(" + JSON.stringify(face.urls[0]) + ")");
    }
  }
  for (const sheet of [...doc.styleSheets, registered]) {
    for (const rule of rules(sheet)) {
      if (signal.aborted) return;
      const src = rule.style.getPropertyValue("src").match(/url\(["']?([^"')]+)["']?\)/);
      if (!src) continue;
      const url = new URL(src[1], rule.parentStyleSheet.href || document.baseURI);
      if (url.origin !== location.origin || !/\.(woff2?|otf|ttf)$/i.test(url.pathname) || seen.has(rule.cssText)) continue;
      if (/\/fontawesome\//.test(url.pathname) && !/fa-(solid|regular|light|brands|duotone)-\d+\./.test(url.pathname)) continue;
      seen.add(rule.cssText);
      try {
        const response = await fetch(url, { signal, cache: "force-cache" });
        if (!response.ok) continue;
        const bytes = await response.arrayBuffer();
        if (!signal.aborted && bytes.byteLength < 2500000) send({
          type: "font", bytes, css: rule.cssText.replace(rule.style.getPropertyValue("src"), 'url("PF2E_FONT")')
        });
      } catch { /* An optional font must not interrupt pairing. */ }
    }
  }
}

export function mirror(frame, layer, link, signal, fail) {
  const contains = el => frame.contains(el) || layer.contains(el);
  const doc = frame.ownerDocument;
  const resolve = resources(doc, signal);
  const ids = new WeakMap(), controls = new Map();
  let serial = 0, queued = Promise.resolve(), timer;
  function send(message) {
    if (!signal.aborted && link.open) link.send(message);
  }
  // Compress large inventories and maintain patch order even during re-renders.
  function transmit(message) {
    queued = queued.then(async () => {
      if (signal.aborted) return;
      await resolve(message);
      if (signal.aborted) return;
      const json = JSON.stringify(message);
      if (json.length < 4096 || !window.CompressionStream) return send({ type: "dom", json });
      const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
      send({ type: "dom", gzip: await new Response(stream).arrayBuffer() });
    }).catch(fail);
  }
  function props(el) {
    const attrs = {};
    for (const { name, value } of el.attributes) {
      if (attributes.test(name)) attrs[name] = value;
    }
    // CSSOM serialization can drop the var(--logo) background shorthand.
    // Send the resolved image through the usual inline resource pipeline.
    if (el.matches("aside .logo")) {
      const bg = doc.defaultView.getComputedStyle(el).backgroundImage;
      if (bg.startsWith("url(")) attrs.style = (attrs.style || "") + ";background-image:" + bg + ";background-repeat:no-repeat;background-size:contain";
    }
    // The receiver accepts inline CSS but omits SVG transform attributes.
    // Preserve the SVG user-space matrix without changing the original node.
    if (el.matches("svg [transform]")) {
      const transform = doc.defaultView.getComputedStyle(el).transform;
      if (transform !== "none") attrs.style = (attrs.style || "") + ";transform:" + transform;
    }
    if (el.localName === "img") attrs.src = el.getAttribute("src") || el.dataset.src || "";
    if (el.matches("input,textarea,select")) attrs.value = el.value;
    if (el.localName === "input") {
      delete attrs.checked;
      if (el.checked) attrs.checked = "";
    }
    return attrs;
  }
  function snapshot(el) {
    if (el.nodeType === 3) return el.data;
    if (el.nodeType !== 1 || el.matches(omitted)) return null;
    if (!ids.has(el)) ids.set(el, ++serial);
    const id = ids.get(el);
    if (el.matches(actions)) controls.set(id, el);
    const children = Array.from(el.childNodes, snapshot).filter(n => n !== null);
    // The receiver has a single root. Keep the real V1 applications as
    // siblings on the PC so that sheet re-renders cannot overwrite the dialog.
    if (el === frame) children.push(snapshot(layer));
    return [id, el.localName, props(el), children];
  }
  const changes = new Map();
  function schedule(el, subtree) {
    if (!ids.has(el) || !contains(el)) return;
    changes.set(el, subtree || changes.get(el) || false);
    timer ??= setTimeout(flush, 35);
  }
  function flush() {
    timer = undefined;
    const patches = [];
    for (const [el, subtree] of changes) {
      if (!contains(el)) continue;
      let ancestor = el.parentElement;
      while (ancestor && !changes.get(ancestor)) ancestor = ancestor.parentElement;
      if (ancestor) continue;
      if (subtree) patches.push({ id: ids.get(el), tree: snapshot(el) });
      else patches.push({ id: ids.get(el), attrs: props(el) });
    }
    changes.clear();
    if (patches.some(p => p.tree)) {
      for (const [id, el] of controls) if (!contains(el)) controls.delete(id);
    }
    if (patches.length) transmit({ patches });
  }
  const observer = new MutationObserver(records => {
    for (const { type, target, attributeName } of records) {
      if (target.nodeType === 1 && target.closest(".window-header, .window-resizable-handle")) continue;
      if (target.nodeType === 3) schedule(target.parentElement, true);
      else if (type !== "attributes") schedule(target, true);
      else if (attributeName === "type" || target.matches(".secret") || target.matches(omitted)) {
        schedule(target.parentElement, true);
      } else if (attributes.test(attributeName) || attributeName === "src") schedule(target, false);
    }
  });
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    observer.disconnect();
    controls.clear();
    changes.clear();
  }, { once: true });
  for (const root of [frame, layer]) {
    for (const type of ["input", "change"]) {
      root.addEventListener(type, e => schedule(e.target, false), { capture: true, signal });
    }
    observer.observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
  }
  link.on("data", data => {
    if (signal.aborted || !Number.isSafeInteger(data?.id)) return;
    const el = controls.get(data.id);
    if (!el || !contains(el) || el.matches(":disabled") || el.closest(omitted + ", [inert], [hidden], [aria-disabled=true]")) return;
    if (layer.lastElementChild && !layer.lastElementChild.contains(el)) return;
    if (data.type === "click" && el.matches(actions) && !el.closest("a[href]:not([href^='#']), [onclick], nav [data-tab]")) {
      el.click?.();
    } else if (data.type === "change" && el.matches("input,textarea,select") && !el.readOnly
        && !el.matches("input:is([type=radio],[type=checkbox],[type=submit],[type=button])")
        && typeof data.value === "string" && data.value.length <= 10000) {
      if (el.localName === "select" && !Array.from(el.options).some(o => !o.disabled && o.value === data.value)) return;
      el.value = data.value;
      for (const event of ["input", "change"]) el.dispatchEvent(new Event(event, { bubbles: true }));
    }
  });
  transmit({ tree: snapshot(frame), base: "about:blank", html: props(doc.documentElement), body: props(doc.body) });
  queued.then(() => fonts(doc, send, signal)).catch(console.warn)
    .finally(() => send({ type: "ready" }));
}
