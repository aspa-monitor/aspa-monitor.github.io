// /login/ (Sign in with PeeringDB) and /login/callback/ (where PeeringDB sends people back).
import { currentLogin, finishLogin, signOut, startLogin } from "./loginapi.js";

const $ = (s) => document.querySelector(s);
const msg = (text) => { const m = $("#l-msg"); m.textContent = text; m.className = text ? "sub-msg err" : "sub-msg"; };

async function callback() {
  const params = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);   // the one-time code leaves the address bar and history
  const err = await finishLogin(params);
  if (!err) return location.replace("/account/");
  $("#l-text").textContent = err;
  $("#l-again").hidden = false;
}

function page() {
  const login = currentLogin();
  if (login) {
    $("#l-in-name").textContent = login.user.name || "you";
    $("#l-in").hidden = false;
    $("#l-out").hidden = true;
    $("#l-signout").addEventListener("click", () => { signOut(); location.reload(); });
    return;
  }
  $("#l-go").addEventListener("click", async () => {
    $("#l-go").disabled = true;
    msg("");
    const err = await startLogin();
    if (err) { msg(err); $("#l-go").disabled = false; }
  });
}

if (location.pathname.startsWith("/login/callback")) callback(); else page();
