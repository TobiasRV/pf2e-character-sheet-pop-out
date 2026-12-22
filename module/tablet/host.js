import { mirror } from "./mirror.js";
import Peer from "./receiver/peer.js";
import qr from "./qr.js";

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2, "0")).join("");

export function startTablet({ win, frame, events, layer }, label, close) {
  const configured = game.settings.get("pf2e-character-sheet-pop-out", "receiver").trim();
  const url = new URL(configured || "https://tobiasrv.github.io/pf2e-character-sheet-pop-out/");
  if (url.protocol !== "https:") {
    close();
    ui.notifications.error(label("ReceiverHint"));
    return;
  }
  const { signal } = events;
  const id = randomId(), token = randomId();
  let peer, link, timer, approved = false;
  const dialog = win.document.createElement("dialog");
  dialog.className = "pf2e-pair";
  win.document.body.append(dialog);
  dialog.showModal();
  dialog.oncancel = event => { event.preventDefault(); close(); };
  function show(key, action, handler) {
    const text = dialog.ownerDocument.createElement("p");
    text.textContent = label(key);
    dialog.replaceChildren(text);
    function button(name, fn) {
      const el = dialog.ownerDocument.createElement("button");
      el.type = "button";
      el.textContent = label(name);
      el.onclick = fn;
      dialog.append(el);
    }
    if (action) button(action, handler);
    button("Stop", close);
  }
  function fail(key) {
    if (signal.aborted) return;
    close();
    ui.notifications.error(label(key));
  }
  function lost() { fail("Disconnected"); }
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    peer?.destroy();
    dialog.remove();
  }, { once: true });
  window.addEventListener("pagehide", close, { signal, once: true });

  show("Instructions", "Share", () => {
    show("Connecting");
    try {
      dialog.close();
      document.body.append(dialog);
      dialog.showModal();
      window.focus();
      timer = setTimeout(lost, 120000);
      peer = new Peer(id, { secure: true, config: { iceServers: [] } });
      peer.on("error", lost);
      peer.on("disconnected", () => { if (!approved) lost(); });
      peer.on("open", displayQR);
      peer.on("connection", connect);
    } catch (error) {
      console.warn("PF2e tablet", error);
      fail("TabletError");
    }
  });

  function displayQR() {
    if (signal.aborted || link) return;
    url.searchParams.set("mirror", "6");
    url.hash = id + "." + token;
    const code = qr(0, "M");
    code.addData(url.href);
    code.make();
    const img = document.createElement("img");
    img.src = code.createDataURL(6, 24);
    img.alt = "QR";
    const address = document.createElement("input");
    address.readOnly = true;
    address.value = url.href;
    address.onclick = () => address.select();
    show("Scan");
    dialog.prepend(img, address);
  }

  function connect(connection) {
    if (link || signal.aborted) return connection.close();
    connection.on("close", () => { if (connection === link) close(); });
    connection.on("error", () => { if (connection === link) lost(); });
    connection.on("data", data => {
      if (signal.aborted) return;
      if (link) return;
      if (data?.token !== token) return connection.close();
      link = connection;
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
      link.send({ code });
      show("Confirm", "Approve", () => {
        if (!link.open || signal.aborted) return lost();
        clearTimeout(timer);
        approved = true;
        mirror(frame, layer, link, signal, error => {
          console.error("PF2e tablet", error);
          fail("TabletError");
        });
        dialog.close();
        show("Active");
        setupPanel(dialog, label, signal);
        dialog.show();
        win.focus();
      });
      const strong = document.createElement("strong");
      strong.textContent = code;
      dialog.prepend(strong);
    });
  }
}

function setupPanel(dialog, label, signal) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "pf2e-pair-toggle";
  dialog.prepend(toggle);

  // Anchor both sizes to the same bottom-left corner, including near edges.
  function place(left, bottom) {
    dialog.style.left = Math.max(0, Math.min(left, innerWidth - dialog.offsetWidth)) + "px";
    dialog.style.bottom = Math.max(0, Math.min(bottom, innerHeight - dialog.offsetHeight)) + "px";
  }
  function fit() {
    const rect = dialog.getBoundingClientRect();
    place(rect.left, innerHeight - rect.bottom);
  }
  window.addEventListener("resize", fit, { signal });
  function compact(value) {
    dialog.classList.toggle("compact", value);
    toggle.setAttribute("aria-expanded", String(!value));
    toggle.title = label(value ? "Expand" : "Minimize");
    toggle.setAttribute("aria-label", toggle.title);
    if (dialog.open) fit();
  }
  compact(false);

  let drag, moved = false;
  toggle.onclick = event => {
    if (moved && event.detail) return;
    compact(!dialog.classList.contains("compact"));
  };
  dialog.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || !event.target.matches("p, .pf2e-pair-toggle")) return;
    const rect = dialog.getBoundingClientRect();
    moved = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      left: rect.left, bottom: innerHeight - rect.bottom };
    event.target.setPointerCapture(event.pointerId);
  };
  dialog.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    place(drag.left + dx, drag.bottom - dy);
  };
  dialog.onlostpointercapture = event => {
    if (drag?.id === event.pointerId) drag = null;
  };
}
