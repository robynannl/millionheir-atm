/* THE MILLIONHEIR'S ATM - front end.
   Everything a member types is kept only in this browser (localStorage). */
(function () {
  "use strict";

  const STORE_KEY = "millionheir_atm_v1";
  const STAGES = ["EXPECTATION", "EXTRACTION", "EXPRESSION", "EXPANSION"];
  const $ = (id) => document.getElementById(id);

  // ---------- state ----------
  function load() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
  }
  let state = Object.assign({ name: "", passcode: "", started: false, messages: [] }, load());
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
  }

  // ---------- markers ----------
  const STAGE_RE = /\[\[STAGE:([A-Z]+)\]\]/g;
  const REPORT_RE = /\[\[REPORT\]\]([\s\S]*?)(\[\[\/REPORT\]\]|$)/;

  function cleanForDisplay(text, streaming) {
    let t = text.replace(STAGE_RE, "").replace(/\[\[\/?REPORT\]\]/g, "").replace(/\[\[ERROR\]\]/g, "");
    if (streaming) t = t.replace(/\[\[[A-Z:\/]*$/, ""); // hide a half-written marker
    return t.trim();
  }
  function currentStage() {
    let stage = state.started ? "EXTRACTION" : "EXPECTATION";
    for (const m of state.messages) {
      if (m.role !== "assistant") continue;
      let match;
      STAGE_RE.lastIndex = 0;
      while ((match = STAGE_RE.exec(m.content))) if (STAGES.includes(match[1])) stage = match[1];
    }
    return stage;
  }
  function latestReport() {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if (m.role === "assistant" && m.content.includes("[[REPORT]]") && m.content.includes("[[/REPORT]]")) {
        const match = m.content.match(REPORT_RE);
        if (match) return match[1].trim();
      }
    }
    return "";
  }

  // ---------- markdown ----------
  function md(text) {
    const html = window.marked ? window.marked.parse(text, { breaks: true }) : text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    return window.DOMPurify ? window.DOMPurify.sanitize(html) : html;
  }

  // ---------- screens ----------
  function show(id) {
    ["gate", "welcome", "chat"].forEach((s) => ($(s).hidden = s !== id));
    window.scrollTo(0, 0);
  }
  function route() {
    if (!state.passcode) return showGate();
    if (!state.started) return showWelcome();
    showChat();
  }

  // Gate
  // Open to everyone unless the server says a passcode is needed, so the passcode box never flashes.
  let isPublic = true;
  function askForPasscode(needed) {
    isPublic = !needed;
    $("passcode").hidden = !needed;
    $("passcode-label").hidden = !needed;
    $("passcode").required = needed;
  }
  function showGate() {
    show("gate");
    $("name").value = state.name || "";
    $("email").value = state.email || "";
    fetch("/api/chat", { method: "GET" })
      .then((r) => r.json())
      .then((d) => {
        askForPasscode(!(d && d.public));
      })
      .catch(() => {});
  }
  $("gate-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("name").value.trim();
    const email = $("email").value.trim();
    const passcode = isPublic ? "open" : $("passcode").value.trim();
    const btn = e.submitter || $("gate-form").querySelector("button");
    $("gate-error").textContent = "";
    if (!name || !email || !passcode) return;
    btn.disabled = true;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode, check: true, name, email }),
      });
      if (res.ok) {
        state.name = name;
        state.email = email;
        state.passcode = passcode;
        save();
        route();
      } else {
        if (res.status === 401) askForPasscode(true);
        const data = await res.json().catch(() => ({}));
        $("gate-error").textContent = data.error || "Something went wrong (code " + res.status + "). Please try again.";
      }
    } catch {
      $("gate-error").textContent = "Can't connect right now. Check your internet and try again.";
    } finally {
      btn.disabled = false;
    }
  });

  $("gate-again").addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    $("name").focus({ preventScroll: true });
  });

  // Welcome (THE EXPECTATION)
  function showWelcome() {
    show("welcome");
    const first = (state.name || "").trim();
    $("welcome-name").textContent = first ? first + ", y" : "Y";
    $("welcome-name").nextSibling.textContent = "our life has been making deposits for years. ";
    const url = (window.ATM_CONFIG && window.ATM_CONFIG.videoUrl) || "";
    const wrap = $("video-wrap");
    if (url && !wrap.dataset.loaded) {
      if (/\.(mp4|mov|webm)(\?|$)/i.test(url)) {
        const v = document.createElement("video");
        v.src = url; v.controls = true; v.playsInline = true;
        wrap.appendChild(v);
      } else {
        const f = document.createElement("iframe");
        f.src = url;
        f.allow = "autoplay; fullscreen; picture-in-picture";
        f.allowFullscreen = true;
        f.title = "Welcome video";
        wrap.appendChild(f);
      }
      wrap.dataset.loaded = "1";
      wrap.hidden = false;
    }
  }
  $("start-btn").addEventListener("click", () => {
    state.started = true;
    state.messages = [{
      role: "user",
      hidden: true,
      content: `Hi, I'm ${state.name}. I've watched the welcome and I'm ready to begin. Please start The Extraction.`,
    }];
    save();
    showChat();
    ask();
  });

  // Chat
  function showChat() {
    show("chat");
    renderAll();
    const last = state.messages[state.messages.length - 1];
    if (last && last.role === "user" && !busy) ask(); // resume if a reply was interrupted
  }

  function renderStages() {
    const active = currentStage();
    const idx = STAGES.indexOf(active);
    document.querySelectorAll(".stages li").forEach((li, i) => {
      li.classList.toggle("done", i < idx);
      li.classList.toggle("active", i === idx);
    });
  }
  function bubble(role, html) {
    const div = document.createElement("div");
    div.className = "msg " + role;
    div.innerHTML = html;
    $("messages").appendChild(div);
    return div;
  }
  function scrollDown() {
    const box = $("messages");
    box.scrollTop = box.scrollHeight;
  }
  function renderAll() {
    $("messages").innerHTML = "";
    for (const m of state.messages) {
      if (m.hidden) continue;
      if (m.role === "user") {
        const d = bubble("me", "");
        d.textContent = m.content;
      } else {
        bubble("guide", md(cleanForDisplay(m.content)));
      }
    }
    renderStages();
    const hasReport = !!latestReport();
    $("report-ready").hidden = !hasReport;
    $("menu-report").hidden = !hasReport;
    scrollDown();
  }

  let busy = false;
  async function ask() {
    if (busy) return;
    busy = true;
    $("send-btn").disabled = true;
    const live = bubble("guide", '<span class="typing"><i></i><i></i><i></i></span>');
    scrollDown();

    let text = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passcode: state.passcode,
          messages: state.messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      if (res.status === 401) {
        live.remove();
        state.passcode = "";
        save();
        busy = false;
        $("send-btn").disabled = false;
        showGate();
        $("gate-error").textContent = "The member passcode has changed. Please enter the new one.";
        return;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Something went wrong (code " + res.status + ").");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let lastPaint = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        const now = Date.now();
        if (now - lastPaint > 60) {
          live.innerHTML = md(cleanForDisplay(text, true)) || '<span class="typing"><i></i><i></i><i></i></span>';
          scrollDown();
          lastPaint = now;
        }
      }
      if (text.includes("[[ERROR]]") && !cleanForDisplay(text)) throw new Error("The guide lost her train of thought.");
      state.messages.push({ role: "assistant", content: text.replace(/\[\[ERROR\]\]/g, "").trim() });
      save();
      renderAll();
      if (text.includes("[[/REPORT]]")) openReport();
    } catch (err) {
      live.remove();
      // Put her last message back in the box so nothing is lost.
      const last = state.messages[state.messages.length - 1];
      if (last && last.role === "user" && !last.hidden) {
        state.messages.pop();
        $("input").value = last.content;
        autosize();
        save();
        renderAll();
      }
      const e = bubble("error", "");
      e.textContent = (err && err.message ? err.message : "Something went wrong.") + " Tap send to try again.";
      if (last && last.hidden) {
        e.textContent = "Couldn't reach your guide. ";
        const retry = document.createElement("button");
        retry.className = "btn ghost small";
        retry.textContent = "Try again";
        retry.onclick = () => { e.remove(); ask(); };
        e.appendChild(retry);
      }
      scrollDown();
    } finally {
      busy = false;
      $("send-btn").disabled = false;
    }
  }

  function send(content) {
    content = content.trim();
    if (!content || busy) return;
    state.messages.push({ role: "user", content });
    save();
    renderAll();
    ask();
  }
  $("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("input").value;
    $("input").value = "";
    autosize();
    send(v);
  });
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !isTouch) {
      e.preventDefault();
      $("composer").requestSubmit();
    }
  });
  function autosize() {
    const t = $("input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, window.innerHeight * 0.4) + "px";
  }
  $("input").addEventListener("input", autosize);

  // Sheets
  function openSheet(id) { $(id).hidden = false; }
  document.querySelectorAll(".sheet").forEach((s) => {
    s.addEventListener("click", (e) => {
      if (e.target === s || e.target.hasAttribute("data-close")) s.hidden = true;
    });
  });
  $("stuck-btn").addEventListener("click", () => openSheet("stuck-sheet"));
  $("menu-btn").addEventListener("click", () => openSheet("menu-sheet"));
  $("skip-btn").addEventListener("click", () => {
    $("stuck-sheet").hidden = true;
    send("skip");
  });
  $("erase-btn").addEventListener("click", () => {
    if (window.confirm("Erase your whole conversation and report from this device? This can't be undone.")) {
      localStorage.removeItem(STORE_KEY);
      window.location.reload();
    }
  });

  // Report
  function openReport() {
    const report = latestReport();
    if (!report) return;
    const date = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    $("report-body").innerHTML =
      '<div class="report-head"><div class="wordmark">MILLION<span>HEIR</span></div><p class="kicker">The Millionheir\'s ATM · Ability To Multiply</p></div>' +
      md(report) +
      launchKitCta() +
      '<p class="report-foot">Prepared privately for ' + escapeHtml(state.name) + " · " + date + "<br>Withdraw what God already deposited in you.</p>";
    $("report").hidden = false;
    $("report").scrollTop = 0;
    $("menu-sheet").hidden = true;
  }
  function launchKitCta() {
    const kit = window.ATM_CONFIG && window.ATM_CONFIG.launchKit;
    if (!kit || !kit.url) return "";
    const shown = kit.url.replace(/^https?:\/\//, "").replace(/\?.*$/, "").replace(/\/$/, "");
    return '<aside class="kit-cta"><p class="kicker">Your next step</p>' +
      "<h2>" + escapeHtml(kit.headline || "") + "</h2>" +
      "<p>" + escapeHtml(kit.text || "") + "</p>" +
      '<a class="btn primary" href="' + escapeHtml(kit.url) + '" target="_blank" rel="noopener">' + escapeHtml(kit.buttonText || "Get the Launch Kit") + "</a>" +
      '<p class="kit-url">' + escapeHtml(shown) + "</p></aside>";
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  $("open-report").addEventListener("click", openReport);
  $("menu-report").addEventListener("click", openReport);
  $("close-report").addEventListener("click", () => ($("report").hidden = true));
  $("print-report").addEventListener("click", () => {
    const prev = document.title;
    document.title = "Millionheir ATM Report - " + state.name;
    window.print();
    setTimeout(() => (document.title = prev), 1000);
  });

  route();
})();
