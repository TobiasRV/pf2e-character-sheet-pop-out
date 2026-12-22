import Peer from "./peer.js";
import { createMirror } from "./view.js?v=6";

const frame = document.querySelector("iframe");
const status = document.querySelector("p");
const full = document.querySelector("#full");
full.hidden = !document.fullscreenEnabled;
full.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
const [id, token] = location.hash.slice(1).split(".");
history.replaceState(null, "", location.pathname);
let peer, link, view, ended = false, queue = Promise.resolve();
let fallback;
const timer = setTimeout(stop, 120000);

function stop() {
  if (ended) return;
  ended = true;
  clearTimeout(timer);
  clearTimeout(fallback);
  peer?.destroy();
  view?.destroy();
  frame.remove();
  status.hidden = false;
  status.textContent = "Sesión finalizada. Volvé a vincular desde la PC.";
}
window.addEventListener("pagehide", stop);
document.querySelector("#leave").onclick = stop;

function reveal() {
  if (ended) return;
  clearTimeout(fallback);
  frame.style.visibility = "visible";
  status.hidden = true;
}

async function receive(data) {
  if (ended) return;
  if (data?.code) {
    status.textContent = "Confirmá este código en la PC\n" + data.code;
    return;
  }
  if (data?.type === "ready") {
    view.ready().then(reveal);
    return;
  }
  if (data?.type === "font") return view.font(data);
  if (data?.type !== "dom") return;
  const text = data.gzip
    ? await new Response(new Blob([data.gzip]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : data.json;
  if (ended) return;
  const message = JSON.parse(text);
  if (message.tree) {
    view.mount(message);
    clearTimeout(timer);
    status.textContent = "Cargando ficha…";
    frame.style.visibility = "hidden";
    frame.hidden = false;
    fallback = setTimeout(reveal, 5000);
  } else view.update(message.patches);
}

if (/^[a-f0-9]{32}$/.test(id) && /^[a-f0-9]{32}$/.test(token)) {
  peer = new Peer({ secure: true, config: { iceServers: [] } });
  peer.on("error", stop);
  peer.on("open", () => {
    link = peer.connect(id, { reliable: true, serialization: "binary" });
    link.on("open", () => {
      view = createMirror(frame.contentDocument, message => link.open && link.send(message));
      link.send({ token });
    });
    link.on("close", stop);
    link.on("error", stop);
    link.on("data", data => {
      queue = queue.then(() => receive(data)).catch(error => {
        console.error("PF2e mirror", error);
        stop();
      });
    });
  });
} else stop();
