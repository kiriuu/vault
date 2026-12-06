
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const el = (t, c, x) => {
    const n = document.createElement(t);
    if (c) n.className = c;
    if (x != null) n.textContent = x;
    return n;
  };

  const SECTIONS = ["beats", "loops", "local"];

  const SECTION_INFO = {
    beats: {
      title: "Beats",
      label: "PERSONAL PRODUCTIONS",
      description: "Personal productions",
      detail: "An archive of beats, sketches and unfinished productions."
    },
    loops: {
      title: "Loops",
      label: "DM to use",
      description: "DM to use",
      detail: "A collection of loops, sounds and musical ideas."
    },
    local: {
      title: "Local",
      label: "local space",
      description: "A shared space for local projects and discoveries.",
      detail: "Files added here stay in this browser and are not published to the archive."
    }
  };

  const fmtT = (s) =>
    (isFinite(s)
      ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")
      : "0:00");

  const fmtD = (d) =>
    new Date(d).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric"
    });

  const uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const hue = (s) =>
    [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

  const plural = (n) => n + (n === 1 ? " track" : " tracks");

  const isAudio = (f) =>
    f.type.startsWith("audio/") ||
    /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i.test(f.name);

  const nameOf = (n) =>
    n.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "untitled";

  // ---------- storage: IndexedDB, only in this browser ----------

  const dbp = new Promise((ok, no) => {
    if (!window.indexedDB) return no();

    const r = indexedDB.open("vault", 1);

    r.onupgradeneeded = () => {
      r.result.createObjectStore("projects", { keyPath: "id" });
      r.result.createObjectStore("files");
    };

    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

  dbp.catch(() => {});

  const store = (name, mode, fn) =>
    dbp.then((d) => new Promise((ok, no) => {
      const t = d.transaction(name, mode);
      const r = fn(t.objectStore(name));

      t.oncomplete = () => ok(r && r.result);
      t.onerror = () => no(t.error);
    }));

  const mem = new Map();

  const saveP = (p) =>
    store("projects", "readwrite", (s) =>
      s.put({
        id: p.id,
        section: p.section,
        title: p.title,
        created: p.created,
        tracks: p.tracks.map((t) => ({
          id: t.id,
          title: t.title,
          date: t.date
        }))
      })
    ).catch(() =>
      toast("Can't save in this browser, kept for this session only")
    );

  const putFile = (id, f) => {
    mem.set(id, f);

    return store("files", "readwrite", (s) => s.put(f, id))
      .catch(() => {});
  };

  // ---------- state ----------

  let cloud = [];
  let loc = [];
  let owner = null;

try {
  localStorage.removeItem("vault-owner");
} catch (e) {
  /* ignore */
}

  const editable = (p) => p.local || !!owner;

  const inSec = (s) =>
    [...cloud, ...loc].filter((p) => p.section === s);

  
const API = "https://vault-api.ruscianomanuel0.workers.dev";

const gh = async (m, path, body) => {
  const filePath = path.replace(/^contents\//, "");

  const r = await fetch(
    API + "/contents/" + filePath,
    {
      method: m,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (owner?.token || "")
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );

  if (!r.ok) throw new Error(String(r.status));

  return r.json();
};


  const toB64 = (f) =>
    new Promise((ok, no) => {
      const r = new FileReader();

      r.onload = () => ok(r.result.split(",")[1]);
      r.onerror = no;
      r.readAsDataURL(f);
    });

  async function upload(f) {
    if (f.size > 50e6) throw new Error("too big");

    const path =
      "audio/" +
      Date.now().toString(36) +
      "-" +
      f.name.replace(/[^\w.-]+/g, "_");

    await gh("PUT", "contents/" + path, {
      message: "Add " + path,
      content: await toB64(f)
    });

    return path;
  }

  async function saveLib() {
    const text = JSON.stringify(
      {
        projects: cloud.map((p) => ({
          id: p.id,
          section: p.section,
          title: p.title,
          note: p.note,
          tracks: p.tracks.map(({ id, ...t }) => t)
        }))
      },
      null,
      2
    );

    const cur = await gh("GET", "contents/library.json").catch(() => null);

    await gh("PUT", "contents/library.json", {
      message: "Update library",
      content: btoa(unescape(encodeURIComponent(text))),
      sha: cur && cur.sha
    });
  }

  let sec = "home";
  let proj = null;

  let curP = null;
  let curI = -1;
  let blobUrl = "";
  let peaks = null;
  let raf = 0;
  let drag = false;
  let token = 0;

  const peaksCache = new Map();

  const audio = new Audio();
  audio.preload = "metadata";

  const player = $("#player");
  const wave = $("#wave");
  const canvas = $("#canvas");
  const ctx = canvas.getContext("2d");

  const cs = getComputedStyle(document.documentElement);

  const C_ON = cs.getPropertyValue("--text").trim();
  const C_OFF = cs.getPropertyValue("--faint").trim();

  let tt = 0;

  function toast(m) {
    const t = $("#toast");

    t.textContent = m;
    t.classList.add("on");

    clearTimeout(tt);

    tt = setTimeout(() => t.classList.remove("on"), 2800);
  }

  // ---------- homepage ----------

  function homeView() {
    const box = el("div", "home");

    box.appendChild(
      el("div", "home-label", "AN ARCHIVE BY KIRIU")
    );

    const title = el("h1", "home-title");
    title.appendChild(document.createTextNode("Everything by kiriu, in one place."));

    const brand = el("span", "home-brand", "[vault]");
    title.appendChild(brand);

    box.appendChild(title);

    box.appendChild(
      el(
        "p",
        "home-description",
        "An archive of beats, loops and projects by kiriu."
      )
    );

    box.appendChild(el("hr", "home-divider"));

    const heading = el("div", "home-section-heading");

    heading.appendChild(
      el("h2", null, "ARCHIVE")
    );

    heading.appendChild(
      el("span", null, "01 — 03")
    );

    box.appendChild(heading);

    const sections = el("div", "home-sections");

    const items = [
      {
        id: "beats",
        number: "01",
        title: "Beats",
        description: "Personal productions"
      },
      {
        id: "loops",
        number: "02",
        title: "Loops",
        description: "DM to use"
      },
      {
        id: "local",
        number: "03",
        title: "Local",
        description: "A shared space for local projects and discoveries."
      }
    ];

    items.forEach((item) => {
      const a = el("a", "home-section");
      a.href = "#" + item.id;

      const top = el("div", "home-section-top");

      top.appendChild(
        el("span", "home-section-number", item.number)
      );

      top.appendChild(
        el("span", "home-section-arrow", "↗")
      );

      a.appendChild(top);

      a.appendChild(
        el("h3", "home-section-title", item.title)
      );

      a.appendChild(
        el("p", "home-section-description", item.description)
      );

      sections.appendChild(a);
    });

    box.appendChild(sections);

    const bottom = el("div", "home-bottom");

    bottom.appendChild(
      el("span", null, "SOUNDS · EXPERIMENTS · PROJECTS")
    );

    bottom.appendChild(
      el("span", null, "KIRIU")
    );

    box.appendChild(bottom);

    return box;
  }

  // ---------- views ----------

  function route() {
    const [s, id] = location.hash.slice(1).split("/");

    if (!s || s === "home") {
      sec = "home";
    } else {
      sec = SECTIONS.includes(s) ? s : "beats";
    }

    proj = sec === "home"
      ? null
      : id
        ? inSec(sec).find((p) => p.id === id) || null
        : null;

    render();
  }

  function render() {
    const tabs = $("#tabs");
    tabs.textContent = "";

    SECTIONS.forEach((s) => {
  const a = el("a", null, s.toUpperCase());

  a.href = "#" + s;

  if (s === sec) {
    a.setAttribute("aria-current", "page");
  }

  tabs.appendChild(a);
});

const links = el("a", "external-link", "LINKS ↗");
links.href = "https://solo.to/kiriu";
links.target = "_blank";
links.rel = "noopener noreferrer";
tabs.appendChild(links);

    const main = $("#main");
    main.textContent = "";

    if (proj) {
      document.title = proj.title + " / " + sec + " [vault]";
      main.appendChild(projectView(proj));
    } else if (sec === "home") {
      document.title = "kiriu / [vault]";
      main.appendChild(homeView());
    } else {
      document.title = SECTION_INFO[sec].title + " / [vault]";
      main.appendChild(gridView());
    }

    upd();
  }

  const cover = (p, cls) => {
    const c = el("div", cls || "cover");
    const h = hue(p.title);

    c.style.background =
      `linear-gradient(135deg,hsl(${h} 14% 24%),hsl(${(h + 50) % 360} 18% 11%))`;

    return c;
  };

  function gridView() {
    const box = el("div");

    const info = SECTION_INFO[sec];

    const intro = el("div", "section-intro");

    intro.appendChild(
      el("p", "section-label", info.label)
    );

    intro.appendChild(
      el("h1", null, info.title)
    );

    intro.appendChild(
      el("p", null, info.detail)
    );

    box.appendChild(intro);

    if (sec === "local") {
      box.appendChild(
        el(
          "p",
          "hint",
          "Files you add here stay in this browser. Nobody else can see them."
        )
      );
    }

    const g = el("div", "grid");
    box.appendChild(g);

    inSec(sec).forEach((p) => {
      const a = el("a", "card");

      a.href = "#" + sec + "/" + p.id;

      a.append(
        cover(p),
        el("div", "c-title", p.title),
        el("div", "c-meta", plural(p.tracks.length))
      );

      g.appendChild(a);
    });

    const add = el("label", "card add");

    const inp = el("input");
    inp.type = "file";
    inp.multiple = true;
    inp.accept = "audio/*";

    inp.addEventListener("change", () => {
      addFiles(inp.files);
      inp.value = "";
    });

    add.append(
      el("div", "cover", "+"),
      el("div", "c-title", "Add audio"),
      el("div", "c-meta", "or drop files here"),
      inp
    );

    if (sec === "local" || owner) {
      g.appendChild(add);
    }

    if (!inSec(sec).length) {
      g.appendChild(
        el("p", "empty", "Nothing here yet.")
      );
    }

    return box;
  }

  function projectView(p) {
    const box = el("div");

    const back = el("a", "back", "Back to " + sec);
    back.href = "#" + sec;

    box.appendChild(back);

    const head = el("div", "p-head");
    const info = el("div");

    info.appendChild(
      el("h1", null, p.title)
    );

    const dates = p.tracks
      .map((t) => t.date)
      .filter(Boolean)
      .sort();

    info.appendChild(
      el(
        "div",
        "p-meta",
        plural(p.tracks.length) +
          (dates.length
            ? ", updated " + fmtD(dates[dates.length - 1])
            : "")
      )
    );

    if (p.note) {
      info.appendChild(
        el("p", "p-note", p.note)
      );
    }

    if (editable(p)) {
      const act = el("div", "p-actions");
      const lab = el("label", null, "Add tracks");

      const inp = el("input");
      inp.type = "file";
      inp.multiple = true;
      inp.accept = "audio/*";

      inp.addEventListener("change", () => {
        addFiles(inp.files);
        inp.value = "";
      });

      lab.appendChild(inp);

      const del = el("button", null, "Delete project");
      del.type = "button";

      del.addEventListener("click", () => removeProject(p));

      act.append(lab, del);
      info.appendChild(act);
    }

    head.append(cover(p), info);
    box.appendChild(head);

    const ul = el("ul", "tracks");

    p.tracks.forEach((t, i) => {
      const li = el("li", "row");
      const b = el("button", "track");

      b.type = "button";
      b.dataset.id = t.id;

      b.appendChild(el("span", "mark"));
      b.appendChild(el("span", "t-title", t.title));

      const meta = el("span", "t-info");

      [
        t.version,
        t.bpm ? t.bpm + " bpm" : "",
        t.key,
        t.date ? fmtD(t.date) : ""
      ]
        .filter(Boolean)
        .forEach((x) => meta.appendChild(el("span", null, x)));

      b.appendChild(meta);

      b.addEventListener("click", () =>
        curP === p && curI === i
          ? toggle()
          : select(p, i)
      );

      li.appendChild(b);

      if (editable(p)) {
        const rm = el("button", "rm", "Remove");

        rm.type = "button";
        rm.addEventListener("click", () => removeTrack(p, i));

        li.appendChild(rm);
      }

      ul.appendChild(li);
    });

    if (!p.tracks.length) {
      ul.appendChild(
        el("li", "empty", "No tracks in this project yet.")
      );
    }

    box.appendChild(ul);

    return box;
  }

  // ---------- player UI ----------

  function upd() {
    const cur = curP && curP.tracks[curI];

    document.querySelectorAll(".track").forEach((b) => {
      const on = !!cur && b.dataset.id === cur.id;

      b.classList.toggle("is-current", on);
      b.classList.toggle("is-playing", on && !audio.paused);
    });

    player.classList.toggle("is-playing", !audio.paused);

    $("#toggle").setAttribute(
      "aria-label",
      audio.paused ? "Play" : "Pause"
    );
  }

  // ---------- add / remove ----------

  async function addFiles(list) {
    const files = [...list].filter(isAudio);

    if (!files.length) {
      return toast("No audio files found");
    }

    const inCloud = sec !== "local";

    if (inCloud && !owner) {
      return toast(
        "Only the owner can add to " +
        sec +
        ". Use the local tab for your own files."
      );
    }

    const target = proj && editable(proj) ? proj : null;

    const mk = (f) => ({
      id: uid(),
      title: nameOf(f.name),
      date: new Date().toISOString().slice(0, 10)
    });

    try {
      if (inCloud) toast("Uploading...");

      for (const f of files) {
        const t = mk(f);

        mem.set(t.id, f);

        if (inCloud) {
          t.file = await upload(f);
        } else {
          await putFile(t.id, f);
        }

        if (target) {
          target.tracks.push(t);
        } else {
          const p = {
            id: uid(),
            section: sec,
            title: t.title,
            created: Date.now(),
            local: !inCloud,
            tracks: [t]
          };

          (inCloud ? cloud : loc).unshift(p);

          if (!inCloud) await saveP(p);
        }
      }

      if (target && !inCloud) {
        await saveP(target);
      }

      if (inCloud) {
        await saveLib();
      }
    } catch (e) {
      return toast(
        "Upload failed: check the token, the repo name and the file size (max 50 MB)"
      );
    }

    toast(
      target
        ? "Added " + plural(files.length) + " to " + target.title
        : files.length === 1
          ? "Created a project in " + sec
          : "Created " + files.length + " projects in " + sec
    );

    render();
  }

  async function dropFiles(p, ts) {
    for (const t of ts) {
      mem.delete(t.id);

      if (p.local) {
        store("files", "readwrite", (s) => s.delete(t.id))
          .catch(() => {});
      } else if (t.file) {
        try {
          const c = await gh("GET", "contents/" + t.file);

          await gh("DELETE", "contents/" + t.file, {
            message: "Remove " + t.file,
            sha: c.sha
          });
        } catch (e) {
          /* already gone */
        }
      }
    }
  }

  async function removeTrack(p, i) {
    if (!confirm("Remove “" + p.tracks[i].title + "”?")) {
      return;
    }

    const [t] = p.tracks.splice(i, 1);

    await dropFiles(p, [t]);

    if (curP === p) {
      audio.pause();
      curP = null;
      curI = -1;
      document.body.classList.remove("has-player");
    }

    if (!p.tracks.length) {
      return removeProject(p, true);
    }

    if (p.local) {
      saveP(p);
    } else {
      await saveLib().catch(() =>
        toast("Could not update the library")
      );
    }

    render();
  }

  async function removeProject(p, silent) {
    if (
      !silent &&
      !confirm("Delete “" + p.title + "” and its files?")
    ) {
      return;
    }

    await dropFiles(p, p.tracks);

    if (p.local) {
      store("projects", "readwrite", (s) => s.delete(p.id))
        .catch(() => {});

      loc = loc.filter((x) => x !== p);
    } else {
      cloud = cloud.filter((x) => x !== p);

      await saveLib().catch(() =>
        toast("Could not update the library")
      );
    }

    if (curP === p) {
      audio.pause();
      curP = null;
      curI = -1;
      document.body.classList.remove("has-player");
    }

    location.hash = "#" + p.section;
    route();
  }

  // ---------- drag and drop ----------

  const dz = $("#drop");
  let dc = 0;

  const hasFiles = (e) =>
    [...((e.dataTransfer && e.dataTransfer.types) || [])]
      .includes("Files");

  addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;

    e.preventDefault();
    dc++;

    $("#drop-text").textContent =
      sec !== "local" && !owner
        ? "Only the owner can add to " + sec + ". Use the local tab."
        : proj && editable(proj)
          ? "Drop to add to " + proj.title
          : "Drop to create projects in " + sec;

    dz.hidden = false;
  });

  addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;

    dc = Math.max(0, dc - 1);

    if (!dc) dz.hidden = true;
  });

  addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });

  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;

    e.preventDefault();
    dc = 0;
    dz.hidden = true;

    addFiles(e.dataTransfer.files);
  });

  // ---------- player ----------

  async function select(p, i) {
    const t = p.tracks[i];

    if (!t) return;

    let url;
    let f = mem.get(t.id);

    if (!f && t.file) {
      url = encodeURI(t.file);
    } else {
      f =
        f ||
        (await store("files", "readonly", (s) => s.get(t.id))
          .catch(() => null));

      if (!f) {
        return toast("File not found in this browser");
      }

      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }

      url = blobUrl = URL.createObjectURL(f);
    }

    curP = p;
    curI = i;

    audio.src = url;
    audio.play().catch(() => {});

    $("#now-title").textContent = t.title;
    $("#now-project").textContent = p.title;

    document.body.classList.add("has-player");

    peaks = null;

    draw();
    loadPeaks(url, t.id);
    upd();
  }

  function toggle() {
    if (!curP) {
      const p = proj || inSec(sec)[0];

      if (p && p.tracks.length) {
        select(p, 0);
      }

      return;
    }

    audio.paused
      ? audio.play().catch(() => {})
      : audio.pause();
  }

  const step = (d) => {
    if (curP && curP.tracks[curI + d]) {
      select(curP, curI + d);
    }
  };

  audio.addEventListener("play", () => {
    upd();
    cancelAnimationFrame(raf);
    tick();
  });

  audio.addEventListener("pause", () => {
    upd();
    draw();
  });

  audio.addEventListener("loadedmetadata", () => {
    time();
    draw();
  });

  audio.addEventListener("ended", () => {
    if (curP && curP.tracks[curI + 1]) {
      step(1);
    } else {
      upd();
      draw();
    }
  });

  audio.addEventListener("error", () => {
    $("#time").textContent = "file not found";
    upd();
  });

  $("#toggle").addEventListener("click", toggle);

  $("#prev").addEventListener("click", () =>
    audio.currentTime > 3
      ? (audio.currentTime = 0)
      : step(-1)
  );

  $("#next").addEventListener("click", () => step(1));

  function tick() {
    draw();
    time();

    if (!audio.paused) {
      raf = requestAnimationFrame(tick);
    }
  }

  function time() {
    if (audio.error) return;

    $("#time").textContent =
      fmtT(audio.currentTime) + " / " + fmtT(audio.duration);

    wave.setAttribute(
      "aria-valuenow",
      String(
        audio.duration
          ? Math.round((audio.currentTime / audio.duration) * 100)
          : 0
      )
    );
  }

  async function loadPeaks(url, key) {
    const tk = ++token;

    if (peaksCache.has(key)) {
      peaks = peaksCache.get(key);
      draw();
      return;
    }

    try {
      const buf = await (await fetch(url)).arrayBuffer();

      if (buf.byteLength > 40e6) return;

      const ac = new (
        window.AudioContext || window.webkitAudioContext
      )();

      const data = (await ac.decodeAudioData(buf)).getChannelData(0);

      ac.close();

      const n = 300;
      const size = Math.floor(data.length / n) || 1;
      const stride = Math.max(1, Math.floor(size / 64));
      const out = new Float32Array(n);

      let max = 0;

      for (let i = 0; i < n; i++) {
        let m = 0;

        for (
          let j = i * size;
          j < (i + 1) * size && j < data.length;
          j += stride
        ) {
          m = Math.max(m, Math.abs(data[j]));
        }

        out[i] = m;
        max = Math.max(max, m);
      }

      if (max) {
        for (let i = 0; i < n; i++) {
          out[i] /= max;
        }
      }

      peaksCache.set(key, out);

      if (tk === token) {
        peaks = out;
        draw();
      }
    } catch (e) {
      /* e.g. file:// preview: keep the plain bar */
    }
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    if (!w || !h) return;

    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const count = Math.floor(w / 4);
    const prog = audio.duration
      ? audio.currentTime / audio.duration
      : 0;

    for (let i = 0; i < count; i++) {
      const bh = Math.max(
        2,
        (peaks
          ? peaks[Math.floor((i / count) * peaks.length)]
          : 0.05) * h
      );

      ctx.fillStyle = i / count < prog ? C_ON : C_OFF;
      ctx.fillRect(i * 4, (h - bh) / 2, 2, bh);
    }
  }

  new ResizeObserver(draw).observe(wave);

  const seek = (e) => {
    if (!audio.duration) return;

    const r = wave.getBoundingClientRect();

    audio.currentTime =
      Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) *
      audio.duration;

    draw();
    time();
  };

  wave.addEventListener("pointerdown", (e) => {
    drag = true;
    wave.setPointerCapture(e.pointerId);
    seek(e);
  });

  wave.addEventListener("pointermove", (e) => {
    if (drag) seek(e);
  });

  wave.addEventListener("pointerup", () => {
    drag = false;
  });

  wave.addEventListener("pointercancel", () => {
    drag = false;
  });

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const tag = e.target.tagName;

    if (
      e.code === "Space" &&
      tag !== "BUTTON" &&
      tag !== "INPUT" &&
      tag !== "A"
    ) {
      e.preventDefault();
      toggle();
    } else if (
      (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
      audio.duration &&
      tag !== "INPUT"
    ) {
      audio.currentTime = Math.min(
        audio.duration,
        Math.max(
          0,
          audio.currentTime + (e.key === "ArrowRight" ? 5 : -5)
        )
      );

      draw();
      time();
    }
  });

  // ---------- start ----------

  addEventListener("hashchange", route);

  const ob = $("#owner");

  const ownerLabel = () => {
    ob.textContent = owner
      ? "Owner mode on, log out"
      : "Owner login";
  };

  ob.addEventListener("click", async () => {
  if (owner) {
    owner = null;
    ownerLabel();
    route();
    toast("Owner mode disabled");
    return;
  }

  const password = prompt("Owner password");
  if (!password) return;

  toast("Checking password...");

  try {
    const response = await fetch(API + "/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ password })
    });

    if (!response.ok) {
      throw new Error("Invalid password");
    }

    const data = await response.json();

    if (!data.token) {
      throw new Error("Missing session token");
    }

    owner = { token: data.token };

    ownerLabel();
    route();
    toast("Owner mode activated");

  } catch (e) {
    owner = null;
    ownerLabel();
    toast("Login failed: check your password");
  }
});

  ownerLabel();
  route();

  fetch("library.json", { cache: "no-store" })
    .then((r) =>
      r.ok ? r.json() : { projects: [] }
    )
    .catch(() => ({ projects: [] }))
    .then((j) => {
      cloud = (j.projects || []).map((p) => ({
        ...p,
        local: false,
        tracks: p.tracks || []
      }));

      cloud.forEach((p) =>
        p.tracks.forEach((t, i) => {
          t.id = t.id || p.id + "-" + i;
        })
      );

      route();
    });

  store("projects", "readonly", (s) => s.getAll())
    .catch(() => [])
    .then((rows) => {
      loc = (rows || [])
        .map((p) => ({
          ...p,
          local: true,
          section: "local"
        }))
        .sort((a, b) => b.created - a.created);

      route();
    });
})();
