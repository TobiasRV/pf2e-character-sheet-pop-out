// A Pages receiver cannot load styles and images from an HTTP Foundry server.
// Resolve only resources referenced by the host sheet, never paths requested
// by the peer. Keep the resulting bytes inside the paired data channel.
export function resources(doc, signal) {
  const cache = new Map();
  const blank = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  async function read(url) {
    const response = await fetch(url, { signal, cache: "force-cache", mode: "same-origin" });
    if (!response.ok) return blank;
    const blob = await response.blob();
    if (!blob.type.startsWith("image/") || blob.size > 5 * 1024 * 1024) return blank;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  function image(path, base = doc.baseURI) {
    if (!path || path.startsWith("#") || /^data:image\//i.test(path)) return path;
    let url;
    try { url = new URL(path, base); } catch { return blank; }
    if (url.origin !== location.origin) return url.protocol === "https:" ? url.href : blank;
    if (!/\.(webp|png|gif|jpe?g|svg|avif|ico)$/i.test(url.pathname)) return blank;
    if (!cache.has(url.href)) cache.set(url.href, read(url).catch(() => blank));
    return cache.get(url.href);
  }
  async function css(text, base) {
    const pattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;
    const urls = new Map();
    for (const [match, double, single, raw] of text.matchAll(pattern)) {
      const path = double ?? single ?? raw.trim();
      if (path.startsWith("data:") || path.startsWith("#")) continue;
      urls.set(match, image(path, base));
    }
    await Promise.all(Array.from(urls, async ([key, value]) => urls.set(key, await value)));
    return text.replace(pattern, match => urls.has(match) ? "url(" + JSON.stringify(urls.get(match)) + ")" : match);
  }
  async function sheetText(sheet, visited = new Set()) {
    if (visited.has(sheet)) return "";
    visited.add(sheet);
    const rules = [];
    for (const rule of sheet.cssRules) {
      if (rule.type === 5) continue; // Fonts are sent as binary messages.
      if (rule.type === 3) {
        if (rule.styleSheet) rules.push(await sheetText(rule.styleSheet, visited));
      } else rules.push(rule.cssText);
    }
    return css(rules.join("\n"), sheet.href || doc.baseURI);
  }
  async function styles() {
    return Promise.all(Array.from(doc.styleSheets, async sheet => {
      try { return { css: await sheetText(sheet) }; }
      catch { return sheet.href?.startsWith("https:") ? { href: sheet.href } : { css: "" }; }
    }));
  }
  async function resolve(message) {
    const tasks = [];
    function props(attrs) {
      if (!attrs) return;
      if (attrs.src) tasks.push(Promise.resolve(image(attrs.src)).then(src => attrs.src = src));
      if (attrs.style?.includes("url(")) tasks.push(css(attrs.style, doc.baseURI).then(s => attrs.style = s));
    }
    function visit(tree) {
      if (!Array.isArray(tree)) return;
      props(tree[2]);
      tree[3].forEach(visit);
    }
    if (message.tree) {
      tasks.push(styles().then(result => message.styles = result));
      props(message.html);
      props(message.body);
      visit(message.tree);
    }
    for (const patch of message.patches || []) {
      props(patch.attrs);
      visit(patch.tree);
    }
    await Promise.all(tasks);
  }
  return resolve;
}
